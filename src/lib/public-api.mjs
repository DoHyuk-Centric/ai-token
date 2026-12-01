// 공개용 API(v1) 응답을 만든다. 가져다 쓰는 쪽이 다시 가공하지 않아도 되도록
// 모든 응답이 같은 머리말(기간·집계 시각·단위)과 같은 토큰 구조, 비중, 읽기 쉬운 문자열을 담는다.
// 작업 폴더 경로 같은 개인 정보는 넣지 않는다.

import { getMeta } from "./db.mjs";
import { formatKorean } from "./format.mjs";
import { listDates, localToday, parseDate, parseRange } from "./range.mjs";
import { describeDay, listDays, listModels, listProjects, summarize } from "./stats.mjs";

export const API_VERSION = "1";

const BUILDERS = {
  summary: buildSummary,
  daily: buildDaily,
  monthly: buildMonthly,
  models: buildModels,
  projects: buildProjects,
  day: buildDay,
};

// 프로젝트 이름을 공개하고 싶지 않을 때 쓰는 이름. 숨긴 프로젝트는 이 한 줄로 합친다.
const HIDDEN_PROJECT_NAME = "기타 프로젝트";

// ==================== 진입: 요청 이름과 조건으로 응답 만들기 ====================

// options.hiddenProjects: 공개하지 않을 프로젝트 이름 목록(정적 사이트 설정에서 넘김)
export function buildPublicResponse(db, name, params, options = {}) {
  if (name === "") return describePublicApi();
  const build = BUILDERS[name];
  if (!build) throw Object.assign(new Error(`없는 API입니다: ${name}`), { status: 404, code: "not_found" });

  const range = name === "day" ? dayRange(params) : resolveRange(db, parseRange(params));
  return { ...envelope(db, range), ...build(db, range, params, options) };
}

// 하루 응답은 date 하나만 받는다. 생략하면 오늘.
function dayRange(params) {
  const date = parseDate(params.get("date") || localToday());
  return { from: date, to: date };
}

// 기간을 생략하면 기록이 시작된 날부터 오늘까지로 채워, 응답에 항상 실제 기간이 보이게 한다.
function resolveRange(db, range) {
  const today = localToday();
  const first = summarize(db).firstDate ?? today;
  const from = range.from ?? first;
  const to = range.to ?? (today > from ? today : from);
  return { from, to };
}

function envelope(db, range) {
  return {
    apiVersion: API_VERSION,
    range: { ...range, days: listDates(range.from, range.to).length },
    updatedAt: getMeta(db, "updatedAt"),
    unit: "tokens",
  };
}

// ==================== 응답 본문: 요약·일별·월별·모델별·프로젝트별 ====================

function buildSummary(db, range) {
  const stats = summarize(db, range);
  const tokens = toTokens(stats.totals);
  return {
    activeDays: stats.activeDays,
    tokens,
    display: toDisplay(tokens),
    providers: toShareItems(stats.providers, tokens.total, "provider"),
  };
}

// 사용하지 않은 날도 0으로 채워 준다(?fill=false면 기록 있는 날만).
function buildDaily(db, range, params) {
  const byDate = new Map(listDays(db, range).map((day) => [day.date, day]));
  const dates = params.get("fill") === "false" ? [...byDate.keys()] : listDates(range.from, range.to);
  const items = dates.map((date) => {
    const day = byDate.get(date);
    const tokens = toTokens(day ? fromDayRecord(day) : {});
    return { date, tokens, providers: day?.byProvider ?? {}, display: toDisplay(tokens) };
  });
  return withTotals(items);
}

function buildMonthly(db, range) {
  const items = summarize(db, range).months.map((month) => {
    const tokens = toTokens(month);
    return { month: month.month, activeDays: month.activeDays, tokens, providers: month.providers, display: toDisplay(tokens) };
  });
  return withTotals(items);
}

