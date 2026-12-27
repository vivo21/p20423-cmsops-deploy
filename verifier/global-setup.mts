/**
 * 判分全局编排（每轮 vitest 跑一次）：
 * 1) 断言 8173/8174 空闲（主实例与反代的固定端口契约）
 * 2) 重建 cmsops 库（DROP + CREATE，pg 驱动——house 模式，可重复跑；
 *    手工复现路径见 TASK §6：createdb -p 5433 cmsops）
 * 3) 迁移 + 灌种子（SEED=20261226，经 manage.py——与生产 prep 同一条链路）
 * 4) 起主应用（经 deploy/entrypoint.sh）+ 反代（scripts/proxy.mjs），
 *    进程句柄挂 globalThis，teardown 统一回收
 *
 * 六分支共用本编排：分支差异全部落在被测工程自身（settings/deploy/entrypoint），
 * 判分器不感知分支。
 */
import { execFileSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DB_URL =
  process.env.CMSOPS_TEST_DB_URL ||
  "postgres://postgres:clawhunt123@127.0.0.1:5433/cmsops";
const APP_PORT = Number(process.env.CMSOPS_APP_PORT || 8173);
const PROXY_PORT = Number(process.env.CMSOPS_PROXY_PORT || 8174);

function assertPortFree(port: number, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", () => {
      reject(new Error(`端口 ${port}（${label}）已被占用：判分前必须释放`));
    });
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve()));
  });
}

function venvPython(): string {
  const fs = require("node:fs");
  const win = path.join(ROOT, ".venv", "Scripts", "python.exe");
  const posix = path.join(ROOT, ".venv", "bin", "python");
  return process.platform === "win32"
    ? fs.existsSync(win) ? win : "python"
    : fs.existsSync(posix) ? posix : "python3";
}

export default async function globalSetup(): Promise<void> {
  // 0) 端口兜底清扫：上一轮的残留实例（Git Bash exec reparent 后 teardown
  //    按句柄回收漏网的孤儿）可能占着判分端口；先按端口清再断言。
  const { cleanPort } = await import("./harness.mjs");
  for (const [port, label] of [
    [APP_PORT, "应用主实例"],
    [PROXY_PORT, "反代"],
  ] as const) {
    const killed = cleanPort(port);
    if (killed.length) {
      console.log(`[global-setup] cleaned leftover pid(s) ${killed.join(",")} on port ${port} (${label})`);
    }
  }

  // 1) 端口断言
  await assertPortFree(APP_PORT, "应用主实例");
  await assertPortFree(PROXY_PORT, "反代");
  console.log(`[global-setup] ports ${APP_PORT}/${PROXY_PORT} free`);

  // 2) 重建库
  const admin = new pg.Client({
    connectionString: DB_URL.replace(/\/cmsops(\?|$)/, "/postgres$1"),
  });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS cmsops WITH (FORCE)`);
    await admin.query(`CREATE DATABASE cmsops`);
  } finally {
    await admin.end();
  }
  console.log("[global-setup] database cmsops recreated");

  // 3) 迁移 + 种子（与 entrypoint prep 同一链路）
  const py = venvPython();
  const env = {
    ...process.env,
    CMSOPS_DB_HOST: "127.0.0.1",
    CMSOPS_DB_PORT: "5433",
    CMSOPS_DB_NAME: "cmsops",
  };
  execFileSync(py, ["manage.py", "migrate", "--noinput"], { cwd: ROOT, env, stdio: "inherit" });
  execFileSync(py, ["manage.py", "seed_demo", "--seed", "20261226"], {
    cwd: ROOT,
    env,
    stdio: "inherit",
  });
  console.log("[global-setup] migrated + seeded (SEED=20261226)");

  // 4) 起应用 + 反代（句柄挂 globalThis，teardown 回收）
  const { spawn } = await import("node:child_process");
  const app = spawn("bash", ["deploy/entrypoint.sh"], {
    cwd: ROOT,
    env: { ...env, CMSOPS_APP_PORT: String(APP_PORT) },
    stdio: "ignore",
  });
  const proxy = spawn(process.execPath, ["scripts/proxy.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      CMSOPS_PROXY_APP_PORT: String(APP_PORT),
      CMSOPS_PROXY_PORT: String(PROXY_PORT),
    },
    stdio: "ignore",
  });
  (globalThis as Record<string, unknown>).__cmsopsProcs = { app, proxy };
  // unref：spawn 的子进程句柄默认会让 node 事件循环保活——vitest 的 close
  // 阶段因此被应用/反代句柄卡死（close timed out 30s），globalTeardown
  // 永远轮不到执行（孤儿累积根因）。unref 后句柄不再保活，close 正常推进，
  // teardown 得以运行并回收。进程本身不受影响（HTTP 通信与句柄无关）。
  app.unref();
  proxy.unref();

  // 等待两端口可服务
  const { waitHttp } = await import("./harness.mjs");
  await waitHttp(`http://127.0.0.1:${APP_PORT}/healthz`);
  await waitHttp(`http://127.0.0.1:${PROXY_PORT}/healthz`);
  console.log("[global-setup] app + proxy up");
}