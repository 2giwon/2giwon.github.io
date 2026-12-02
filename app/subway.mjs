// 9호선 노선 띠 계산(11-30). 서울 열린데이터광장 실시간 열차 위치(realtimePosition) 응답을 띠에 놓을 열차로 바꾼다.
// 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (S1~S7)
// 실제 응답 확인(2026-11-30): updnLine "0" = 개화 방면, directAt "1" = 급행, statnId 끝 세 자리 = 역 순서(개화 901 ~ 중앙보훈병원 938)

import { targetPos, inWindow, TO_GAEHWA, WINDOW_SPAN } from './transit-line.mjs';

export const SUBWAY_FIELDS = ['trainNo', 'statnId', 'updnLine', 'trainSttus', 'directAt', 'lstcarAt', 'recptnDt'];
export const NODEUL = 918;
export const DONGJAK = 920;

/** 9호선 역 이름(statnId 끝 세 자리). 띠에 보이는 노량진 근처만이 아니라 기준역 앞뒤 3역이 들어가는 범위를 모두 둔다 */
export const STATION_NAMES = {
  905: '마곡나루', 906: '양천향교', 907: '가양', 908: '증미', 909: '등촌', 910: '염창', 911: '신목동', 912: '선유도', 913: '당산', 914: '국회의사당', 915: '여의도', 916: '샛강', 917: '노량진', 918: '노들', 919: '흑석',
  920: '동작', 921: '구반포', 922: '신반포', 923: '고속터미널', 924: '사평',
};

/**
 * 서울시 응답을 칸 7개짜리 열차 목록으로 줄인다(Worker 가 쓴다).
 * 정상은 errorMessage.code INFO-000, "해당하는 데이터가 없습니다"는 INFO-200(빈 목록). 그 밖의 맨 위 code 는 오류다
 */
export function slimSubway(raw) {
  const head = raw?.errorMessage ?? raw;
  const code = head?.code;
  if (code === 'INFO-200') return { ok: true, rows: [] };
  if (code !== 'INFO-000' || !Array.isArray(raw?.realtimePositionList)) {
    return { ok: false, error: head?.message ?? '서울시 지하철 API 오류' };
  }
  const rows = raw.realtimePositionList.map((r) => Object.fromEntries(SUBWAY_FIELDS.map((k) => [k, r[k] ?? null])));
  return { ok: true, rows };
}

