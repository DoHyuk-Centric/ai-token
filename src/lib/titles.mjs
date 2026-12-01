// 세션(작업)의 제목을 로그에서 찾는다. 하루 대시보드에서 "어떤 작업이었는지" 보여주는 데 쓴다.
//
// - Claude Code: 세션 로그의 "ai-title" 줄(마지막 것이 최신). 사용자가 직접 바꾼 "custom-title"이 있으면 그것을 쓴다.
// - Codex      : <CODEX_HOME>/session_index.jsonl 의 thread_name (id = 세션 파일 이름 끝의 UUID)

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeSessionFile } from "./projects.mjs";

const AI_TITLE_PATTERN = /"aiTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
const CUSTOM_TITLE_PATTERN = /"customTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
const UUID_SUFFIX = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// ==================== Claude Code: 세션 로그에서 마지막 제목 찾기 ====================

export function findClaudeSessionTitle(projectPath, sessionId) {
  const file = claudeSessionFile(projectPath, sessionId);
  if (!file) return "";
  const text = readFileSync(file, "utf8");
  return lastMatch(text, CUSTOM_TITLE_PATTERN) || lastMatch(text, AI_TITLE_PATTERN);
}

function lastMatch(text, pattern) {
  let last = "";
  for (const match of text.matchAll(pattern)) last = match[1];
  return last ? JSON.parse(`"${last}"`) : "";
}

// ==================== Codex: 대화 목록 파일에서 제목 읽기 ====================

// 세션 ID(예: 2026/06/18/rollout-...-019edac2-...)의 끝 UUID로 제목을 찾는 함수를 돌려준다.
export function loadCodexTitleFinder() {
  const titles = readCodexIndex();
  return (sessionId) => {
    const uuid = UUID_SUFFIX.exec(sessionId)?.[1];
    return (uuid && titles.get(uuid.toLowerCase())) || "";
  };
}

function readCodexIndex() {
  const file = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "session_index.jsonl");
  const titles = new Map();
  if (!existsSync(file)) return titles;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const entry = parseLine(line);
    if (entry?.id && entry.thread_name) titles.set(String(entry.id).toLowerCase(), entry.thread_name);
  }
  return titles;
}

function parseLine(line) {
  try {
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}
