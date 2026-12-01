// 로컬 전용 대시보드 + API 서버
// 내 PC(127.0.0.1)에서만 열리며, data/usage.db를 읽어 대시보드와 JSON API로 보여준다.
//
//   npm run serve                  → http://localhost:4300
//   npm run serve -- --port 5000   → 포트 바꾸기
//   npm run serve -- --cors        → 다른 사이트(포트폴리오 등)에서 GET API를 읽도록 허용

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { openDatabase, ROOT } from "./lib/db.mjs";
import { buildPublicResponse } from "./lib/public-api.mjs";
import { renderBadgeSvg } from "./lib/render.mjs";
import { localToday, parseDate, parseDateRange } from "./lib/range.mjs";
import { describeDay, listDayDates, listDays, listModels, listProjects, summarize } from "./lib/stats.mjs";
import { syncUsage } from "./lib/sync.mjs";

const HOST = "127.0.0.1";

// 브라우저에 내보내는 파일은 이 목록에 있는 것만 연다(경로 조작 방지).
const STATIC_FILES = {
  "/": { path: "src/web/index.html", type: "text/html; charset=utf-8" },
  "/app.js": { path: "src/web/app.js", type: "text/javascript; charset=utf-8" },
  "/lib/format.mjs": { path: "src/lib/format.mjs", type: "text/javascript; charset=utf-8" },
};

const options = parseOptions(process.argv.slice(2));
const db = openDatabase();
let collecting = false;

startServer();

// ==================== 준비: 실행 옵션 읽고 서버 열기 ====================

function parseOptions(args) {
  const portIndex = args.indexOf("--port");
  const port = portIndex >= 0 ? Number(args[portIndex + 1]) : Number(process.env.PORT ?? 4300);
  return { port, cors: args.includes("--cors") };
}

function startServer() {
  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error) => sendError(res, error.status ?? 500, error.message));
  });
  server.listen(options.port, HOST, () => {
    console.log(`대시보드: http://localhost:${options.port}`);
    console.log(`API 목록: http://localhost:${options.port}/api`);
    if (options.cors) console.log("CORS 허용: 다른 사이트에서도 GET API를 읽을 수 있습니다.");
  });
}

// ==================== 요청 처리: 주소에 맞는 응답 고르기 ====================

async function handleRequest(req, res) {
  if (!isLocalHost(req)) return sendError(res, 403, "localhost로만 접속할 수 있습니다.");

  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "OPTIONS") return sendPreflight(res);
  if (req.method === "POST" && url.pathname === "/api/collect") return handleCollect(req, res);
  if (req.method !== "GET") return sendError(res, 405, "지원하지 않는 요청 방식입니다.");

  if (url.pathname === "/api/v1" || url.pathname.startsWith("/api/v1/")) return handlePublicApi(url, res);
  if (url.pathname.startsWith("/api")) return handleApi(url, res);
  if (STATIC_FILES[url.pathname]) return sendStaticFile(res, STATIC_FILES[url.pathname]);
  return sendError(res, 404, "없는 주소입니다.");
}

// 다른 도메인 이름으로 우회해 들어오는 요청(DNS 리바인딩)을 막는다.
function isLocalHost(req) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  return ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

function handleApi(url, res) {
  const params = url.searchParams;
  switch (url.pathname) {
    case "/api":
      return sendJson(res, describeApi());
    case "/api/summary":
      return sendJson(res, pickSummary(summarize(db)));
    case "/api/months":
      return sendJson(res, summarize(db).months);
    case "/api/days":
      return sendJson(res, listDays(db, readRange(params)));
    case "/api/models":
      return sendJson(res, listModels(db, readRange(params)));
    case "/api/projects":
      return sendJson(res, listProjects(db, readRange(params)));
    case "/api/day":
      return sendJson(res, describeDay(db, readDate(params)));
    case "/api/day-dates":
      return sendJson(res, listDayDates(db));
    case "/api/badge.svg":
      return sendBadge(res, params);
    default:
      return sendError(res, 404, "없는 API입니다. /api 에서 목록을 확인하세요.");
  }
}

