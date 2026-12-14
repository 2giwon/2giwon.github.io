import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../app/store.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

function memoryCache() {
  const map = new Map();
  return { get: async (k) => map.get(k) ?? null, put: async (k, v) => void map.set(k, v), clear: async () => map.clear(), map };
}

/** 응답을 손으로 풀어 주는 가짜 fetch */
function heldFetch() {
  const pending = [];
  const fn = (url) => new Promise((resolve) => pending.push({ url, resolve }));
  fn.release = (body) => pending.splice(0).forEach((p) => p.resolve(new Response(body, { status: 200 })));
  fn.pending = pending;
  return fn;
}

test('토큰을 지운(dispose) 뒤 도착한 원문은 캐시에 저장하지 않는다', async () => {
  const fetch = heldFetch();
  const cache = memoryCache();
  const store = createStore({ token: 'tk', fetch, storage: memoryStorage(), session: memoryStorage(), cache });
  const p = store.text('personal-docs', 'sha1').catch((e) => e);
  await new Promise((r) => setTimeout(r, 0));
  store.dispose();
  fetch.release('비밀 원문');
  await p;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cache.map.size, 0);
});

test('dispose 뒤 도착한 파일 목록은 저장소에 쓰지 않는다', async () => {
  const fetch = heldFetch();
  const storage = memoryStorage();
  const store = createStore({ token: 'tk', fetch, storage, session: memoryStorage(), cache: memoryCache() });
  const p = store.catalog().catch((e) => e);
  await new Promise((r) => setTimeout(r, 0));
  store.dispose();
  fetch.release(JSON.stringify({ truncated: false, tree: [] }));
  await p;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal([...storage.map.keys()].filter((k) => k.startsWith('worknote.tree.')).length, 0);
});

// ─── 할 일 파일 (11-11) ─────────────────────────────────────────────────────

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const tasksFile = (titles, nextId = 10) =>
  JSON.stringify({ version: 1, nextId, tasks: titles.map((title, i) => ({ id: i + 1, title, doOn: '2026-11-11', status: 'todo' })) });

/** GET 과 PUT 에 차례로 줄 응답을 받는 가짜 fetch. 호출 기록을 남긴다. */
function scriptedFetch({ gets = [], puts = [] }) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    const next = (method === 'PUT' ? puts : gets).shift();
    if (!next) throw new Error(`예상하지 못한 ${method} ${url}`);
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status });
  };
  fn.calls = calls;
  return fn;
}
const getFile = (text, sha) => ({ status: 200, body: { content: b64(text), encoding: 'base64', sha } });
const makeStore = (fetch) => createStore({ token: 'tk', fetch, storage: memoryStorage(), session: memoryStorage(), cache: memoryCache() });

// ─── 바로가기 파일 (11-11) ───────────────────────────────────────────────────

test('links() 는 바로가기 파일을 읽고, 없으면 빈 목록, 형식이 틀리면 invalid', async () => {
  const fetch = scriptedFetch({ gets: [getFile(JSON.stringify({ links: [{ title: 'cmux 원격', url: 'http://100.68.32.7:4399/' }] }), 's1')] });
  const ok = await makeStore(fetch).links();
  assert.deepEqual(ok, { state: 'ok', links: [{ title: 'cmux 원격', url: 'http://100.68.32.7:4399/' }] });
  assert.match(fetch.calls[0].url, /personal-docs\/contents\/worknote\/links\.json$/);
  assert.deepEqual(await makeStore(scriptedFetch({ gets: [{ status: 404 }] })).links(), { state: 'missing', links: [] });
  assert.equal((await makeStore(scriptedFetch({ gets: [getFile('{ 깨짐', 's1')] })).links()).state, 'invalid');
});

test('links() 는 한 번 읽은 결과를 다시 쓰고, force 일 때와 실패한 뒤에만 다시 읽는다', async () => {
  const file = getFile(JSON.stringify({ links: [] }), 's1');
  const fetch = scriptedFetch({ gets: [{ status: 500 }, file, file] });
  const store = makeStore(fetch);
  await assert.rejects(store.links());
  await store.links(); // 실패는 남기지 않아 다시 읽는다
  await store.links(); // 성공 결과를 다시 쓴다(요청 없음)
  await store.links(true); // 새로 고침
  assert.equal(fetch.calls.length, 3);
});
const addOne = (title) => (data) => ({ ...data, nextId: data.nextId + 1, tasks: [...data.tasks, { id: data.nextId, title }] });

