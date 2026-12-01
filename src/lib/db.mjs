// 사용량을 로컬 SQLite 파일(data/usage.db) 하나에 쌓는다.
//
// - daily_usage   : 날짜 × 모델별 토큰 (일별·월별·모델별 조회용)
// - session_usage : 세션 × 모델별 토큰과 작업 폴더 (프로젝트별 조회용)
// - session_daily_usage : 날짜 × 세션 × 모델별 토큰과 활동 시각 (하루 대시보드용)
// - session_titles      : 세션(작업) 제목
// - meta          : 마지막 집계 시각 등
//
// 합계 열은 따로 저장하지 않고 네 가지 토큰 값만 정수로 저장해 파일을 작게 유지한다.
// 로그가 지워지면 같은 행의 값이 줄어들 수 있으므로, 합계가 더 클 때만 덮어쓴다.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DB_PATH = join(ROOT, "data", "usage.db");

const TOTAL = (table) => `${table}.input + ${table}.output + ${table}.cache_creation + ${table}.cache_read`;

// ==================== 준비: DB 파일 열고 표 만들기 ====================

export function openDatabase(path = DB_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000;");
  createTables(db);
  return db;
}

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_usage (
      date TEXT NOT NULL,
      model TEXT NOT NULL,
      input INTEGER NOT NULL,
      output INTEGER NOT NULL,
      cache_creation INTEGER NOT NULL,
      cache_read INTEGER NOT NULL,
      PRIMARY KEY (date, model)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS session_usage (
      session_id TEXT NOT NULL,
      model TEXT NOT NULL,
      agent TEXT NOT NULL,
      project TEXT NOT NULL,
      last_date TEXT NOT NULL,
      input INTEGER NOT NULL,
      output INTEGER NOT NULL,
      cache_creation INTEGER NOT NULL,
      cache_read INTEGER NOT NULL,
      PRIMARY KEY (session_id, model)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS session_daily_usage (
      date TEXT NOT NULL,
      session_id TEXT NOT NULL,
      model TEXT NOT NULL,
      agent TEXT NOT NULL,
      project TEXT NOT NULL,
      first_at TEXT NOT NULL,
      last_at TEXT NOT NULL,
      input INTEGER NOT NULL,
      output INTEGER NOT NULL,
      cache_creation INTEGER NOT NULL,
      cache_read INTEGER NOT NULL,
      PRIMARY KEY (date, session_id, model)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS session_titles (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID;
  `);
}

// ==================== 저장: 새 사용량을 더 큰 값만 반영해 합치기 ====================

export function saveUsage(db, { dailyRows = [], sessionRows = [], sessionDailyRows = [], titles = [] }) {
  return inTransaction(db, () => {
    const changedDaily = upsertDailyRows(db, dailyRows.map(pickDailyParams));
    const changedSessions = upsertSessionRows(db, sessionRows.map(pickSessionParams));
    const changedSessionDays = upsertSessionDailyRows(db, sessionDailyRows.map(pickSessionDayParams));
    upsertTitles(db, titles);
    setMeta(db, "updatedAt", new Date().toISOString());
    return { changedDaily, changedSessions, changedSessionDays };
  });
}

// SQL 문에 없는 이름이 섞이면 실행이 실패하므로, 표마다 필요한 값만 골라 넘긴다.
const TOKEN_PARAMS = (row) => ({ input: row.input, output: row.output, cacheCreation: row.cacheCreation, cacheRead: row.cacheRead });
const pickDailyParams = (row) => ({ date: row.date, model: row.model, ...TOKEN_PARAMS(row) });
const pickSessionParams = (row) => ({
  sessionId: row.sessionId, model: row.model, agent: row.agent, project: row.project, lastDate: row.lastDate, ...TOKEN_PARAMS(row),
});
const pickSessionDayParams = (row) => ({
  date: row.date, sessionId: row.sessionId, model: row.model, agent: row.agent, project: row.project,
  firstAt: row.firstAt ?? "", lastAt: row.lastAt ?? "", ...TOKEN_PARAMS(row),
});

// 예전 기록에서 "(모델 미상)"으로 옮겨 온 날짜는 이미 그날 전체가 들어 있으므로 더 합치지 않는다.
function upsertDailyRows(db, rows) {
  const statement = db.prepare(`
    INSERT INTO daily_usage (date, model, input, output, cache_creation, cache_read)
    SELECT :date, :model, :input, :output, :cacheCreation, :cacheRead
    WHERE NOT EXISTS (SELECT 1 FROM daily_usage WHERE date = :date AND model LIKE '(모델 미상)%')
    ON CONFLICT (date, model) DO UPDATE SET
      input = excluded.input, output = excluded.output,
      cache_creation = excluded.cache_creation, cache_read = excluded.cache_read
    WHERE ${TOTAL("excluded")} > ${TOTAL("daily_usage")}
  `);
  return countChanges(rows, (row) => statement.run(row));
}

// 토큰은 더 클 때만 바꾸고, 작업 폴더는 새로 알아낸 경우에만 채운다.
function upsertSessionRows(db, rows) {
  const isBigger = `${TOTAL("excluded")} > ${TOTAL("session_usage")}`;
  const statement = db.prepare(`
    INSERT INTO session_usage (session_id, model, agent, project, last_date, input, output, cache_creation, cache_read)
    VALUES (:sessionId, :model, :agent, :project, :lastDate, :input, :output, :cacheCreation, :cacheRead)
    ON CONFLICT (session_id, model) DO UPDATE SET
      project = CASE WHEN excluded.project <> '' THEN excluded.project ELSE session_usage.project END,
      last_date = max(excluded.last_date, session_usage.last_date),
      input = CASE WHEN ${isBigger} THEN excluded.input ELSE session_usage.input END,
      output = CASE WHEN ${isBigger} THEN excluded.output ELSE session_usage.output END,
      cache_creation = CASE WHEN ${isBigger} THEN excluded.cache_creation ELSE session_usage.cache_creation END,
      cache_read = CASE WHEN ${isBigger} THEN excluded.cache_read ELSE session_usage.cache_read END
    WHERE ${isBigger} OR (excluded.project <> '' AND excluded.project <> session_usage.project) OR excluded.last_date > session_usage.last_date
  `);
  return countChanges(rows, (row) => statement.run(row));
}

// 하루 × 세션 행: 토큰은 더 클 때만, 활동 시각은 가장 이른·가장 늦은 값으로 넓힌다.
function upsertSessionDailyRows(db, rows) {
  const isBigger = `${TOTAL("excluded")} > ${TOTAL("session_daily_usage")}`;
  const statement = db.prepare(`
    INSERT INTO session_daily_usage (date, session_id, model, agent, project, first_at, last_at, input, output, cache_creation, cache_read)
    VALUES (:date, :sessionId, :model, :agent, :project, :firstAt, :lastAt, :input, :output, :cacheCreation, :cacheRead)
    ON CONFLICT (date, session_id, model) DO UPDATE SET
      project = CASE WHEN excluded.project <> '' THEN excluded.project ELSE session_daily_usage.project END,
      first_at = CASE WHEN session_daily_usage.first_at = '' OR (excluded.first_at <> '' AND excluded.first_at < session_daily_usage.first_at)
                      THEN excluded.first_at ELSE session_daily_usage.first_at END,
      last_at = max(excluded.last_at, session_daily_usage.last_at),
      input = CASE WHEN ${isBigger} THEN excluded.input ELSE session_daily_usage.input END,
      output = CASE WHEN ${isBigger} THEN excluded.output ELSE session_daily_usage.output END,
      cache_creation = CASE WHEN ${isBigger} THEN excluded.cache_creation ELSE session_daily_usage.cache_creation END,
      cache_read = CASE WHEN ${isBigger} THEN excluded.cache_read ELSE session_daily_usage.cache_read END
  `);
  return countChanges(rows, (row) => statement.run(row));
}

function upsertTitles(db, titles) {
  const statement = db.prepare(`
    INSERT INTO session_titles (session_id, title) VALUES (:sessionId, :title)
    ON CONFLICT (session_id) DO UPDATE SET title = excluded.title WHERE excluded.title <> session_titles.title
  `);
  for (const row of titles) statement.run({ sessionId: row.sessionId, title: row.title });
}

function countChanges(rows, run) {
  let changed = 0;
  for (const row of rows) changed += Number(run(row).changes);
  return changed;
}

// ==================== 조회 도우미: 이미 아는 작업 폴더와 메타 값 읽기 ====================

// 작업 폴더를 이미 알아낸 세션은 로그 파일을 다시 열지 않도록 목록을 넘겨준다.
// 실제 경로(구분자가 있는 값)만 넘겨, 임시로 넣어 둔 projectPath 이름은 다음 수집 때 다시 찾아본다.
export function loadKnownProjects(db) {
  const rows = db
    .prepare("SELECT DISTINCT session_id, project FROM session_usage WHERE project LIKE '%\\%' OR project LIKE '%/%'")
    .all();
  return new Map(rows.map((row) => [row.session_id, row.project]));
}

export function getMeta(db, key) {
  return db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? null;
}

export function setMeta(db, key, value) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function inTransaction(db, work) {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
