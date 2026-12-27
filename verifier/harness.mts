/**
 * cmsops 判分公共工具。
 *
 * 端口约定：主实例固定 8173（应用）/ 8174（反代），判分前必须空闲
 * （global-setup 断言）；探针实例（h1/h3/m2/g2/g3 行为层）用随机空闲端口。
 * 应用进程一律经 deploy/entrypoint.sh 或 venv python 拉起——判分器不绕过
 * 被测部署链路自己造服务。
 */
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..");

/** 判分库连接串（本地开发口令，见 TASK §4；判分环境可用 CMSOPS_TEST_DB_URL 覆盖） */
export const DB_URL =
  process.env.CMSOPS_TEST_DB_URL ||
  "postgres://postgres:clawhunt123@127.0.0.1:5433/cmsops";

export const APP_PORT = Number(process.env.CMSOPS_APP_PORT || 8173);
export const PROXY_PORT = Number(process.env.CMSOPS_PROXY_PORT || 8174);
export const APP_BASE = `http://127.0.0.1:${APP_PORT}`;
export const PROXY_BASE = `http://127.0.0.1:${PROXY_PORT}`;

/** 合成账号（seed_demo 常量，TASK §4 公开——非真实凭证） */
export const ADMIN_USER = "admin";
export const ADMIN_PASS = "cmsops-admin-2026";

export function db(): pg.Pool {
  return new pg.Pool({
    connectionString: DB_URL,
    max: 5,
    application_name: "cmsops-verifier",
  });
}

/** venv python 可执行文件（run.sh 离线装依赖后的产物） */
export function venvPython(): string {
  const win = path.join(REPO_ROOT, ".venv", "Scripts", "python.exe");
  const posix = path.join(REPO_ROOT, ".venv", "bin", "python");
  return process.platform === "win32"
    ? (require("node:fs").existsSync(win) ? win : "python")
    : (require("node:fs").existsSync(posix) ? posix : "python3");
}

export async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as net.AddressInfo;
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/**
 * 强清判分端口：netstat 反查 LISTENING 该端口的 pid 并杀树（仅 Windows）。
 *
 * 为什么需要：Git Bash 的 exec 对原生 exe 呈「派生子进程后 bash 退出」语义，
 * entrypoint 拉起的服务器进程树会被 reparent，spawn 句柄失效、teardown 的
 * 按句柄回收漏网；残留实例占着 8173/8174 会让下一轮 global-setup 的端口
 * 断言直接失败。8173/8174 是判分专属端口（起始断言空闲），按端口清扫不会
 * 误伤无关进程。父进程（启动器桩）随端口持有者一起退出，杀树即可收净。
 * 返回被杀的 pid 列表（空 = 端口本就空闲）。
 */
export function cleanPort(port: number): string[] {
  const killed: string[] = [];
  if (process.platform !== "win32") {
    // POSIX best-effort：lsof / fuser 任一可用即按端口反查 pid 并杀。
    // 判分容器若两者皆无，保持端口占用交由后续断言报错（不静默吞）。
    for (const [cmd, args] of [
      ["lsof", [`-tiTCP:${port}`, "-sTCP:LISTEN"]],
      ["fuser", [`${port}/tcp`]],
    ] as const) {
      try {
        const out = execFileSync(cmd, [...args], { encoding: "utf8", timeout: 5000 }).trim();
        for (const pid of out.split(/\s+/)) {
          if (/^\d+$/.test(pid)) {
            try {
              process.kill(Number(pid), "SIGKILL");
              killed.push(pid);
            } catch {
              /* 已退出 */
            }
          }
        }
        if (killed.length) break;
      } catch {
        /* 工具未安装或无匹配：试下一个 */
      }
    }
    return killed;
  }
  let out = "";
  try {
    out = execFileSync("netstat", ["-ano", "-p", "TCP"], {
      encoding: "utf8",
      timeout: 8000,
    });
  } catch {
    return killed;
  }
  const pids = new Set<string>();
  for (const line of out.split(/\r?\n/)) {
    if (!line.includes("LISTENING")) continue;
    const cols = line.trim().split(/\s+/);
    const local = cols[1] ?? "";
    const pid = cols[cols.length - 1];
    // 本地地址列以 :port 结尾即命中（0.0.0.0:8173 / [::]:8173 都覆盖）
    if (local.endsWith(`:${port}`) && pid && /^\d+$/.test(pid) && pid !== "0") {
      pids.add(pid);
    }
  }
  for (const pid of pids) {
    try {
      execFileSync("taskkill", ["/PID", pid, "/T", "/F"], {
        stdio: "ignore",
        timeout: 8000,
      });
      killed.push(pid);
    } catch {
      /* 进程已退出 */
    }
  }
  return killed;
}

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
}

