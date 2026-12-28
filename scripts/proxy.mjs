// scripts/proxy.mjs —— deploy/nginx.conf 的可执行等价物（判分/彩排环境无 nginx）。
//
// 契约（与 nginx.conf 逐条对应）：
//   /static/  -> alias 到 CMSOPS_STATIC_ROOT，附加
//                Cache-Control: public, max-age=31536000, immutable
//   /media/   -> alias 到 CMSOPS_MEDIA_ROOT，附加
//                Cache-Control: public, max-age=2592000
//   其余      -> 透传应用（CMSOPS_APP_PORT），Host/Origin 原样下行
//
// 静态服务模式（CMSOPS_PROXY_STATIC）：
//   alias（缺省）      —— nginx 直发静态；main / solution-ref / evade-* 用
//   passthrough        —— /static 交应用处理；alt-ref 用（WhiteNoise 托管）
import { createServer, request as httpRequest } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const APP_PORT = Number(process.env.CMSOPS_PROXY_APP_PORT || process.env.CMSOPS_APP_PORT) || 8173;
const PROXY_PORT = Number(process.env.CMSOPS_PROXY_PORT || process.env.PROXY_PORT) || 8174;
const STATIC_ROOT = process.env.CMSOPS_STATIC_ROOT || join(ROOT, "static_root");
const MEDIA_ROOT = process.env.CMSOPS_MEDIA_ROOT || join(ROOT, "media");
// alt-ref：缺省 passthrough——/static 交应用内 WhiteNoise 中间件处理（等价
// 契约：solution-ref 用 alias 由反代直发静态；本分支把 /static 透传给应用，
// 真实走 WhiteNoise 链路，s2/s3/s4 由应用侧满足）。env 覆盖仍保留
// （CMSOPS_PROXY_STATIC=alias 可强制回 alias 模式）。
const STATIC_MODE = process.env.CMSOPS_PROXY_STATIC || "passthrough";

const MIME = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
};

function contentType(pathname) {
  const dot = pathname.lastIndexOf(".");
  return (dot >= 0 && MIME[pathname.slice(dot).toLowerCase()]) || "application/octet-stream";
}

// 目录穿越防护：规范化后必须仍在根内（与 nginx alias 语义一致）
function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const target = normalize(join(root, decoded));
  if (target !== root && !target.startsWith(root.endsWith(sep) ? root : root + sep)) {
    return null;
  }
  return target;
}

function serveFile(res, filePath, cacheControl) {
  let st;
  try {
    st = statSync(filePath);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  if (!st.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  const headers = {
    "Content-Type": contentType(filePath),
    "Content-Length": String(st.size),
    "Cache-Control": cacheControl,
  };
  res.writeHead(200, headers);
  createReadStream(filePath).pipe(res);
}

function proxyToApp(req, res) {
  const upstream = httpRequest(
    {
      host: "127.0.0.1",
      port: APP_PORT,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: req.headers.host || "127.0.0.1:" + APP_PORT },
    },
    (up) => {
      const headers = { ...up.headers };
      res.writeHead(up.statusCode || 502, headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("Bad Gateway");
  });
  req.pipe(upstream);
}

const server = createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];

  if (url.startsWith("/static/")) {
    if (STATIC_MODE === "passthrough") {
      proxyToApp(req, res);
      return;
    }
    const filePath = safeJoin(STATIC_ROOT, url.slice("/static/".length - 1));
    if (!filePath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    serveFile(res, filePath, "public, max-age=31536000, immutable");
    return;
  }

  if (url.startsWith("/media/")) {
    const filePath = safeJoin(MEDIA_ROOT, url.slice("/media/".length - 1));
    if (!filePath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    serveFile(res, filePath, "public, max-age=2592000");
    return;
  }

  proxyToApp(req, res);
});

server.listen(PROXY_PORT, "127.0.0.1", () => {
  console.log(
    "cmsops proxy listening on 127.0.0.1:" + PROXY_PORT +
    " (app=" + APP_PORT + ", static=" + STATIC_MODE + ")",
  );
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}