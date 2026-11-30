// 노선 띠용 Worker 경로 공통 처리(11-30). /subway(9호선)와 /bus-pos(6211)가 같이 쓴다.
// - 작업노트 주소에서 온 요청만 받는다. 노선은 경로마다 고정이라 다른 노선은 조회할 수 없다
// - 같은 결과를 10초 동안 다시 쓴다(화면은 드롭다운이 열려 있을 때만 15초마다 묻는다). 실패는 들고 있지 않는다
// - 서울시 API 는 http 전용이다(6211 도착 정보와 같다). Worker 가 대신 불러 https 로 돌려준다

export const FEED_CACHE_MS = 10_000;
const ALLOWED = ['https://2giwon.github.io', 'http://localhost:5300', 'http://127.0.0.1:5300'];

export const createFeedCache = () => ({ at: 0, body: null });

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

/**
 * feed: { keyName 비밀값 이름, url(key) 서울시 주소, slim(raw) → { ok, rows } 또는 { ok: false, error }, label 오류 문구용 이름 }
 */
export async function handleFeed(request, env, { fetchImpl, now, cache }, feed) {
  const origin = request.headers.get('Origin') ?? '';
  const cors = ALLOWED.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : null;
  if (!cors) return json({ error: '허용하지 않은 주소' }, 403, {});
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
  }
  if (request.method !== 'GET') return json({ error: 'GET 만 받아요' }, 405, cors);
  const key = String(env[feed.keyName] ?? '').trim();
  if (!key) return json({ error: `인증키(${feed.keyName})가 없어요` }, 500, cors);

  if (cache.body && now() - cache.at < FEED_CACHE_MS) return json(cache.body, 200, cors);

  let raw;
  try {
    const res = await fetchImpl(feed.url(key));
    raw = await res.json();
  } catch (e) {
    return json({ error: `${feed.label} 에 닿지 못했어요 (${String(e?.message ?? e)})` }, 502, cors);
  }
  const slim = feed.slim(raw);
  if (!slim.ok) return json({ error: slim.error }, 502, cors);
  const body = { fetchedAt: new Date(now()).toISOString(), rows: slim.rows };
  cache.at = now();
  cache.body = body;
  return json(body, 200, cors);
}
