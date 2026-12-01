// DB에 쌓인 사용량을 기간·월·모델·프로젝트별로 요약한다. 보고서, 로컬 서버, API가 함께 쓴다.

import { getMeta } from "./db.mjs";
import { describeProject, disambiguateNames } from "./projects.mjs";
import { guessProvider } from "./providers.mjs";

const TOKEN_SUMS = `
  sum(input) AS input, sum(output) AS output,
  sum(cache_creation) AS cacheCreation, sum(cache_read) AS cacheRead`;

// ==================== 일별: 날짜 × 모델 행을 하루 기록으로 묶기 ====================

export function listDays(db, range = {}) {
  const rows = db
    .prepare(`SELECT date, model, input, output, cache_creation AS cacheCreation, cache_read AS cacheRead
              FROM daily_usage WHERE ${rangeWhere("date")} ORDER BY date`)
    .all(rangeParams(range));
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.date)) days.set(row.date, emptyDay(row.date));
    addRowToDay(days.get(row.date), row);
  }
  return [...days.values()];
}

function emptyDay(date) {
  return { date, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens: 0, byProvider: {} };
}

function addRowToDay(day, row) {
  const total = row.input + row.output + row.cacheCreation + row.cacheRead;
  const provider = guessProvider(row.model);
  day.inputTokens += row.input;
  day.outputTokens += row.output;
  day.cacheCreationTokens += row.cacheCreation;
  day.cacheReadTokens += row.cacheRead;
  day.totalTokens += total;
  day.byProvider[provider] = (day.byProvider[provider] ?? 0) + total;
}

// ==================== 요약: 기간 전체 합계와 월·제공사별 합계 내기 ====================

export function summarize(db, range = {}) {
  const days = listDays(db, range);
  return {
    updatedAt: getMeta(db, "updatedAt"),
    firstDate: days[0]?.date ?? null,
    lastDate: days.at(-1)?.date ?? null,
    activeDays: days.length,
    totals: sumTokens(days),
    months: groupByMonth(days),
    providers: sumProviders(days),
  };
}

