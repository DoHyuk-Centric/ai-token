// 숫자와 날짜를 읽기 쉽게 바꾼다.
// Node와 브라우저(로컬 대시보드)가 같은 파일을 쓰므로 node: 모듈을 가져오지 않는다.

// ==================== 숫자: 토큰 수를 억·만 단위로 줄이기 ====================

export function formatKorean(n) {
  if (n >= 1e8) return `${trimDecimal(n / 1e8)}억`;
  if (n >= 1e4) return `${trimDecimal(n / 1e4)}만`;
  return n.toLocaleString("ko-KR");
}

function trimDecimal(value) {
  return value >= 100 ? Math.round(value).toLocaleString("ko-KR") : String(Math.round(value * 10) / 10);
}

export function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

// ==================== 날짜: 기간 길이와 표시용 시각 만들기 ====================

export function countMonths(firstDate, lastDate) {
  if (!firstDate || !lastDate) return 0;
  const [y1, m1] = firstDate.split("-").map(Number);
  const [y2, m2] = lastDate.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

export function formatDateTime(iso) {
  return iso ? new Date(iso).toLocaleString("ko-KR") : "-";
}
