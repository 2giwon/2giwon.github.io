// 노선 띠(11-30). 역사 "열차 위치 표시기"처럼 역(정류장)을 한 줄로 늘어놓고 열차나 버스 배지를 실제 위치에 놓는다.
// - 9호선 퇴근편(귀가편 드롭다운, 개화 방면), 9호선 출근편(출근편 타일, 증미역 기준), 6211(귀가편 드롭다운, 회사 앞 기준),
//   4호선(귀가편 드롭다운, 이촌역 기준 사당 방면, 지하철 추천일 때만, 12-02) 네 가지
// - 드롭다운이 열려 있는 동안만 15초마다 Worker 에 묻는다. 닫으면 멈춘다
// - 추측 이동(12-01): 데이터 시각부터 지난 시간 x 평소 속도로 지금 위치를 그린다(transit-line.mjs makeTracker).
//   새 위치를 받으면 뒤처진 만큼 역 간격 0.05 / 초로 따라잡고, 앞서 있으면 기다린다. 뒤로 가는 표시는 하지 않는다.
//   정차가 60초를 넘으면 천천히 내보낸다(12-01 화면 기록)
// - 로딩: 같은 높이의 회색 띠(역 점만). 실패: 역 이름은 그대로 두고 문구와 다시 시도. 빈 상태: 문구
// 계산: transit-line.mjs(공통), subway.mjs(9호선), bus-pos.mjs(6211). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md

import { h, failure } from '../dom.mjs';
import { BUS_API } from '../commute.mjs';
import { makeTracker, subwayEstimate, TO_GAEHWA } from '../transit-line.mjs';
import { bandState, bandWindow, morningState, MORNING, freshness, STATION_NAMES, LINE4, LINE4_NAMES, line4State } from '../subway.mjs';
import { busState, busEstimate, BUS_WINDOW, BUS_STOP_NAMES, TO_NODEUL } from '../bus-pos.mjs';

const POLL_MS = 15_000;
const FRESH_MS = 5_000; // 응답이 안 와도 신선도 표시(지연, 중단)는 따로 다시 계산한다(codex P2 11-30)
const TIMEOUT_MS = 10_000; // 멈춘 요청이 다음 요청을 영영 막지 않게 끊는다
const SUBWAY_SOURCE = '급행은 증미역에 서지 않아요. 서울 열린데이터광장 (공공누리 1유형)';
const LINE4_SOURCE = '서울 열린데이터광장 (공공누리 1유형)';
const BUS_SOURCE = '서울특별시 버스정보, 공공데이터포털';
const STATUS_TEXT = { 3: '전역 출발', 0: '진입', 1: '도착', 2: '출발' };

async function fetchFeed(path, fetchFn = fetch) {
  let res;
  let body;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    res = await fetchFn(`${BUS_API}${path}`, { cache: 'no-store', signal: ctrl?.signal });
    // 본문을 다 읽을 때까지 10초 제한을 둔다. 머리만 오고 본문이 멈춰도 끊긴다(codex P2 11-30)
    body = await res.json().catch(() => null);
  } catch {
    throw new Error('인터넷 연결을 확인해 주세요');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !Array.isArray(body?.rows)) throw new Error(body?.error ?? `서버 오류 ${res.status}`);
  return body;
}

const ageOf = (body, nowMs) => {
  const at = Date.parse(body?.fetchedAt ?? '');
  return Number.isFinite(at) ? Math.max(0, (nowMs - at) / 1000) : 0;
};

/** 띠 위 가로 위치(%). 어느 방면이든 차량이 왼쪽에서 오른쪽으로 가게 놓는다(개화 방면은 번호 큰 쪽이 왼쪽) */
const xPct = (pos, win, dir) => ((dir < 0 ? win.to - pos : pos - win.from) / (win.to - win.from)) * 100;
const inBand = (pos, win) => pos >= win.from - 1e-9 && pos <= win.to + 1e-9;

