// 귀가편 6211 노선 띠용 Worker 경로 /bus-pos (11-30).
// 서울시 버스위치(getBusPosByRtid, 6211 노선 고정)를 대신 불러 칸 8개짜리 목록으로 돌려준다.
// 인증키는 6211 도착 정보와 같은 비밀값 SEOUL_BUS_KEY(공공데이터포털 일반 인증키). 공통 처리는 feed.mjs

import { slimBusPos } from '../app/bus-pos.mjs';
import { handleFeed, createFeedCache, FEED_CACHE_MS } from './feed.mjs';

export const BUS_POS_CACHE_MS = FEED_CACHE_MS;
export const createBusPosCache = createFeedCache;
const ROUTE_ID = '100100289'; // 6211

const BUS_POS_FEED = {
  keyName: 'SEOUL_BUS_KEY',
  label: '서울시 버스 API',
  // Decoding 키(/, +, = 그대로)를 넣어도 되게 인코딩한다. 이미 인코딩된 키(%)는 그대로(bus-6211.js 와 같다)
  url: (key) => `http://ws.bus.go.kr/api/rest/buspos/getBusPosByRtid?serviceKey=${key.includes('%') ? key : encodeURIComponent(key)}&busRouteId=${ROUTE_ID}&resultType=json`,
  slim: slimBusPos,
};

export const handleBusPos = (request, env, deps) => handleFeed(request, env, deps, BUS_POS_FEED);
