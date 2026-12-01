// 요약 통계로 정적 보고서(HTML), 자기소개서용 요약(Markdown), 배지(SVG)를 만든다.

import { countMonths, formatDateTime, formatKorean, percent } from "./format.mjs";

// ==================== 요약 문서: 자기소개서용 Markdown 만들기 ====================

export function renderSummaryMarkdown(stats) {
  const { totals } = stats;
  const months = countMonths(stats.firstDate, stats.lastDate);
  return `# AI 사용량 요약

- 기간: ${stats.firstDate} ~ ${stats.lastDate} (약 ${months}개월, 사용한 날 ${stats.activeDays}일)
- 누적 토큰: **약 ${formatKorean(totals.total)}** (${totals.total.toLocaleString("ko-KR")})
- 캐시를 뺀 입력+출력: 약 ${formatKorean(totals.input + totals.output)}
- AI가 생성한 출력: 약 ${formatKorean(totals.output)}
- 마지막 집계: ${stats.updatedAt ?? "-"}

## 자기소개서용 문장

> 최근 ${months}개월간 Claude, ChatGPT 기반 AI 도구로 약 ${formatKorean(totals.total)} 토큰(AI가 읽고 쓴 글의 양을 세는 단위)을 사용할 만큼, AI를 매일 업무 도구로 활용해 왔습니다.

## 참고

- 누적 토큰의 약 ${percent(totals.cacheRead, totals.total)}%는 캐시 읽기(대화가 이어질 때 앞 내용을 다시 읽은 양)입니다.
- ccusage가 읽을 수 있는 Claude Code·Codex 기록만 포함됩니다. 웹 채팅(claude.ai, ChatGPT) 사용량은 빠져 있습니다.
`;
}

// ==================== 정적 보고서: 파일로 여는 HTML 만들기 ====================

export function renderReportHtml(stats) {
  const { totals } = stats;
  const maxMonth = Math.max(...stats.months.map((m) => m.total), 1);
  const monthRows = stats.months
    .map(
      (m) => `<tr>
        <td>${m.month}</td>
        <td class="num">${m.activeDays}일</td>
        <td class="bar-cell"><div class="bar" style="width:${(m.total / maxMonth) * 100}%"></div></td>
        <td class="num">${formatKorean(m.total)}</td>
      </tr>`,
    )
    .join("");
  const providerItems = Object.entries(stats.providers)
    .sort((a, b) => b[1] - a[1])
    .map(([name, tokens]) => `<li><span>${name}</span><strong>${formatKorean(tokens)}</strong></li>`)
    .join("");

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI 사용량 보고서</title>
<style>
  :root { --bg:#f7f7f5; --card:#fff; --text:#1f1f1d; --muted:#6b6b66; --line:#e4e4df; --accent:#3b6fd8; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#161615; --card:#21211f; --text:#ececea; --muted:#a3a39e; --line:#34342f; --accent:#7aa2f7; }
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font-family:system-ui,-apple-system,"Malgun Gothic",sans-serif; line-height:1.5; }
  main { max-width:760px; margin:0 auto; padding:32px 16px 48px; }
  h1 { font-size:1.5rem; margin:0 0 4px; }
  .sub { color:var(--muted); margin:0 0 24px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin-bottom:24px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; }
  .card .label { color:var(--muted); font-size:.85rem; }
  .card .value { font-size:1.4rem; font-weight:700; }
  h2 { font-size:1.05rem; margin:28px 0 10px; }
  table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  td, th { padding:10px 12px; border-bottom:1px solid var(--line); text-align:left; font-size:.92rem; }
  th { color:var(--muted); font-weight:600; }
  .num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .bar-cell { width:45%; }
  .bar { height:10px; background:var(--accent); border-radius:5px; min-width:2px; }
  ul.providers { list-style:none; padding:0; margin:0; display:grid; gap:8px; }
  ul.providers li { display:flex; justify-content:space-between; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 14px; }
  .note { color:var(--muted); font-size:.85rem; margin-top:24px; }
</style>
</head>
<body>
<main>
  <h1>AI 사용량 보고서</h1>
  <p class="sub">${stats.firstDate} ~ ${stats.lastDate} · 사용한 날 ${stats.activeDays}일 · 마지막 집계 ${formatDateTime(stats.updatedAt)}</p>

  <div class="grid">
    <div class="card"><div class="label">누적 토큰</div><div class="value">${formatKorean(totals.total)}</div></div>
    <div class="card"><div class="label">캐시 제외 입력+출력</div><div class="value">${formatKorean(totals.input + totals.output)}</div></div>
    <div class="card"><div class="label">AI가 생성한 출력</div><div class="value">${formatKorean(totals.output)}</div></div>
  </div>

  <h2>월별 사용량</h2>
  <table>
    <thead><tr><th>월</th><th class="num">사용일</th><th></th><th class="num">토큰</th></tr></thead>
    <tbody>${monthRows}</tbody>
  </table>

  <h2>제공사별</h2>
  <ul class="providers">${providerItems}</ul>

  <p class="note">누적 토큰의 약 ${percent(totals.cacheRead, totals.total)}%는 캐시 읽기입니다. ccusage가 읽을 수 있는 Claude Code·Codex 기록만 포함하며, 웹 채팅 사용량은 빠져 있습니다.</p>
</main>
</body>
</html>
`;
}

// ==================== 배지: README에 붙이는 SVG 만들기 ====================

export function renderBadgeSvg(stats, label = "AI 토큰") {
  const value = formatKorean(stats.totals.total);
  const labelWidth = measureText(label) + 20;
  const valueWidth = measureText(value) + 20;
  const width = labelWidth + valueWidth;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${escapeXml(label)}: ${escapeXml(value)}">
  <title>${escapeXml(label)}: ${escapeXml(value)}</title>
  <clipPath id="r"><rect width="${width}" height="20" rx="3"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#555"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="#257de0"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,'Malgun Gothic',sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="14">${escapeXml(label)}</text>
    <text x="${labelWidth + valueWidth / 2}" y="14">${escapeXml(value)}</text>
  </g>
</svg>
`;
}

// 한글은 영문·숫자보다 넓으므로 글자 종류에 따라 너비를 어림한다.
function measureText(text) {
  let width = 0;
  for (const char of text) width += /[가-힣]/.test(char) ? 11 : 7;
  return width;
}

function escapeXml(text) {
  return String(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