/**
 * 띠 하나를 만든다. cfg:
 * - path: Worker 경로, title: 띠 제목, dir: 진행 방향, names: 역 이름, baseText(win): 오른쪽 위 글자
 * - windowNow(pick), stateNow(result, pick): 띠 구간과 상태(subway.mjs, bus-pos.mjs)
 * - badge(t): 배지 안 글자와 읽기 문구, noteOf(state): 띠 위 한 줄(없으면 null)
 * - estimate(t, 지난 초, 앞선 관측): 추측 위치(transit-line.mjs subwayEstimate, bus-pos.mjs busEstimate)
 * - source: 띠 아래 출처
 */
function makeStrip(cfg) {
  const { dir } = cfg;
  const el = h('section', { class: `ts${cfg.cls ? ` ${cfg.cls}` : ''}`, 'aria-label': `${cfg.title} 위치` });
  let pick = 'subway';
  let running = false;
  let pollTimer = null;
  let freshTimer = null;
  let frame = 0;
  let result = null; // null = 아직 못 받음(로딩), { ok, rows, fetchedAt } 또는 { ok: false, error }
  let fetching = false;
  const badges = new Map(); // 차량 키 → 띠 위 배지
  // 차량별 추측 위치. 화면에 그린 위치를 기억해서 다음 응답 때 뒤로 가지 않고 이어서 움직인다
  const tracker = makeTracker({ dir, estimate: cfg.estimate });
  let track = null;
  let freshSpan = null; // 차량이 있을 때 띠 아래 "업데이트 지연" 자리

  /** 응답과 상관없이 받은 지 얼마나 됐는지로 지연, 중단 표시와 반투명을 다시 맞춘다 */
  function refreshFresh() {
    if (!result?.ok || !track || !freshSpan) return;
    const fresh = freshness(ageOf(result, Date.now()));
    freshSpan.textContent = fresh.text ?? '';
    freshSpan.hidden = !fresh.text;
    track.classList.toggle('dim', fresh.dim);
    track.classList.toggle('live', !fresh.dim);
  }

  function stationsRow(win, kind) {
    // 화면 읽기 순서도 왼쪽에서 오른쪽(차량이 가는 쪽)으로
    const order = Array.from({ length: win.to - win.from + 1 }, (_, i) => (dir < 0 ? win.to - i : win.from + i));
    const dots = order.map((s) =>
      h(
        'span',
        { class: `ts-stop${s === win.base ? ' base' : ''}`, style: `left:${xPct(s, win, dir)}%` },
        h('i', { 'aria-hidden': 'true' }),
        h('small', null, cfg.names[s] ?? String(s))
      )
    );
    track = h('div', { class: `ts-track ${kind}` }, h('span', { class: 'ts-line', 'aria-hidden': 'true' }), dots);
    return track;
  }

  function paint() {
    const win = cfg.windowNow(pick);
    badges.clear();
    freshSpan = null;
    const head = h('p', { class: 'ts-head' }, h('b', null, cfg.title), h('span', null, cfg.baseText(win)));
    if (!result) {
      el.replaceChildren(head, stationsRow(win, 'loading'), h('p', { class: 'ts-note ts-skel', 'aria-label': '불러오는 중' }));
      return;
    }
    const state = cfg.stateNow(result, pick);
    if (state.kind === 'fail') {
      el.replaceChildren(head, stationsRow(win, 'fail'), failure(`${state.message} (${result.error})`, () => void load()));
      return;
    }
    const fresh = freshness(ageOf(result, Date.now()));
    const row = stationsRow(win, fresh.dim ? 'dim' : 'live');
    const now = Date.now();
    // 띠 밖으로 나간 차량의 위치 기억은 지운다. 6211 은 순환 노선이라 같은 번호판이 한 바퀴 돌아 다시 오는데,
    // 예전 위치가 남아 있으면 "뒤로 가지 않기"에 막혀 엉뚱한 정류장에 붙잡힌다(codex P2 11-30)
    const inside = new Set(state.trains.map((t) => t.key ?? t.no));
    for (const key of [...tracker.keys()]) if (!inside.has(key)) tracker.forget(key);
    // 가까운 차량끼리 배지가 겹치지 않게 위아래 두 줄로 번갈아 놓는다.
    // 배지 폭이 역 간격(띠 폭의 1/6)보다 넓어서 1역 차이도 맞닿는다(출근편 양천향교 9054 와 가양 급행 9560)
    const lanes = new Map();
    let lastPos = null;
    let lastLane = 1;
    for (const t of [...state.trains].sort((a, b) => b.pos - a.pos)) {
      const lane = lastPos !== null && Math.abs(lastPos - t.pos) < 1.3 ? 1 - lastLane : 0;
      lanes.set(t.key ?? t.no, lane);
      lastPos = t.pos;
      lastLane = lane;
    }
    for (const t of state.trains) {
      const key = t.key ?? t.no;
      const look = cfg.badge(t);
      const badge = h('span', { class: `ts-train ${look.cls}${lanes.get(key) ? ' up' : ''}`, 'aria-label': look.label }, t.no, look.marks.map((m) => h('em', null, m)));
      row.append(badge);
      badges.set(key, badge);
      // 같은 데이터를 다시 받아도 괜찮다. 추적기는 지금 화면 위치에서 이어 간다
      tracker.update(key, t, now);
    }
    const note = cfg.noteOf(state);
    freshSpan = h('span', { class: 'cm-stale', hidden: !fresh.text }, fresh.text ?? '');
    // replaceChildren 은 null 을 "null" 글자로 넣어서 빈 자리는 미리 뺀다
    el.replaceChildren(
      ...[
        head,
        note ? h('p', { class: 'ts-note' }, note) : null,
        row,
        state.kind === 'empty' ? h('p', { class: 'ts-empty' }, state.message) : null,
        h('p', { class: 'ts-foot' }, freshSpan, h('span', null, cfg.source)),
      ].filter(Boolean)
    );
    animate();
  }

  function animate() {
    cancelAnimationFrame(frame);
    if (!running || !badges.size) return;
    const win = cfg.windowNow(pick);
    const step = () => {
      const now = Date.now();
      for (const [key, badge] of badges) {
        const pos = tracker.positionAt(key, now);
        if (pos == null) continue;
        badge.style.left = `${xPct(pos, win, dir)}%`;
        badge.hidden = !inBand(pos, win);
      }
      if (running) frame = requestAnimationFrame(step);
    };
    step();
  }

  async function load() {
    if (fetching || !running) return;
    fetching = true;
    try {
      const body = await fetchFeed(cfg.path);
      result = { ok: true, rows: body.rows, fetchedAt: body.fetchedAt };
    } catch (e) {
      result = { ok: false, error: e.message };
    } finally {
      fetching = false;
    }
    // 받는 사이에 지나간 차량 기록은 지금 받은 목록에 없는 것만 지운다
    if (result.ok) {
      const alive = new Set(result.rows.map(cfg.keyOfRow));
      for (const key of [...tracker.keys()]) if (!alive.has(key)) tracker.forget(key);
    }
    if (running) paint();
  }

  return {
    el,
    /** 귀가편 추천이 바뀌면 기준역을 바꾼다(퇴근편 9호선: 6211 → 노들역, 지하철 → 동작역) */
    setPick(p) {
      if (p === pick) return;
      pick = p;
      tracker.clear();
      if (running) paint();
    },
    start() {
      if (running) return;
      running = true;
      // 닫혀 있던 사이의 위치 기억은 믿지 않는다. 다시 열면 받은 위치에서 새로 시작한다
      tracker.clear();
      paint();
      void load();
      pollTimer = setInterval(() => {
        if (!document.hidden) void load();
      }, POLL_MS);
      freshTimer = setInterval(refreshFresh, FRESH_MS);
    },
    stop() {
      running = false;
      clearInterval(pollTimer);
      clearInterval(freshTimer);
      cancelAnimationFrame(frame);
      pollTimer = null;
      freshTimer = null;
    },
  };
}

