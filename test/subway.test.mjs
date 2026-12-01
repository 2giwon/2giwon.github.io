import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimSubway, gaehwaTrains, baseStation, bandWindow, bandTrains, nextLocal, bandState, freshness, morningTrains, morningState, MORNING, morningVisible } from '../app/subway.mjs';

// 9호선 노선 띠 계산 검사(11-30). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (S1~S7)

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8'));
const ok0836 = () => slimSubway(fixture('subway-9-20261130-0836.json'));

test('S1. 08:36 응답에서 개화 방면 19대만 고르고, 역 좌표는 statnId 끝 세 자리', () => {
  const slim = ok0836();
  assert.equal(slim.ok, true);
  assert.equal(slim.rows.length, 45);
  assert.deepEqual(Object.keys(slim.rows[0]).sort(), ['directAt', 'lstcarAt', 'recptnDt', 'statnId', 'trainNo', 'trainSttus', 'updnLine']);
  const trains = gaehwaTrains(slim.rows);
  assert.equal(trains.length, 19);
  const t9531 = trains.find((t) => t.no === '9531');
  assert.equal(t9531.station, 918); // 노들
  assert.equal(t9531.status, '2');
  assert.ok(!trains.some((t) => t.no === '9554')); // 노들 중앙보훈병원 방면은 빠진다
});

test('S2. 급행에는 "증미 통과"가 붙고 일반열차에는 없다. 김포공항 종착 급행도 붙는다', () => {
  const trains = gaehwaTrains(ok0836().rows);
  const t9531 = trains.find((t) => t.no === '9531'); // 김포공항 종착 급행
  assert.equal(t9531.express, true);
  assert.equal(t9531.note, '증미 통과');
  const t9033 = trains.find((t) => t.no === '9033');
  assert.equal(t9033.express, false);
  assert.equal(t9033.note, null);
});

test('S3. 추천이 6211 이면 노들역(915~921), 지하철이면 동작역(917~923)이 기준역', () => {
  assert.equal(baseStation('bus'), 918);
  assert.equal(baseStation('subway'), 920);
  assert.deepEqual(bandWindow('bus'), { base: 918, from: 915, to: 921 });
  assert.deepEqual(bandWindow('subway'), { base: 920, from: 917, to: 923 });
  const inBand = bandTrains(gaehwaTrains(ok0836().rows), 918).map((t) => t.no).sort();
  // 08:36 노들 기준 915~921 안의 개화 방면: 여의도 9031, 노량진 9033, 노들 9531, 구반포 9035
  assert.deepEqual(inBand, ['9031', '9033', '9035', '9531']);
});

test('S4. 이번 일반열차: 08:36 노들역 기준이면 구반포역 9035', () => {
  const next = nextLocal(gaehwaTrains(ok0836().rows), 918);
  assert.equal(next.no, '9035');
  assert.equal(next.station, 921);
  // 동작역 기준이면 동작에 아직 닿지 않은 가장 가까운 일반열차
  const nextAtDongjak = nextLocal(gaehwaTrains(ok0836().rows), 920);
  assert.equal(nextAtDongjak.no, '9035');
  assert.equal(nextLocal([], 918), null);
});

test('S5. 인증키 오류 응답은 실패로 처리하고 "열차 없음"으로 보이지 않는다', () => {
  const slim = slimSubway(fixture('subway-9-20261130-0834.json'));
  assert.equal(slim.ok, false);
  assert.match(slim.error, /인증키가 유효하지 않습니다/);
  const state = bandState({ ok: false, error: slim.error }, 'bus');
  assert.equal(state.kind, 'fail');
  assert.equal(state.message, '9호선 위치를 못 받았어요');
});

test('S6. 정상 코드인데 목록이 비면 "지금 이 구간에 열차가 없어요"', () => {
  const raw = fixture('subway-9-20261130-0836.json');
  raw.realtimePositionList = [];
  const slim = slimSubway(raw);
  assert.equal(slim.ok, true);
  const state = bandState({ ok: true, rows: slim.rows }, 'bus');
  assert.equal(state.kind, 'empty');
  assert.equal(state.message, '지금 이 구간에 열차가 없어요');
  // 서울시가 "해당하는 데이터가 없습니다"(INFO-200)를 돌려줘도 빈 상태다
  const none = slimSubway({ status: 500, code: 'INFO-200', message: '해당하는 데이터가 없습니다.', total: 0 });
  assert.equal(none.ok, true);
  assert.deepEqual(none.rows, []);
  // 열차가 있으면 ok 와 띠 안 열차
  const full = bandState({ ok: true, rows: ok0836().rows }, 'bus');
  assert.equal(full.kind, 'ok');
  assert.equal(full.trains.length, 4);
  assert.equal(full.next.no, '9035');
});

