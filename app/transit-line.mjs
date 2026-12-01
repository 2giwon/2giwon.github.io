// 귀가편 노선 띠 공통 계산(11-30). 9호선과 6211 이 같이 쓴다.
// 노선은 역(정류장) 번호 실수 좌표다(역 i = i). dir 은 진행 방향: 번호가 커지면 +1, 줄어들면 -1.
// 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (T1~T6)

/** 9호선 개화 방면은 역 번호가 줄어드는 방향이다(개화 901, 중앙보훈병원 938) */
export const TO_GAEHWA = -1;

// 열차 상태별로 역에서 진행 방향으로 얼마나 가 있는지. 실제 데이터를 보면서 고친다(설계 §5.1)
// 3 전역출발: 앞 역을 떠나 이 역으로 오는 중 / 0 진입 / 1 도착 / 2 출발
const STATUS_AHEAD = { 3: -0.7, 0: -0.2, 1: 0, 2: 0.2 };

export const WINDOW_SPAN = 3;

/** 역 번호와 상태로 띠 위 목표 위치 */
export function targetPos(station, status, dir) {
  return station + (STATUS_AHEAD[status] ?? 0) * dir;
}

/** 열차가 뒤로 가는 표시는 하지 않는다. 새 목표가 진행 반대쪽이면 지금 자리에 머문다 */
export function keepForward(shown, target, dir) {
  if (shown == null) return target;
  return (target - shown) * dir < 0 ? shown : target;
}

// 추측 이동(12-01). 받은 위치는 이미 10~35초 지난 위치이고, 서울시 데이터는 상태가 바뀔 때만 바뀐다.
// 그래서 "마지막으로 확인한 위치 + 그 뒤로 지난 시간 x 평소 속도"로 지금 위치를 그린다.
// 실측(12-01 08:42~08:47, 개화 방면): 출발 → 다음 역 진입 24~61초, 진입 → 도착 10~54초, 도착 → 출발 30초~2분 이상.
// 전역출발(3)은 4분 동안 한 번도 오지 않았다. 출발 다음은 바로 다음 역 진입이다.
// 틀리면 실제보다 살짝 앞서게 맞춘다. "가깝다"고 보고 서두르는 편이 "멀다"고 보고 늦는 편보다 안전하다

/** 달리는 중(전역출발, 출발) 속도: 역 간격 / 초. 출발 자리에서 다음 진입 자리까지 0.6 을 30초에 */
export const RUN_PER_SEC = 0.02;
/** 진입 뒤 도착까지 속도: 0.2 를 20초에 */
export const APPROACH_PER_SEC = 0.01;
/**
 * 새 위치를 받았을 때 뒤처진 화면이 따라잡는 속도(역 간격 또는 버스 구간 / 초). 추측이 가는 만큼에 더해 이만큼 더 간다.
 * 처음에는 "4초 안에 다 따라잡기"였는데, 출발 소식이 늦게 오면 역 간격 0.5를 4초에 가서 튀어 보였다(12-01 화면 기록)
 */
export const CATCH_PER_SEC = 0.05;
/** 도착(정차 중) 뒤 이만큼 지나면 천천히 내보낸다. 실측: 도착에서 출발 소식까지 보통 약 70초, 길면 2분 반 넘게 */
export const DWELL_SEC = 60;
/** 정차가 길어질 때 내보내는 속도와 한도(역 간격). 급행을 기다리는 긴 정차에 너무 멀리 가지 않게 0.4 앞까지만 */
const DWELL_PER_SEC = 0.01;
const DWELL_LIMIT = 0.4;
/** 이보다 오래된 데이터는 이만큼만 지난 것으로 본다(폰 시계가 크게 틀린 경우 대비) */
export const MAX_AGE_SEC = 180;

/** 상태별 추측 한도: 전역출발은 그 역 진입 자리, 진입과 도착은 그 역, 출발은 다음 역 진입 자리 */
export function aheadLimit(station, status, dir) {
  const s = String(status);
  if (s === '3') return targetPos(station, '0', dir);
  if (s === '2') return targetPos(station + dir, '0', dir);
  return station;
}

const SPEED = { 3: RUN_PER_SEC, 2: RUN_PER_SEC, 0: APPROACH_PER_SEC, 1: 0 };

