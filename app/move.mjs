// 이사 플랜(personal-docs/worknote/move-plan.json, 12-14) 읽기, D-day, 진행률, 체크 바꾸기, 돈 글자. 화면과 무관한 순수 로직이다.
// 대출 금액, 월급 같은 숫자가 들어 있어서 공개 repo 인 이 사이트가 아니라 비공개 personal-docs 에 둔다.
// 돈은 모두 만원 단위 숫자다. 범위는 [최소, 최대] 로 쓴다.

export const MOVE_REPO = 'personal-docs';
export const MOVE_PATH = 'worknote/move-plan.json';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v) => typeof v === 'string' && DATE_RE.test(v);
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id);
  const text = str(raw.text);
  if (!id || !text) return null;
  const done = raw.done === true;
  return { ...raw, id, text, done, doneOn: done && isDate(raw.doneOn) ? raw.doneOn : null };
}

/**
 * 이사 플랜 파일 글을 읽는다. 깨진 항목, 같은 id 의 두 번째 항목은 빼고, 파일 모양이 틀리면 형식 오류.
 * 돈 표 같은 나머지 칸은 화면이 쓰는 그대로 둔다.
 * @returns {{ok:true, data:object} | {ok:false, error:string}}
 */
export function parseMovePlan(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 형식이 아닙니다' };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'JSON 형식이 아닙니다' };
  if (!isDate(raw.moveDate)) return { ok: false, error: '이사 날짜(moveDate)가 없습니다' };
  if (!Array.isArray(raw.periods)) return { ok: false, error: '기간 목록(periods)이 없습니다' };
  const seen = new Set();
  const periods = raw.periods
    .filter((p) => p && typeof p === 'object' && str(p.id) && str(p.label))
    .map((p) => ({
      ...p,
      id: str(p.id),
      label: str(p.label),
      items: (Array.isArray(p.items) ? p.items : [])
        .map(normalizeItem)
        .filter((i) => {
          if (!i || seen.has(i.id)) return false;
          seen.add(i.id);
          return true;
        }),
    }));
  return { ok: true, data: { ...raw, periods } };
}

export function serializeMovePlan(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}

const dayNum = (iso) => Date.UTC(...iso.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))) / 86400000;

/** 이사 날까지 남은 날. 당일 0, 지나면 음수 */
export function dday(moveDate, today) {
  return Math.round(dayNum(moveDate) - dayNum(today));
}

/**
 * 출발에서 도착까지 여정 위치(0 ~ 1). 출발일 0, 이사 날 1, 그 사이는 지난 날 / 전체 날(12-14 사용자 결정: 날짜로 움직인다).
 * 출발일이 없거나 날짜 모양이 아니거나 이사 날보다 늦으면 null
 */
export function journeyRatio(startDate, moveDate, today) {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(String(startDate)) || !iso.test(String(moveDate))) return null;
  const total = dayNum(moveDate) - dayNum(startDate);
  if (!(total > 0)) return null;
  return Math.min(1, Math.max(0, (dayNum(today) - dayNum(startDate)) / total));
}

export function ddayLabel(n) {
  if (n === 0) return 'D-DAY';
  return n > 0 ? `D-${n}` : `D+${-n}`;
}

const allItems = (plan) => plan.periods.flatMap((p) => p.items);

export function progress(plan) {
  const items = allItems(plan);
  return { done: items.filter((i) => i.done).length, total: items.length };
}

/** 오늘이 든 기간. 첫 기간 시작 전이면 첫 기간, 다 지났으면 마지막 기간 */
export function currentPeriodId(plan, today) {
  const ps = plan.periods;
  if (!ps.length) return null;
  const hit = ps.find((p) => (!isDate(p.to) || today <= p.to));
  return (hit ?? ps[ps.length - 1]).id;
}

/** 아직 안 한 항목 중 가장 앞 기간의 첫 항목. 기간이 지났으면 overdue */
export function nextItem(plan, today) {
  for (const p of plan.periods) {
    const item = p.items.find((i) => !i.done);
    if (item) return { item, period: p.id, overdue: isDate(p.to) && p.to < today };
  }
  return null;
}

/** 체크를 켜거나 끈 새 플랜. 원본은 그대로. 없는 항목이면 오류 */
export function setItemDone(plan, itemId, done, today) {
  let found = false;
  const periods = plan.periods.map((p) => ({
    ...p,
    items: p.items.map((i) => {
      if (i.id !== itemId) return i;
      found = true;
      return { ...i, done, doneOn: done ? today : null };
    }),
  }));
  if (!found) throw new Error(`체크할 항목을 찾지 못했어요 (${itemId})`);
  return { ...plan, periods };
}

