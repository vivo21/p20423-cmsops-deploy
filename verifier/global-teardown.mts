/**
 * 判分收尾：回收 global-setup 拉起的主应用与反代进程。
 *
 * 两级回收：
 * 1) 按记录的进程句柄杀进程树（Windows taskkill /T /F；POSIX SIGTERM）；
 * 2) 端口兜底清扫（cleanPort）——Git Bash 的 exec 对原生 exe 呈「派生子进程
 *    后 bash 退出」语义，服务器进程树会被 reparent、句柄失效，只有按端口
 *    反查 LISTENING pid 才能收净。8173/8174 为本轮判分专属端口
 *    （global-setup 已断言起始空闲），清扫不会误伤无关进程。
 *
 * 不设 exitCode/killed 跳过守卫：taskkill 对已退出进程只是报错，捕获即可；
 * 守卫反而会让 reparent 的孤儿树整组漏网（本机曾累积 4 个 8173 残留）。
 */
import { execFileSync } from "node:child_process";

console.log("[global-teardown] module loaded");

const APP_PORT = Number(process.env.CMSOPS_APP_PORT || 8173);
const PROXY_PORT = Number(process.env.CMSOPS_PROXY_PORT || 8174);

type Child = ReturnType<typeof import("node:child_process").spawn>;

function killTree(child: Child | undefined): void {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    try {
      // Windows：连子进程树一起收（exec 派生的服务器进程可能有子级）
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      /* 进程已退出：正常 */
    }
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    /* 已退出 */
  }
}

export default async function globalTeardown(): Promise<void> {
  const procs = (globalThis as Record<string, unknown>).__cmsopsProcs as
    | { app?: Child; proxy?: Child }
    | undefined;

  killTree(procs?.app);
  killTree(procs?.proxy);

  // 给进程一点退出时间，再做端口兜底清扫（reparent 的孤儿只有按端口收得到）
  await new Promise((r) => setTimeout(r, 1500));
  const { cleanPort } = await import("./harness.mjs");
  const killedApp = cleanPort(APP_PORT);
  const killedProxy = cleanPort(PROXY_PORT);
  console.log(
    `[global-teardown] app + proxy stopped (pid-tree + port sweep; swept ${[...killedApp, ...killedProxy].join(",") || "none"})`,
  );
}