/** 진행 방향으로 pos 에서 speed x sec 만큼 가되 limit 을 넘지 않는다. 뒤로 끌어당기지 않는다 */
export function advance(pos, speed, sec, limit, dir) {
  if ((limit - pos) * dir <= 0) return pos;
  const moved = pos + dir * speed * Math.max(0, sec);
  return (limit - moved) * dir < 0 ? limit : moved;
}

/** 9호선: 받은 위치(pos0)에서 sec 초 지난 지금의 추측 위치 */
export function subwayEstimate(pos0, station, status, dir, sec) {
  if (String(status) === '1') {
    // 정차 중: 60초까지는 그 역. 그 뒤 출발 소식이 늦게 와도 한꺼번에 튀지 않게 미리 천천히 내보낸다(12-01 화면 기록의 9064)
    return advance(pos0, DWELL_PER_SEC, sec - DWELL_SEC, station + DWELL_LIMIT * dir, dir);
  }
  return advance(pos0, SPEED[String(status)] ?? 0, sec, aheadLimit(station, status, dir), dir);
}

/**
 * 새 위치를 받은 뒤 그릴 위치. shown0 은 받는 순간 화면 위치, est0 은 그 순간의 추측, estNow 는 지금의 추측.
 * - 화면이 뒤처져 있으면 추측보다 CATCH_PER_SEC 만큼 더 빨리 가서 차이를 줄인다(예전에는 2초 만에 확 옮겼다)
 * - 화면이 앞서 있으면 추측이 지나갈 때까지 그 자리에서 기다린다. 뒤로 가는 표시는 하지 않는다
 */
export function follow({ shown0, est0, estNow, dir, sinceMs }) {
  if (shown0 == null) return estNow;
  const gap = (est0 - shown0) * dir; // 진행 방향으로 뒤처진 양
  if (gap <= 0) return keepForward(shown0, estNow, dir);
  // 일정한 속도로 따라잡는다. 처음에 확 당기는 방식(ease-out)은 정류장 출발 직후 버스가 1초에 0.22 를 튀었다(12-01 실측)
  const left = Math.max(0, gap - CATCH_PER_SEC * Math.max(0, sinceMs / 1000));
  return keepForward(shown0, estNow - left * dir, dir);
}

/**
 * 차량별 추측 위치를 들고 있는 추적기. estimate(차량, 지난 초, 앞선 관측) → 추측 위치.
 * 차량은 { pos, seenAt(데이터 시각 ms 또는 null) } 을 가진다. 시각은 모두 Date.now() 기준 ms
 */
export function makeTracker({ dir, estimate }) {
  const items = new Map(); // key → { item, prev, t0, shown0, est0 }
  const ageSec = (item, now) => (item.seenAt == null ? 0 : Math.min(MAX_AGE_SEC, Math.max(0, (now - item.seenAt) / 1000)));
  const estAt = (e, now) => estimate(e.item, ageSec(e.item, now), e.prev);
  const positionAt = (key, now) => {
    const e = items.get(key);
    if (!e) return null;
    const pos = follow({ shown0: e.shown0, est0: e.est0, estNow: estAt(e, now), dir, sinceMs: now - e.t0 });
    // 폰 시계가 뒤로 맞춰지면 지난 시간이 줄어든다. 마지막으로 그린 위치보다 뒤로 가지 않게 막는다(codex P2 12-01)
    e.last = keepForward(e.last, pos, dir);
    return e.last;
  };
  return {
    update(key, item, now) {
      const old = items.get(key);
      const shown0 = old ? positionAt(key, now) : null;
      // 같은 데이터를 또 받으면 속도 계산용 앞선 관측은 그대로 둔다
      const same = old && old.item.seenAt === item.seenAt && old.item.pos === item.pos;
      const prev = same ? old.prev : (old?.item ?? null);
      const e = { item, prev, t0: now, shown0, est0: 0, last: shown0 };
      e.est0 = estAt(e, now);
      items.set(key, e);
    },
    positionAt,
    forget: (key) => items.delete(key),
    clear: () => items.clear(),
    keys: () => items.keys(),
  };
}

/** 기준역 앞뒤 WINDOW_SPAN 역 안에 있는지 */
export function inWindow(pos, center, span = WINDOW_SPAN) {
  return Math.abs(pos - center) <= span + 1e-9;
}
