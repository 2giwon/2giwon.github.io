// 귀가편 9호선 노선 띠용 Worker 경로 /subway (11-30).
// 서울 열린데이터광장 실시간 열차 위치(9호선)를 대신 불러 칸 7개짜리 목록으로 돌려준다.
// - 인증키는 Cloudflare 비밀값 SEOUL_SUBWAY_KEY("실시간 지하철" 전용 키, 일반 인증키와 다르다)
// - 작업노트 주소에서 온 요청만 받는다. 노선은 9호선으로 고정이라 다른 노선은 조회할 수 없다
// - 같은 결과를 10초 동안 다시 쓴다(화면은 15초마다 묻는다). 실패는 들고 있지 않는다

import { slimSubway } from '../app/subway.mjs';

export const SUBWAY_CACHE_MS = 10_000;
const ALLOWED = ['https://2giwon.github.io', 'http://localhost:5300', 'http://127.0.0.1:5300'];
const LINE = encodeURIComponent('9호선');

export const createSubwayCache = () => ({ at: 0, body: null });

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

export async function handleSubway(request, env, { fetchImpl, now, cache }) {
  const origin = request.headers.get('Origin') ?? '';
  const cors = ALLOWED.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : null;
  if (!cors) return json({ error: '허용하지 않은 주소' }, 403, {});
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
  }
  if (request.method !== 'GET') return json({ error: 'GET 만 받아요' }, 405, cors);
  const key = String(env.SEOUL_SUBWAY_KEY ?? '').trim();
  if (!key) return json({ error: '인증키(SEOUL_SUBWAY_KEY)가 없어요' }, 500, cors);

  if (cache.body && now() - cache.at < SUBWAY_CACHE_MS) return json(cache.body, 200, cors);

  let raw;
  try {
    // https 로는 서울시 서버가 응답하지 않는다(버스 API 와 같다)
    const url = `http://swopenAPI.seoul.go.kr/api/subway/${encodeURIComponent(key)}/json/realtimePosition/0/200/${LINE}`;
    const res = await fetchImpl(url);
    raw = await res.json();
  } catch (e) {
    return json({ error: `서울시 지하철 API 에 닿지 못했어요 (${String(e?.message ?? e)})` }, 502, cors);
  }
  const slim = slimSubway(raw);
  if (!slim.ok) return json({ error: slim.error }, 502, cors);
  const body = { fetchedAt: new Date(now()).toISOString(), rows: slim.rows };
  cache.at = now();
  cache.body = body;
  return json(body, 200, cors);
}
