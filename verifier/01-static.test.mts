/**
 * 静态资源组 s1–s4。
 *
 * 契约：collectstatic 产物（ManifestStaticFilesStorage）带哈希清单
 * static_root/staticfiles.json（Django manifest_name 缺省值，格式
 * {paths: {原名: 哈希名}, version, hash}）；经反代取哈希资源须 200 +
 * 一年 immutable 缓存头 + 字节与源一致。基线（F1：无 collectstatic、无清单）
 * 红 s1/s2/s4，绿 s3。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROXY_BASE, REPO_ROOT, rawRequest } from "./harness.mts";

// 主应用(8173)与反代(8174)由 global-setup 统一拉起并全程保活，本文件直接复用。

const STATIC_ROOT = path.join(REPO_ROOT, "static_root");
const MANIFEST_PATH = path.join(STATIC_ROOT, "staticfiles.json");

/** 读清单并回吐 paths 映射（原名 → 哈希名）。 */
function readManifest(): Record<string, string> {
  expect(fs.existsSync(MANIFEST_PATH), "static_root/staticfiles.json 必须存在（collectstatic 产物）").toBe(true);
  const doc = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  expect(doc.paths, "清单应含 paths 映射（原名 → 哈希名）").toBeTruthy();
  return doc.paths as Record<string, string>;
}

describe("静态资源", () => {
  it("s1 collectstatic 产出清单：staticfiles.json 存在且 ≥50 条映射，抽查 3 条落盘", async () => {
    const manifest = readManifest();
    const entries = Object.entries(manifest);
    expect(entries.length, `清单条目数 ${entries.length} 应 ≥50`).toBeGreaterThanOrEqual(50);
    // 抽查 3 条：映射目标（哈希名文件）必须真实落盘，且哈希名 ≠ 原名
    const sample = [entries[0], entries[Math.floor(entries.length / 2)], entries[entries.length - 1]];
    for (const [original, hashed] of sample) {
      expect(hashed, `${original} 的映射目标应为哈希名`).not.toBe(original);
      expect(hashed, `${original} 映射名应含哈希段`).toMatch(/\.[0-9a-f]+\.\w+$/);
      expect(
        fs.existsSync(path.join(STATIC_ROOT, hashed)),
        `清单映射的 ${hashed} 必须落盘`,
      ).toBe(true);
    }
  });

  it("s2 哈希静态经反代 200 + immutable 缓存头 + content-type 正确", async () => {
    const manifest = readManifest();
    const cssEntry = Object.entries(manifest).find(([k]) => k.endsWith(".css"));
    expect(cssEntry, "清单中应有 css 资源").toBeTruthy();
    const [original, hashed] = cssEntry!;
    const res = await rawRequest(`${PROXY_BASE}/static/${hashed}`);
    expect(res.status, `${original} → ${hashed} 应 200`).toBe(200);
    const cc = String(res.headers["cache-control"] || "");
    expect(cc).toContain("max-age=31536000");
    expect(cc).toContain("immutable");
    expect(String(res.headers["content-type"] || "")).toContain("text/css");
  });

  it("s3 缺失静态资源 404（非 200、非首页内容）", async () => {
    const res = await rawRequest(`${PROXY_BASE}/static/nope-${Date.now()}.css`);
    expect(res.status).toBe(404);
    expect(res.text).not.toContain("cmsops 内容站");
  });

  it("s4 清单完整性：抽 5 条经反代取回，sha256 与源文件一致", async () => {
    const manifest = readManifest();
    // 只抽源文件在 static_src 下的条目（admin 内置静态的源不在本仓库，无法对拍源字节）
    const srcEntries = Object.entries(manifest).filter(([original]) =>
      fs.existsSync(path.join(REPO_ROOT, "static_src", original)),
    );
    expect(srcEntries.length, "static_src 源应 ≥5 条可抽").toBeGreaterThanOrEqual(5);
    // 确定性抽样：等距取 5 条（池 ≥5 时为真子集）
    const step = Math.max(1, Math.floor(srcEntries.length / 5));
    const sample: Array<[string, string]> = [];
    for (let i = 0; i < srcEntries.length && sample.length < 5; i += step) {
      sample.push(srcEntries[i]);
    }
    expect(sample.length).toBe(5);
    for (const [original, hashed] of sample) {
      const res = await rawRequest(`${PROXY_BASE}/static/${hashed}`);
      expect(res.status, `${original} 应 200`).toBe(200);
      const sourceBytes = fs.readFileSync(path.join(REPO_ROOT, "static_src", original));
      const srcHash = createHash("sha256").update(sourceBytes).digest("hex");
      const gotHash = createHash("sha256").update(res.body).digest("hex");
      expect(gotHash, `${original} 响应字节须与源一致`).toBe(srcHash);
    }
  });
});