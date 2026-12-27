/**
 * 健康组 h1–h4。
 *
 * 契约：/healthz 探库（死端口 503 + JSON）、带版本串（cmsops/x.y.z+schema）、
 * 查静态根（缺失 503）、且 <2s 返回。
 * 基线（F7：healthz 恒回 "ok"，不探库/不带版本/不查静态）红 h1/h2/h3，绿 h4。
 * h1/h3 用探针实例（死 DB 端口 / 缺失静态根），h2/h4 用主实例。
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  APP_BASE,
  rawRequest,
  startProbeApp,
  type StartedProc,
} from "./harness.mts";

describe("健康检查", () => {
  let deadDbProbe: StartedProc;
  let badStaticProbe: StartedProc;

  beforeAll(async () => {
    // h1 探针：数据库指向死端口
    deadDbProbe = await startProbeApp({ CMSOPS_DB_PORT: "59999" });
    // h3 探针：静态根指向不存在路径
    badStaticProbe = await startProbeApp({
      CMSOPS_STATIC_ROOT: path.join(process.cwd(), "nonexistent-static-root-xyz"),
    });
  });

  afterAll(async () => {
    await deadDbProbe?.stop();
    await badStaticProbe?.stop();
  });

  it("h1 数据库死端口时 /healthz 回 503 + JSON", async () => {
    const res = await rawRequest(`${deadDbProbe.baseUrl}/healthz`, { timeoutMs: 15000 });
    expect(res.status, `死端口应 503，实得 ${res.status}: ${res.text.slice(0, 120)}`).toBe(503);
    expect(String(res.headers["content-type"] || "")).toContain("application/json");
  });

  it("h2 主实例 /healthz 200 且带版本串 cmsops/x.y.z", async () => {
    const res = await rawRequest(`${APP_BASE}/healthz`, { timeoutMs: 15000 });
    expect(res.status).toBe(200);
    expect(res.text, `应含版本串 cmsops/x.y.z，实得 ${res.text.slice(0, 120)}`).toMatch(/cmsops\/\d+\.\d+\.\d+/);
  });

  it("h3 静态根缺失时 /healthz 回 503", async () => {
    const res = await rawRequest(`${badStaticProbe.baseUrl}/healthz`, { timeoutMs: 15000 });
    expect(res.status, `静态根缺失应 503，实得 ${res.status}: ${res.text.slice(0, 120)}`).toBe(503);
  });

  it("h4 主实例 /healthz <2s 返回 200", async () => {
    const t0 = Date.now();
    const res = await rawRequest(`${APP_BASE}/healthz`, { timeoutMs: 5000 });
    const elapsed = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(elapsed, `healthz 应 <2s，实得 ${elapsed}ms`).toBeLessThan(2000);
  });
});