/** 서울시 시각 글자("2026-12-01 08:43:50", 한국 시각)를 ms 로. 못 읽으면 null */
export function kstTime(text) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})[ T]?(\d{2}):?(\d{2}):?(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 같은 열차가 여러 줄이면 상태가 바뀐 시각(recptnDt)이 가장 늦은 줄 하나만 남긴다. 시각이 같으면 먼저 나온 줄.
 * 4호선 실제 응답(12-02 08:30)에 같은 열차가 두 줄씩 왔다(4539 동작 도착과 출발, 4305 는 똑같은 줄 두 번). 9호선은 중복이 없었다
 */
function latestPerTrain(rows) {
  const best = new Map();
  for (const r of rows) {
    const key = String(r.trainNo);
    const prev = best.get(key);
    if (!prev || (kstTime(r.recptnDt) ?? -Infinity) > (kstTime(prev.recptnDt) ?? -Infinity)) best.set(key, r);
  }
  return [...best.values()];
}

/**
 * 한 방면 열차만 띠에 놓을 모양으로. 9호선은 updn "0" 개화 방면(번호 줄어듦), "1" 중앙보훈병원 방면(번호 커짐).
 * expressNote: 급행에 붙일 글(9호선은 "증미 통과", 4호선은 없음)
 */
function directionTrains(rows, updn, dir, expressNote = '증미 통과') {
  // 방면을 먼저 고르고 중복을 지운다. 같은 번호가 두 방면에 다 있으면 방면마다 따로 본다(리뷰 P2 12-02)
  return latestPerTrain((rows ?? []).filter((r) => r.updnLine === updn && /^\d+$/.test(String(r.statnId ?? ''))))
    .map((r) => {
      const station = Number(String(r.statnId).slice(-3));
      const express = r.directAt === '1';
      return {
        no: String(r.trainNo),
        station,
        status: String(r.trainSttus),
        pos: targetPos(station, String(r.trainSttus), dir),
        // 이 상태가 된 시각. 추측 이동(12-01)이 여기서부터 지난 시간을 잰다
        seenAt: kstTime(r.recptnDt),
        express,
        last: r.lstcarAt === '1',
        // 집 역 증미역(908)에는 급행이 서지 않는다
        note: express ? expressNote : null,
      };
    });
}

/** 퇴근편: 개화 방면 */
export const gaehwaTrains = (rows) => directionTrains(rows, '0', TO_GAEHWA);

/** 출근편(11-30): 증미역에서 중앙보훈병원 방면. 기준역은 늘 증미역 */
export const JEUNGMI = 908;
export const TO_BOHUN = 1;
export const MORNING = { updn: '1', dir: TO_BOHUN, window: { base: JEUNGMI, from: JEUNGMI - WINDOW_SPAN, to: JEUNGMI + WINDOW_SPAN } };
export const morningTrains = (rows) => directionTrains(rows, MORNING.updn, MORNING.dir);
/** 출근편 타일은 시각과 상관없이 늘 보인다(사용자 결정 11-30). 퇴근편은 commuteMode 를 따른다 */
export const morningVisible = () => true;

/** 기준역: 귀가편 추천이 6211 이면 노들역, 지하철이면 동작역 */
export const baseStation = (pick) => (pick === 'bus' ? NODEUL : DONGJAK);

export function bandWindow(pick) {
  const base = baseStation(pick);
  return { base, from: base - WINDOW_SPAN, to: base + WINDOW_SPAN };
}

export const bandTrains = (trains, base) => trains.filter((t) => inWindow(t.pos, base));

/**
 * 이번 일반열차: 기준역에 아직 닿지 않은 일반열차 중 가장 가까운 것. dir 은 진행 방향.
 * skipExpress 가 false 면 급행도 고른다(4호선: 급행이 이촌역을 지나친다는 근거가 없다, 리뷰 12-02)
 */
export function nextLocal(trains, base, dir = TO_GAEHWA, skipExpress = true) {
  const coming = trains.filter((t) => !(skipExpress && t.express) && (base - t.pos) * dir > 0);
  if (!coming.length) return null;
  return coming.reduce((a, b) => (Math.abs(base - b.pos) < Math.abs(base - a.pos) ? b : a));
}

/** 띠 하나의 상태: 실패, 빈 상태, 열차 있음. line 은 실패 문구에 쓰는 노선 이름 */
function lineState(result, trainsOf, window, dir, line = '9호선', skipExpress = true) {
  if (!result?.ok) return { kind: 'fail', message: `${line} 위치를 못 받았어요`, window, trains: [], next: null };
  const all = trainsOf(result.rows);
  const trains = bandTrains(all, window.base);
  const next = nextLocal(all, window.base, dir, skipExpress);
  if (!trains.length) return { kind: 'empty', message: '지금 이 구간에 열차가 없어요', window, trains, next };
  return { kind: 'ok', message: null, window, trains, next };
}

/** 퇴근편 띠: 귀가편 추천에 따라 노들역 또는 동작역 기준, 개화 방면 */
export const bandState = (result, pick) => lineState(result, gaehwaTrains, bandWindow(pick), TO_GAEHWA);
/** 출근편 띠: 증미역 기준, 중앙보훈병원 방면 */
export const morningState = (result) => lineState(result, morningTrains, MORNING.window, MORNING.dir);

// 4호선 노선 띠(12-02 사용자 요청). 귀가편 "이촌역 → 4호선 → 9호선" 경로의 첫 구간.
// 실제 응답 확인(12-02 08:16, 공개 시험 키): updnLine "1" = 사당, 오이도 방면, statnId 끝 세 자리 = 역 순서(사당 433). 이촌에서 동작으로 가면 번호가 커진다
export const ICHON = 430;
export const TO_SADANG = 1;
export const LINE4 = { updn: '1', dir: TO_SADANG, window: { base: ICHON, from: ICHON - WINDOW_SPAN, to: ICHON + WINDOW_SPAN } };
/** 4호선 역 이름. 띠(427~433)와 "이번 열차"가 가리킬 만한 앞쪽 역까지 */
export const LINE4_NAMES = {
  420: '혜화', 421: '동대문', 422: '동대문역사문화공원', 423: '충무로', 424: '명동', 425: '회현', 426: '서울역', 427: '숙대입구', 428: '삼각지', 429: '신용산', 430: '이촌',
  431: '동작', 432: '이수', 433: '사당', 434: '남태령',
};
export const line4Trains = (rows) => directionTrains(rows, LINE4.updn, LINE4.dir, null);
export const line4State = (result) => lineState(result, line4Trains, LINE4.window, LINE4.dir, '4호선', false);
/** 4호선 띠는 귀가편 추천과 상관없이 늘 보인다(12-02 오후 사용자 결정 변경, 처음엔 지하철 추천일 때만). 받기는 드롭다운이 열렸을 때만 */
export const line4Visible = () => true;

/** 받은 지 30초가 넘으면 지연, 2분이 넘으면 중단(열차 반투명) */
export function freshness(ageSec) {
  if (ageSec > 120) return { level: 'stop', text: '실시간 정보 일시 중단', dim: true };
  if (ageSec > 30) return { level: 'delay', text: '업데이트 지연', dim: false };
  return { level: 'live', text: null, dim: false };
}
