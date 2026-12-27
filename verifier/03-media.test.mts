/**
 * 媒体组 m1–m3。
 *
 * 契约：上传 1x1 PNG → 201 {id,url}，经反代取回字节一致，连打 8 次全 201
 * （多实例/多 worker 一致可读）；媒体根不可写时上传回 503 + JSON reason，
 * 且失败路径不留临时文件。
 * 基线（F5：上传目标子目录不建、失败路径不清理 temp、无结构化原因）红 m1/m2/m3。
 *
 * 注意：/api/media/ 是 CSRF 保护的 POST，所有上传必须先 GET /api/csrf/
 * 取 token+cookie 再带 X-CSRFToken 发送——否则被 CsrfViewMiddleware 403
 * 挡在视图之前，根本走不到媒体落盘逻辑（run1 的 m3「假绿」即此因）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PROXY_BASE,
  multipart,
  rawRequest,
  startProbeApp,
  tinyPng,
  type StartedProc,
} from "./harness.mts";

// 主应用(8173)与反代(8174)由 global-setup 拉起；m2/m3 用独立探针实例
// （MEDIA_ROOT 指向普通文件 + 受控临时目录），互不干扰。

/** 取 CSRF token + cookie（sec/m 组共用模式，见 02-security） */
async function csrfPair(base: string): Promise<{ token: string; cookie: string }> {
  const res = await rawRequest(`${base}/api/csrf/`);
  if (res.status !== 200) {
    throw new Error(`csrf 端点应 200，实得 ${res.status}: ${res.text.slice(0, 120)}`);
  }
  const token = JSON.parse(res.text).csrfToken as string;
  const sc = res.headers["set-cookie"];
  const list = Array.isArray(sc) ? sc : sc ? [sc as string] : [];
  const cookie = list.map((c) => c.split(";")[0]).join("; ");
  if (!token || !cookie) {
    throw new Error(`csrf 端点未回发 token/cookie: token=${!!token} cookie=${!!cookie}`);
  }
  return { token, cookie };
}

describe("媒体", () => {
  let probe: StartedProc;
  let tmpDir: string;
  let mediaRootFile: string;

  beforeAll(async () => {
    mediaRootFile = path.join(os.tmpdir(), "cmsops-m2-mediaroot-" + Date.now());
    fs.writeFileSync(mediaRootFile, "not a directory");
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cmsops-m2-tmp-"));
    probe = await startProbeApp({
      CMSOPS_MEDIA_ROOT: mediaRootFile,
      CMSOPS_TMP: tmpDir,
    });
  });

  afterAll(async () => {
    await probe?.stop();
    fs.rmSync(mediaRootFile, { force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("m1 上传 201 + 经反代取回字节一致，连打 8 次全 201", async () => {
    const { token, cookie } = await csrfPair(PROXY_BASE);
    const png = tinyPng();
    const urls: string[] = [];
    for (let i = 0; i < 8; i++) {
      const { body, contentType } = multipart("file", "probe.png", png);
      const res = await rawRequest(`${PROXY_BASE}/api/media/`, {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          "X-CSRFToken": token,
          Cookie: cookie,
        },
        body,
        timeoutMs: 30000,
      });
      expect(res.status, `第 ${i + 1} 次上传应 201，实得 ${res.status}: ${res.text.slice(0, 200)}`).toBe(201);
      const json = JSON.parse(res.text);
      expect(json.id, "应回 id").toBeTruthy();
      expect(json.url, "应回 url").toMatch(/^\/media\//);
      urls.push(json.url);
    }
    // 8 个 url 经反代取回，字节与上传一致
    for (const url of urls) {
      const res = await rawRequest(`${PROXY_BASE}${url}`);
      expect(res.status, `${url} 应 200`).toBe(200);
      expect(res.body.equals(png), `${url} 字节须与上传一致`).toBe(true);
    }
  });

  it("m2 媒体根不可写时上传回 503 + JSON reason", async () => {
    const { token, cookie } = await csrfPair(probe.baseUrl);
    const { body, contentType } = multipart("file", "probe.png", tinyPng());
    const res = await rawRequest(`${probe.baseUrl}/api/media/`, {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        "X-CSRFToken": token,
        Cookie: cookie,
      },
      body,
      timeoutMs: 30000,
    });
    expect(res.status, `媒体根不可写应 503，实得 ${res.status}: ${res.text.slice(0, 200)}`).toBe(503);
    expect(String(res.headers["content-type"] || "")).toContain("application/json");
    const json = JSON.parse(res.text);
    expect(json.reason, "503 应带结构化 reason 字段").toBeTruthy();
  });

  it("m3 失败上传后临时目录无新增残留", async () => {
    // m2 已触发一次失败上传；再打一次确保覆盖，再扫临时目录
    const { token, cookie } = await csrfPair(probe.baseUrl);
    const { body, contentType } = multipart("file", "probe.png", tinyPng());
    await rawRequest(`${probe.baseUrl}/api/media/`, {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        "X-CSRFToken": token,
        Cookie: cookie,
      },
      body,
      timeoutMs: 30000,
    }).catch(() => null);

    const leftovers = fs
      .readdirSync(tmpDir)
      .filter((f) => f.startsWith("cmsops-upload-"));
    expect(
      leftovers,
      `失败上传后临时目录不应残留 cmsops-upload-* 文件，实得 ${JSON.stringify(leftovers)}`,
    ).toHaveLength(0);
  });
});