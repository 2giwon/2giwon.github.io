import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimSubway, line4Trains, line4State, line4Visible, LINE4, ICHON, nextLocal, bandState } from '../app/subway.mjs';

// 4호선 노선 띠 검사(12-02). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (L1~L5)
// 자료: subway-4-made-20261202.json 은 12-02 08:16 실제 응답(공개 시험 키, 5대) 모양을 따라 손으로 만든 자료다.
// 사당 방면 updnLine "1"(사당 4027 이 "1"), 사당 statnId 1004000433 을 실제 응답에서 확인했다

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8'));
const rows = () => slimSubway(fixture('subway-4-made-20261202.json')).rows;

test('L1. 사당 방면 열차만 고르고, 좌표는 statnId 끝 세 자리, 번호가 커지는 방향', () => {
  const trains = line4Trains(rows());
  assert.deepEqual(trains.map((t) => t.no).sort(), ['4101', '4103', '4105', '4107', '4109', '4408']);
  assert.ok(!trains.some((t) => t.no === '4202' || t.no === '4204')); // 불암산 방면은 빠진다
  const t4105 = trains.find((t) => t.no === '4105');
  assert.equal(t4105.station, 430);
  assert.ok(Math.abs(t4105.pos - 429.8) < 1e-9); // 진입은 이촌역 0.2 앞(번호 작은 쪽)
  const t4101 = trains.find((t) => t.no === '4101');
  assert.ok(Math.abs(t4101.pos - 426.2) < 1e-9); // 출발은 0.2 뒤(번호 큰 쪽)
  assert.equal(t4105.note, null); // 9호선의 "증미 통과" 같은 글은 붙지 않는다
  assert.equal(typeof t4105.seenAt, 'number');
});

test('L2. 이촌역 기준 띠(427~433) 밖의 열차는 띠에 들어가지 않는다', () => {
  assert.equal(ICHON, 430);
  assert.deepEqual(LINE4.window, { base: 430, from: 427, to: 433 });
  const state = line4State({ ok: true, rows: rows() });
  assert.equal(state.kind, 'ok');
  // 서울역 출발(426.2), 남태령(434), 정왕(455)은 밖
  assert.deepEqual(state.trains.map((t) => t.no).sort(), ['4103', '4105', '4107']);
});

test('L3. 이번 열차는 이촌역에 아직 닿지 않은 열차 중 가장 가까운 열차', () => {
  const state = line4State({ ok: true, rows: rows() });
  assert.equal(state.next.no, '4105'); // 이촌 진입 중. 삼각지 4103 보다 가깝다
  // 4105 가 없으면 삼각지 4103
  const without = rows().filter((r) => r.trainNo !== '4105');
  assert.equal(nextLocal(line4Trains(without), ICHON, LINE4.dir).no, '4103');
  // 9호선과 달리 급행을 빼지 않는다. 급행이 이촌역을 지나친다는 근거가 없다(리뷰 12-02)
  const expressFirst = rows().map((r) => (r.trainNo === '4105' ? { ...r, directAt: '1' } : r));
  assert.equal(line4State({ ok: true, rows: expressFirst }).next.no, '4105');
});

test('L4. 오류 응답이면 "4호선 위치를 못 받았어요", 빈 목록이면 "지금 이 구간에 열차가 없어요"', () => {
  const fail = line4State({ ok: false, error: '인증키가 유효하지 않습니다' });
  assert.equal(fail.kind, 'fail');
  assert.equal(fail.message, '4호선 위치를 못 받았어요');
  const empty = line4State({ ok: true, rows: [] });
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.message, '지금 이 구간에 열차가 없어요');
  assert.equal(empty.next, null);
  // 9호선 실패 문구는 그대로
  assert.equal(bandState({ ok: false }, 'bus').message, '9호선 위치를 못 받았어요');
});

test('L6. 12-02 08:30 실제 응답: 같은 열차가 여러 줄이면 상태가 바뀐 시각이 가장 늦은 줄 하나만 남긴다', () => {
  const real = fixture('subway-4-20261202-0830.json').rows;
  assert.equal(real.length, 58);
  const trains = line4Trains(real);
  const nos = trains.map((t) => t.no);
  assert.equal(new Set(nos).size, nos.length); // 중복 없음
  // 4539: 동작역 도착(08:28:22)과 출발(08:29:33)이 같이 왔다. 늦은 출발 한 줄만
  const t4539 = trains.filter((t) => t.no === '4539');
  assert.equal(t4539.length, 1);
  assert.equal(t4539[0].status, '2');
  // 4305 와 4537 은 똑같은 줄이 두 번 왔다
  assert.equal(trains.filter((t) => t.no === '4305').length, 1);
  assert.equal(trains.filter((t) => t.no === '4537').length, 1);
  // 띠 427~433: 신용산 도착 4033, 이촌 출발 4031 과 4541, 동작 출발 4539, 이수 도착 4305
  const state = line4State({ ok: true, rows: real });
  assert.deepEqual(state.trains.map((t) => t.no).sort(), ['4031', '4033', '4305', '4539', '4541']);
  assert.equal(state.next.no, '4033'); // 이촌에 아직 닿지 않은 가장 가까운 열차
  // 같은 번호가 두 방면에 다 있으면(종점에서 번호를 그대로 쓰고 되돌아가는 열차) 방면마다 따로 본다(리뷰 P2 12-02)
  const turned = [...real, { ...real.find((r) => r.trainNo === '4033'), updnLine: '0', recptnDt: '2026-12-02 08:29:59' }];
  assert.ok(line4Trains(turned).some((t) => t.no === '4033'));
});

// 12-02 오후 사용자 결정 변경: 추천과 상관없이 늘 보인다(처음엔 지하철 추천일 때만)
test('L5. 4호선 띠는 귀가편 추천이 지하철이든 6211 이든 늘 보인다', () => {
  assert.equal(line4Visible('subway'), true);
  assert.equal(line4Visible('bus'), true);
});
