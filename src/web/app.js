// 로컬 대시보드: 같은 서버의 API를 불러 요약 카드, 일별 차트, 월별 표, API 안내를 그린다.

import { formatDateTime, formatKorean, percent } from "/lib/format.mjs";

// 제공사 색은 순위가 아니라 제공사에 고정한다(기간을 바꿔도 색이 바뀌지 않게).
const PROVIDERS = [
  { name: "Claude", color: "var(--series-1)" },
  { name: "OpenAI", color: "var(--series-2)" },
  { name: "기타", color: "var(--series-3)" },
  { name: "Google", color: "var(--series-4)" },
];
const PROVIDER_COLOR = Object.fromEntries(PROVIDERS.map((p) => [p.name, p.color]));
const CHART_HEIGHT = 240;
const MARGIN = { top: 10, right: 8, bottom: 24, left: 48 };
const SVG_NS = "http://www.w3.org/2000/svg";

const state = { summary: null, months: [], days: [], models: [], projects: [], rangeDays: 0, dayDates: [], dayDate: todayKey() };
const AGENT_NAMES = { "claude-code": "Claude Code", codex: "Codex" };
const TOKEN_TYPES = [
  { key: "input", name: "입력" },
  { key: "output", name: "출력 (AI가 생성)" },
  { key: "cacheCreation", name: "캐시 쓰기" },
  { key: "cacheRead", name: "캐시 읽기" },
];
const $ = (id) => document.getElementById(id);

main();

async function main() {
  bindControls();
  bindDayControls();
  await Promise.all([loadAndRender(), loadDayDates().then(() => loadDay(state.dayDate))]);
}

// ==================== 준비: 버튼과 창 크기 변화에 반응 연결하기 ====================

function bindControls() {
  $("collect").addEventListener("click", collectNow);
  $("ranges").addEventListener("click", changeRange);
  $("copy-badge").addEventListener("click", copyBadgeMarkdown);
  window.addEventListener("resize", () => requestAnimationFrame(renderChart));
}

function changeRange(event) {
  const button = event.target.closest("button");
  if (!button) return;
  state.rangeDays = Number(button.dataset.days);
  for (const b of $("ranges").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === button));
  renderChart();
  renderDayTable();
  loadRangeData().catch((error) => showStatus(`불러오기 실패: ${error.message}`, true));
}

// ==================== 불러오기: API에서 요약·일별·모델별·프로젝트별 데이터 받기 ====================

async function loadAndRender() {
  try {
    const [summary, months, days] = await Promise.all([fetchJson("/api/summary"), fetchJson("/api/months"), fetchJson("/api/days")]);
    Object.assign(state, { summary, months, days });
    renderAll();
    await loadRangeData();
  } catch (error) {
    showStatus(`불러오기 실패: ${error.message}`, true);
  }
}

// 모델별·프로젝트별은 서버에서 기간을 걸러 받아 온다.
async function loadRangeData() {
  const range = currentRange();
  const query = range.from ? `?from=${range.from}&to=${range.to}` : "";
  const [models, projects] = await Promise.all([fetchJson(`/api/models${query}`), fetchJson(`/api/projects${query}`)]);
  Object.assign(state, { models, projects });
  $("range-text").textContent = range.from ? `${range.from} ~ ${range.to}` : `${state.summary.firstDate ?? "-"} ~ ${state.summary.lastDate ?? "-"}`;
  renderModels();
  renderProjects();
}

function currentRange() {
  if (!state.rangeDays || !state.summary.lastDate) return {};
  const end = parseDate(state.summary.lastDate);
  return { from: toDateKey(addDays(end, -(state.rangeDays - 1))), to: state.summary.lastDate };
}