// ==================== 공개 API(v1): 다른 사용자가 바로 쓰는 응답 보내기 ====================

// 오류도 { error: { code, message } } 한 가지 모양으로 돌려준다.
function handlePublicApi(url, res) {
  const name = url.pathname.replace(/^\/api\/v1\/?/, "");
  try {
    sendJson(res, buildPublicResponse(db, name, url.searchParams));
  } catch (error) {
    const status = error.status ?? 500;
    const body = { error: { code: error.code ?? "server_error", message: error.message } };
    send(res, status, JSON.stringify(body), { "Content-Type": "application/json; charset=utf-8" });
  }
}

// ==================== 내부 API: 대시보드용 요약·기간 조건·배지 만들기 ====================

function describeApi() {
  return {
    publicApi: "다른 서비스에서 쓸 때는 /api/v1 을 사용하세요. 형식이 고정되어 있습니다.",
    endpoints: {
      "GET /api/summary": "누적 합계, 기간, 제공사별 합계",
      "GET /api/months": "월별 합계 (제공사별 포함)",
      "GET /api/days?from=YYYY-MM-DD&to=YYYY-MM-DD": "일별 기록",
      "GET /api/models?from=&to=": "모델별 합계 (입력·출력·캐시 구분)",
      "GET /api/projects?from=&to=": "프로젝트(작업 폴더)별 합계",
      "GET /api/day?date=YYYY-MM-DD": "하루 상세: 토큰 종류·모델·작업(세션)별 (생략하면 오늘)",
      "GET /api/day-dates": "사용 기록이 있는 날짜 목록",
      "GET /api/badge.svg?label=AI 토큰": "README에 붙이는 누적 토큰 배지",
      "POST /api/collect": "ccusage로 지금 수집 (같은 출처에서만)",
    },
    note: "from, to는 생략할 수 있습니다. 프로젝트별은 세션의 마지막 활동 날짜로 기간을 나눕니다.",
  };
}

function pickSummary(stats) {
  const { months, ...summary } = stats;
  return summary;
}

// 공개 API와 같은 검사(실제 있는 날짜, from ≤ to)를 쓴다. 오류는 400.
function readRange(params) {
  return parseDateRange(params.get("from"), params.get("to"));
}

// 하루 상세는 날짜 하나만 받는다. 생략하면 오늘.
function readDate(params) {
  return parseDate(params.get("date") || localToday());
}

function sendBadge(res, params) {
  const label = (params.get("label") ?? "AI 토큰").slice(0, 20);
  const svg = renderBadgeSvg(summarize(db), label);
  send(res, 200, svg, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-cache" });
}

// ==================== 수집 요청: 대시보드 버튼으로 ccusage 실행하기 ====================

async function handleCollect(req, res) {
  if (!isSameOrigin(req)) return sendError(res, 403, "다른 사이트에서는 수집을 실행할 수 없습니다.");
  if (collecting) return sendError(res, 409, "이미 수집 중입니다.");

  collecting = true;
  try {
    sendJson(res, await syncUsage(db));
  } finally {
    collecting = false;
  }
}

// 브라우저는 POST에 Origin을 붙이므로, 이 서버 자신의 주소에서 온 요청만 받는다.
function isSameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || origin === `http://${req.headers.host}`;
}

// ==================== 응답 보내기: JSON·파일·오류 쓰기 ====================

function sendJson(res, data) {
  send(res, 200, JSON.stringify(data, null, 2), { "Content-Type": "application/json; charset=utf-8" });
}

function sendStaticFile(res, file) {
  send(res, 200, readFileSync(join(ROOT, file.path)), { "Content-Type": file.type, "Cache-Control": "no-cache" });
}

function sendPreflight(res) {
  send(res, 204, "", { "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": "Content-Type" });
}

function sendError(res, status, message) {
  send(res, status, JSON.stringify({ error: message }), { "Content-Type": "application/json; charset=utf-8" });
}

function send(res, status, body, headers) {
  if (options.cors) headers["Access-Control-Allow-Origin"] = "*";
  res.writeHead(status, { "X-Content-Type-Options": "nosniff", ...headers });
  res.end(body);
}
