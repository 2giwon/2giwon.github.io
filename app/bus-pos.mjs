// 6211 버스 노선 띠 계산(11-30). 서울시 버스위치(getBusPosByRtid) 응답을 띠에 놓을 차량으로 바꾼다.
// 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (B1~B6)
// 실제 응답 확인(2026-11-30): sectOrd = 마지막으로 지난 정류장 순번, sectDist / fullSectDist 는 km, 회차점(56 상왕십리역)은 띠 밖

import { advance } from './transit-line.mjs';
import { kstTime } from './subway.mjs';

export const BUS_FIELDS = ['sectOrd', 'sectDist', 'fullSectDist', 'stopFlag', 'plainNo', 'busType', 'islastyn', 'dataTm'];

/** 띠: 회사 앞(80) 기준, 오는 쪽 3개 정류장(77)부터 노들역(83)까지. 정류장 순번이 커지는 쪽으로 간다 */
export const BUS_WINDOW = { base: 80, from: 77, to: 83 };
export const TO_NODEUL = 1;

/** 띠에 쓰는 짧은 정류장 이름(도착정보 API 2026-11-30 09:32 응답 기준) */
export const BUS_STOP_NAMES = {
  77: '중경고', 78: '신용산초', 79: '이촌역', 80: '회사 앞', 81: '스카이스위트', 82: '노들섬', 83: '노들역',
};

/**
 * 서울시 응답을 칸 8개짜리 차량 목록으로 줄인다(Worker 가 쓴다).
 * 정상은 msgHeader.headerCd "0". 차량이 없으면 itemList 가 null 이나 빈 배열이다.
 * 키 오류는 공공데이터포털 문지기가 { error, message, status: 401 } 로 돌려준다
 */
export function slimBusPos(raw) {
  const head = raw?.msgHeader;
  if (head?.headerCd !== '0') {
    return { ok: false, error: head?.headerMsg ?? raw?.message ?? raw?.error ?? '서울시 버스 API 오류' };
  }
  const list = Array.isArray(raw?.msgBody?.itemList) ? raw.msgBody.itemList : [];
  return { ok: true, rows: list.map((r) => Object.fromEntries(BUS_FIELDS.map((k) => [k, r[k] ?? null]))) };
}

/** 띠 위 위치: 구간 순번 + 구간 안 진행률(0~0.99). 정류장 도착 표시면 그 정류장에 맞춘다 */
export function busPos(r) {
  const ord = Number(r.sectOrd);
  if (r.stopFlag === '1') return ord;
  const dist = Number(r.sectDist);
  const full = Number(r.fullSectDist);
  if (!(full > 0) || !(dist >= 0)) return ord;
  return ord + Math.min(0.99, dist / full);
}

export function busTrains(rows) {
  return (rows ?? [])
    .filter((r) => r.plainNo && Number.isFinite(Number(r.sectOrd)))
    .map((r) => ({
      key: String(r.plainNo),
      no: String(r.plainNo).slice(-4),
      station: Number(r.sectOrd),
      pos: busPos(r),
      // 위치를 잰 시각과 정류장 도착 표시. 추측 이동(12-01)이 쓴다
      seenAt: kstTime(r.dataTm),
      stopped: r.stopFlag === '1',
      low: r.busType === '1',
      last: r.islastyn === '1',
    }));
}

// 추측 이동(12-01). 실측(12-01 08:44~08:46, 70사8011): 위치는 15~25초마다 새로 재고, 받을 때 이미 10~20초 지나 있다.
// 한 정류장 구간을 약 1분 40초에 갔다
/** 모를 때 쓰는 평소 속도(정류장 / 초) */
export const BUS_SPEED = 0.01;
const BUS_SPEED_MAX = 0.03;

/** 같은 버스의 앞선 관측(prev)과 지금 관측(cur)으로 잰 속도. 잴 수 없으면 null */
export function busSpeed(prev, cur) {
  if (!prev || prev.seenAt == null || cur.seenAt == null || cur.seenAt <= prev.seenAt) return null;
  const v = (cur.pos - prev.pos) / ((cur.seenAt - prev.seenAt) / 1000);
  if (!(v >= 0)) return null;
  return Math.min(BUS_SPEED_MAX, v);
}

/** 6211: 받은 위치에서 sec 초 지난 지금의 추측 위치. 정류장에 서 있으면 그 자리, 다음 정류장을 넘지 않는다 */
export function busEstimate(t, sec, prev) {
  if (t.stopped) return t.pos;
  return advance(t.pos, busSpeed(prev, t) ?? BUS_SPEED, sec, Math.floor(t.pos) + 1, 1);
}

/** 띠 하나의 상태: 실패, 빈 상태, 차량 있음 */
export function busState(result) {
  const window = BUS_WINDOW;
  if (!result?.ok) return { kind: 'fail', message: '6211 위치를 못 받았어요', window, trains: [] };
  const trains = busTrains(result.rows).filter((t) => t.pos >= window.from && t.pos <= window.to);
  if (!trains.length) return { kind: 'empty', message: '회사 앞 근처에 6211 이 없어요', window, trains };
  return { kind: 'ok', message: null, window, trains };
}