test('11. 저장 중 충돌(409)이면 다시 읽어 최신 파일에 바꾸기를 다시 적용해 성공한다', async () => {
  const fetch = scriptedFetch({
    gets: [getFile(tasksFile(['가']), 's1'), getFile(tasksFile(['가', '폰에서 넣은 일'], 11), 's2')],
    puts: [{ status: 409 }, { status: 200, body: { content: { sha: 's3' } } }],
  });
  const r = await makeStore(fetch).updateTasks(addOne('새 일'), '할 일 추가: 새 일');
  assert.equal(r.sha, 's3');
  assert.deepEqual(r.data.tasks.map((t) => t.title), ['가', '폰에서 넣은 일', '새 일']);
  const lastPut = fetch.calls.filter((c) => c.method === 'PUT').at(-1);
  assert.equal(lastPut.body.sha, 's2');
  const saved = JSON.parse(Buffer.from(lastPut.body.content, 'base64').toString('utf8'));
  assert.deepEqual(saved.tasks.map((t) => t.title), ['가', '폰에서 넣은 일', '새 일']);
});

test('11. 두 번 연속 충돌하면 conflict 오류', async () => {
  const fetch = scriptedFetch({
    gets: [getFile(tasksFile(['가']), 's1'), getFile(tasksFile(['가']), 's2')],
    puts: [{ status: 409 }, { status: 409 }],
  });
  const err = await makeStore(fetch).updateTasks(addOne('새 일'), 'm').catch((e) => e);
  assert.equal(err.kind, 'conflict');
});

test('12. 할 일 파일이 없으면(404) 새로 만든다(sha 없이)', async () => {
  const fetch = scriptedFetch({ gets: [{ status: 404 }], puts: [{ status: 201, body: { content: { sha: 'n1' } } }] });
  const r = await makeStore(fetch).updateTasks(addOne('첫 일'), 'm');
  assert.deepEqual(r.data.tasks.map((t) => t.title), ['첫 일']);
  assert.equal('sha' in fetch.calls.find((c) => c.method === 'PUT').body, false);
});

test('12. tasks() 는 파일이 없으면 missing, 형식이 틀리면 invalid', async () => {
  const missing = await makeStore(scriptedFetch({ gets: [{ status: 404 }] })).tasks();
  assert.equal(missing.state, 'missing');
  assert.deepEqual(missing.data.tasks, []);
  const invalid = await makeStore(scriptedFetch({ gets: [getFile('{ 깨짐', 's1')] })).tasks();
  assert.equal(invalid.state, 'invalid');
});

test('12. 형식이 틀린 파일에는 쓰지 않는다', async () => {
  const fetch = scriptedFetch({ gets: [getFile('{ 깨짐', 's1')] });
  await assert.rejects(makeStore(fetch).updateTasks(addOne('x'), 'm'));
  assert.equal(fetch.calls.filter((c) => c.method === 'PUT').length, 0);
});

test('13. 토큰을 지운(dispose) 뒤에는 할 일 파일에 쓰지 않는다', async () => {
  const fetch = scriptedFetch({ gets: [getFile(tasksFile(['가']), 's1')] });
  const store = makeStore(fetch);
  store.dispose();
  await assert.rejects(store.updateTasks(addOne('x'), 'm'));
  assert.equal(fetch.calls.filter((c) => c.method === 'PUT').length, 0);
});

test('dispose 전에는 원문을 캐시에 저장한다', async () => {
  const cache = memoryCache();
  const fetch = async () => new Response('원문', { status: 200 });
  const store = createStore({ token: 'tk', fetch, storage: memoryStorage(), session: memoryStorage(), cache });
  assert.equal(await store.text('personal-docs', 'sha1'), '원문');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cache.map.get('sha1'), '원문');
});

// ─── 테마 갤러리 (11-26) ─────────────────────────────────────────────────────

const marketText = (names) => JSON.stringify({ plugins: names.map((name) => ({ name })) });
/** 정한 시간 뒤에 응답하는 가짜 fetch. 느린 네트워크를 흉내 낸다(W7) */
const slowFetch = (ms, status, body) => async () => {
  await new Promise((r) => setTimeout(r, ms));
  return new Response(body, { status });
};

test('W7. themeList 는 느린 응답도 기다려 목록을 돌려준다', async () => {
  const r = await makeStore(slowFetch(30, 200, marketText(['sky-clock', 'harvest-home']))).themeList();
  assert.deepEqual(r, { state: 'ok', themes: ['sky-clock', 'harvest-home'] });
});

test('W7. themeList 는 빈 목록이면 ok + 빈 배열, 깨진 파일이면 invalid, 서버 실패면 throw', async () => {
  assert.deepEqual(await makeStore(slowFetch(5, 200, marketText([]))).themeList(), { state: 'ok', themes: [] });
  assert.equal((await makeStore(slowFetch(5, 200, '{ 깨짐')).themeList()).state, 'invalid');
  await assert.rejects(makeStore(slowFetch(5, 500, '')).themeList());
});

