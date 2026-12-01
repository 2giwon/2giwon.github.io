import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { targetPos, keepForward, inWindow, TO_GAEHWA, aheadLimit, subwayEstimate, follow, makeTracker, CATCH_PER_SEC, DWELL_SEC } from '../app/transit-line.mjs';
import { gaehwaTrains } from '../app/subway.mjs';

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

test('T4. 추측 이동(12-01): 데이터 시각부터 지난 시간만큼 앞으로 가되 한도를 넘지 않는다', () => {
  // 한도: 전역출발과 출발은 다음 진입 자리, 진입과 도착은 그 역. 실제 데이터에 전역출발은 거의 오지 않고 출발 다음에 바로 진입이 온다
  assert.ok(near(aheadLimit(918, '3', TO_GAEHWA), 918.2));
  assert.ok(near(aheadLimit(918, '0', TO_GAEHWA), 918));
  assert.ok(near(aheadLimit(918, '1', TO_GAEHWA), 918));
  assert.ok(near(aheadLimit(918, '2', TO_GAEHWA), 917.2)); // 노들 출발 → 노량진 진입 자리
  // 출발 뒤 달리는 중: 역 간격 0.02 / 초(진입 자리까지 0.6 을 30초에)
  assert.ok(near(subwayEstimate(917.8, 918, '2', TO_GAEHWA, 15), 917.5));
  assert.ok(near(subwayEstimate(917.8, 918, '2', TO_GAEHWA, 60), 917.2));
  // 진입 뒤에는 0.01 / 초로 그 역까지
  assert.ok(near(subwayEstimate(918.2, 918, '0', TO_GAEHWA, 10), 918.1));
  assert.ok(near(subwayEstimate(918.2, 918, '0', TO_GAEHWA, 60), 918));
  // 도착(정차 중): 60초까지는 그 역. 그 뒤로는 0.01 / 초로 천천히 내보내되 역 간격 0.4 앞까지만(12-01 화면 기록: 9064 가 35초 멈췄다가 튐)
  assert.equal(DWELL_SEC, 60);
  assert.ok(near(subwayEstimate(918, 918, '1', TO_GAEHWA, 30), 918));
  assert.ok(near(subwayEstimate(918, 918, '1', TO_GAEHWA, 60), 918));
  assert.ok(near(subwayEstimate(918, 918, '1', TO_GAEHWA, 70), 917.9));
  assert.ok(near(subwayEstimate(918, 918, '1', TO_GAEHWA, 300), 917.6));
  assert.ok(near(subwayEstimate(908, 908, '1', 1, 300), 908.4));
  // 시각이 뒤집혀 지난 시간이 음수여도, 시작이 이미 한도를 지나 있어도 뒤로 끌어당기지 않는다
  assert.ok(near(subwayEstimate(917.8, 918, '2', TO_GAEHWA, -5), 917.8));
  assert.ok(near(subwayEstimate(917.0, 918, '2', TO_GAEHWA, 10), 917.0));
  // 반대 방면(출근편)도 같은 규칙
  assert.ok(near(subwayEstimate(908.2, 908, '2', 1, 15), 908.5));
});