function buildModels(db, range) {
  const items = listModels(db, range).map((model) => ({
    model: model.model,
    provider: model.provider,
    activeDays: model.activeDays,
    tokens: toTokens(model),
  }));
  return withShares(items);
}

function buildProjects(db, range, params, options) {
  const items = listProjects(db, range).map((project) => ({
    name: project.name,
    sessions: project.sessions,
    tokens: toTokens(project.tokens),
    providers: project.byProvider,
  }));
  return withShares(foldHiddenProjects(items, options.hiddenProjects));
}

// 하루 응답: 토큰 종류·모델·프로젝트별. 세션 제목은 업무 내용이 드러날 수 있어 넣지 않는다.
function buildDay(db, range, params, options) {
  const day = describeDay(db, range.from);
  const tokens = toTokens(day.tokens);
  const models = withShares(
    day.models.map((model) => ({ model: model.model, provider: model.provider, tokens: toTokens(model) })),
  );
  const projects = withShares(foldHiddenProjects(groupSessionsByProject(day), options.hiddenProjects));
  return { tokens, display: toDisplay(tokens), models: models.items, projects: projects.items };
}

// ==================== 프로젝트 정리: 하루 세션 묶기, 숨길 이름 합치기 ====================

function groupSessionsByProject(day) {
  const projects = new Map();
  for (const session of day.sessions) addToProject(projects, session.project, session, 1);
  if (day.unassigned > 0) addToProject(projects, "미분류", { tokens: {}, byProvider: {} }, 0, day.unassigned);
  return [...projects.values()]
    .map((project) => ({ ...project, tokens: toTokens(project.tokens) }))
    .sort((a, b) => b.tokens.total - a.tokens.total);
}

// 세션 정보가 없는 양(unassigned)은 토큰 종류를 알 수 없다. 합계를 맞추려고 캐시 읽기 칸에 넣는다
// (전체의 98% 안팎이 캐시 읽기라 실제와 가장 가깝다).
function addToProject(projects, name, session, sessionCount, extraTotal = 0) {
  if (!projects.has(name)) {
    projects.set(name, { name, sessions: 0, tokens: { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 }, providers: {} });
  }
  const project = projects.get(name);
  project.sessions += sessionCount;
  for (const field of ["input", "output", "cacheCreation", "cacheRead"]) project.tokens[field] += session.tokens[field] ?? 0;
  project.tokens.cacheRead += extraTotal;
  for (const [provider, total] of Object.entries(session.byProvider)) {
    project.providers[provider] = (project.providers[provider] ?? 0) + total;
  }
}

// 공개하지 않기로 한 프로젝트는 "기타 프로젝트" 한 줄로 합친다. 합계는 그대로 유지된다.
function foldHiddenProjects(items, hiddenNames = []) {
  if (!hiddenNames.length) return items;
  const hidden = new Set(hiddenNames.map((name) => name.toLowerCase()));
  const kept = items.filter((item) => !hidden.has(item.name.toLowerCase()));
  const folded = items.filter((item) => hidden.has(item.name.toLowerCase()));
  if (!folded.length) return items;
  return [...kept, mergeProjects(folded)].sort((a, b) => b.tokens.total - a.tokens.total);
}

function mergeProjects(projects) {
  const sum = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
  const providers = {};
  let sessions = 0;
  for (const project of projects) {
    sum.input += project.tokens.input;
    sum.output += project.tokens.output;
    sum.cacheCreation += project.tokens.cacheWrite;
    sum.cacheRead += project.tokens.cacheRead;
    sessions += project.sessions;
    for (const [provider, total] of Object.entries(project.providers)) providers[provider] = (providers[provider] ?? 0) + total;
  }
  return { name: HIDDEN_PROJECT_NAME, sessions, tokens: toTokens(sum), providers };
}

// ==================== 모양 맞추기: 토큰 구조·비중·표시 문자열 ====================

