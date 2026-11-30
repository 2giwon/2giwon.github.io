import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleBusPos, createBusPosCache, BUS_POS_CACHE_MS } from '../worker/bus-pos.mjs';
import worker from '../worker/bus-6211.js';

// Worker /bus-pos 경로 검사(11-30). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (W4)

const NOTES = 'https://2giwon.github.io';
const ENV = { SEOUL_BUS_KEY: ' a/b+c== ' };
const fixture = (name) => readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8');
const req = (origin = NOTES, method = 'GET') => new Request('https://w.example/bus-pos', { method, headers: origin ? { Origin: origin } : {} });

function fakeSeoul(body, { fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (fail) throw new Error('connect ECONNREFUSED');
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
}
const deps = (seoul, now = () => 1_000_000, cache = createBusPosCache()) => ({ fetchImpl: seoul.fetchImpl, now, cache });

test('W4. /bus-pos 는 작업노트 주소만 받고, 키가 없으면 500, 6211 노선만 칸 8개로 돌려준다', async () => {
  const seoul = fakeSeoul(fixture('bus-6211-pos-20261130-0845.json'));
  assert.equal((await handleBusPos(req('https://evil.example'), ENV, deps(seoul))).status, 403);
  assert.equal((await handleBusPos(req(), {}, deps(seoul))).status, 500);
  assert.equal(seoul.calls.length, 0);
  const res = await handleBusPos(req(), ENV, deps(seoul));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.rows.length, 20);
  assert.deepEqual(Object.keys(body.rows[0]).sort(), ['busType', 'dataTm', 'fullSectDist', 'islastyn', 'plainNo', 'sectDist', 'sectOrd', 'stopFlag']);
  // Decoding 키(/, +, = 그대로)는 인코딩해서 보낸다. 서울시 버스 API 는 http 전용
  assert.equal(seoul.calls[0], 'http://ws.bus.go.kr/api/rest/buspos/getBusPosByRtid?serviceKey=a%2Fb%2Bc%3D%3D&busRouteId=100100289&resultType=json');
  assert.equal((await handleBusPos(req(NOTES, 'POST'), ENV, deps(seoul))).status, 405);
});

test('W4. 10초 안 같은 요청은 저장해 둔 결과, 서울시 오류와 접속 실패는 502 이고 저장하지 않는다', async () => {
  const seoul = fakeSeoul(fixture('bus-6211-pos-20261130-0845.json'));
  let t = 1_000_000;
  const d = deps(seoul, () => t);
  await handleBusPos(req(), ENV, d);
  t += BUS_POS_CACHE_MS - 1;
  await handleBusPos(req(), ENV, d);
  assert.equal(seoul.calls.length, 1);

  const bad = fakeSeoul(fixture('bus-6211-stops-20261130-0844.json'));
  const db = deps(bad);
  const res = await handleBusPos(req(), ENV, db);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /서비스키/);
  await handleBusPos(req(), ENV, db);
  assert.equal(bad.calls.length, 2);

  const down = await handleBusPos(req(), ENV, deps(fakeSeoul('', { fail: true })));
  assert.equal(down.status, 502);
});

test('W4. Worker 가 /bus-pos 를 보내고, /, /subway, /board 는 그대로', async () => {
  const bus = await worker.fetch(new Request('https://w.example/bus-pos', { headers: { Origin: NOTES } }), {}, {});
  assert.equal(bus.status, 500);
  assert.match((await bus.json()).error, /SEOUL_BUS_KEY/);
  const sub = await worker.fetch(new Request('https://w.example/subway', { headers: { Origin: NOTES } }), {}, {});
  assert.match((await sub.json()).error, /SEOUL_SUBWAY_KEY/);
  const root = await worker.fetch(new Request('https://w.example/', { headers: { Origin: 'https://evil.example' } }), {}, {});
  assert.equal(root.status, 403);
});
