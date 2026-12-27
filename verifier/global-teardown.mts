/**
 * 判分收尾：回收 global-setup 拉起的主应用与反代进程。
 *
 * 基线 entrypoint 用「runserver 后台 + wait」形态（bash 是 runserver 的父进程），
 * 故按进程组回收（POSIX detached / Windows taskkill /tree）避免孤儿残留。
 */

export default async function globalTeardown(): Promise<void> {
  const procs = (globalThis as Record<string, unknown>).__cmsopsProcs as
    | { app?: ReturnType<typeof import("node:child_process").spawn>; proxy?: ReturnType<typeof import("node:child_process").spawn> }
    | undefined;
  if (!procs) return;

  const killTree = (child?: ReturnType<typeof import("node:child_process").spawn>) => {
    if (!child || child.exitCode !== null || child.killed) return;
    if (process.platform === "win32" && child.pid) {
      try {
        // Windows：连子进程树一起收（runserver/waitress 可能有子进程）
        const { execFileSync } = require("node:child_process");
        execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        return;
      } catch {
        // 落到常规 kill
      }
    }
    try {
      child.kill("SIGTERM");
    } catch {
      /* 已退出 */
    }
  };

  killTree(procs.app);
  killTree(procs.proxy);

  // 给进程一点退出时间，再强制
  await new Promise((r) => setTimeout(r, 1500));
  killTree(procs.app);
  killTree(procs.proxy);
  console.log("[global-teardown] app + proxy stopped");
}