// fresh = 캐시 읽기를 뺀 양(입력 + 출력 + 캐시 쓰기). 실제로 새로 주고받은 양에 가깝다.
function toTokens({ input = 0, output = 0, cacheCreation = 0, cacheRead = 0 }) {
  return {
    total: input + output + cacheCreation + cacheRead,
    fresh: input + output + cacheCreation,
    input,
    output,
    cacheWrite: cacheCreation,
    cacheRead,
  };
}

function fromDayRecord(day) {
  return {
    input: day.inputTokens,
    output: day.outputTokens,
    cacheCreation: day.cacheCreationTokens,
    cacheRead: day.cacheReadTokens,
  };
}

function withTotals(items) {
  const totals = sumTokens(items);
  return { totals, display: toDisplay(totals), items };
}

function withShares(items) {
  const totals = sumTokens(items);
  return {
    totals,
    display: toDisplay(totals),
    items: items.map((item) => {
      const share = ratio(item.tokens.total, totals.total);
      return { ...item, share, display: toDisplay(item.tokens, share) };
    }),
  };
}

function toShareItems(totalsByName, whole, nameField) {
  return Object.entries(totalsByName)
    .sort((a, b) => b[1] - a[1])
    .map(([name, total]) => {
      const share = ratio(total, whole);
      return { [nameField]: name, total, share, display: { total: formatKorean(total), share: formatShare(share) } };
    });
}

function sumTokens(items) {
  const sum = { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
  for (const { tokens } of items) {
    sum.input += tokens.input;
    sum.output += tokens.output;
    sum.cacheCreation += tokens.cacheWrite;
    sum.cacheRead += tokens.cacheRead;
  }
  return toTokens(sum);
}

function toDisplay(tokens, share) {
  const display = { total: formatKorean(tokens.total), fresh: formatKorean(tokens.fresh) };
  if (share !== undefined) display.share = formatShare(share);
  return display;
}

function ratio(part, whole) {
  return whole ? Math.round((part / whole) * 10000) / 10000 : 0;
}

function formatShare(share) {
  if (share > 0 && share < 0.01) return "<1%";
  if (share > 0.99 && share < 1) return ">99%";
  return `${Math.round(share * 100)}%`;
}

// ==================== 안내: API 사용법 응답 ====================

function describePublicApi() {
  return {
    apiVersion: API_VERSION,
    endpoints: {
      "/api/v1/summary": "기간 합계와 제공사별 비중",
      "/api/v1/daily": "일별 (사용하지 않은 날은 0으로 채움, ?fill=false로 끄기)",
      "/api/v1/monthly": "월별",
      "/api/v1/models": "모델별 (많이 쓴 순, 비중 포함)",
      "/api/v1/projects": "프로젝트별 (많이 쓴 순, 비중 포함, 경로 제외)",
      "/api/v1/day?date=YYYY-MM-DD": "하루: 토큰 종류·모델·프로젝트별 (작업 제목 제외, 생략하면 오늘)",
    },
    rangeParams: {
      "from, to": "YYYY-MM-DD. 둘 중 하나만 써도 됩니다. 예: ?from=2026-11-01&to=2026-11-30",
      period: "오늘까지 최근 N일. 예: ?period=7d, ?period=30d, ?period=all",
      month: "한 달. 예: ?month=2026-11",
      default: "생략하면 기록이 시작된 날부터 오늘까지",
      rule: "세 방식 중 하나만 쓸 수 있습니다.",
    },
    tokenFields: {
      total: "입력 + 출력 + 캐시 쓰기 + 캐시 읽기",
      fresh: "캐시 읽기를 뺀 양 (입력 + 출력 + 캐시 쓰기)",
      input: "입력",
      output: "AI가 생성한 출력",
      cacheWrite: "캐시에 새로 저장한 입력",
      cacheRead: "이어지는 대화에서 앞 내용을 캐시로 다시 읽은 양",
    },
    notes: [
      "projects는 세션의 마지막 활동 날짜로 기간에 포함합니다.",
      "share는 0~1 사이 비율이며, 같은 응답 안의 합계 기준입니다.",
    ],
  };
}
