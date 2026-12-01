// 만들어 둔 정적 사이트(site-dist/)를 내 PC에서 미리 본다. GitHub Pages와 같은 방식으로 파일만 내보낸다.
//
//   npm run preview:site   → http://localhost:4310

import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { ROOT } from "./lib/db.mjs";

const OUT_DIR = join(ROOT, "site-dist");
const PORT = Number(process.env.PORT ?? 4310);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
};

startPreview();

// ==================== 준비: 사이트 폴더 확인하고 서버 열기 ====================

function startPreview() {
  if (!existsSync(OUT_DIR)) {
    console.error("site-dist 폴더가 없습니다. 먼저 npm run build:site 를 실행하세요.");
    process.exit(1);
  }
  createServer(serveFile).listen(PORT, "127.0.0.1", () => console.log(`미리 보기: http://localhost:${PORT}`));
}

// ==================== 응답: 요청 경로의 파일 보내기 ====================

function serveFile(req, res) {
  const file = resolveFile(decodeURIComponent(new URL(req.url, "http://localhost").pathname));
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("없는 파일입니다.");
    return;
  }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
  res.end(readFileSync(file));
}

// site-dist 밖의 파일은 열지 않는다(../ 경로 차단). 폴더 주소는 index.html로 연다.
function resolveFile(pathname) {
  const path = normalize(join(OUT_DIR, pathname));
  if (path !== OUT_DIR && !path.startsWith(OUT_DIR + sep)) return null;
  if (!existsSync(path)) return null;
  if (statSync(path).isDirectory()) return existsSync(join(path, "index.html")) ? join(path, "index.html") : null;
  return path;
}
