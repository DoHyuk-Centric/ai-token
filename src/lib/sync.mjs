// 수집 한 번의 전체 순서: ccusage 읽기 → DB에 합치기 → 예전 기록 옮기기.
// 명령줄(track)과 로컬 서버(지금 수집 버튼)가 같은 순서를 쓴다.

import { collectUsage } from "./collect.mjs";
import { loadKnownProjects, saveUsage } from "./db.mjs";
import { importLegacyHistory } from "./legacy.mjs";

export async function syncUsage(db) {
  const usage = await collectUsage({ knownProjects: loadKnownProjects(db) });
  const changed = saveUsage(db, usage);
  // 예전 기록은 반드시 수집한 뒤에 옮긴다. 먼저 옮기면 모델 정보가 남아 있는 날짜까지 "(모델 미상)"으로 굳는다.
  const legacy = importLegacyHistory(db);
  return {
    dailyRows: usage.dailyRows.length,
    sessionRows: usage.sessionRows.length,
    sessionDailyRows: usage.sessionDailyRows.length,
    ...changed,
    legacy,
  };
}