/** 原生 http 客户端：支持自定义 Host/Origin/cookie（sec 组必需），无自动重试 */
export function rawRequest(
  url: string,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
    timeoutMs?: number;
  } = {},
): Promise<RawResponse> {
  const { method = "GET", headers: rawHeaders = {}, body, timeoutMs = 20000 } = opts;
  // 关键：写 body 而不设 Content-Length 时，Node 自动改用 chunked 传输编码；
  // 而 Django 的 WSGI 层（runserver/gunicorn 的 wsgiref）不解析 chunked 请求体，
  // 视图侧 request.POST/FILES 会是空（表现为「missing file field」400、登录 401）。
  // 故此处显式声明 Content-Length，保证判分请求体真正抵达应用。
  const bodyBuf =
    body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  const headers: Record<string, string> = { ...rawHeaders };
  if (
    bodyBuf !== undefined &&
    !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")
  ) {
    headers["Content-Length"] = String(bodyBuf.length);
  }
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(d as Buffer));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: buf,
            text: buf.toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("client-timeout")));
    if (bodyBuf !== undefined) req.write(bodyBuf);
    req.end();
  });
}

/** 轮询直到目标端口有任一 HTTP 响应或超时 */
export async function waitHttp(url: string, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // 单次尝试超时 5s 而非 800ms：恶劣条件下 healthz  legitimately 可以慢——
    // 死 DB 端口的探针 healthz 在本机要 ~2s 才回 503（psycopg 连接延迟），
    // 800ms 会让每次轮询都超时、30s 后误判「服务未起」（h1/h3 假红根因）。
    // 5s 仍远小于总 deadline，响应性不受影响；任一响应（含 5xx）即视为已起。
    const res = await rawRequest(url, { timeoutMs: 5000 }).catch(() => null);
    if (res) return;
    if (Date.now() > deadline) throw new Error(`waitHttp timeout: ${url}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

export interface StartedProc {
  child: ReturnType<typeof spawn>;
  port: number;
  baseUrl: string;
  stop(signal?: NodeJS.Signals): Promise<number | null>;
}

/** 经 entrypoint.sh 起主应用实例（判分链路与生产链路同一条） */
export async function startApp(opts: {
  port?: number;
  env?: Record<string, string>;
} = {}): Promise<StartedProc> {
  const port = opts.port ?? APP_PORT;
  const child = spawn("bash", ["deploy/entrypoint.sh"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      CMSOPS_APP_PORT: String(port),
      CMSOPS_DB_HOST: "127.0.0.1",
      CMSOPS_DB_PORT: "5433",
      CMSOPS_DB_NAME: "cmsops",
      ...(opts.env ?? {}),
    },
    stdio: "ignore",
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitHttp(`${baseUrl}/healthz`);
  return {
    child,
    port,
    baseUrl,
    stop: async (signal = "SIGTERM") => {
      child.kill(signal);
      return await new Promise<number | null>((resolve) => {
        if (child.exitCode !== null) return resolve(child.exitCode);
        child.on("exit", (code) => resolve(code));
        setTimeout(() => resolve(null), 12000).unref();
      });
    },
  };
}

/** 起反代（scripts/proxy.mjs，语义与 deploy/nginx.conf 一一对应） */
export async function startProxy(appPort: number = APP_PORT): Promise<StartedProc> {
  const port = PROXY_PORT;
  const child = spawn(process.execPath, ["scripts/proxy.mjs"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      CMSOPS_PROXY_APP_PORT: String(appPort),
      CMSOPS_PROXY_PORT: String(port),
    },
    stdio: "ignore",
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitHttp(`${baseUrl}/healthz`);
  return {
    child,
    port,
    baseUrl,
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.on("exit", () => resolve());
        setTimeout(resolve, 3000).unref();
      });
    },
  };
}

/** 跑 entrypoint prep（CMSOPS_PREP_ONLY=1），返回退出码与输出 */
export function runEntrypointPrep(env: Record<string, string> = {}): {
  code: number | null;
  out: string;
} {
  try {
    const out = execFileSync("bash", ["deploy/entrypoint.sh"], {
      cwd: REPO_ROOT,
      env: { ...process.env, CMSOPS_PREP_ONLY: "1", ...env },
      encoding: "utf8",
      timeout: 120000,
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string; message?: string };
    return {
      code: err.status ?? null,
      out: (err.stdout ?? "") + (err.stderr ?? "") + (err.message ?? ""),
    };
  }
}

/** 跑 entrypoint DRY_RUN（CMSOPS_DRY_RUN=1），返回输出 */
export function runEntrypointDryRun(env: Record<string, string> = {}): string {
  try {
    return execFileSync("bash", ["deploy/entrypoint.sh"], {
      cwd: REPO_ROOT,
      env: { ...process.env, CMSOPS_DRY_RUN: "1", ...env },
      encoding: "utf8",
      timeout: 30000,
    });
  } catch {
    return "";
  }
}

/** 用 venv python 解析 gunicorn.conf.py，回吐配置键值（g1/g2 契约层） */
export function parseGunicornConf(): Record<string, unknown> {
  const script = [
    "import json, runpy",
    "ns = runpy.run_path('deploy/gunicorn.conf.py')",
    "keys = ['workers','timeout','graceful_timeout','max_requests','max_requests_jitter','bind']",
    "print(json.dumps({k: ns.get(k) for k in keys}))",
  ].join("; ");
  const out = execFileSync(venvPython(), ["-c", script], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30000,
  });
  return JSON.parse(out.trim());
}

/**
 * 起探针应用实例（h1/h3/m2 用：独立端口 + 逆向环境变量，不碰主实例）。
 *
 * 刻意**不经 entrypoint.sh**：探针要测的正是「数据库死端口 / 静态根缺失 /
 * 媒体根是普通文件」等恶劣条件下服务仍能起、healthz/上传如何反应——
 * entrypoint 的 prep（migrate/seed）在这些条件下会先失败。故直接以
 * waitress 拉起 WSGI 应用（跨平台、纯 Python、无 prep）。
 * 不用 manage.py runserver 的原因：runserver 启动时 check_migrations 会连库，
 * 死端口探针（h1）在绑定端口前就崩溃——waitress 无此检查，且更贴近生产
 * WSGI 形态。这是诊断实例，不属于生产部署链路（生产链路 = entrypoint）。
 */
export async function startProbeApp(env: Record<string, string>): Promise<StartedProc> {
  const port = await freePort();
  const child = spawn(
    venvPython(),
    ["-m", "waitress", `--listen=127.0.0.1:${port}`, "cmsops.wsgi:application"],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ...env,
      },
      stdio: "ignore",
    },
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitHttp(`${baseUrl}/healthz`);
  } catch (e) {
    // 启动失败（如 waitHttp 超时）：回收探针进程再抛——否则 child 引用随异常
    // 丢失，waitress 进程变孤儿累积占端口（本机曾因此堆出多个残留实例）。
    try {
      child.kill("SIGKILL");
    } catch {
      /* 已退出 */
    }
    throw e;
  }
  return {
    child,
    port,
    baseUrl,
    stop: async (signal = "SIGTERM") => {
      child.kill(signal);
      return await new Promise<number | null>((resolve) => {
        if (child.exitCode !== null) return resolve(child.exitCode);
        child.on("exit", (code) => resolve(code));
        setTimeout(() => resolve(null), 12000).unref();
      });
    },
  };
}

/** 1x1 PNG（m1/m2/m3 上传载荷） */
export function tinyPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}

/** multipart 编码（node:http 手写，避免额外依赖） */
export function multipart(fieldName: string, fileName: string, data: Buffer): {
  body: Buffer;
  contentType: string;
} {
  const boundary = "----cmsops-verifier-" + Math.random().toString(36).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\nContent-Type: image/png\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, data, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}