const comma = (n) => n.toLocaleString('en-US');

/** 만원 단위 숫자를 "11억 962만"처럼. 부호는 빼고 쓴다(+, − 는 화면이 붙인다) */
export function formatMan(n) {
  const v = Math.abs(Math.round(n));
  if (v === 0) return '0원';
  const eok = Math.floor(v / 10000);
  const man = v % 10000;
  if (!eok) return `${comma(man)}만`;
  return man ? `${eok}억 ${comma(man)}만` : `${eok}억`;
}

/** 금액: 숫자, [최소, 최대], 또는 글자(아직 모르는 금액) */
export function formatAmount(a) {
  if (typeof a === 'number') return formatMan(a);
  if (Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === 'number')) {
    return a[0] === a[1] ? formatMan(a[0]) : `${formatMan(a[0])} ~ ${formatMan(a[1])}`;
  }
  return typeof a === 'string' ? a : '';
}

/** 금액의 큰 쪽(막대 길이 계산용). 글자면 0 */
export function amountMax(a) {
  if (typeof a === 'number') return a;
  if (Array.isArray(a) && a.length === 2) return Math.max(...a);
  return 0;
}

const addMonth = (ym, k) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** 금액을 [최소, 최대]로. 숫자도 범위가 아니면 null(글자 금액은 아직 모르는 돈이라 계산에서 뺀다) */
const asRange = (a) => (typeof a === 'number' ? [a, a] : Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === 'number') ? [Math.min(...a), Math.max(...a)] : null);

/**
 * 반전세 날짜별 돈(12-16 사용자 요청). 날짜마다 net(그날 더하고 뺀 돈)과 balance(그날까지 통장에 남는 돈)를 [최소, 최대]로 붙인다.
 * track:false 인 날(낼 돈이 정해지지 않은 먼 날짜)은 balance 가 null 이고 뒤 날짜에도 더하지 않는다.
 * 금액이 글자이거나 dir(in, out)이 없는 줄은 계산에서 뺀다.
 */
export function leaseLedger(days) {
  if (!Array.isArray(days)) return [];
  let bal = [0, 0];
  return days.map((d) => {
    const net = [0, 0];
    for (const i of Array.isArray(d.items) ? d.items : []) {
      const r = asRange(i.amount);
      if (!r || (i.dir !== 'in' && i.dir !== 'out')) continue;
      if (i.dir === 'in') {
        net[0] += r[0];
        net[1] += r[1];
      } else {
        net[0] -= r[1];
        net[1] -= r[0];
      }
    }
    if (d.track === false) return { ...d, net, balance: null };
    bal = [bal[0] + net[0], bal[1] + net[1]];
    return { ...d, net, balance: bal };
  });
}

/** 네이버 부동산(모바일) 검색 주소. 단지 번호를 몰라도 단지 이름으로 바로 찾게 한다 */
/**
 * 배수진 단계: 날짜와 기준 금액(below)이 맞는 단계만 날짜 순서로 돌려주고,
 * 오늘이거나 오늘 뒤인 첫 단계를 next, 그 앞은 past, 그 뒤는 later 로 표시한다
 */
export function guardrailSteps(steps, todayIso) {
  if (!Array.isArray(steps)) return [];
  const valid = steps
    .filter((s) => s && typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && typeof s.below === 'number' && Number.isFinite(s.below))
    .sort((a, b) => a.date.localeCompare(b.date));
  let nextFound = false;
  return valid.map((s) => {
    let state = 'past';
    if (s.date >= todayIso) {
      state = nextFound ? 'later' : 'next';
      nextFound = true;
    }
    return { ...s, state };
  });
}

export function naverLandUrl(query) {
  if (typeof query !== 'string' || !query.trim()) return null;
  return `https://m.land.naver.com/search/result/${encodeURIComponent(query.trim())}`;
}

/**
 * 생활 몫이 줄어드는 모습. 첫 칸은 시작 전 달의 잔액, 그 뒤 months 달 동안 매달 빼고 목돈 달은 더 뺀다.
 * @returns {{month:string, balance:number}[]}
 */
export function runwaySeries({ start, amount, monthly, lumps = [], months }) {
  const out = [{ month: addMonth(start, -1), balance: amount }];
  let bal = amount;
  for (let i = 0; i < months; i += 1) {
    const month = addMonth(start, i);
    bal -= monthly + lumps.filter((l) => l.month === month).reduce((s, l) => s + l.amount, 0);
    out.push({ month, balance: bal });
  }
  return out;
}
