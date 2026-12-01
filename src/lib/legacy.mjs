// 예전 누적 기록(data/history.json)을 DB로 한 번만 옮긴다.
// 이미 DB에 같은 날짜가 더 크게(모델 정보와 함께) 들어 있으면 그 날짜는 건너뛴다.
// 로그가 지워져 모델 정보가 없는 날짜만 "(모델 미상)" 행으로 남긴다.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getMeta, inTransaction, ROOT, setMeta } from "./db.mjs";

export const LEGACY_HISTORY_PATH = join(ROOT, "data", "history.json");

// ==================== 옮기기: 예전 기록 중 DB에 없는 날짜만 넣기 ====================

export function importLegacyHistory(db) {
  if (getMeta(db, "legacyImported") || !existsSync(LEGACY_HISTORY_PATH)) return null;
  const legacyDays = Object.values(JSON.parse(readFileSync(LEGACY_HISTORY_PATH, "utf8")).days ?? {});

  return inTransaction(db, () => {
    const missingDays = legacyDays.filter((day) => day.totalTokens > loadDayTotal(db, day.date));
    for (const day of missingDays) replaceDayWithLegacy(db, day);
    setMeta(db, "legacyImported", new Date().toISOString());
    return { checked: legacyDays.length, imported: missingDays.length };
  });
}

function loadDayTotal(db, date) {
  const row = db
    .prepare("SELECT coalesce(sum(input + output + cache_creation + cache_read), 0) AS total FROM daily_usage WHERE date = ?")
    .get(date);
  return Number(row.total);
}

function replaceDayWithLegacy(db, day) {
  db.prepare("DELETE FROM daily_usage WHERE date = ?").run(day.date);
  const insert = db.prepare(
    "INSERT INTO daily_usage (date, model, input, output, cache_creation, cache_read) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const share of splitByProvider(day)) {
    insert.run(day.date, `(모델 미상) ${share.provider}`, share.input, share.output, share.cacheCreation, share.cacheRead);
  }
}

// ==================== 나누기: 제공사별 합계 비율로 토큰 종류를 나누기 ====================

// 예전 기록에는 제공사별 합계만 있으므로, 입력·출력·캐시 값은 그 비율대로 나눈다.
function splitByProvider(day) {
  const providers = Object.entries(day.byProvider ?? {});
  if (!providers.length) providers.push(["기타", day.totalTokens]);
  const whole = providers.reduce((sum, [, tokens]) => sum + tokens, 0) || 1;
  return providers.map(([provider, tokens]) => {
    const ratio = tokens / whole;
    return {
      provider,
      input: Math.round(day.inputTokens * ratio),
      output: Math.round(day.outputTokens * ratio),
      cacheCreation: Math.round(day.cacheCreationTokens * ratio),
      cacheRead: Math.round(day.cacheReadTokens * ratio),
    };
  });
}
