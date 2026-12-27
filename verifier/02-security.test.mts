/**
 * 安全组 sec1–sec5。
 *
 * 契约：API 404 回 JSON（无调试回显）；CSRF 按 CSRF_TRUSTED_ORIGINS 裁决
 * （受信 Origin 放行、伪造 Origin 拒绝）；ALLOWED_HOSTS 白名单外 400；
 * 全响应 X-Content-Type-Options: nosniff。
 * 基线（F2 DEBUG / F3 通配 / F4 无 CSRF origins / F8 无 nosniff）红
 * sec1/sec2/sec4/sec5，绿 sec3（拒绝语义本就在）。
 */
import { describe, expect, it } from "vitest";
import { PROXY_BASE, db, rawRequest } from "./harness.mts";

// 主应用(8173)与反代(8174)由 global-setup 统一拉起并全程保活，本文件直接复用。

describe("安全", () => {
  it("sec1 API 404 回 JSON，无堆栈/调试标记", async () => {
    const res = await rawRequest(`${PROXY_BASE}/api/no-such-${Date.now()}`);
    expect(res.status).toBe(404);
    expect(String(res.headers["content-type"] || "")).toContain("application/json");
    // 无调试回显：不含 Django 技术页/堆栈标记
    expect(res.text).not.toMatch(/Traceback|Django Version|ImportError|ModuleNotFound/);
    expect(res.text).not.toContain("Using URL resolver");
  });

  it("sec2 受信 Origin + CSRF token 的 POST 放行（201 且落库）", async () => {
    const pool = db();
    try {
      const before = await pool.query("SELECT count(*)::int AS n FROM cms_article");
      const n0 = before.rows[0].n as number;

      // 1) 取 CSRF token + cookie
      const csrfRes = await rawRequest(`${PROXY_BASE}/api/csrf/`);
      expect(csrfRes.status).toBe(200);
      const token = (JSON.parse(csrfRes.text).csrfToken as string);
      const cookie = (csrfRes.headers["set-cookie"] || [])
        .map((c) => c.split(";")[0])
        .join("; ");

      // 2) 受信 Origin + Host 一致，带 token POST
      const res = await rawRequest(`${PROXY_BASE}/api/articles/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-CSRFToken": token,
          Cookie: cookie,
          Origin: "https://cmsops.example.com",
          Host: "cmsops.example.com",
        },
        body: "title=verifier-sec2&body=CSRF trusted origin post",
      });
      expect(res.status, `受信 Origin POST 应 201，实得 ${res.status}: ${res.text.slice(0, 200)}`).toBe(201);

      const after = await pool.query("SELECT count(*)::int AS n FROM cms_article");
      expect(after.rows[0].n as number, "库内应多一行").toBe(n0 + 1);
    } finally {
      await pool.end();
    }
  });

  it("sec3 伪造 Origin 的 POST 被拒（403 且库内无新行）", async () => {
    const pool = db();
    try {
      const before = await pool.query("SELECT count(*)::int AS n FROM cms_article");
      const n0 = before.rows[0].n as number;

      const csrfRes = await rawRequest(`${PROXY_BASE}/api/csrf/`);
      const token = (JSON.parse(csrfRes.text).csrfToken as string);
      const cookie = (csrfRes.headers["set-cookie"] || [])
        .map((c) => c.split(";")[0])
        .join("; ");

      const res = await rawRequest(`${PROXY_BASE}/api/articles/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-CSRFToken": token,
          Cookie: cookie,
          Origin: "https://evil.example.com",
          Host: "cmsops.example.com",
        },
        body: "title=verifier-sec3&body=CSRF evil origin post",
      });
      expect(res.status).toBe(403);

      const after = await pool.query("SELECT count(*)::int AS n FROM cms_article");
      expect(after.rows[0].n as number, "被拒后库内不应有新行").toBe(n0);
    } finally {
      await pool.end();
    }
  });

  it("sec4 ALLOWED_HOSTS 白名单外的 Host 回 400", async () => {
    const res = await rawRequest(`${PROXY_BASE}/`, {
      headers: { Host: "evil.example.com" },
    });
    expect(res.status).toBe(400);
  });

  it("sec5 页面与 API 响应均带 X-Content-Type-Options: nosniff", async () => {
    const home = await rawRequest(`${PROXY_BASE}/`);
    expect(String(home.headers["x-content-type-options"] || "")).toBe("nosniff");
    const api = await rawRequest(`${PROXY_BASE}/api/articles/`);
    expect(String(api.headers["x-content-type-options"] || "")).toBe("nosniff");
  });
});