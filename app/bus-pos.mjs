// 6211 버스 노선 띠 계산(11-30). 서울시 버스위치(getBusPosByRtid) 응답을 띠에 놓을 차량으로 바꾼다.
// 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (B1~B6)
// 실제 응답 확인(2026-11-30): sectOrd = 마지막으로 지난 정류장 순번, sectDist / fullSectDist 는 km, 회차점(56 상왕십리역)은 띠 밖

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
      low: r.busType === '1',
      last: r.islastyn === '1',
    }));
}

/** 띠 하나의 상태: 실패, 빈 상태, 차량 있음 */
export function busState(result) {
  const window = BUS_WINDOW;
  if (!result?.ok) return { kind: 'fail', message: '6211 위치를 못 받았어요', window, trains: [] };
  const trains = busTrains(result.rows).filter((t) => t.pos >= window.from && t.pos <= window.to);
  if (!trains.length) return { kind: 'empty', message: '회사 앞 근처에 6211 이 없어요', window, trains };
  return { kind: 'ok', message: null, window, trains };
}
