// 귀가편 9호선 노선 띠용 Worker 경로 /subway (11-30), 4호선 /subway4 (12-02).
// 서울 열린데이터광장 실시간 열차 위치(9호선, 4호선)를 대신 불러 칸 7개짜리 목록으로 돌려준다.
// 인증키는 Cloudflare 비밀값 SEOUL_SUBWAY_KEY("실시간 지하철" 전용 키, 일반 인증키와 다르다). 공통 처리는 feed.mjs

import { slimSubway } from '../app/subway.mjs';
import { handleFeed, createFeedCache, FEED_CACHE_MS } from './feed.mjs';

export const SUBWAY_CACHE_MS = FEED_CACHE_MS;
export const createSubwayCache = createFeedCache;
/** 노선 하나를 묻는 설정. 노선 이름은 경로마다 고정이라 요청으로 다른 노선을 고를 수 없다 */
const lineFeed = (line) => ({
  keyName: 'SEOUL_SUBWAY_KEY',
  label: '서울시 지하철 API',
  url: (key) => `http://swopenAPI.seoul.go.kr/api/subway/${encodeURIComponent(key)}/json/realtimePosition/0/200/${encodeURIComponent(line)}`,
  slim: slimSubway,
});

export const handleSubway = (request, env, deps) => handleFeed(request, env, deps, lineFeed('9호선'));

// 4호선 노선 띠(12-02)는 /subway4 경로. 같은 인증키를 쓰고, 저장해 두는 결과는 9호선과 따로 둔다
export const createSubway4Cache = createFeedCache;
export const handleSubway4 = (request, env, deps) => handleFeed(request, env, deps, lineFeed('4호선'));