const trainBadge = (t) => ({
  cls: t.express ? 'express' : 'local',
  marks: [t.express ? '급' : null, t.last ? '막' : null].filter(Boolean),
  label: `${t.no} ${t.express ? `급행${t.note ? `, ${t.note}` : ''}` : '일반'}${t.last ? ', 막차' : ''}`,
});
/** 띠 위 한 줄. 9호선은 급행이 섞여 "이번 일반열차", 4호선은 "이번 열차" */
const nextNote =
  (names, word) =>
  (state) =>
    state.next ? `${word} ${state.next.no}: ${names[state.next.station] ?? state.next.station}역 ${STATUS_TEXT[state.next.status] ?? ''}` : `${word} 정보 없음`;
const trainNote = nextNote(STATION_NAMES, '이번 일반열차');

/**
 * 9호선 노선 띠. morning 이면 출근편(증미역 기준, 중앙보훈병원 방면, 11-30 사용자 추가 요청),
 * 아니면 퇴근편(귀가편 추천에 따라 노들역 또는 동작역 기준, 개화 방면)
 */
export function subwayStrip({ morning = false } = {}) {
  return makeStrip({
    path: '/subway',
    title: morning ? '9호선 중앙보훈병원 방면' : '9호선 개화 방면',
    dir: morning ? MORNING.dir : TO_GAEHWA,
    names: STATION_NAMES,
    baseText: (win) => `기준 ${STATION_NAMES[win.base]}역`,
    windowNow: (pick) => (morning ? MORNING.window : bandWindow(pick)),
    stateNow: (result, pick) => (morning ? morningState(result) : bandState(result, pick)),
    badge: trainBadge,
    noteOf: trainNote,
    estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, morning ? MORNING.dir : TO_GAEHWA, sec),
    keyOfRow: (r) => String(r.trainNo),
    source: SUBWAY_SOURCE,
  });
}

