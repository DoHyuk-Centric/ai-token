// 공개 사이트: build-site가 만든 JSON 파일(data/)만 읽어 그린다. 서버 없이 GitHub Pages에서 동작한다.
// 경로는 모두 상대 경로다(사이트가 /저장소이름/ 아래에 열리기 때문).

import { formatDateTime, formatKorean, percent } from "./lib/format.mjs";

// 제공사 색은 순위가 아니라 제공사에 고정한다(기간을 바꿔도 색이 바뀌지 않게).
const PROVIDERS = [
  { name: "Claude", color: "var(--series-1)" },
  { name: "OpenAI", color: "var(--series-2)" },
  { name: "기타", color: "var(--series-3)" },
  { name: "Google", color: "var(--series-4)" },
];
const TOKEN_TYPES = [
  { key: "input", name: "입력" },
  { key: "output", name: "출력 (AI가 생성)" },
  { key: "cacheWrite", name: "캐시 쓰기" },
  { key: "cacheRead", name: "캐시 읽기" },
];
const CHART_HEIGHT = 220;
const MARGIN = { top: 10, right: 8, bottom: 24, left: 48 };
const SVG_NS = "http://www.w3.org/2000/svg";

const state = { meta: null, daily: [], dayDates: [], dayDate: null, period: "all" };
const $ = (id) => document.getElementById(id);

main();

async function main() {
  try {
    await loadBaseData();
    bindControls();
    renderPage();
  } catch (error) {
    $("hero-total").textContent = "불러오기 실패";
    $("hero-exact").textContent = error.message;
  }
}

// ==================== 준비: 기본 데이터 받고 버튼 연결하기 ====================

async function loadBaseData() {
  const [meta, summary, recent7, recent30, daily, monthly, dayDates] = await Promise.all([
    fetchJson("data/meta.json"),
    fetchJson("data/summary-all.json"),
    fetchJson("data/summary-7d.json"),
    fetchJson("data/summary-30d.json"),
    fetchJson("data/daily-all.json"),
    fetchJson("data/monthly-all.json"),
    fetchJson("data/day-dates.json"),
  ]);
  Object.assign(state, { meta, summary, recent7, recent30, daily: daily.items, monthly: monthly.items, dayDates });
  state.dayDate = dayDates.at(-1) ?? null;
}

