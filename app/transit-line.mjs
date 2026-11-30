// 귀가편 노선 띠 공통 계산(11-30). 9호선과 6211 이 같이 쓴다.
// 노선은 역(정류장) 번호 실수 좌표다(역 i = i). dir 은 진행 방향: 번호가 커지면 +1, 줄어들면 -1.
// 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (T1~T6)

/** 9호선 개화 방면은 역 번호가 줄어드는 방향이다(개화 901, 중앙보훈병원 938) */
export const TO_GAEHWA = -1;

// 열차 상태별로 역에서 진행 방향으로 얼마나 가 있는지. 실제 데이터를 보면서 고친다(설계 §5.1)
// 3 전역출발: 앞 역을 떠나 이 역으로 오는 중 / 0 진입 / 1 도착 / 2 출발
const STATUS_AHEAD = { 3: -0.7, 0: -0.2, 1: 0, 2: 0.2 };
const ORDER = ['3', '0', '1', '2'];

/** 상태가 그대로일 때 앞으로 가는 속도(역 / 초). 역 사이 약 1분 30초 */
export const CREEP_PER_SEC = 0.01;
export const EASE_MS = 2000;
export const WINDOW_SPAN = 3;

/** 역 번호와 상태로 띠 위 목표 위치 */
export function targetPos(station, status, dir) {
  return station + (STATUS_AHEAD[status] ?? 0) * dir;
}

/** 지금 상태 다음 단계의 위치. 출발(2) 다음은 다음 역의 전역출발(3) */
export function nextRef(station, status, dir) {
  const i = ORDER.indexOf(String(status));
  if (i < 0) return targetPos(station, status, dir);
  if (i === ORDER.length - 1) return targetPos(station + dir, '3', dir);
  return targetPos(station, ORDER[i + 1], dir);
}

/** 열차가 뒤로 가는 표시는 하지 않는다. 새 목표가 진행 반대쪽이면 지금 자리에 머문다 */
export function keepForward(shown, target, dir) {
  if (shown == null) return target;
  return (target - shown) * dir < 0 ? shown : target;
}

/** 상태가 그대로인 동안 천천히 전진하되 다음 기준 위치를 넘지 않는다 */
export function creep(pos, station, status, dir, elapsedSec) {
  const limit = nextRef(station, status, dir);
  // 늦게 온 응답이라 다음 기준 위치가 이미 지나 있으면 그 자리에 머문다(뒤로 끌어당기지 않는다, codex P2 11-30)
  if ((limit - pos) * dir <= 0) return pos;
  const moved = pos + dir * CREEP_PER_SEC * Math.max(0, elapsedSec);
  return (limit - moved) * dir < 0 ? limit : moved;
}

/** 보간 한 걸음(ease-out). from 에서 to 까지 EASE_MS 동안 */
export function easeStep(from, to, elapsedMs, durMs = EASE_MS) {
  const t = Math.min(1, Math.max(0, elapsedMs / durMs));
  if (t === 1) return to;
  return from + (to - from) * (1 - (1 - t) ** 3);
}

/** 기준역 앞뒤 WINDOW_SPAN 역 안에 있는지 */
export function inWindow(pos, center, span = WINDOW_SPAN) {
  return Math.abs(pos - center) <= span + 1e-9;
}
