// ccusage로 Claude Code·Codex 사용량을 읽어, DB에 넣을 행으로 바꾼다.
//
// - 일별 × 모델           : ccusage daily
// - 세션 × 모델 (전체)    : ccusage claude session, ccusage codex session (+ 로그에서 작업 폴더 찾기)
// - 날짜 × 세션 × 모델    : 위 세션 보고서를 하루씩 끊어 실행 (하루 대시보드용)
// - 세션 제목             : 로그의 ai-title, Codex session_index

import { exec } from "node:child_process";
import { promisify } from "node:util";
import { findClaudeSessionCwd, findCodexSessionCwd } from "./projects.mjs";
import { findClaudeSessionTitle, loadCodexTitleFinder } from "./titles.mjs";

const execAsync = promisify(exec);

// 자정 직후 수집해도 전날 마지막 사용량이 빠지지 않도록 어제와 오늘을 함께 읽는다.
const RECENT_DAYS = 2;

// ==================== 수집: ccusage 보고서들을 한꺼번에 읽기 ====================

export async function collectUsage({ knownProjects = new Map(), sessionDates = recentDates(RECENT_DAYS) } = {}) {
  const [daily, claudeSessions, codexSessions, sessionDays] = await Promise.all([
    runCcusage("daily"),
    runCcusage("claude session").catch(() => ({ sessions: [] })),
    runCcusage("codex session").catch(() => ({ sessions: [] })),
    collectSessionDays(sessionDates, knownProjects),
  ]);
  return {
    dailyRows: toDailyRows(daily.daily ?? []),
    sessionRows: [
      ...toSessionRows(claudeSessions.sessions ?? [], "claude-code", knownProjects),
      ...toSessionRows(codexSessions.sessions ?? [], "codex", knownProjects),
    ],
    ...sessionDays,
  };
}

// 하루 대시보드용: 날짜마다 세션 보고서를 그 하루로 끊어 실행한다.
export async function collectSessionDays(dates, knownProjects = new Map()) {
  const reports = await Promise.all(
    dates.flatMap((date) => [
      runForDay("claude session", date).then((sessions) => ({ date, agent: "claude-code", sessions })),
      runForDay("codex session", date).then((sessions) => ({ date, agent: "codex", sessions })),
    ]),
  );
  const sessionDailyRows = reports.flatMap(({ date, agent, sessions }) =>
    toSessionRows(sessions, agent, knownProjects).map((row) => ({ ...row, date })),
  );
  return { sessionDailyRows: sessionDailyRows.map(toDailySessionRow), titles: findTitles(reports) };
}

async function runForDay(command, date) {
  const compact = date.replaceAll("-", "");
  const report = await runCcusage(`${command} --since ${compact} --until ${compact}`).catch(() => ({ sessions: [] }));
  return report.sessions ?? [];
}

async function runCcusage(command) {
  const { stdout } = await execAsync(`npx --yes ccusage@latest ${command} --json`, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, CCUSAGE_TELEMETRY_DISABLED: "1" },
  });
  return JSON.parse(stdout);
}

// ==================== 변환: 일별 보고서를 날짜 × 모델 행으로 바꾸기 ====================

function toDailyRows(days) {
  return days.flatMap((day) =>
    (day.modelBreakdowns ?? []).map((model) => ({
      date: day.period ?? day.date,
      model: model.modelName,
      ...pickTokens(model),
    })),
  );
}

// ==================== 변환: 세션 보고서를 세션 × 모델 행으로 바꾸기 ====================

// Claude Code는 modelBreakdowns 배열, Codex는 models 객체로 모델별 값을 준다.
function toSessionRows(sessions, agent, knownProjects) {
  return sessions.flatMap((session) => {
    const project = resolveProject(session, agent, knownProjects);
    return listSessionModels(session, agent).map(([modelName, model]) => ({
      sessionId: session.sessionId,
      model: modelName,
      agent,
      project,
      lastDate: toLocalDate(session.lastActivity),
      firstAt: session.firstActivity ?? "",
      lastAt: session.lastActivity ?? "",
      ...pickTokens(model),
    }));
  });
}

function listSessionModels(session, agent) {
  if (agent === "codex") return Object.entries(session.models ?? {});
  return (session.modelBreakdowns ?? []).map((model) => [model.modelName, model]);
}

function resolveProject(session, agent, knownProjects) {
  const known = knownProjects.get(session.sessionId);
  if (known) return known;
  if (agent === "codex") return safely(() => findCodexSessionCwd(session.sessionId));
  return safely(() => findClaudeSessionCwd(session.projectPath, session.sessionId)) || session.projectPath || "";
}

// 세션 전체 표(session_usage)와 하루 표(session_daily_usage)에 필요한 칸만 남긴다.
function toDailySessionRow({ lastDate, ...row }) {
  return row;
}

// ==================== 제목: 하루 보고서에 나온 세션의 제목 찾기 ====================

function findTitles(reports) {
  const findCodexTitle = loadCodexTitleFinder();
  const titles = new Map();
  for (const { agent, sessions } of reports) {
    for (const session of sessions) {
      if (titles.has(session.sessionId)) continue;
      const title =
        agent === "codex"
          ? findCodexTitle(session.sessionId)
          : safely(() => findClaudeSessionTitle(session.projectPath, session.sessionId));
      if (title) titles.set(session.sessionId, title);
    }
  }
  return [...titles].map(([sessionId, title]) => ({ sessionId, title }));
}

// ==================== 도구: 토큰 값 고르기, 날짜 다루기 ====================

function pickTokens(source) {
  return {
    input: source.inputTokens ?? 0,
    output: source.outputTokens ?? 0,
    cacheCreation: source.cacheCreationTokens ?? 0,
    cacheRead: source.cacheReadTokens ?? 0,
  };
}

// ccusage 일별 보고서가 PC의 시간대로 날짜를 나누므로, 세션 날짜도 같은 기준으로 맞춘다.
function toLocalDate(iso) {
  const date = iso ? new Date(iso) : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function recentDates(count) {
  const dates = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const date = new Date();
    date.setDate(date.getDate() - back);
    dates.push(toLocalDate(date.toISOString()));
  }
  return dates;
}

// 압축 해제 실패 같은 파일 문제로 수집 전체가 멈추지 않게 한다.
function safely(read) {
  try {
    return read();
  } catch {
    return "";
  }
}