test('T5. 새 위치를 받으면: 뒤처져 있으면 0.05 / 초로 따라잡고, 앞서 있으면 추측이 지나갈 때까지 기다린다', () => {
  assert.equal(CATCH_PER_SEC, 0.05);
  assert.equal(follow({ shown0: null, est0: 917.6, estNow: 917.5, dir: TO_GAEHWA, sinceMs: 0 }), 917.5); // 처음 보는 열차
  // 뒤처짐(개화 방면은 번호가 클수록 뒤): 화면 918, 추측 917.6. 차이 0.4 를 8초에 걸쳐 줄인다
  const behind = (sinceMs, estNow) => follow({ shown0: 918, est0: 917.6, estNow, dir: TO_GAEHWA, sinceMs });
  assert.ok(near(behind(0, 917.6), 918));
  assert.ok(near(behind(4000, 917.6), 917.8)); // 4초에 0.2 만
  assert.ok(near(behind(8000, 917.5), 917.5));
  assert.ok(near(behind(20_000, 917.4), 917.4));
  // 작은 차이는 금방 끝난다: 0.05 는 1초
  assert.ok(near(follow({ shown0: 918, est0: 917.95, estNow: 917.95, dir: TO_GAEHWA, sinceMs: 1000 }), 917.95));
  // 앞섬: 화면 917.2, 추측 917.6 → 917.2 에 머물다가 추측이 지나가면 따라간다
  const ahead = (estNow) => follow({ shown0: 917.2, est0: 917.6, estNow, dir: TO_GAEHWA, sinceMs: 9000 });
  assert.ok(near(ahead(917.4), 917.2));
  assert.ok(near(ahead(917.0), 917.0));
});

// 12-01 08:44~08:46 실제 응답(10초마다 받은 것)에서 개화 방면 열차 9035 만 뽑았다.
// 노량진(917) 출발 08:43:50 → 샛강(916) 진입 08:44:51 → 도착 08:45:01. 받은 시각은 데이터 시각보다 20~40초 늦다
const SNAP_9035 = [
  ['08:44:32', 917, '2', '08:43:50'],
  ['08:44:44', 917, '2', '08:43:50'],
  ['08:44:55', 917, '2', '08:43:50'],
  ['08:45:07', 917, '2', '08:43:50'],
  ['08:45:18', 916, '0', '08:44:51'],
  ['08:45:30', 916, '0', '08:44:51'],
  ['08:45:42', 916, '1', '08:45:01'],
  ['08:45:54', 916, '1', '08:45:01'],
];
const kst = (hms) => Date.parse(`2026-12-01T${hms}+09:00`);
const row9035 = (station, sttus, rx) => ({ trainNo: '9035', statnId: `1009000${station}`, updnLine: '0', trainSttus: sttus, directAt: '0', lstcarAt: '0', recptnDt: `2026-12-01 ${rx}` });

test('T7. 9035 를 1초마다 그려도 뒤로 가지 않고, 1초에 역 간격 0.15 넘게 튀지 않는다(12-01 사용자 신고: 15초마다 확 이동)', () => {
  const tracker = makeTracker({ dir: TO_GAEHWA, estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, TO_GAEHWA, sec) });
  const fetches = new Map(SNAP_9035.map(([at, s, st, rx]) => [kst(at), gaehwaTrains([row9035(s, st, rx)])[0]]));
  let prev = null;
  let biggest = 0;
  for (let now = kst('08:44:32'); now <= kst('08:46:00'); now += 1000) {
    if (fetches.has(now)) tracker.update('9035', fetches.get(now), now);
    const pos = tracker.positionAt('9035', now);
    if (prev !== null) {
      assert.ok((pos - prev) * TO_GAEHWA >= -1e-9, `${new Date(now).toISOString()} 뒤로 감 ${prev} → ${pos}`);
      biggest = Math.max(biggest, Math.abs(pos - prev));
    }
    prev = pos;
  }
  assert.ok(biggest <= 0.15, `가장 크게 튄 1초: ${biggest}`);
  assert.ok(near(prev, 916), `08:46 에는 샛강 도착 자리: ${prev}`);
  // 처음 받은 08:44:32 에 이미 42초가 지난 출발이라 샛강 진입 자리(916.2)에 그린다. 원래 화면은 노량진 출발(916.8)이었다
  assert.ok(near(makeTrackerAt(fetches, kst('08:44:32')), 916.2));
});

function makeTrackerAt(fetches, now) {
  const tracker = makeTracker({ dir: TO_GAEHWA, estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, TO_GAEHWA, sec) });
  tracker.update('9035', fetches.get(now), now);
  return tracker.positionAt('9035', now);
}