test('S7. 받은 지 30초 넘으면 "업데이트 지연", 2분 넘으면 "실시간 정보 일시 중단"과 반투명', () => {
  assert.deepEqual(freshness(0), { level: 'live', text: null, dim: false });
  assert.deepEqual(freshness(30), { level: 'live', text: null, dim: false });
  assert.deepEqual(freshness(31), { level: 'delay', text: '업데이트 지연', dim: false });
  assert.deepEqual(freshness(120), { level: 'delay', text: '업데이트 지연', dim: false });
  assert.deepEqual(freshness(121), { level: 'stop', text: '실시간 정보 일시 중단', dim: true });
});

test('S8. 열차마다 상태가 바뀐 시각(recptnDt, 한국 시각)을 seenAt 으로 들고 다닌다. 없거나 깨지면 null', () => {
  const row = { trainNo: '9035', statnId: '1009000917', updnLine: '0', trainSttus: '2', directAt: '0', lstcarAt: '0' };
  const [t] = gaehwaTrains([{ ...row, recptnDt: '2026-12-01 08:43:50' }]);
  assert.equal(t.seenAt, Date.parse('2026-12-01T08:43:50+09:00'));
  assert.equal(t.station, 917);
  assert.equal(gaehwaTrains([{ ...row, recptnDt: null }])[0].seenAt, null);
  assert.equal(gaehwaTrains([{ ...row, recptnDt: '어제' }])[0].seenAt, null);
  // 출근편 열차도 같다
  const [m] = morningTrains([{ ...row, updnLine: '1', recptnDt: '2026-12-01 08:43:50' }]);
  assert.equal(m.seenAt, Date.parse('2026-12-01T08:43:50+09:00'));
});

// 출근편(11-30): 증미역(908)에서 중앙보훈병원 방면. 번호가 커지는 방향
test('C1. 출근편은 중앙보훈병원 방면 열차만, 좌표는 번호가 커지는 방향', () => {
  const trains = morningTrains(ok0836().rows);
  assert.equal(trains.length, 26);
  const t9050 = trains.find((t) => t.no === '9050'); // 신목동 출발
  assert.equal(t9050.station, 911);
  assert.ok(Math.abs(t9050.pos - 911.2) < 1e-9);
  assert.ok(!trains.some((t) => t.no === '9531')); // 개화 방면은 빠진다
  assert.deepEqual(MORNING.window, { base: 908, from: 905, to: 911 });
});

test('C2. 증미역 기준 띠(905~911)에 들어가는 열차', () => {
  const state = morningState({ ok: true, rows: ok0836().rows });
  assert.equal(state.kind, 'ok');
  assert.deepEqual(state.trains.map((t) => t.no).sort(), ['9052', '9054', '9558', '9560']);
});

test('C3. 이번 일반열차는 양천향교 9054. 가양의 급행 9560 은 고르지 않는다', () => {
  const state = morningState({ ok: true, rows: ok0836().rows });
  assert.equal(state.next.no, '9054');
  assert.equal(state.next.station, 906);
  // 실패와 빈 상태는 퇴근편과 같은 문구
  assert.equal(morningState({ ok: false, error: 'x' }).kind, 'fail');
  assert.equal(morningState({ ok: true, rows: [] }).message, '지금 이 구간에 열차가 없어요');
});

test('C4. 출근편 급행에도 "증미 통과"가 붙는다', () => {
  const t9560 = morningTrains(ok0836().rows).find((t) => t.no === '9560');
  assert.equal(t9560.express, true);
  assert.equal(t9560.note, '증미 통과');
  assert.equal(morningTrains(ok0836().rows).find((t) => t.no === '9054').note, null);
});

test('C5. 출근편 타일은 시각과 상관없이 늘 보인다', () => {
  for (const d of [new Date(2026, 10, 30, 7, 30), new Date(2026, 10, 30, 19, 0), new Date(2026, 10, 29, 10, 0), new Date(2026, 10, 30, 2, 0)]) {
    assert.equal(morningVisible(d), true);
  }
});
