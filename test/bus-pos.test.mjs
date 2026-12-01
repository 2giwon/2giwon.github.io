import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimBusPos, busPos, busTrains, busState, BUS_WINDOW, BUS_FIELDS, busSpeed, busEstimate, BUS_SPEED } from '../app/bus-pos.mjs';
import { keepForward, makeTracker } from '../app/transit-line.mjs';

// 6211 버스 띠 계산 검사(11-30). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (B1~B6)
// 띠: 77 중경고등학교 ~ 80 회사 앞 ~ 83 노들역. 정류장 순번이 커지는 쪽으로 간다

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8'));
const rowsAt = (hhmm) => slimBusPos(fixture(`bus-6211-pos-20261130-${hhmm}.json`)).rows;
const near = (a, b) => Math.abs(a - b) < 1e-9;
const findPlate = (rows, plate) => rows.find((r) => r.plainNo === plate);

test('B1. 위치 = 구간 순번 + 구간 안 거리 / 구간 전체 거리 (08:45 70사8009)', () => {
  const slim = slimBusPos(fixture('bus-6211-pos-20261130-0845.json'));
  assert.equal(slim.ok, true);
  assert.deepEqual(Object.keys(slim.rows[0]).sort(), [...BUS_FIELDS].sort());
  const r = findPlate(slim.rows, '서울70사8009');
  assert.equal(r.stopFlag, '0');
  assert.ok(near(busPos(r), 80 + 0.202 / 0.692));
});

test('B2. 도착 표시("1")면 구간 안 거리와 상관없이 그 정류장 위치 (08:44 70사8009)', () => {
  const r = findPlate(rowsAt('0844'), '서울70사8009');
  assert.equal(r.stopFlag, '1');
  assert.equal(busPos(r), 80);
  // 구간 전체 거리가 0 이거나 깨진 값이어도 구간 순번에 둔다
  assert.equal(busPos({ sectOrd: '81', sectDist: '0.1', fullSectDist: '0', stopFlag: '0' }), 81);
  // 진행률은 0.99 를 넘지 않는다(다음 정류장에 닿은 것처럼 보이지 않게)
  assert.ok(near(busPos({ sectOrd: '81', sectDist: '2', fullSectDist: '1', stopFlag: '0' }), 81.99));
});

test('B3. 띠 구간(77~83) 안 차량만. 09:32 응답이면 노들섬 70사8011 한 대', () => {
  assert.deepEqual(BUS_WINDOW, { base: 80, from: 77, to: 83 });
  const state = busState({ ok: true, rows: rowsAt('0932') });
  assert.equal(state.kind, 'ok');
  assert.deepEqual(state.trains.map((t) => t.key), ['서울70사8011']);
  assert.equal(state.trains[0].pos, 82);
});

test('B4. 08:44 → 08:45 → 08:48 을 이어 넣어도 같은 차량이 뒤로 가지 않는다', () => {
  const shown = new Map();
  let compared = 0;
  for (const hhmm of ['0844', '0845', '0848']) {
    for (const t of busTrains(rowsAt(hhmm))) {
      if (shown.has(t.key)) {
        compared += 1;
        assert.ok(t.pos >= shown.get(t.key), `${t.key}: ${shown.get(t.key)} → ${t.pos}`);
        assert.equal(keepForward(shown.get(t.key), t.pos, 1), t.pos);
      }
      shown.set(t.key, t.pos);
    }
  }
  assert.ok(compared >= 30, `비교 ${compared}번`);
});

test('B5. 배지는 번호판 뒤 4자리, 저상버스 "저", 막차 "막"', () => {
  const [t] = busTrains([{ plainNo: '서울70사8009', sectOrd: '80', sectDist: '0', fullSectDist: '0.692', stopFlag: '1', busType: '1', islastyn: '1', dataTm: '20261130084439' }]);
  assert.equal(t.no, '8009');
  assert.equal(t.low, true);
  assert.equal(t.last, true);
  const [u] = busTrains([{ plainNo: '서울70사7998', sectOrd: '45', sectDist: '0', fullSectDist: '0.351', stopFlag: '1', busType: '0', islastyn: '0', dataTm: '' }]);
  assert.equal(u.low, false);
  assert.equal(u.last, false);
});

test('B6. 오류 응답은 실패, 빈 목록은 빈 상태', () => {
  const bad = slimBusPos(fixture('bus-6211-stops-20261130-0844.json')); // 401 "등록되지 않은 서비스키"
  assert.equal(bad.ok, false);
  assert.match(bad.error, /서비스키/);
  const fail = busState({ ok: false, error: bad.error });
  assert.equal(fail.kind, 'fail');
  assert.equal(fail.message, '6211 위치를 못 받았어요');
  // 서울시는 차량이 없으면 itemList 를 빈 배열이나 null 로 준다
  const none = slimBusPos({ msgHeader: { headerCd: '0', headerMsg: '정상' }, msgBody: { itemList: null } });
  assert.deepEqual(none, { ok: true, rows: [] });
  const empty = busState({ ok: true, rows: [] });
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.message, '회사 앞 근처에 6211 이 없어요');
  // 서울시 오류 코드
  const err = slimBusPos({ msgHeader: { headerCd: '4', headerMsg: '결과가 없습니다.' }, msgBody: { itemList: null } });
  assert.equal(err.ok, false);
});