async function fetchJson(path, init) {
  const res = await fetch(path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

// ==================== 수집: 버튼으로 ccusage 실행 후 다시 그리기 ====================

async function collectNow() {
  const button = $("collect");
  button.disabled = true;
  showStatus("수집 중… (ccusage 실행에 수십 초 걸릴 수 있습니다)");
  try {
    const result = await fetchJson("/api/collect", { method: "POST" });
    showStatus(`수집 완료: 일별 ${result.changedDaily}행, 세션 ${result.changedSessions}행 갱신`);
    await Promise.all([loadAndRender(), loadDayDates().then(() => loadDay(state.dayDate))]);
  } catch (error) {
    showStatus(`수집 실패: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

function showStatus(message, isError = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", isError);
}

// ==================== 하루 사용량: 날짜 이동 연결하기 ====================

function bindDayControls() {
  $("day-date").addEventListener("change", (event) => event.target.value && loadDay(event.target.value));
  $("day-prev").addEventListener("click", () => moveDay(-1));
  $("day-next").addEventListener("click", () => moveDay(1));
  $("day-today").addEventListener("click", () => loadDay(todayKey()));
}

// 이전·다음 버튼은 사용 기록이 있는 날짜로만 건너뛴다.
function moveDay(direction) {
  const dates = state.dayDates.map((d) => d.date);
  const target = direction < 0 ? dates.filter((d) => d < state.dayDate).at(-1) : dates.find((d) => d > state.dayDate);
  if (target) loadDay(target);
}

// ==================== 하루 사용량: 그날 데이터 받기 ====================

async function loadDayDates() {
  state.dayDates = await fetchJson("/api/day-dates");
  const input = $("day-date");
  input.min = state.dayDates[0]?.date ?? "";
  input.max = todayKey();
}

async function loadDay(date) {
  try {
    state.dayDate = date;
    $("day-date").value = date;
    renderDay(await fetchJson(`/api/day?date=${date}`));
  } catch (error) {
    showStatus(`하루 사용량 불러오기 실패: ${error.message}`, true);
  }
}

// ==================== 하루 사용량: 요약·토큰 종류·모델·작업 그리기 ====================

function renderDay(day) {
  updateDayNavButtons();
  renderDayStats(day);
  renderTokenTypes(day);
  renderBarList($("day-models"), day.models.map((m) => ({ name: m.model, total: m.total, byProvider: { [m.provider]: m.total } })));
  renderDaySessions(day);
}

function updateDayNavButtons() {
  const dates = state.dayDates.map((d) => d.date);
  $("day-prev").disabled = !dates.some((d) => d < state.dayDate);
  $("day-next").disabled = !dates.some((d) => d > state.dayDate);
}

function renderDayStats(day) {
  const t = day.tokens;
  const fresh = t.input + t.output + t.cacheCreation;
  const tiles = [
    { label: "총 토큰", value: formatKorean(day.total), hint: day.total.toLocaleString("ko-KR") },
    { label: "새로 주고받은 양", value: formatKorean(fresh), hint: "캐시 읽기 제외" },
    { label: "AI가 생성한 출력", value: formatKorean(t.output), hint: t.output.toLocaleString("ko-KR") },
    { label: "작업", value: `${day.sessions.length}개`, hint: day.models.length ? `모델 ${day.models.length}종` : "사용 기록 없음" },
  ];
  $("day-stats").innerHTML = tiles
    .map((tile) => `<div class="card tile"><div class="label">${tile.label}</div><div class="value">${tile.value}</div><div class="hint">${tile.hint}</div></div>`)
    .join("");
}

// 토큰 종류는 한 덩어리를 나눈 것이므로 한 가지 색으로, 비중만 길이로 보여준다.
function renderTokenTypes(day) {
  const list = $("day-types");
  if (!day.total) {
    list.innerHTML = `<li class="empty">${dayEmptyMessage(day.date)}</li>`;
    return;
  }
  const max = Math.max(...TOKEN_TYPES.map((type) => day.tokens[type.key]), 1);
  list.innerHTML = TOKEN_TYPES.map((type) => {
    const value = day.tokens[type.key];
    return `<li>
      <span class="name">${type.name}</span>
      <span class="value">${formatKorean(value)}<small>${shareText(value, day.total)}</small></span>
      <span class="track single"><span class="seg" style="width:${(value / max) * 100}%"></span></span>
    </li>`;
  }).join("");
}

function renderDaySessions(day) {
  const list = $("day-sessions");
  const rows = [...day.sessions];
  if (day.unassigned > 0) rows.push({ title: "세션 정보 없음", project: "작업을 알 수 없는 사용량", total: day.unassigned, byProvider: {}, tokens: null, models: [] });
  if (!rows.length) {
    list.innerHTML = `<li class="empty">${dayEmptyMessage(day.date)}</li>`;
    return;
  }
  const max = rows[0].total || 1;
  list.innerHTML = rows.map((session) => renderSessionItem(session, max, day.total)).join("");
}

function renderSessionItem(session, max, dayTotal) {
  const meta = [session.project, AGENT_NAMES[session.agent], formatTimeSpan(session.firstAt, session.lastAt), session.models.map((m) => m.model).join(", ")]
    .filter(Boolean)
    .join(" · ");
  const segments = PROVIDERS.filter((p) => session.byProvider[p.name])
    .map((p) => `<span class="seg" style="width:${(session.byProvider[p.name] / max) * 100}%;background:${p.color}" title="${p.name} ${formatKorean(session.byProvider[p.name])}"></span>`)
    .join("");
  const split = session.tokens
    ? TOKEN_TYPES.map((type) => `${type.name.replace(/ \(.*\)/, "")} ${formatKorean(session.tokens[type.key])}`).join(" · ")
    : "";
  return `<li>
    <span class="title${session.title ? "" : " untitled"}" title="${escapeHtml(session.title || "제목 없음")}">${escapeHtml(session.title || "제목 없음")}</span>
    <span class="value">${formatKorean(session.total)} <small>${shareText(session.total, dayTotal)}</small></span>
    <span class="meta">${escapeHtml(meta)}</span>
    <span class="track">${segments}</span>
    ${split ? `<span class="split">${split}</span>` : ""}
  </li>`;
}

function dayEmptyMessage(date) {
  return date === todayKey()
    ? "오늘은 아직 수집된 사용량이 없습니다. 위의 '지금 수집'을 눌러 보세요."
    : "이날은 사용 기록이 없습니다.";
}

// 로그 시각은 UTC로 저장되어 있으므로 PC 시간대로 바꿔 보여준다.
function formatTimeSpan(firstAt, lastAt) {
  const format = (iso) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (firstAt && lastAt) return `${format(firstAt)}–${format(lastAt)}`;
  return lastAt ? `~${format(lastAt)}` : "";
}

function todayKey() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// ==================== 그리기: 화면 각 영역 채우기 ====================

function renderAll() {
  renderHeader();
  renderTiles();
  renderLegend();
  renderChart();
  renderDayTable();
  renderMonthTable();
  renderApiGuide();
}

function renderHeader() {
  const s = state.summary;
  $("period").textContent = s.firstDate
    ? `${s.firstDate} ~ ${s.lastDate} · 사용한 날 ${s.activeDays}일 · 마지막 집계 ${formatDateTime(s.updatedAt)}`
    : "아직 기록이 없습니다. '지금 수집'을 눌러 보세요.";
  $("note").textContent =
    `누적 토큰의 약 ${percent(s.totals.cacheRead, s.totals.total)}%는 캐시 읽기(이어지는 대화에서 앞 내용을 다시 읽은 양)입니다. ` +
    "ccusage가 읽을 수 있는 Claude Code·Codex 기록만 포함하며, 웹 채팅 사용량은 빠져 있습니다.";
}

function renderTiles() {
  const t = state.summary.totals;
  const tiles = [
    { label: "누적 토큰", value: formatKorean(t.total), hint: t.total.toLocaleString("ko-KR") },
    { label: "캐시 제외 입력+출력", value: formatKorean(t.input + t.output), hint: "실제로 새로 주고받은 양" },
    { label: "AI가 생성한 출력", value: formatKorean(t.output), hint: t.output.toLocaleString("ko-KR") },
    { label: "사용한 날", value: `${state.summary.activeDays}일`, hint: "기록이 있는 날짜 수" },
  ];
  $("tiles").innerHTML = tiles
    .map((tile) => `<div class="card tile"><div class="label">${tile.label}</div><div class="value">${tile.value}</div><div class="hint">${tile.hint}</div></div>`)
    .join("");
}

function renderLegend() {
  $("legend").innerHTML = visibleProviders()
    .map((p) => `<li><i style="background:${p.color}"></i>${p.name} ${formatKorean(state.summary.providers[p.name])}</li>`)
    .join("");
}

function visibleProviders() {
  return PROVIDERS.filter((p) => state.summary.providers[p.name]);
}

// ==================== 차트: 일별 제공사 누적 막대 그리기 ====================

function renderChart() {
  const container = $("chart");
  container.querySelector("svg")?.remove();
  const slots = buildCalendarSlots();
  if (!slots.length) return;

  const width = container.clientWidth;
  const plot = { width: width - MARGIN.left - MARGIN.right, height: CHART_HEIGHT - MARGIN.top - MARGIN.bottom };
  const yMax = niceMax(Math.max(...slots.map((s) => s.day?.totalTokens ?? 0)));
  const band = plot.width / slots.length;

  const svg = createSvg("svg", { viewBox: `0 0 ${width} ${CHART_HEIGHT}`, role: "img", "aria-label": "일별 토큰 사용량 막대 차트" });
  drawGrid(svg, plot, yMax);
  drawMonthLabels(svg, slots, band);
  slots.forEach((slot, i) => drawBar(svg, slot, i, band, plot, yMax));
  container.prepend(svg);
}

// 사용하지 않은 날도 빈칸으로 두어, 막대 간격이 실제 날짜 간격과 같게 만든다.
function buildCalendarSlots() {
  if (!state.days.length) return [];
  const byDate = new Map(state.days.map((d) => [d.date, d]));
  const end = parseDate(state.days.at(-1).date);
  const start = state.rangeDays ? addDays(end, -(state.rangeDays - 1)) : parseDate(state.days[0].date);
  const slots = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const key = toDateKey(date);
    slots.push({ date: key, day: byDate.get(key) });
  }
  return slots;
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

function drawMonthLabels(svg, slots, band) {
  const minGap = 36;
  let lastX = -Infinity;
  slots.forEach((slot, i) => {
    const isMonthStart = slot.date.endsWith("-01") || i === 0;
    const x = MARGIN.left + i * band;
    if (!isMonthStart || x - lastX < minGap) return;
    const label = createSvg("text", { class: "axis", x, y: CHART_HEIGHT - 6 });
    label.textContent = `${Number(slot.date.slice(5, 7))}월`;
    svg.append(label);
    lastX = x;
  });
}

function drawBar(svg, slot, index, band, plot, yMax) {
  const gap = band > 4 ? 2 : 1;
  const barWidth = Math.max(1, band - gap);
  const x = MARGIN.left + index * band + gap / 2;
  const baseline = MARGIN.top + plot.height;

  if (slot.day) drawStack(svg, slot.day, x, barWidth, baseline, plot.height / yMax);
  drawHitArea(svg, slot, MARGIN.left + index * band, band, plot);
}

// 아래부터 제공사 순서대로 쌓고, 조각 사이에 표면색 틈(1px)을 두며, 맨 위 조각만 모서리를 둥글린다.
function drawStack(svg, day, x, barWidth, baseline, scale) {
  const segments = PROVIDERS.map((p) => ({ ...p, value: day.byProvider?.[p.name] ?? 0 })).filter((s) => s.value > 0);
  let y = baseline;
  segments.forEach((segment, i) => {
    const height = segment.value * scale;
    const isTop = i === segments.length - 1;
    const drawn = isTop || height <= 2 ? height : height - 1;
    svg.append(createSvg("path", { d: barPath(x, y - height, barWidth, drawn, isTop), fill: segment.color }));
    y -= height;
  });
}

function barPath(x, top, width, height, roundTop) {
  const r = roundTop ? Math.min(4, width / 2, height) : 0;
  const bottom = top + height;
  return `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + width - r} Q${x + width},${top} ${x + width},${top + r} V${bottom} Z`;
}

// ==================== 차트 상호작용: 막대 위에 올리면 그날 내역 보여주기 ====================

function drawHitArea(svg, slot, x, band, plot) {
  const hit = createSvg("rect", { class: "hit", x, y: MARGIN.top, width: Math.max(band, 1), height: plot.height });
  hit.addEventListener("pointerenter", (event) => showTooltip(event, slot, hit));
  hit.addEventListener("pointermove", (event) => moveTooltip(event));
  hit.addEventListener("pointerleave", () => hideTooltip(hit));
  svg.append(hit);
}

function showTooltip(event, slot, hit) {
  hit.classList.add("active");
  const tooltip = $("tooltip");
  const rows = slot.day
    ? visibleProviders()
        .filter((p) => slot.day.byProvider?.[p.name])
        .map((p) => `<div class="row"><span><i style="background:${p.color}"></i>${p.name}</span><span>${formatKorean(slot.day.byProvider[p.name])}</span></div>`)
        .join("") + `<div class="row"><span>합계</span><strong>${formatKorean(slot.day.totalTokens)}</strong></div>`
    : `<div class="row"><span>사용 기록 없음</span></div>`;
  tooltip.innerHTML = `<strong>${slot.date}</strong>${rows}`;
  tooltip.style.display = "block";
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

// ==================== 표: 일별·월별 수치 보여주기 ====================

function renderDayTable() {
  const slots = buildCalendarSlots().filter((s) => s.day).reverse();
  const providers = visibleProviders();
  const head = `<thead><tr><th>날짜</th>${providers.map((p) => `<th class="num">${p.name}</th>`).join("")}<th class="num">합계</th></tr></thead>`;
  const body = slots
    .map(({ day }) => `<tr><td>${day.date}</td>${providers.map((p) => `<td class="num">${formatKorean(day.byProvider?.[p.name] ?? 0)}</td>`).join("")}<td class="num">${formatKorean(day.totalTokens)}</td></tr>`)
    .join("");
  $("day-table").innerHTML = head + `<tbody>${body}</tbody>`;
}

function renderMonthTable() {
  const providers = visibleProviders();
  const head = `<thead><tr><th>월</th><th class="num">사용일</th>${providers.map((p) => `<th class="num">${p.name}</th>`).join("")}<th class="num">합계</th></tr></thead>`;
  const body = [...state.months]
    .reverse()
    .map((m) => `<tr><td>${m.month}</td><td class="num">${m.activeDays}일</td>${providers.map((p) => `<td class="num">${formatKorean(m.providers?.[p.name] ?? 0)}</td>`).join("")}<td class="num"><strong>${formatKorean(m.total)}</strong></td></tr>`)
    .join("");
  $("month-table").innerHTML = head + `<tbody>${body}</tbody>`;
}

// ==================== 막대 목록: 모델별·프로젝트별 비중 보여주기 ====================

function renderModels() {
  const rows = state.models.map((m) => ({
    name: m.model,
    note: `${m.provider} · ${m.activeDays}일`,
    total: m.total,
    byProvider: { [m.provider]: m.total },
  }));
  renderBarList($("model-bars"), rows);
  renderModelTable();
}

function renderProjects() {
  const rows = state.projects.map((p) => ({
    name: p.name,
    title: p.path,
    note: p.sessions ? `세션 ${p.sessions}개` : "",
    total: p.total,
    byProvider: p.byProvider,
  }));
  renderBarList($("project-bars"), rows);
}

// 막대 길이는 1위 항목 기준, 막대 안은 제공사별로 나눠 색을 칠한다.
function renderBarList(list, rows) {
  if (!rows.length) {
    list.innerHTML = `<li class="empty">이 기간에는 기록이 없습니다.</li>`;
    return;
  }
  const max = rows[0].total || 1;
  const whole = rows.reduce((sum, row) => sum + row.total, 0) || 1;
  list.innerHTML = rows
    .map((row) => {
      const segments = PROVIDERS.filter((p) => row.byProvider[p.name])
        .map((p) => {
          const width = (row.byProvider[p.name] / max) * 100;
          return `<span class="seg" style="width:${width}%;background:${p.color}" title="${p.name} ${formatKorean(row.byProvider[p.name])}"></span>`;
        })
        .join("");
      return `<li title="${escapeHtml(row.title ?? row.name)}">
        <span class="name">${escapeHtml(row.name)}<small>${escapeHtml(row.note ?? "")}</small></span>
        <span class="value">${formatKorean(row.total)}<small>${shareText(row.total, whole)}</small></span>
        <span class="track">${segments}</span>
      </li>`;
    })
    .join("");
}

function renderModelTable() {
  const head = `<thead><tr><th>모델</th><th class="num">입력</th><th class="num">출력</th><th class="num">캐시 쓰기</th><th class="num">캐시 읽기</th><th class="num">합계</th></tr></thead>`;
  const body = state.models
    .map(
      (m) => `<tr><td><i class="dot" style="background:${PROVIDER_COLOR[m.provider] ?? PROVIDER_COLOR["기타"]}"></i>${escapeHtml(m.model)}</td>
        <td class="num">${formatKorean(m.input)}</td><td class="num">${formatKorean(m.output)}</td>
        <td class="num">${formatKorean(m.cacheCreation)}</td><td class="num">${formatKorean(m.cacheRead)}</td>
        <td class="num"><strong>${formatKorean(m.total)}</strong></td></tr>`,
    )
    .join("");
  $("model-table").innerHTML = head + `<tbody>${body}</tbody>`;
}

function shareText(part, whole) {
  if (!part) return "0%";
  const exact = (part / whole) * 100;
  if (exact < 1) return "<1%";
  if (exact > 99 && part < whole) return ">99%";
  return `${percent(part, whole)}%`;
}

function escapeHtml(text) {
  return String(text).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ==================== API 안내: 주소·배지·호출 예시 보여주기 ====================

function renderApiGuide() {
  const origin = location.origin;
  const endpoints = [
    ["/api/summary", "누적 합계·기간·제공사별"],
    ["/api/months", "월별 합계"],
    ["/api/days?from=2026-11-01", "일별 기록 (from·to 생략 가능)"],
    ["/api/models", "모델별 합계 (from·to 가능)"],
    ["/api/projects", "프로젝트별 합계 (from·to 가능)"],
    ["/api/badge.svg", "누적 토큰 배지 (SVG)"],
  ];
  $("api-list").innerHTML = endpoints
    .map(([path, desc]) => `<div class="api-item"><code><a href="${path}" target="_blank">GET ${path}</a></code><span class="desc">${desc}</span></div>`)
    .join("");
  $("badge").src = `/api/badge.svg?t=${Date.now()}`;
  $("curl-example").textContent = `curl ${origin}/api/summary`;
}

async function copyBadgeMarkdown() {
  const markdown = `![AI 토큰](${location.origin}/api/badge.svg)`;
  try {
    await navigator.clipboard.writeText(markdown);
    showStatus("배지 Markdown을 복사했습니다. (localhost 주소라 내 PC에서만 보입니다)");
  } catch {
    showStatus(markdown);
  }
}

// ==================== 도구: 날짜 계산, 눈금, SVG 요소 만들기 ====================

function parseDate(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addDays(date, amount) {
  return new Date(date.getTime() + amount * 86400000);
}

function toDateKey(date) {
  return date.toISOString().slice(0, 10);
}

// 최댓값을 1·2·4·6·8·10 × 10^n 중 가장 가까운 값으로 올려, 4등분 눈금이 깔끔하게 떨어지게 한다.
function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 6, 8, 10].find((s) => s * power >= value);
  return step * power;
}

function createSvg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
