// 공개용 정적 웹사이트를 site-dist/ 폴더에 만든다 (GitHub Pages 등에 그대로 올리는 폴더).
//
//   npm run build:site
//
// 사이트에는 공개 API(v1) 형식의 JSON만 들어간다. 작업 폴더 경로·세션 제목은 들어가지 않는다.
// 프로젝트 이름을 숨기려면 site.config.json 의 hiddenProjects / showProjects 를 쓴다.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDatabase, ROOT } from "./lib/db.mjs";
import { buildPublicResponse } from "./lib/public-api.mjs";
import { renderBadgeSvg } from "./lib/render.mjs";
import { listDayDates, summarize } from "./lib/stats.mjs";

const OUT_DIR = join(ROOT, "site-dist");
const CONFIG_PATH = join(ROOT, "site.config.json");
const PERIODS = ["all", "90d", "30d", "7d"];
const DEFAULT_CONFIG = {
  title: "AI 토큰 사용량",
  subtitle: "Claude Code·Codex로 쓴 AI 토큰을 매일 기록합니다.",
  showProjects: true,
  hiddenProjects: [],
};

main();

function main() {
  const config = loadConfig();
  const db = openDatabase();
  resetOutputDir();

  copySiteFiles();
  writeRangeData(db, config);
  writeDayData(db, config);
  writeMeta(db, config);
  writeText("badge.svg", renderBadgeSvg(summarize(db)));

  db.close();
  console.log(`사이트를 만들었습니다: ${OUT_DIR}`);
  console.log("미리 보기: npm run preview:site");
}

// ==================== 준비: 설정 읽고 출력 폴더 비우기 ====================

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return DEFAULT_CONFIG;
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
}

// 지난번 결과에 남은 날짜 파일이 섞이지 않도록 매번 새로 만든다.
function resetOutputDir() {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
}

// ==================== 화면 파일: 페이지·스크립트 복사하기 ====================

function copySiteFiles() {
  copyInto("src/site/index.html", "index.html");
  copyInto("src/site/app.js", "app.js");
  copyInto("src/lib/format.mjs", "lib/format.mjs");
  writeText(".nojekyll", ""); // GitHub Pages가 파일을 가공하지 않고 그대로 내보내게 한다
}

function copyInto(source, target) {
  const path = join(OUT_DIR, target);
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(join(ROOT, source), path);
}

// ==================== 데이터: 기간별 요약·일별·월별·모델별·프로젝트별 JSON ====================

// 정적 사이트는 주소 뒤 조건(?period=)을 처리할 수 없으므로, 자주 쓰는 기간을 파일로 미리 만든다.
function writeRangeData(db, config) {
  const options = { hiddenProjects: config.hiddenProjects };
  for (const period of PERIODS) {
    const params = new URLSearchParams({ period });
    writeJson(`data/summary-${period}.json`, buildPublicResponse(db, "summary", params));
    writeJson(`data/models-${period}.json`, buildPublicResponse(db, "models", params));
    if (config.showProjects) writeJson(`data/projects-${period}.json`, buildPublicResponse(db, "projects", params, options));
  }
  const all = new URLSearchParams({ period: "all" });
  writeJson("data/daily-all.json", buildPublicResponse(db, "daily", all));
  writeJson("data/monthly-all.json", buildPublicResponse(db, "monthly", all));
}

function writeDayData(db, config) {
  const options = { hiddenProjects: config.hiddenProjects };
  const dates = listDayDates(db).map((entry) => entry.date);
  for (const date of dates) {
    const day = buildPublicResponse(db, "day", new URLSearchParams({ date }), options);
    if (!config.showProjects) delete day.projects;
    writeJson(`data/days/${date}.json`, day);
  }
  writeJson("data/day-dates.json", dates);
}

function writeMeta(db, config) {
  const stats = summarize(db);
  writeJson("data/meta.json", {
    title: config.title,
    subtitle: config.subtitle,
    showProjects: config.showProjects,
    firstDate: stats.firstDate,
    lastDate: stats.lastDate,
    updatedAt: stats.updatedAt,
    generatedAt: new Date().toISOString(),
    periods: PERIODS,
  });
}

// ==================== 도구: 파일 쓰기 ====================

function writeJson(target, data) {
  writeText(target, JSON.stringify(data));
}

function writeText(target, text) {
  const path = join(OUT_DIR, target);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}