// 추측 이동(12-01). 사용자 신고: 15초마다 버스가 확 이동해 "아직 멀다"고 보다가 뛰어야 했다
const busRow = (ord, frac, stop, hms) => ({ plainNo: '서울70사8011', sectOrd: String(ord), sectDist: String(frac), fullSectDist: '1', stopFlag: stop, busType: '0', islastyn: '0', dataTm: `20261201${hms.replaceAll(':', '')}` });

test('B7. 차량마다 위치를 잰 시각(dataTm, 한국 시각)을 seenAt, 도착 표시를 stopped 로 들고 다닌다', () => {
  const [t] = busTrains([busRow(75, 0.45, '0', '08:44:49')]);
  assert.equal(t.seenAt, Date.parse('2026-12-01T08:44:49+09:00'));
  assert.equal(t.stopped, false);
  assert.equal(busTrains([busRow(76, 0, '1', '08:45:33')])[0].stopped, true);
  assert.equal(busTrains([{ ...busRow(76, 0, '1', '08:45:33'), dataTm: '' }])[0].seenAt, null);
});

test('B8. 속도는 같은 버스의 앞선 관측으로 재고, 다음 정류장을 넘어 추측하지 않는다. 정류장에 서 있으면 그 자리', () => {
  const [a] = busTrains([busRow(75, 0.14, '0', '08:44:31')]);
  const [b] = busTrains([busRow(75, 0.45, '0', '08:44:49')]);
  assert.ok(Math.abs(busSpeed(a, b) - 0.31 / 18) < 1e-9);
  assert.equal(busSpeed(null, b), null);
  assert.equal(busSpeed(b, a), null); // 시각이 거꾸로
  assert.equal(busSpeed(b, b), null); // 같은 관측
  // 측정한 속도가 너무 빠르면 0.03 정류장 / 초로 줄인다. 모르면 평소 속도
  const [c] = busTrains([busRow(75, 0.75, '0', '08:45:07')]);
  const [far] = busTrains([busRow(75, 0.51, '0', '08:45:01')]);
  assert.equal(busSpeed(far, c), 0.03);
  assert.ok(Math.abs(busEstimate(b, 10, null) - (75.45 + BUS_SPEED * 10)) < 1e-9);
  assert.ok(Math.abs(busEstimate(b, 10, a) - (75.45 + (0.31 / 18) * 10)) < 1e-9);
  assert.equal(busEstimate(b, 600, a), 76); // 다음 정류장(76)에서 멈춘다
  const [stop] = busTrains([busRow(76, 0, '1', '08:45:33')]);
  assert.equal(busEstimate(stop, 30, c), 76);
  assert.equal(busEstimate(b, -3, a), 75.45);
});

// 12-01 실제 응답(10초마다 받은 것)에서 70사8011 만 뽑았다: [받은 시각, 정류장, 구간 진행률, 도착 표시, 잰 시각]
const SNAP_8011 = [
  ['08:44:07', 75, 0, '1', '08:43:51'],
  ['08:44:19', 75, 0.01, '1', '08:44:07'],
  ['08:44:31', 75, 0.02, '1', '08:44:23'],
  ['08:44:43', 75, 0.14, '0', '08:44:31'],
  ['08:44:54', 75, 0.14, '0', '08:44:31'],
  ['08:45:06', 75, 0.45, '0', '08:44:49'],
  ['08:45:18', 75, 0.51, '0', '08:45:01'],
  ['08:45:29', 75, 0.75, '0', '08:45:07'],
  ['08:45:41', 76, 0, '1', '08:45:33'],
  ['08:45:53', 76, 0, '1', '08:45:33'],
];

test('B9. 70사8011 을 1초마다 그려도 뒤로 가지 않고, 1초에 구간 0.15 넘게 튀지 않는다', () => {
  const kst = (hms) => Date.parse(`2026-12-01T${hms}+09:00`);
  const tracker = makeTracker({ dir: 1, estimate: busEstimate });
  const fetches = new Map(SNAP_8011.map(([at, ord, frac, stop, tm]) => [kst(at), busTrains([busRow(ord, frac, stop, tm)])[0]]));
  let prev = null;
  let biggest = 0;
  let moving = 0;
  for (let now = kst('08:44:07'); now <= kst('08:46:00'); now += 1000) {
    if (fetches.has(now)) tracker.update('8011', fetches.get(now), now);
    const pos = tracker.positionAt('8011', now);
    if (prev !== null) {
      assert.ok(pos >= prev - 1e-9, `뒤로 감 ${prev} → ${pos}`);
      biggest = Math.max(biggest, pos - prev);
      if (pos - prev > 1e-6) moving += 1;
    }
    prev = pos;
  }
  assert.ok(biggest <= 0.15, `가장 크게 튄 1초: ${biggest}`);
  // 원래 화면은 새 위치를 받을 때 2초씩만 움직였다(약 8초). 이제는 정류장에 서 있는 동안을 빼면 거의 매초 조금씩 움직인다(39초)
  assert.ok(moving >= 30, `움직인 초 ${moving}`);
  assert.equal(prev, 76);
});