test('T8. 추적기: 데이터 시각이 없거나 미래면 지난 시간 0, 3분 넘게 지난 데이터는 3분으로 본다. 잊으면 처음부터', () => {
  const calls = [];
  const tracker = makeTracker({ dir: 1, estimate: (t, sec, prev) => (calls.push({ sec, prev: prev?.pos ?? null }), t.pos + sec) });
  tracker.update('a', { pos: 1, seenAt: null }, 10_000);
  assert.equal(tracker.positionAt('a', 10_000), 1);
  tracker.update('b', { pos: 1, seenAt: 20_000 }, 10_000); // 폰 시계가 늦으면 데이터가 미래 시각
  assert.equal(tracker.positionAt('b', 10_000), 1);
  tracker.update('c', { pos: 0, seenAt: 0 }, 600_000);
  assert.equal(tracker.positionAt('c', 600_000), 180);
  // 버스 속도 계산용: 데이터 시각이 바뀐 앞선 관측을 넘겨준다
  tracker.update('d', { pos: 5, seenAt: 1000 }, 1000);
  tracker.update('d', { pos: 5, seenAt: 1000 }, 2000); // 같은 데이터를 또 받음
  tracker.update('d', { pos: 6, seenAt: 3000 }, 3000);
  tracker.positionAt('d', 3000);
  assert.equal(calls.at(-1).prev, 5);
  tracker.forget('d');
  assert.equal(tracker.positionAt('d', 3000), null);
  assert.deepEqual([...tracker.keys()].sort(), ['a', 'b', 'c']);
});

test('T10. 12-01 화면 기록의 9064: 등촌 도착 뒤 70초에 출발, 그 소식이 25초 늦게 와도 1초에 역 간격 0.08 넘게 튀지 않는다', () => {
  const dir = 1; // 출근편(중앙보훈병원 방면)
  const t0 = kst('09:20:00');
  const tracker = makeTracker({ dir, estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, dir, sec) });
  const arrived = { pos: 909, station: 909, status: '1', seenAt: t0 };
  const departed = { pos: targetPos(909, '2', dir), station: 909, status: '2', seenAt: t0 + 70_000 };
  let prev = null;
  let biggest = 0;
  for (let now = t0 + 5000; now <= t0 + 140_000; now += 1000) {
    // 15초마다 받는다. 출발 소식은 t0+95초부터 온다
    if ((now - t0 - 5000) % 15_000 === 0) tracker.update('9064', now >= t0 + 95_000 ? departed : arrived, now);
    const pos = tracker.positionAt('9064', now);
    if (prev !== null) {
      assert.ok(pos >= prev - 1e-9, `뒤로 감 ${prev} → ${pos}`);
      biggest = Math.max(biggest, pos - prev);
    }
    prev = pos;
  }
  assert.ok(biggest <= 0.08, `가장 크게 튄 1초: ${biggest}`);
  assert.ok(near(prev, 909.8), `끝에는 염창 진입 자리: ${prev}`);
});

test('T9. 폰 시계가 뒤로 맞춰져도 마지막으로 그린 위치보다 뒤로 가지 않는다(codex P2 12-01)', () => {
  const tracker = makeTracker({ dir: 1, estimate: (t, sec) => subwayEstimate(t.pos, t.station, t.status, 1, sec) });
  tracker.update('a', { pos: 908.2, station: 908, status: '2', seenAt: 0 }, 10_000);
  assert.ok(near(tracker.positionAt('a', 15_000), 908.5));
  assert.ok(near(tracker.positionAt('a', 10_000), 908.5)); // 시계가 5초 뒤로
  assert.ok(near(tracker.positionAt('a', 16_000), 908.52));
});

test('T6. 기준역 앞뒤 3역 밖의 열차는 띠에 들어가지 않는다', () => {
  assert.ok(inWindow(918, 918));
  assert.ok(inWindow(915, 918));
  assert.ok(inWindow(921, 918));
  assert.ok(!inWindow(914.8, 918));
  assert.ok(!inWindow(921.7, 918)); // 구반포(921) 전역출발도 3역 밖이면 뺀다
});
