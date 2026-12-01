# AI 사용량 자동 집계

Claude Code와 Codex의 토큰 사용량을 [ccusage](https://ccusage.com)로 읽어 누적 기록을 쌓습니다. 실행할 때마다 보고서와 자기소개서용 요약도 새로 만듭니다.

## 왜 필요한가

Claude Code는 기본 설정에서 대화 기록을 약 30일만 보관합니다. 그래서 ccusage를 그때그때 실행하면 오래된 사용량이 빠집니다. 이 프로젝트를 매일 실행하면 지워지기 전의 사용량이 `data/usage.db`(SQLite 파일)에 남아, 전체 누적량을 계속 유지할 수 있습니다.

## 사용법

Node.js 22.15 이상이 필요합니다. 따로 설치할 패키지는 없습니다(Node에 들어 있는 `node:sqlite`, `zstd` 압축 해제를 씁니다).

```powershell
npm run track        # 수집 + 보고서 생성
npm run report       # 수집 없이 보고서만 다시 생성
npm run backfill     # 지난 날짜의 작업별 하루 사용량 채우기 (처음 한 번, 최근 30일)
npm run backfill -- --all   # 기록이 시작된 날부터 전부 (수 분 걸림)
```

평소 수집(`track`)은 작업별 하루 사용량을 어제·오늘만 읽습니다. 처음 설치했거나 수집을 며칠 걸렀다면 `backfill`을 한 번 실행하세요.

결과물:

| 파일 | 내용 |
|---|---|
| `data/usage.db` | 날짜·모델·세션별 누적 기록 (지우지 마세요) |
| `data/history.json` | 예전 누적 기록. 첫 수집 때 DB로 옮겨지며, 이후에는 읽지 않습니다 (백업으로 보관) |
| `out/report.html` | 월별·제공사별 보고서 (브라우저로 열기) |
| `out/summary.md` | 누적 토큰 요약과 자기소개서용 문장 |

## 로컬 대시보드와 API

```powershell
npm run serve                  # http://localhost:4300
npm run serve -- --port 5000   # 포트 바꾸기
npm run serve -- --cors        # 다른 사이트에서 GET API를 읽도록 허용
```

내 PC(127.0.0.1)에서만 열립니다. 대시보드의 **지금 수집** 버튼을 누르면 `npm run track`과 같은 수집을 실행합니다.

| API | 내용 |
|---|---|
| `GET /api` | API 목록 |
| `GET /api/summary` | 누적 합계, 기간, 제공사별 합계 |
| `GET /api/months` | 월별 합계 (제공사별 포함) |
| `GET /api/days?from=YYYY-MM-DD&to=YYYY-MM-DD` | 일별 기록 (`from`, `to`는 생략 가능) |
| `GET /api/models?from=&to=` | 모델별 합계 (입력·출력·캐시 구분) |
| `GET /api/projects?from=&to=` | 프로젝트(작업 폴더)별 합계 |
| `GET /api/day?date=YYYY-MM-DD` | 하루 상세: 토큰 종류·모델·작업(세션)별, 작업 제목과 활동 시각 포함 (생략하면 오늘) |
| `GET /api/day-dates` | 사용 기록이 있는 날짜 목록 |
| `GET /api/badge.svg?label=AI 토큰` | 누적 토큰 배지 (SVG) |
| `POST /api/collect` | 지금 수집 (같은 출처에서만) |

보안을 위해 `localhost`가 아닌 주소로 들어온 요청과, 다른 사이트에서 보낸 수집 요청은 거부합니다.

위 API는 대시보드 내부용입니다. 다른 서비스에서 가져다 쓸 때는 아래 공개용 API를 쓰세요.

### 공개용 API (v1)

형식이 고정되어 있고, 다시 가공하지 않고 바로 쓸 수 있도록 만들었습니다. 작업 폴더 경로 같은 개인 정보는 들어가지 않습니다.

| API | 내용 |
|---|---|
| `GET /api/v1` | 사용법 (기간 지정 방법, 필드 설명) |
| `GET /api/v1/summary` | 기간 합계와 제공사별 비중 |
| `GET /api/v1/daily` | 일별 (사용하지 않은 날은 0으로 채움, `?fill=false`로 끄기) |
| `GET /api/v1/monthly` | 월별 |
| `GET /api/v1/models` | 모델별 (많이 쓴 순, 비중 포함) |
| `GET /api/v1/projects` | 프로젝트별 (많이 쓴 순, 비중 포함) |

기간은 모든 API에서 같은 방법으로 정합니다. 세 방법 중 하나만 쓸 수 있고, 생략하면 기록이 시작된 날부터 오늘까지입니다.

| 지정 방법 | 예 |
|---|---|
| 날짜 직접 지정 | `?from=2026-11-01&to=2026-11-30` (둘 중 하나만 써도 됨) |
| 오늘까지 최근 N일 | `?period=7d`, `?period=30d`, `?period=all` |
| 한 달 | `?month=2026-11` |

모든 응답은 같은 머리말(`apiVersion`, `range`, `updatedAt`, `unit`)을 갖고, 토큰은 항상 같은 모양입니다.

```json
"tokens": { "total": 4699035285, "fresh": 90404023, "input": 153558, "output": 15940457, "cacheWrite": 74310008, "cacheRead": 4608631262 },
"share": 0.77,
"display": { "total": "47억", "fresh": "9,040만", "share": "77%" }
```

- `total`: 입력 + 출력 + 캐시 쓰기 + 캐시 읽기
- `fresh`: 캐시 읽기를 뺀 양. 실제로 새로 주고받은 양에 가깝습니다.
- `share`: 같은 응답 안의 합계 대비 비율(0~1)
- 오류는 `{ "error": { "code": "invalid_range", "message": "..." } }` 형식이고 상태 코드 400 또는 404를 돌려줍니다.

## 공개 웹사이트 (GitHub Pages)

내 사용량을 누구나 볼 수 있는 정적 웹사이트로 만듭니다. 서버 없이 JSON 파일만 읽으므로 GitHub Pages에 그대로 올릴 수 있습니다.

```powershell
npm run build:site     # site-dist/ 에 사이트 만들기
npm run preview:site   # http://localhost:4310 에서 미리 보기
npm run publish:site   # 만들고 gh-pages 브랜치에 올리기 (origin 저장소 필요)
```

- 들어가는 것: 공개 API(v1) 형식의 합계·일별·월별·모델별·프로젝트별·하루 데이터, 배지
- 들어가지 않는 것: 작업 폴더 경로, 세션(작업) 제목, DB 파일
- 프로젝트 이름을 숨기려면 `site.config.example.json`을 `site.config.json`으로 복사해 고칩니다.
  - `"showProjects": false` → 프로젝트 영역을 아예 빼기
  - `"hiddenProjects": ["회사-프로젝트"]` → 그 이름들을 「기타 프로젝트」 한 줄로 합치기
- 사이트 데이터 주소: `data/summary-all.json`, `data/summary-30d.json`, `data/daily-all.json`, `data/models-30d.json`, `data/days/2026-12-01.json` 등 (형식은 위 공개 API와 같음)
- GitHub 저장소 설정 › Pages에서 Source를 `gh-pages` 브랜치로 한 번 지정해야 합니다.

## 매일 자동 실행

```powershell
powershell -ExecutionPolicy Bypass -File scripts\register-daily-task.ps1 -Time "21:00"
```

해제:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\unregister-daily-task.ps1
```

## 집계 규칙

- DB에는 **날짜 × 모델**과 **세션 × 모델** 단위로 저장합니다. 같은 행이 다시 수집되면 **더 큰 값만** 반영하므로, 로그가 지워져 값이 줄어도 기록은 줄지 않습니다.
- 프로젝트는 세션 로그에 남은 작업 폴더(`cwd`)로 구분합니다. 여러 날에 걸친 세션은 마지막 활동 날짜로 기간에 넣습니다. 데스크톱 앱이 대화마다 만드는 임시 폴더는 "Claude 앱 작업공간", "Codex 앱 작업공간"으로 묶습니다.
- 세션 로그가 이미 지워져 프로젝트를 알 수 없는 사용량은 "미분류"로 보여줍니다.
- 제공사는 모델 이름으로 구분합니다(`claude-*` → Claude, `gpt-*`·`o1` 등 → OpenAI, `gemini-*` → Google).
- 웹 채팅(claude.ai, ChatGPT 웹) 사용량은 포함되지 않습니다.
- ccusage 사용 통계 전송은 꺼 둔 상태로 실행합니다(`CCUSAGE_TELEMETRY_DISABLED=1`).

## 로그를 더 오래 남기려면

Claude Code는 `~/.claude/settings.json`의 `cleanupPeriodDays`(기본 30일)가 지나면 대화 기록을 지웁니다. 이 값을 늘리면 수집을 며칠 거르더라도 사용량을 놓치지 않습니다.

```json
{ "cleanupPeriodDays": 365 }
```
