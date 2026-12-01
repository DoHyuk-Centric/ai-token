// AI 사용량 자동 집계 (명령줄)
// ccusage로 Claude Code·Codex 사용량을 날짜·모델·세션(프로젝트) 단위로 읽어 data/usage.db에 쌓고,
// 보고서(out/report.html)와 자기소개서용 요약(out/summary.md)을 만든다.
//
// 도구들은 로그를 일정 기간만 보관한다(Claude Code 기본 30일).
// 매일 실행해 두면 지워지기 전의 사용량이 DB에 계속 남는다.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDatabase, ROOT } from "./lib/db.mjs";
import { formatKorean } from "./lib/format.mjs";
import { renderReportHtml, renderSummaryMarkdown } from "./lib/render.mjs";
import { summarize } from "./lib/stats.mjs";
import { syncUsage } from "./lib/sync.mjs";

const REPORT_PATH = join(ROOT, "out", "report.html");
const SUMMARY_PATH = join(ROOT, "out", "summary.md");

await main();

async function main() {
  const reportOnly = process.argv.includes("--report-only");
  const db = openDatabase();

  if (!reportOnly) await collectIntoDatabase(db);

  const stats = summarize(db);
  writeOutputs(stats);
  printResult(stats);
  db.close();

  if (process.argv.includes("--publish")) publishSite();
}

// ==================== 수집: ccusage 결과를 DB에 합치기 ====================

async function collectIntoDatabase(db) {
  const result = await syncUsage(db);
  console.log(
    `수집 완료: 일별 ${result.dailyRows}행 중 ${result.changedDaily}행, 세션 ${result.sessionRows}행 중 ${result.changedSessions}행 갱신`,
  );
  if (result.legacy) console.log(`예전 기록(history.json) 확인: ${result.legacy.checked}일 중 ${result.legacy.imported}일을 DB로 옮김`);
}

// ==================== 출력: 보고서·요약 파일 쓰고 결과 알리기 ====================

function writeOutputs(stats) {
  writeTextFile(REPORT_PATH, renderReportHtml(stats));
  writeTextFile(SUMMARY_PATH, renderSummaryMarkdown(stats));
}

function writeTextFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

// ==================== 공개: 공개 사이트 다시 만들어 올리기 (--publish) ====================

// 사이트 올리기가 실패해도(네트워크 등) 수집 결과는 이미 저장되었으므로 오류만 알리고 끝낸다.
function publishSite() {
  try {
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "src", "publish-site.mjs")], { stdio: "inherit" });
  } catch (error) {
    console.error(`공개 사이트 올리기 실패: ${error.message}`);
    process.exitCode = 1;
  }
}

function printResult(stats) {
  console.log(`기간: ${stats.firstDate} ~ ${stats.lastDate} (사용한 날 ${stats.activeDays}일)`);
  console.log(`누적: ${formatKorean(stats.totals.total)} 토큰 (${stats.totals.total.toLocaleString("ko-KR")})`);
  console.log(`보고서: ${REPORT_PATH}`);
  console.log(`요약: ${SUMMARY_PATH}`);
}
