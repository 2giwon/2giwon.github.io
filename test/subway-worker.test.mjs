import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleSubway, createSubwayCache, SUBWAY_CACHE_MS } from '../worker/subway.mjs';
import worker from '../worker/bus-6211.js';

// Worker /subway 경로 검사(11-30). 검사 표: personal-docs/2giwon.github.io/plans/2026-11-30-subway-band-tests.md (W1~W3)

const NOTES = 'https://2giwon.github.io';
const ENV = { SEOUL_SUBWAY_KEY: ' subway-key-123 ' };
const fixture = (name) => readFileSync(new URL(`./fixtures/transit/${name}`, import.meta.url), 'utf8');
const req = (origin = NOTES, method = 'GET') => new Request('https://w.example/subway', { method, headers: origin ? { Origin: origin } : {} });

// 서울시 API 를 흉내 낸다. 부른 주소를 모은다
function fakeSeoul(body, { status = 200, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (fail) throw new Error('connect ECONNREFUSED');
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

const deps = (seoul, now = () => 1_000_000, cache = createSubwayCache()) => ({ fetchImpl: seoul.fetchImpl, now, cache });

test('W1. /subway 는 작업노트 주소에서 온 요청만 받고, 인증키가 없으면 500', async () => {
  const seoul = fakeSeoul(fixture('subway-9-20261130-0836.json'));
  const evil = await handleSubway(req('https://evil.example'), ENV, deps(seoul));
  assert.equal(evil.status, 403);
  const none = await handleSubway(req(null), ENV, deps(seoul));
  assert.equal(none.status, 403);
  const noKey = await handleSubway(req(), {}, deps(seoul));
  assert.equal(noKey.status, 500);
  assert.equal(seoul.calls.length, 0);

  const res = await handleSubway(req(), ENV, deps(seoul));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), NOTES);
  const body = await res.json();
  assert.equal(body.rows.length, 45);
  assert.deepEqual(Object.keys(body.rows[0]).sort(), ['directAt', 'lstcarAt', 'recptnDt', 'statnId', 'trainNo', 'trainSttus', 'updnLine']);
  assert.equal(typeof body.fetchedAt, 'string');
  // 9호선만, 키는 앞뒤 공백을 지우고 주소에 넣는다. 서울시 지하철 API 는 http 전용
  assert.equal(seoul.calls[0], 'http://swopenAPI.seoul.go.kr/api/subway/subway-key-123/json/realtimePosition/0/200/9%ED%98%B8%EC%84%A0');

  const post = await handleSubway(req(NOTES, 'POST'), ENV, deps(seoul));
  assert.equal(post.status, 405);
  const pre = await handleSubway(req(NOTES, 'OPTIONS'), ENV, deps(seoul));
  assert.equal(pre.status, 204);
});

test('W2. 10초 안 같은 요청은 서울시를 다시 부르지 않고 저장해 둔 결과를 돌려준다', async () => {
  const seoul = fakeSeoul(fixture('subway-9-20261130-0836.json'));
  let t = 1_000_000;
  const d = deps(seoul, () => t);
  const first = await (await handleSubway(req(), ENV, d)).json();
  t += SUBWAY_CACHE_MS - 1;
  const second = await (await handleSubway(req(), ENV, d)).json();
  assert.equal(seoul.calls.length, 1);
  assert.deepEqual(second, first);
  t += 2;
  await handleSubway(req(), ENV, d);
  assert.equal(seoul.calls.length, 2);
});

test('W3. 서울시 오류나 접속 실패면 502 와 문구를 돌려주고, 실패는 저장하지 않는다', async () => {
  const bad = fakeSeoul(fixture('subway-9-20261130-0834.json'));
  const d = deps(bad);
  const res = await handleSubway(req(), ENV, d);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /인증키가 유효하지 않습니다/);
  await handleSubway(req(), ENV, d);
  assert.equal(bad.calls.length, 2); // 실패는 10초 동안 들고 있지 않는다

  const down = fakeSeoul('', { fail: true });
  const res2 = await handleSubway(req(), ENV, deps(down));
  assert.equal(res2.status, 502);
  assert.match((await res2.json()).error, /서울시 지하철 API 에 닿지 못했어요/);

  const broken = fakeSeoul('<html>점검 중</html>');
  const res3 = await handleSubway(req(), ENV, deps(broken));
  assert.equal(res3.status, 502);
});

test('W3. Worker 가 /subway 를 handleSubway 로 보내고, 6211 도착 경로(/)와 /board 는 그대로', async () => {
  const sub = await worker.fetch(new Request('https://w.example/subway', { headers: { Origin: 'https://evil.example' } }), ENV, {});
  assert.equal(sub.status, 403);
  const noKey = await worker.fetch(new Request('https://w.example/subway', { headers: { Origin: NOTES } }), {}, {});
  assert.equal(noKey.status, 500);
  assert.match((await noKey.json()).error, /SEOUL_SUBWAY_KEY/);
  const bus = await worker.fetch(new Request('https://w.example/', { headers: { Origin: NOTES } }), {}, {});
  assert.equal(bus.status, 500);
  assert.match((await bus.json()).error, /SEOUL_BUS_KEY/);
});
