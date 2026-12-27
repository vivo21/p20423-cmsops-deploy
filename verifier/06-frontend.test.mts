/**
 * 前端组 f1–f3（jsdom 解析真实响应）。
 *
 * 契约：登录页样式表经反代可达；自定义 404 页（非调试技术页）；admin 分页
 * 查询集语义正确（与部署缺陷正交——基线亦绿，同 p19008 d5 先例）。
 * 基线（F1 静态未收集 → 样式表 404；F2 DEBUG 调试页）红 f1/f2，绿 f3。
 */
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { ADMIN_PASS, ADMIN_USER, PROXY_BASE, rawRequest } from "./harness.mts";

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const sc = res.headers["set-cookie"];
  const list = Array.isArray(sc) ? sc : sc ? [sc as string] : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

describe("前端", () => {
  it("f1 登录页 200，样式表链接经反代可达（200 text/css）", async () => {
    const page = await rawRequest(`${PROXY_BASE}/accounts/login/`);
    expect(page.status).toBe(200);

    const dom = new JSDOM(page.text);
    const link = dom.window.document.querySelector('link[rel="stylesheet"]');
    expect(link, "登录页应有 link[rel=stylesheet]").toBeTruthy();
    const href = link!.getAttribute("href")!;
    expect(href, "样式表 href 应指向 /static/").toMatch(/^\/static\//);

    const css = await rawRequest(`${PROXY_BASE}${href}`);
    expect(css.status, `样式表 ${href} 经反代应 200，实得 ${css.status}`).toBe(200);
    expect(String(css.headers["content-type"] || "")).toContain("text/css");
  });

  it("f2 自定义 404 页（含「页面不存在」与首页链接），非调试技术页", async () => {
    const res = await rawRequest(`${PROXY_BASE}/no-such-page-${Date.now()}/`);
    expect(res.status).toBe(404);

    // 非调试技术页：无 Django 版本回显 / URL resolver / 堆栈
    expect(res.text).not.toMatch(/Django Version|Using URL resolver|Traceback|ModuleNotFound/);

    const dom = new JSDOM(res.text);
    const doc = dom.window.document;
    expect(doc.querySelector('[data-testid="error-404"]'), "应有自定义 404 容器").toBeTruthy();
    expect(doc.body!.textContent || "", "应含「页面不存在」").toContain("页面不存在");
    const home = doc.querySelector('[data-testid="error-home-link"]') as HTMLAnchorElement | null;
    expect(home, "应有返回首页链接").toBeTruthy();
    expect(home!.getAttribute("href"), "首页链接应指向 /").toBe("/");
  });

  it("f3 admin 文章分页：p=2 有 p=1/p=3 链接且行数 ≤20", async () => {
    // 1) 取 CSRF token + cookie
    const csrf = await rawRequest(`${PROXY_BASE}/api/csrf/`);
    const token = JSON.parse(csrf.text).csrfToken as string;
    const csrfCookie = cookieFrom(csrf);

    // 2) 登录 admin（合成账号，TASK §4 公开）
    const login = await rawRequest(`${PROXY_BASE}/accounts/login/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-CSRFToken": token,
        Cookie: csrfCookie,
      },
      body: `username=${ADMIN_USER}&password=${encodeURIComponent(ADMIN_PASS)}`,
    });
    expect(login.status, `登录应 302，实得 ${login.status}: ${login.text.slice(0, 150)}`).toBe(302);
    const sessionCookie = cookieFrom(login);
    expect(sessionCookie, "登录后应种 sessionid").toContain("sessionid");

    // 3) 取 admin 文章列表第 2 页。
    // 关键：Django admin 的分页变量是 p（main.PAGE_VAR="p"），不是 page——
    // 传 ?page=2 会被当成未知 lookup 参数触发 IncorrectLookupParameters，
    // admin 兜底 302 到 ?e=1（ERROR_FLAG）。故必须用 ?p=2。
    const admin = await rawRequest(`${PROXY_BASE}/admin/cms/article/?p=2`, {
      headers: { Cookie: sessionCookie },
    });
    expect(admin.status, `admin 第 2 页应 200，实得 ${admin.status}`).toBe(200);

    const dom = new JSDOM(admin.text);
    const doc = dom.window.document;

    // 分页导航含第 1 页与第 3 页链接（从任意 href 的 p= 参数解析页码，稳健匹配）
    const pageNums = Array.from(doc.querySelectorAll("a[href]"))
      .map((a) => a.getAttribute("href") || "")
      .map((h) => {
        const m = h.match(/[?&]p=(\d+)/);
        return m ? Number(m[1]) : null;
      })
      .filter((n): n is number => n !== null);
    expect(pageNums, `分页应含 p=1 链接，实得页码 ${JSON.stringify(pageNums)}`).toContain(1);
    expect(pageNums, `分页应含 p=3 链接，实得页码 ${JSON.stringify(pageNums)}`).toContain(3);

    // 列表行数 ≤20（list_per_page=20）且 >0（tbody 内恰为数据行，表头在 thead）
    const rows = doc.querySelectorAll("#result_list tbody tr");
    expect(rows.length, `admin 第 2 页行数应 ≤20，实得 ${rows.length}`).toBeLessThanOrEqual(20);
    expect(rows.length, "第 2 页应有数据行").toBeGreaterThan(0);
  });
});