/** 4호선 노선 띠(12-02): 이촌역 기준, 사당 방면. 귀가편 추천이 지하철일 때만 commute.mjs 가 보이고 켠다 */
export function line4Strip() {
  return makeStrip({
    path: '/subway4',
    cls: 'ts-line4',
    title: '4호선 사당 방면',
    dir: LINE4.dir,
    names: LINE4_NAMES,
    baseText: () => '기준 이촌역',
    windowNow: () => LINE4.window,
    stateNow: (result) => line4State(result),
    badge: trainBadge,
    noteOf: nextNote(LINE4_NAMES, '이번 열차'),
    estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, LINE4.dir, sec),
    keyOfRow: (r) => String(r.trainNo),
    source: LINE4_SOURCE,
  });
}

/** 6211 노선 띠(11-30): 회사 앞(80) 기준, 오는 쪽 3개 정류장부터 노들역(83)까지 */
export function busStrip() {
  return makeStrip({
    path: '/bus-pos',
    cls: 'ts-bus',
    title: '6211 회사 앞 → 노들역',
    dir: TO_NODEUL,
    names: BUS_STOP_NAMES,
    baseText: () => '기준 회사 앞',
    windowNow: () => BUS_WINDOW,
    stateNow: (result) => busState(result),
    badge: (t) => ({
      cls: 'bus',
      marks: [t.low ? '저' : null, t.last ? '막' : null].filter(Boolean),
      label: `6211 ${t.no}${t.low ? ', 저상버스' : ''}${t.last ? ', 막차' : ''}`,
    }),
    noteOf: () => null,
    estimate: busEstimate,
    keyOfRow: (r) => String(r.plainNo),
    source: BUS_SOURCE,
  });
}