test('W7. themeSnapshot 은 요청과 상태 파일을 읽는다. 없으면 missing, 깨지면 invalid', async () => {
  const req = getFile(JSON.stringify({ version: 1, theme: 'sky-clock', requestedAt: '2026-11-26T10:00:00.000Z' }), 'r1');
  const st = getFile(JSON.stringify({ version: 1, current: 'pixel-cafe', installed: ['pixel-cafe'], last: null }), 's1');
  const ok = await makeStore(scriptedFetch({ gets: [req, st] })).themeSnapshot();
  assert.deepEqual(ok.request, { theme: 'sky-clock', requestedAt: '2026-11-26T10:00:00.000Z' });
  assert.equal(ok.status.state, 'ok');
  assert.equal(ok.status.data.current, 'pixel-cafe');
  const none = await makeStore(scriptedFetch({ gets: [{ status: 404 }, { status: 404 }] })).themeSnapshot();
  assert.equal(none.request, null);
  assert.equal(none.status.state, 'missing');
  const bad = await makeStore(scriptedFetch({ gets: [{ status: 404 }, getFile('{ 깨짐', 's1')] })).themeSnapshot();
  assert.equal(bad.status.state, 'invalid');
});

test('W7. requestTheme 은 요청 파일을 sha 와 함께 쓰고, 충돌하면 한 번 더 시도한다', async () => {
  const old = getFile(JSON.stringify({ version: 1, theme: 'sky-clock', requestedAt: '2026-11-26T09:00:00.000Z' }), 'r1');
  const fetch = scriptedFetch({
    gets: [old, getFile('{}', 'r2')],
    puts: [{ status: 409 }, { status: 200, body: { content: { sha: 'r3' } } }],
  });
  await makeStore(fetch).requestTheme('harvest-home', ['harvest-home', 'sky-clock'], new Date('2026-11-26T10:00:00Z'));
  const puts = fetch.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.equal(puts[1].body.sha, 'r2');
  const saved = JSON.parse(Buffer.from(puts[1].body.content, 'base64').toString('utf8'));
  assert.equal(saved.theme, 'harvest-home');
  assert.match(puts[1].url, /claude-theme\/request\.json$/);
});

// ─── 이사 플랜 (12-14) ─────────────────────────────────────────────────────────

const moveFile = (done = false) =>
  JSON.stringify({ version: 1, moveDate: '2027-01-19', periods: [{ id: 'p1', label: '확정', items: [{ id: 'bank', text: '은행', done }, { id: 'owner', text: '집주인', done: false }] }] });
const check = (id) => (data) => ({ ...data, periods: data.periods.map((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? { ...i, done: true } : i)) })) });

test('M1. movePlan() 은 이사 플랜 파일을 읽고, 없으면 missing, 형식이 틀리면 invalid', async () => {
  const fetch = scriptedFetch({ gets: [getFile(moveFile(), 'm1')] });
  const ok = await makeStore(fetch).movePlan();
  assert.equal(ok.state, 'ok');
  assert.equal(ok.sha, 'm1');
  assert.equal(ok.data.moveDate, '2027-01-19');
  assert.match(fetch.calls[0].url, /personal-docs\/contents\/worknote\/move-plan\.json$/);
  assert.equal((await makeStore(scriptedFetch({ gets: [{ status: 404 }] })).movePlan()).state, 'missing');
  assert.equal((await makeStore(scriptedFetch({ gets: [getFile('{ 깨짐', 'm1')] })).movePlan()).state, 'invalid');
});

test('M2. 체크 저장 중 충돌이면 다시 읽어 최신 파일에 다시 적용한다(폰에서 먼저 체크한 것을 지우지 않는다)', async () => {
  const fetch = scriptedFetch({
    gets: [getFile(moveFile(), 'm1'), getFile(moveFile(true), 'm2')],
    puts: [{ status: 409 }, { status: 200, body: { content: { sha: 'm3' } } }],
  });
  const r = await makeStore(fetch).updateMovePlan(check('owner'), '이사 체크: 집주인');
  assert.equal(r.sha, 'm3');
  const lastPut = fetch.calls.filter((c) => c.method === 'PUT').at(-1);
  assert.equal(lastPut.body.sha, 'm2');
  const saved = JSON.parse(Buffer.from(lastPut.body.content, 'base64').toString('utf8'));
  assert.deepEqual(saved.periods[0].items.map((i) => i.done), [true, true]);
});

test('M3. 파일이 없거나 형식이 틀리면 쓰지 않는다(빈 플랜으로 덮어쓰지 않게)', async () => {
  for (const get of [{ status: 404 }, getFile('{ 깨짐', 'm1')]) {
    const fetch = scriptedFetch({ gets: [get] });
    await assert.rejects(makeStore(fetch).updateMovePlan(check('bank'), 'm'));
    assert.equal(fetch.calls.filter((c) => c.method === 'PUT').length, 0);
  }
});

test('M4. 토큰을 지운 뒤에는 이사 플랜에 쓰지 않는다', async () => {
  const store = makeStore(scriptedFetch({ gets: [getFile(moveFile(), 'm1')] }));
  store.dispose();
  await assert.rejects(store.updateMovePlan(check('bank'), 'm'));
});
