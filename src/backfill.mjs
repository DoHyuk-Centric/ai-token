// 지난 날짜의 "작업(세션)별 하루 사용량"을 남아 있는 로그로 채운다.
// 평소 수집은 어제·오늘만 하루 단위로 읽으므로, 처음 한 번 또는 수집을 오래 거른 뒤에 실행한다.
//
//   npm run backfill               → 최근 30일
//   npm run backfill -- --days 90  → 최근 90일
//   npm run backfill -- --all      → 기록이 시작된 날부터 전부

import { collectSessionDays, recentDates } from "./lib/collect.mjs";
import { loadKnownProjects, openDatabase, saveUsage } from "./lib/db.mjs";
import { listDates, localToday } from "./lib/range.mjs";
import { summarize } from "./lib/stats.mjs";

// 한 날짜에 ccusage를 두 번(Claude, Codex) 실행하므로, 너무 많이 동시에 돌리지 않게 묶어서 처리한다.
const DATES_PER_BATCH = 4;

await main();

async function main() {
  const db = openDatabase();
  const dates = pickDates(db, process.argv.slice(2));
  console.log(`${dates[0]} ~ ${dates.at(-1)} (${dates.length}일) 작업별 사용량을 채웁니다.`);

  let changed = 0;
  for (const batch of splitIntoBatches(dates, DATES_PER_BATCH)) changed += await fillBatch(db, batch);

  console.log(`완료: ${changed}행 갱신`);
  db.close();
}

// ==================== 준비: 채울 날짜 고르기 ====================

function pickDates(db, args) {
  if (args.includes("--all")) return listDates(summarize(db).firstDate ?? localToday(), localToday());
  const daysIndex = args.indexOf("--days");
  const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : 30;
  if (!Number.isInteger(days) || days < 1) throw new Error("--days 뒤에는 1 이상의 정수를 적어 주세요.");
  return recentDates(days);
}

function splitIntoBatches(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

// ==================== 채우기: 날짜 묶음마다 읽고 저장하기 ====================

async function fillBatch(db, dates) {
  const usage = await collectSessionDays(dates, loadKnownProjects(db));
  const { changedSessionDays } = saveUsage(db, usage);
  console.log(`  ${dates[0]} ~ ${dates.at(-1)}: 세션 ${usage.sessionDailyRows.length}행 읽음, ${changedSessionDays}행 갱신`);
  return changedSessionDays;
}
