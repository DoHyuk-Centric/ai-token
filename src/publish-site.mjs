// 공개 사이트를 만들고 GitHub Pages용 gh-pages 브랜치에 올린다.
//
//   npm run publish:site
//
// gh-pages 브랜치에는 site-dist/ 의 결과물만 들어간다(소스·DB는 올라가지 않음).
// 이 브랜치는 매번 새로 만들어 덮어쓴다(force push). 손으로 고친 내용은 남지 않는다.

import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/db.mjs";

const OUT_DIR = join(ROOT, "site-dist");
const BRANCH = "gh-pages";

main();

function main() {
  const remote = readOriginUrl();
  buildSite();
  commitSite();
  pushSite(remote);
  console.log(`올렸습니다: ${remote} (${BRANCH} 브랜치)`);
}

// ==================== 준비: 올릴 저장소 주소 확인하기 ====================

function readOriginUrl() {
  try {
    return git(ROOT, ["remote", "get-url", "origin"]).trim();
  } catch {
    throw new Error("GitHub 저장소(origin)가 연결되어 있지 않습니다. git remote add origin <주소> 를 먼저 하세요.");
  }
}

// ==================== 만들기: 사이트 새로 만들고 커밋하기 ====================

function buildSite() {
  execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(ROOT, "src", "build-site.mjs")], { stdio: "inherit" });
}

// 결과 폴더를 그 자리에서 새 저장소로 만들어, 이번 결과만 담은 커밋 하나를 만든다.
function commitSite() {
  if (existsSync(join(OUT_DIR, ".git"))) rmSync(join(OUT_DIR, ".git"), { recursive: true, force: true });
  git(OUT_DIR, ["init", "-q", "-b", BRANCH]);
  git(OUT_DIR, ["add", "-A"]);
  git(OUT_DIR, ["-c", "user.name=ai-token", "-c", "user.email=ai-token@users.noreply.github.com", "commit", "-q", "-m", `사이트 갱신 ${new Date().toISOString()}`]);
}

// ==================== 올리기: gh-pages 브랜치 덮어쓰기 ====================

function pushSite(remote) {
  git(OUT_DIR, ["push", "-q", "--force", remote, `${BRANCH}:${BRANCH}`]);
  rmSync(join(OUT_DIR, ".git"), { recursive: true, force: true });
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}
