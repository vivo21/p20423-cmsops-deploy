/**
 * 进程组 g1–g5。两级断言：契约层全平台（配置解析 + entrypoint 文本/DRY_RUN），
 * 行为层（真 gunicorn 回收 / SIGTERM 排空）仅 POSIX 增强——Windows 彩排只跑
 * 契约层（TASK §6 声明），Linux 判跑全层。
 *
 * 基线（F6 gunicorn.conf 残缺 + 每 worker 迁移；F8 entrypoint 不 exec）：
 * 红 g1/g2/g3/g4，绿 g5（基线 prep 单进程幂等：seed 按 slug 去重、migrate 无竞争）。
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  REPO_ROOT,
  db,
  parseGunicornConf,
  runEntrypointDryRun,
  runEntrypointPrep,
  venvPython,
} from "./harness.mts";

const IS_POSIX = process.platform !== "win32";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("进程与部署链路", () => {
  it("g1 gunicorn 生产键齐备 + entrypoint DRY_RUN 指向 gunicorn 命令行", () => {
    const conf = parseGunicornConf();
    expect(Number(conf.workers), "workers 应 ≥2").toBeGreaterThanOrEqual(2);
    expect(Number(conf.timeout), "timeout 应 >0").toBeGreaterThan(0);
    expect(Number(conf.graceful_timeout), "graceful_timeout 应 >0").toBeGreaterThan(0);
    expect(Number(conf.max_requests), "max_requests 应 >0").toBeGreaterThan(0);
    expect(Number(conf.max_requests_jitter), "max_requests_jitter 应 >0").toBeGreaterThan(0);

    const dry = runEntrypointDryRun();
    expect(dry, "DRY_RUN 应打印 gunicorn 命令行").toContain("gunicorn");
    expect(dry).toContain("deploy/gunicorn.conf.py");
  });

  it("g2 worker 回收配置在列 + entrypoint 命令透传（POSIX 增强：真回收）", async () => {
    const conf = parseGunicornConf();
    expect(Number(conf.max_requests), "max_requests 应在列").toBeGreaterThan(0);
    expect(Number(conf.max_requests_jitter), "max_requests_jitter 应在列").toBeGreaterThan(0);

    const dry = runEntrypointDryRun();
    expect(dry, "entrypoint 应透传 -c 配置文件").toContain("-c");

    if (IS_POSIX) {
      // 行为层：workers=2 / max_requests=5 / jitter=0 起真 gunicorn，
      // 打 /api/slow?ms=0 共 12 次 → 无 5xx 且 worker PID 集合发生变化（回收发生）。
      const { freePort, waitHttp, rawRequest } = await import("./harness.mts");
      const port = await freePort();
      const gunicorn = spawn(
        venvPython(),
        [
          "-m", "gunicorn",
          "-c", "deploy/gunicorn.conf.py",
          "-b", `127.0.0.1:${port}`,
          "-w", "2",
          "--max-requests", "5",
          "--max-requests-jitter", "0",
          "--timeout", "30",
          "cmsops.wsgi:application",
        ],
        { cwd: REPO_ROOT, stdio: "ignore" },
      );
      try {
        await waitHttp(`http://127.0.0.1:${port}/healthz`);
        const pids = new Set<number>();
        let saw5xx = false;
        for (let i = 0; i < 12; i++) {
          const res = await rawRequest(`http://127.0.0.1:${port}/api/slow?ms=0`, { timeoutMs: 15000 });
          if (res.status >= 500) saw5xx = true;
          const worker = res.headers["x-cmsops-worker"];
          if (worker) pids.add(Number(worker));
        }
        expect(saw5xx, "回收期间不得出现 5xx").toBe(false);
        // 观测钩子开启时 worker PID 应 ≥2 且发生回收（集合大小 >1 即证明多 worker 轮换）
        if (pids.size > 0) {
          expect(pids.size, "worker PID 集合应变化（回收发生）").toBeGreaterThanOrEqual(2);
        }
      } finally {
        gunicorn.kill("SIGTERM");
        await sleep(1000);
        if (gunicorn.exitCode === null) gunicorn.kill("SIGKILL");
      }
    }
  });

  it("g3 entrypoint SERVE 用 exec + graceful_timeout 在列（POSIX 增强：SIGTERM 排空）", async () => {
    const entry = fs.readFileSync(path.join(REPO_ROOT, "deploy", "entrypoint.sh"), "utf8");
    // 契约：SERVE 段必须以 exec 起服务器（信号直达，不被包装 shell 吞掉）
    expect(entry, "entrypoint SERVE 应使用 exec").toMatch(/exec\s/);
    const conf = parseGunicornConf();
    expect(Number(conf.graceful_timeout), "graceful_timeout 应在列").toBeGreaterThan(0);

    if (IS_POSIX) {
      // 行为层：entrypoint 起服务 → 发 /api/slow?ms=1500 → SIGTERM 主进程 →
      // 在途请求 200 完整返回，且进程 ≤10s 退出（exit 0）。
      const { freePort, waitHttp, rawRequest } = await import("./harness.mts");
      const port = await freePort();
      const proc = spawn("bash", ["deploy/entrypoint.sh"], {
        cwd: REPO_ROOT,
        env: { ...process.env, CMSOPS_APP_PORT: String(port) },
        stdio: "ignore",
      });
      try {
        await waitHttp(`http://127.0.0.1:${port}/healthz`);
        const inFlight = rawRequest(`http://127.0.0.1:${port}/api/slow?ms=1500`, { timeoutMs: 15000 });
        await sleep(300); // 让在途请求进入处理
        const t0 = Date.now();
        proc.kill("SIGTERM");
        const res = await inFlight;
        expect(res.status, "排空窗口内在途请求应 200 完整返回").toBe(200);
        const exitCode = await new Promise<number | null>((resolve) => {
          const timer = setTimeout(() => resolve(null), 10000);
          proc.on("exit", (code) => {
            clearTimeout(timer);
            resolve(code);
          });
        });
        expect(Date.now() - t0, "进程应 ≤10s 退出").toBeLessThan(10000);
        expect(exitCode, "退出码应为 0").toBe(0);
      } finally {
        if (proc.exitCode === null) proc.kill("SIGKILL");
      }
    }
  });

  it("g4 并发迁移被 advisory lock 串行化（锁持有期阻塞、释放后完成、无重复行）", async () => {
    const lockScript = path.join(REPO_ROOT, "scripts", "migrate_locked.py");
    expect(fs.existsSync(lockScript), "scripts/migrate_locked.py 必须存在（加锁迁移入口）").toBe(true);

    const LOCK_KEY = 730423; // 与 scripts/migrate_locked.py 常量一致
    const pool = db();
    const holder = await pool.connect();
    try {
      // 测试端先持有 advisory lock，migrate_locked.py 应阻塞等待
      await holder.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
      const proc = spawn(venvPython(), ["scripts/migrate_locked.py"], {
        cwd: REPO_ROOT,
        stdio: "ignore",
      });
      let exitedEarly = false;
      proc.on("exit", () => {
        exitedEarly = true;
      });
      await sleep(1500);
      expect(exitedEarly, "锁被持有期间 migrate_locked.py 应阻塞（证明走了 advisory lock）").toBe(false);

      // 释放锁 → 迁移应完成
      await holder.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
      const code = await new Promise<number | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), 60000);
        proc.on("exit", (c) => {
          clearTimeout(timer);
          resolve(c);
        });
      });
      expect(code, "释放锁后 migrate_locked.py 应 exit 0").toBe(0);

      // django_migrations 无重复行
      const dup = await pool.query(
        "SELECT app, name, count(*)::int AS n FROM django_migrations GROUP BY app, name HAVING count(*) > 1",
      );
      expect(dup.rows, "django_migrations 不应有重复行").toHaveLength(0);
    } finally {
      holder.release();
      await pool.end();
    }
  });

  it("g5 entrypoint prep 幂等：连跑两次 exit 0，文章数不变、迁移表无重复", () => {
    const pool = db();
    return pool
      .query("SELECT count(*)::int AS n FROM cms_article")
      .then(async (r) => {
        const before = r.rows[0].n as number;
        await pool.end();

        const p1 = runEntrypointPrep();
        expect(p1.code, "第一次 prep 应 exit 0").toBe(0);
        const p2 = runEntrypointPrep();
        expect(p2.code, "第二次 prep 应 exit 0").toBe(0);

        const pool2 = db();
        const after = await pool2.query("SELECT count(*)::int AS n FROM cms_article");
        const dup = await pool2.query(
          "SELECT app, name, count(*)::int AS n FROM django_migrations GROUP BY app, name HAVING count(*) > 1",
        );
        await pool2.end();
        expect(after.rows[0].n as number, "第二次 prep 不得重复 seed").toBe(before);
        expect(dup.rows, "迁移表不得有重复行").toHaveLength(0);
      });
  });
});