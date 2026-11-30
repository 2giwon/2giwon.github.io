import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimBusPos, busPos, busTrains, busState, BUS_WINDOW, BUS_FIELDS } from '../app/bus-pos.mjs';
import { keepForward } from '../app/transit-line.mjs';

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
