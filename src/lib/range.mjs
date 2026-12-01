// API 요청의 기간 조건을 읽어 { from, to } 로 바꾼다.
//
//   ?from=2026-11-01&to=2026-11-30   날짜 직접 지정 (둘 중 하나만 써도 됨)
//   ?period=30d                      오늘까지 최근 N일 (1d ~ 3650d)
//   ?period=all                      전체 (기본값)
//   ?month=2026-11                   한 달

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const PERIOD_PATTERN = /^(\d{1,4})d$/;

export class RangeError400 extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = "invalid_range";
  }
}

// ==================== 읽기: 세 가지 기간 지정 방식 중 하나 고르기 ====================

export function parseRange(params, today = localToday()) {
  const ways = [params.has("from") || params.has("to"), params.has("period"), params.has("month")].filter(Boolean);
  if (ways.length > 1) throw new RangeError400("from·to, period, month 중 하나만 지정하세요.");

  if (params.has("month")) return monthRange(params.get("month"));
  if (params.has("period")) return periodRange(params.get("period"), today);
  return parseDateRange(params.get("from"), params.get("to"));
}

// 내부 API(from·to만 받음)도 같은 검사를 쓴다.
export function parseDateRange(from, to) {
  for (const [name, value] of [["from", from], ["to", to]]) {
    if (value) parseDate(value, name);
  }
  if (from && to && from > to) throw new RangeError400("from이 to보다 늦습니다.");
  return { from: from || undefined, to: to || undefined };
}

// 날짜 하나 검사: YYYY-MM-DD 형식이면서 실제로 있는 날짜(2월 30일 같은 날은 거부)
export function parseDate(value, name = "date") {
  if (!isValidDate(value)) throw new RangeError400(`${name} 값은 YYYY-MM-DD 형식의 실제 날짜여야 합니다.`);
  return value;
}

function periodRange(period, today) {
  if (period === "all") return {};
  const match = PERIOD_PATTERN.exec(period);
  const days = match ? Number(match[1]) : 0;
  if (days < 1 || days > 3650) throw new RangeError400("period는 1d ~ 3650d 또는 all 이어야 합니다.");
  return { from: shiftDate(today, -(days - 1)), to: today };
}

function monthRange(month) {
  const match = MONTH_PATTERN.exec(month ?? "");
  const monthNumber = match ? Number(match[2]) : 0;
  if (monthNumber < 1 || monthNumber > 12) throw new RangeError400("month는 YYYY-MM 형식이어야 합니다.");
  const lastDay = new Date(Date.UTC(Number(match[1]), monthNumber, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

// ==================== 날짜 도구: 검사, 이동, 나열 ====================

function isValidDate(value) {
  return DATE_PATTERN.test(value) && toKey(parseKey(value)) === value;
}

export function localToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function shiftDate(key, days) {
  const date = parseKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return toKey(date);
}

export function listDates(from, to) {
  const dates = [];
  for (let key = from; key <= to; key = shiftDate(key, 1)) dates.push(key);
  return dates;
}

function parseKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toKey(date) {
  return date.toISOString().slice(0, 10);
}
