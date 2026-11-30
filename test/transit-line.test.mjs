import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { targetPos, nextRef, keepForward, creep, easeStep, inWindow, TO_GAEHWA } from '../app/transit-line.mjs';

// 귀가편 노선 띠 공통 계산 검사(11-30). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md
// 노선은 역 번호 실수 좌표다(역 i = i). 개화 방면은 번호가 줄어드는 방향(TO_GAEHWA = -1)

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8'));
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('T1. 열차 상태가 좌표로 바뀐다(개화 방면): 전역출발 +0.7, 진입 +0.2, 도착 그 역, 출발 -0.2', () => {
  assert.ok(near(targetPos(918, '3', TO_GAEHWA), 918.7));
  assert.ok(near(targetPos(918, '0', TO_GAEHWA), 918.2));
  assert.ok(near(targetPos(918, '1', TO_GAEHWA), 918));
  assert.ok(near(targetPos(918, '2', TO_GAEHWA), 917.8));
  // 반대 방면은 부호만 뒤집힌다
  assert.ok(near(targetPos(918, '3', 1), 917.3));
  assert.ok(near(targetPos(918, '2', 1), 918.2));
  // 모르는 상태는 그 역에 둔다
  assert.ok(near(targetPos(918, '9', TO_GAEHWA), 918));
});

test('T2. 08:36 다음에 08:39 실제 응답을 넣어도 개화 방면 열차가 하나도 뒤로 가지 않는다', () => {
  const pick = (name) => {
    const list = fixture(name).realtimePositionList.filter((r) => r.updnLine === '0');
    return new Map(list.map((r) => [r.trainNo, targetPos(Number(r.statnId.slice(-3)), r.trainSttus, TO_GAEHWA)]));
  };
  const before = pick('subway-9-20261130-0836.json');
  const after = pick('subway-9-20261130-0839.json');
  let compared = 0;
  for (const [no, pos] of after) {
    if (!before.has(no)) continue;
    compared += 1;
    assert.ok((pos - before.get(no)) * TO_GAEHWA >= 0, `${no}: ${before.get(no)} → ${pos}`);
    assert.equal(keepForward(before.get(no), pos, TO_GAEHWA), pos);
  }
  assert.ok(compared >= 15, `비교한 열차 ${compared}대`);
  // 예: 급행 9531 노들 출발(917.8) → 노량진 출발(916.8)
  assert.ok(near(after.get('9531'), 916.8));
});

test('T3. 새 목표가 진행 반대쪽이면 그 자리에 머문다', () => {
  assert.equal(keepForward(917.8, 918.2, TO_GAEHWA), 917.8);
  assert.equal(keepForward(917.8, 917.0, TO_GAEHWA), 917.0);
  assert.equal(keepForward(918.2, 917.8, 1), 918.2);
  assert.equal(keepForward(null, 918.2, TO_GAEHWA), 918.2); // 처음 보는 열차
});

test('T4. 상태가 그대로면 천천히 앞으로 가지만 다음 기준 위치를 넘지 않는다', () => {
  // 노들 도착(918) 다음 기준은 출발(917.8)
  assert.ok(near(nextRef(918, '1', TO_GAEHWA), 917.8));
  // 노들 출발(917.8) 다음 기준은 노량진 전역출발(917.7)
  assert.ok(near(nextRef(918, '2', TO_GAEHWA), 917.7));
  const start = targetPos(918, '1', TO_GAEHWA);
  const soon = creep(start, 918, '1', TO_GAEHWA, 3);
  assert.ok(soon < start && soon > 917.8, `3초 뒤 ${soon}`);
  assert.ok(near(creep(start, 918, '1', TO_GAEHWA, 600), 917.8)); // 10분이 지나도 출발 위치에서 멈춘다
  assert.ok(near(creep(start, 918, '1', TO_GAEHWA, 0), start));
  // 늦게 온 응답(codex P2 11-30): 화면은 이미 917.8 인데 응답이 노들 진입(918.2, 다음 기준 918)이면 918 로 되돌아가지 않는다
  const held = keepForward(917.8, targetPos(918, '0', TO_GAEHWA), TO_GAEHWA);
  assert.ok(near(creep(held, 918, '0', TO_GAEHWA, 0), 917.8));
  assert.ok(near(creep(held, 918, '0', TO_GAEHWA, 60), 917.8));
});

test('T5. 보간 한 걸음: 0초 시작, 2초 목표, 사이는 ease-out 사이 값', () => {
  assert.equal(easeStep(918, 917, 0), 918);
  assert.equal(easeStep(918, 917, 2000), 917);
  assert.equal(easeStep(918, 917, 5000), 917);
  const half = easeStep(918, 917, 1000);
  assert.ok(half < 917.5 && half > 917, `ease-out 이면 절반 시간에 절반보다 더 갔다: ${half}`);
});

test('T6. 기준역 앞뒤 3역 밖의 열차는 띠에 들어가지 않는다', () => {
  assert.ok(inWindow(918, 918));
  assert.ok(inWindow(915, 918));
  assert.ok(inWindow(921, 918));
  assert.ok(!inWindow(914.8, 918));
  assert.ok(!inWindow(921.7, 918)); // 구반포(921) 전역출발도 3역 밖이면 뺀다
});