function sumTokens(days) {
  const totals = { total: 0, input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
  for (const day of days) {
    totals.total += day.totalTokens;
    totals.input += day.inputTokens;
    totals.output += day.outputTokens;
    totals.cacheCreation += day.cacheCreationTokens;
    totals.cacheRead += day.cacheReadTokens;
  }
  return totals;
}

function groupByMonth(days) {
  const months = new Map();
  for (const day of days) {
    const month = day.date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(day);
  }
  return [...months].map(([month, list]) => ({
    month,
    activeDays: list.length,
    ...sumTokens(list),
    providers: sumProviders(list),
  }));
}

function sumProviders(days) {
  const result = {};
  for (const day of days) {
    for (const [provider, tokens] of Object.entries(day.byProvider)) {
      result[provider] = (result[provider] ?? 0) + tokens;
    }
  }
  return result;
}

// ==================== 모델별: 기간 안의 모델별 토큰 합계 내기 ====================

export function listModels(db, range = {}) {
  return db
    .prepare(`SELECT model, count(*) AS activeDays, ${TOKEN_SUMS}
              FROM daily_usage WHERE ${rangeWhere("date")} GROUP BY model`)
    .all(rangeParams(range))
    .map((row) => ({ ...row, provider: guessProvider(row.model), total: rowTotal(row) }))
    .sort((a, b) => b.total - a.total);
}

// ==================== 프로젝트별: 세션을 작업 폴더로 묶어 합계 내기 ====================

// 세션은 마지막 활동 날짜로 기간에 포함한다. 일별 합계와의 차이는 "미분류"로 보여준다.
export function listProjects(db, range = {}) {
  const projects = new Map();
  addTokensByProject(projects, db, range);
  addSessionCounts(projects, db, range);
  addUnclassified(projects, db, range);
  const list = [...projects.values()].filter((p) => p.total > 0).sort((a, b) => b.total - a.total);
  return disambiguateNames(list);
}

function addTokensByProject(projects, db, range) {
  const rows = db
    .prepare(`SELECT project, model, ${TOKEN_SUMS}
              FROM session_usage WHERE ${rangeWhere("last_date")} GROUP BY project, model`)
    .all(rangeParams(range));
  for (const row of rows) {
    const project = projectEntry(projects, row.project);
    addTokens(project, guessProvider(row.model), rowTotal(row));
    addSplit(project.tokens, row);
  }
}

// 한 세션이 여러 모델을 쓰면 모델 행이 여러 개이므로, 세션 수는 따로 센다.
function addSessionCounts(projects, db, range) {
  const rows = db
    .prepare(`SELECT project, count(DISTINCT session_id) AS sessions
              FROM session_usage WHERE ${rangeWhere("last_date")} GROUP BY project`)
    .all(rangeParams(range));
  for (const row of rows) projectEntry(projects, row.project).sessions += Number(row.sessions);
}

// 일별 합계 중 어느 세션에도 속하지 않은 양(로그가 지워진 세션 등)을 제공사별로 "미분류"에 넣는다.
// 입력·출력·캐시 값도 같은 방식으로 남는 양을 "미분류"에 넣는다.
function addUnclassified(projects, db, range) {
  const models = listModels(db, range);
  const daily = {};
  for (const model of models) daily[model.provider] = (daily[model.provider] ?? 0) + model.total;
  const classified = {};
  for (const project of projects.values()) {
    for (const [provider, tokens] of Object.entries(project.byProvider)) classified[provider] = (classified[provider] ?? 0) + tokens;
  }
  for (const [provider, tokens] of Object.entries(daily)) {
    const rest = tokens - (classified[provider] ?? 0);
    if (rest > 0) addTokens(projectEntry(projects, ""), provider, rest);
  }
  if (projects.has("")) addRestSplit(projects, models);
}

function addRestSplit(projects, models) {
  const dailySplit = emptySplit();
  for (const model of models) addSplit(dailySplit, model);
  const classifiedSplit = emptySplit();
  for (const [key, project] of projects) if (key !== "") addSplit(classifiedSplit, project.tokens);
  const target = projects.get("").tokens;
  for (const field of Object.keys(target)) target[field] += Math.max(0, dailySplit[field] - classifiedSplit[field]);
}

function projectEntry(projects, path) {
  const info = describeProject(path);
  if (!projects.has(info.key)) projects.set(info.key, { ...info, sessions: 0, total: 0, byProvider: {}, tokens: emptySplit() });
  return projects.get(info.key);
}

function emptySplit() {
  return { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
}

function addSplit(target, source) {
  for (const field of Object.keys(target)) target[field] += Number(source[field] ?? 0);
}

function addTokens(project, provider, tokens) {
  project.total += tokens;
  project.byProvider[provider] = (project.byProvider[provider] ?? 0) + tokens;
}

// ==================== 하루 상세: 그날의 토큰 종류·모델·작업(세션)별 사용량 ====================

// 그날 합계는 일별 표(daily_usage)를 기준으로 하고, 세션 표로 나눈 나머지는 "세션 정보 없음"으로 보여준다.
export function describeDay(db, date) {
  const range = { from: date, to: date };
  const models = listModels(db, range);
  const tokens = emptySplit();
  for (const model of models) addSplit(tokens, model);
  const sessions = listDaySessions(db, date);
  return {
    date,
    tokens,
    total: rowTotal(tokens),
    models,
    sessions,
    unassigned: Math.max(0, rowTotal(tokens) - sessions.reduce((sum, s) => sum + s.total, 0)),
    hasSessionDetail: sessions.length > 0,
  };
}

function listDaySessions(db, date) {
  const rows = db
    .prepare(`SELECT s.session_id AS sessionId, s.model, s.agent, s.project, s.first_at AS firstAt, s.last_at AS lastAt,
                     s.input, s.output, s.cache_creation AS cacheCreation, s.cache_read AS cacheRead, t.title
              FROM session_daily_usage s LEFT JOIN session_titles t ON t.session_id = s.session_id
              WHERE s.date = ?`)
    .all(date);
  const sessions = new Map();
  for (const row of rows) {
    if (!sessions.has(row.sessionId)) sessions.set(row.sessionId, newDaySession(row));
    addModelToDaySession(sessions.get(row.sessionId), row);
  }
  return [...sessions.values()].sort((a, b) => b.total - a.total);
}

function newDaySession(row) {
  const project = describeProject(row.project);
  return {
    sessionId: row.sessionId,
    title: row.title ?? "",
    agent: row.agent,
    project: project.name,
    firstAt: row.firstAt,
    lastAt: row.lastAt,
    tokens: emptySplit(),
    total: 0,
    byProvider: {},
    models: [],
  };
}

function addModelToDaySession(session, row) {
  const total = rowTotal(row);
  addSplit(session.tokens, row);
  addTokens(session, guessProvider(row.model), total);
  session.models.push({ model: row.model, total });
  if (row.firstAt && (!session.firstAt || row.firstAt < session.firstAt)) session.firstAt = row.firstAt;
  if (row.lastAt > session.lastAt) session.lastAt = row.lastAt;
}

// 하루 대시보드의 날짜 이동용: 사용 기록이 있는 날짜와, 그중 작업별 상세가 있는 날짜
export function listDayDates(db) {
  const dates = db.prepare("SELECT DISTINCT date FROM daily_usage ORDER BY date").all().map((row) => row.date);
  const detailed = new Set(db.prepare("SELECT DISTINCT date FROM session_daily_usage").all().map((row) => row.date));
  return dates.map((date) => ({ date, hasSessionDetail: detailed.has(date) }));
}

// ==================== 도구: 기간 조건과 합계 계산 ====================

function rangeWhere(column) {
  return `(:from IS NULL OR ${column} >= :from) AND (:to IS NULL OR ${column} <= :to)`;
}

function rangeParams({ from, to } = {}) {
  return { from: from ?? null, to: to ?? null };
}

function rowTotal(row) {
  return Number(row.input) + Number(row.output) + Number(row.cacheCreation) + Number(row.cacheRead);
}