async function fetchJson(path) {
  const res = await fetch(`./${path}`, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

function bindControls() {
  $("period-tabs").addEventListener("click", changePeriod);
  $("day-date").addEventListener("change", (event) => event.target.value && showDay(event.target.value));
  $("day-prev").addEventListener("click", () => moveDay(-1));
  $("day-next").addEventListener("click", () => moveDay(1));
  $("copy-badge").addEventListener("click", copyBadgeMarkdown);
  window.addEventListener("resize", () => requestAnimationFrame(renderChart));
}

// ==================== 그리기: 페이지 전체 순서 ====================

function renderPage() {
  renderHeader();
  renderHero();
  showDay(state.dayDate);
  showPeriod(state.period);
  renderMonthTable();
  renderDataGuide();
  renderFooter();
}

function renderHeader() {
  document.title = state.meta.title;
  $("title").textContent = state.meta.title;
  $("subtitle").textContent = state.meta.subtitle;
  if (!state.meta.showProjects) {
    $("project-block").hidden = true;
    $("day-projects-block").hidden = true;
  }
}

// ==================== 첫 화면: 누적 숫자와 최근 사용량 ====================

function renderHero() {
  const total = state.summary.tokens;
  $("hero-total").textContent = `${formatKorean(total.total)} 토큰`;
  $("hero-exact").textContent = `${total.total.toLocaleString("ko-KR")} 토큰 · ${state.meta.firstDate ?? "-"}부터 · AI를 쓴 날 ${state.summary.activeDays}일`;
  const stats = [
    { label: "최근 7일", value: formatKorean(state.recent7.tokens.total) },
    { label: "최근 30일", value: formatKorean(state.recent30.tokens.total) },
    { label: "AI가 생성한 출력", value: formatKorean(total.output) },
    { label: "새로 주고받은 양", value: formatKorean(total.fresh) },
  ];
  $("hero-stats").innerHTML = stats.map(renderStat).join("");
}

function renderStat(stat) {
  return `<div class="stat"><div class="label">${stat.label}</div><div class="value">${stat.value}</div></div>`;
}

// ==================== 하루 사용량: 날짜 이동과 그날 내역 ====================

function moveDay(direction) {
  const dates = state.dayDates;
  const target = direction < 0 ? dates.filter((d) => d < state.dayDate).at(-1) : dates.find((d) => d > state.dayDate);
  if (target) showDay(target);
}

async function showDay(date) {
  state.dayDate = date;
  updateDayNav();
  if (!date || !state.dayDates.includes(date)) return renderEmptyDay();
  const day = await fetchJson(`data/days/${date}.json`);
  renderDay(day);
}

function updateDayNav() {
  const input = $("day-date");
  input.value = state.dayDate ?? "";
  input.min = state.dayDates[0] ?? "";
  input.max = state.dayDates.at(-1) ?? "";
  $("day-prev").disabled = !state.dayDates.some((d) => d < state.dayDate);
  $("day-next").disabled = !state.dayDates.some((d) => d > state.dayDate);
}

function renderDay(day) {
  const t = day.tokens;
  $("day-stats").innerHTML = [
    { label: "총 토큰", value: formatKorean(t.total) },
    { label: "새로 주고받은 양", value: formatKorean(t.fresh) },
    { label: "AI가 생성한 출력", value: formatKorean(t.output) },
    { label: "쓴 모델", value: `${day.models.length}종` },
  ].map(renderStat).join("");
  renderTokenTypes(t);
  renderBarList($("day-models"), day.models.map(toModelRow));
  if (day.projects) renderBarList($("day-projects"), day.projects.map(toProjectRow));
}

function renderEmptyDay() {
  $("day-stats").innerHTML = "";
  for (const id of ["day-types", "day-models", "day-projects"]) $(id).innerHTML = `<li class="empty">이날은 사용 기록이 없습니다.</li>`;
}

// 토큰 종류는 한 덩어리를 나눈 것이므로 한 가지 색으로, 비중만 길이로 보여준다.
function renderTokenTypes(tokens) {
  const max = Math.max(...TOKEN_TYPES.map((type) => tokens[type.key]), 1);
  $("day-types").innerHTML = TOKEN_TYPES.map((type) => {
    const value = tokens[type.key];
    return `<li>
      <span class="name">${type.name}</span>
      <span class="value">${formatKorean(value)}<small>${shareText(value, tokens.total)}</small></span>
      <span class="track"><span class="seg" style="width:${(value / max) * 100}%"></span></span>
    </li>`;
  }).join("");
}

// ==================== 기간별: 탭에 따라 차트·모델·프로젝트 바꾸기 ====================

function changePeriod(event) {
  const button = event.target.closest("button");
  if (!button) return;
  for (const b of $("period-tabs").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === button));
  showPeriod(button.dataset.period);
}

async function showPeriod(period) {
  state.period = period;
  renderChart();
  const models = await fetchJson(`data/models-${period}.json`);
  renderBarList($("model-bars"), models.items.map(toModelRow));
  if (state.meta.showProjects) {
    const projects = await fetchJson(`data/projects-${period}.json`);
    renderBarList($("project-bars"), projects.items.map(toProjectRow));
  }
}

function toModelRow(model) {
  return { name: model.model, note: model.provider, total: model.tokens.total, share: model.display.share, providers: { [model.provider]: model.tokens.total } };
}

function toProjectRow(project) {
  return {
    name: project.name,
    note: project.sessions ? `세션 ${project.sessions}개` : "",
    total: project.tokens.total,
    share: project.display.share,
    providers: project.providers,
  };
}

// 막대 길이는 1위 항목 기준, 막대 안은 제공사별로 나눠 색을 칠한다.
function renderBarList(list, rows) {
  if (!rows.length) {
    list.innerHTML = `<li class="empty">이 기간에는 기록이 없습니다.</li>`;
    return;
  }
  const max = rows[0].total || 1;
  list.innerHTML = rows.map((row) => {
    const segments = PROVIDERS.filter((p) => row.providers[p.name])
      .map((p) => `<span class="seg" style="width:${(row.providers[p.name] / max) * 100}%;background:${p.color}" title="${p.name} ${formatKorean(row.providers[p.name])}"></span>`)
      .join("") || `<span class="seg" style="width:${(row.total / max) * 100}%;background:var(--muted)"></span>`;
    return `<li>
      <span class="name">${escapeHtml(row.name)}<small>${escapeHtml(row.note ?? "")}</small></span>
      <span class="value">${formatKorean(row.total)}<small>${row.share ?? ""}</small></span>
      <span class="track">${segments}</span>
    </li>`;
  }).join("");
}

// ==================== 일별 차트: 제공사별로 쌓은 막대 ====================

function renderChart() {
  const container = $("chart");
  container.querySelector("svg")?.remove();
  const days = daysInPeriod();
  if (!days.length) return;
  renderLegend(days);

  const width = container.clientWidth;
  const plot = { width: width - MARGIN.left - MARGIN.right, height: CHART_HEIGHT - MARGIN.top - MARGIN.bottom };
  const yMax = niceMax(Math.max(...days.map((d) => d.tokens.total)));
  const band = plot.width / days.length;
  const svg = createSvg("svg", { viewBox: `0 0 ${width} ${CHART_HEIGHT}`, role: "img", "aria-label": "일별 토큰 사용량 막대 차트" });

  drawGrid(svg, plot, yMax);
  drawMonthLabels(svg, days, band);
  days.forEach((day, i) => drawBar(svg, day, i, band, plot, yMax));
  container.prepend(svg);
}

// 일별 파일은 빈 날도 0으로 채워져 있으므로, 기간만큼 뒤에서 잘라 쓴다.
function daysInPeriod() {
  const count = { all: Infinity, "90d": 90, "30d": 30 }[state.period] ?? Infinity;
  return count === Infinity ? state.daily : state.daily.slice(-count);
}

function renderLegend(days) {
  const totals = {};
  for (const day of days) for (const [name, value] of Object.entries(day.providers)) totals[name] = (totals[name] ?? 0) + value;
  $("legend").innerHTML = PROVIDERS.filter((p) => totals[p.name])
    .map((p) => `<li><i style="background:${p.color}"></i>${p.name} ${formatKorean(totals[p.name])}</li>`)
    .join("");
}

function drawGrid(svg, plot, yMax) {
  for (let i = 0; i <= 4; i += 1) {
    const value = (yMax / 4) * i;
    const y = MARGIN.top + plot.height - (value / yMax) * plot.height;
    svg.append(createSvg("line", { class: "gridline", x1: MARGIN.left, x2: MARGIN.left + plot.width, y1: y, y2: y }));
    const label = createSvg("text", { class: "axis", x: MARGIN.left - 6, y: y + 4, "text-anchor": "end" });
    label.textContent = value ? formatKorean(value) : "0";
    svg.append(label);
  }
}

function drawMonthLabels(svg, days, band) {
  let lastX = -Infinity;
  days.forEach((day, i) => {
    const x = MARGIN.left + i * band;
    if (!(day.date.endsWith("-01") || i === 0) || x - lastX < 36) return;
    const label = createSvg("text", { class: "axis", x, y: CHART_HEIGHT - 6 });
    label.textContent = `${Number(day.date.slice(5, 7))}월`;
    svg.append(label);
    lastX = x;
  });
}

// 아래부터 제공사 순서대로 쌓고, 조각 사이에 1px 틈을 두며, 맨 위 조각만 모서리를 둥글린다.
function drawBar(svg, day, index, band, plot, yMax) {
  const gap = band > 4 ? 2 : 1;
  const width = Math.max(1, band - gap);
  const x = MARGIN.left + index * band + gap / 2;
  const scale = plot.height / yMax;
  const segments = PROVIDERS.map((p) => ({ ...p, value: day.providers[p.name] ?? 0 })).filter((s) => s.value > 0);
  let y = MARGIN.top + plot.height;
  segments.forEach((segment, i) => {
    const height = segment.value * scale;
    const isTop = i === segments.length - 1;
    const drawn = isTop || height <= 2 ? height : height - 1;
    svg.append(createSvg("path", { d: barPath(x, y - height, width, drawn, isTop), fill: segment.color }));
    y -= height;
  });
  drawHitArea(svg, day, MARGIN.left + index * band, band, plot);
}

function barPath(x, top, width, height, roundTop) {
  const r = roundTop ? Math.min(4, width / 2, height) : 0;
  const bottom = top + height;
  return `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + width - r} Q${x + width},${top} ${x + width},${top + r} V${bottom} Z`;
}

// ==================== 일별 차트: 막대에 올리면 그날 내역 보여주기 ====================

function drawHitArea(svg, day, x, band, plot) {
  const hit = createSvg("rect", { class: "hit", x, y: MARGIN.top, width: Math.max(band, 1), height: plot.height });
  hit.addEventListener("pointerenter", (event) => showTooltip(event, day, hit));
  hit.addEventListener("pointermove", moveTooltip);
  hit.addEventListener("pointerleave", () => hideTooltip(hit));
  hit.addEventListener("click", () => day.tokens.total && showDay(day.date));
  svg.append(hit);
}

function showTooltip(event, day, hit) {
  hit.classList.add("active");
  const rows = day.tokens.total
    ? PROVIDERS.filter((p) => day.providers[p.name])
        .map((p) => `<div class="row"><span><i class="dot" style="background:${p.color}"></i>${p.name}</span><span>${formatKorean(day.providers[p.name])}</span></div>`)
        .join("") + `<div class="row"><span>합계</span><strong>${formatKorean(day.tokens.total)}</strong></div>`
    : `<div class="row"><span>사용 기록 없음</span></div>`;
  $("tooltip").innerHTML = `<strong>${day.date}</strong>${rows}`;
  $("tooltip").style.display = "block";
  moveTooltip(event);
}

function moveTooltip(event) {
  const tooltip = $("tooltip");
  const box = $("chart").getBoundingClientRect();
  const x = event.clientX - box.left;
  const flip = x + tooltip.offsetWidth + 16 > box.width;
  tooltip.style.left = `${flip ? x - tooltip.offsetWidth - 12 : x + 12}px`;
  tooltip.style.top = `${Math.max(0, event.clientY - box.top - tooltip.offsetHeight - 8)}px`;
}

function hideTooltip(hit) {
  hit.classList.remove("active");
  $("tooltip").style.display = "none";
}

// ==================== 월별 표 ====================

function renderMonthTable() {
  const providers = PROVIDERS.filter((p) => state.monthly.some((m) => m.providers[p.name]));
  const head = `<thead><tr><th>월</th><th class="num">사용일</th>${providers.map((p) => `<th class="num">${p.name}</th>`).join("")}<th class="num">합계</th></tr></thead>`;
  const body = [...state.monthly].reverse()
    .map((m) => `<tr><td>${m.month}</td><td class="num">${m.activeDays}일</td>${providers.map((p) => `<td class="num">${formatKorean(m.providers[p.name] ?? 0)}</td>`).join("")}<td class="num"><strong>${m.display.total}</strong></td></tr>`)
    .join("");
  $("month-table").innerHTML = head + `<tbody>${body}</tbody>`;
}

// ==================== 데이터 가져가기: JSON 주소와 배지 ====================

function renderDataGuide() {
  const files = [
    ["data/summary-all.json", "전체 합계 (summary-30d·7d·90d도 있음)"],
    ["data/daily-all.json", "일별 (빈 날 0으로 채움)"],
    ["data/monthly-all.json", "월별"],
    ["data/models-all.json", "모델별 (models-30d·90d도 있음)"],
    ...(state.meta.showProjects ? [["data/projects-all.json", "프로젝트별 (projects-30d·90d도 있음)"]] : []),
    [`data/days/${state.dayDates.at(-1)}.json`, "하루 (data/days/날짜.json)"],
  ];
  $("api-list").innerHTML = files
    .map(([path, desc]) => `<li><code><a href="./${path}" target="_blank" rel="noopener">${path}</a></code><span>${desc}</span></li>`)
    .join("");
  $("badge").src = "./badge.svg";
}

async function copyBadgeMarkdown() {
  const markdown = `![AI 토큰](${new URL("./badge.svg", location.href).href})`;
  try {
    await navigator.clipboard.writeText(markdown);
    $("status").textContent = "배지 Markdown을 복사했습니다.";
  } catch {
    $("status").textContent = markdown;
  }
}

function renderFooter() {
  $("footer").innerHTML =
    `이 PC의 Claude Code·Codex 로그 기준입니다(웹 채팅 사용량 제외). ` +
    `누적 토큰의 약 ${percent(state.summary.tokens.cacheRead, state.summary.tokens.total)}%는 캐시 읽기(이어지는 대화에서 앞 내용을 다시 읽은 양)입니다.<br>` +
    `마지막 집계 ${formatDateTime(state.meta.updatedAt)} · 사이트 생성 ${formatDateTime(state.meta.generatedAt)}`;
}

// ==================== 도구: 비중 표시, 눈금, SVG, 글자 처리 ====================

function shareText(part, whole) {
  if (!part) return "0%";
  const exact = (part / whole) * 100;
  if (exact < 1) return "<1%";
  if (exact > 99 && part < whole) return ">99%";
  return `${percent(part, whole)}%`;
}

// 최댓값을 1·2·4·6·8·10 × 10^n 중 가장 가까운 값으로 올려, 4등분 눈금이 깔끔하게 떨어지게 한다.
function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 6, 8, 10].find((s) => s * power >= value) * power;
}

function createSvg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

function escapeHtml(text) {
  return String(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
