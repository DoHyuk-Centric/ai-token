// 세션 로그에서 작업 폴더(cwd)를 찾아내고, 화면에 보여줄 프로젝트 이름을 정한다.
//
// - Claude Code: <설정 폴더>/projects/<projectPath>/<sessionId>.jsonl 안의 "cwd"
// - Codex      : <CODEX_HOME>/sessions/<sessionId>.jsonl(.zst) 첫 줄 session_meta의 cwd

import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as zlib from "node:zlib";

const HEAD_BYTES = 256 * 1024;
// 조각 경계에 "cwd" 값이 걸쳐도 놓치지 않도록 앞 조각의 끝부분을 이어 붙인다.
const CHUNK_OVERLAP = 4096;
const CWD_PATTERN = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/;

// ==================== 찾기: 세션 로그 파일에서 작업 폴더 읽기 ====================

export function findClaudeSessionCwd(projectPath, sessionId) {
  const file = claudeSessionFile(projectPath, sessionId);
  return file ? scanFileForCwd(file) : "";
}

export function claudeSessionFile(projectPath, sessionId) {
  for (const dir of claudeConfigDirs()) {
    const file = join(dir, "projects", projectPath, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return "";
}

export function findCodexSessionCwd(sessionId) {
  const base = join(codexHome(), "sessions", sessionId);
  if (existsSync(`${base}.jsonl`)) return scanFileForCwd(`${base}.jsonl`);
  if (existsSync(`${base}.jsonl.zst`) && zlib.zstdDecompressSync) {
    return matchCwd(zlib.zstdDecompressSync(readFileSync(`${base}.jsonl.zst`)).toString("utf8"));
  }
  return "";
}

function claudeConfigDirs() {
  const fromEnv = (process.env.CLAUDE_CONFIG_DIR ?? "").split(",").filter(Boolean);
  return [...fromEnv, join(homedir(), ".config", "claude"), join(homedir(), ".claude")];
}

function codexHome() {
  return process.env.CODEX_HOME || join(homedir(), ".codex");
}

// 로그 파일은 수 MB일 수 있으므로 조각씩 읽다가 작업 폴더를 찾으면 멈춘다.
// 첫 cwd가 큰 줄들 뒤(수백 KB 지점)에 나오는 경우도 있다.
function scanFileForCwd(file) {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    let carry = "";
    let position = 0;
    for (;;) {
      const size = readSync(fd, buffer, 0, HEAD_BYTES, position);
      if (size === 0) return "";
      const text = carry + buffer.toString("utf8", 0, size);
      const cwd = matchCwd(text);
      if (cwd) return cwd;
      carry = text.slice(-CHUNK_OVERLAP);
      position += size;
    }
  } finally {
    closeSync(fd);
  }
}

function matchCwd(text) {
  const match = CWD_PATTERN.exec(text);
  return match ? JSON.parse(`"${match[1]}"`) : "";
}

// ==================== 이름 붙이기: 작업 폴더를 프로젝트 단위로 묶기 ====================

// 데스크톱 앱이 대화마다 만드는 임시 폴더는 앱별로 하나로 묶고, 나머지는 폴더 이름으로 보여준다.
//   Claude 앱: ...\Claude-Data\...\scratch-workspaces\...
//   Codex 앱 : ...\Documents\Codex\2026-10-18\new-chat
export function describeProject(path) {
  if (!path) return { key: "", name: "미분류", path: "" };
  if (/Claude-Data|scratch-workspaces/i.test(path)) {
    return { key: "claude-app-workspace", name: "Claude 앱 작업공간", path: "" };
  }
  if (/[\\/]Documents[\\/]Codex[\\/]\d{4}-\d{2}-\d{2}[\\/]/i.test(path)) {
    return { key: "codex-app-workspace", name: "Codex 앱 작업공간", path: "" };
  }
  if (normalizePath(path) === normalizePath(homedir())) return { key: normalizePath(path), name: "홈 폴더", path };
  return { key: normalizePath(path), name: basename(path) || path, path };
}

// 다른 폴더인데 이름이 같으면(D:\app, 바탕 화면\App) 상위 폴더 이름을 붙여 구분한다.
export function disambiguateNames(projects) {
  const counts = new Map();
  for (const p of projects) counts.set(p.name.toLowerCase(), (counts.get(p.name.toLowerCase()) ?? 0) + 1);
  for (const p of projects) {
    if (p.path && counts.get(p.name.toLowerCase()) > 1) p.name = `${p.name} (${parentLabel(p.path)})`;
  }
  return projects;
}

// 상위 폴더가 드라이브 바로 아래면(D:\app) "D 드라이브"로 보여준다.
function parentLabel(path) {
  const parent = dirname(path);
  const drive = /^([a-z]):[\\/]?$/i.exec(parent);
  return drive ? `${drive[1].toUpperCase()} 드라이브` : basename(parent) || parent;
}

// Windows에서는 같은 폴더가 대소문자·구분자만 다르게 기록될 수 있어 맞춰 준다.
function normalizePath(path) {
  const unified = path.replace(/[\\/]+$/, "").replace(/\//g, "\\");
  return process.platform === "win32" ? unified.toLowerCase() : path;
}
