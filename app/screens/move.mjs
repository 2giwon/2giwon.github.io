// 마곡 이사 화면(#/move, 12-14 사용자 요청)과 상태판 옆 작은 카드.
// 데이터는 비공개 personal-docs/worknote/move-plan.json. 계산은 move.mjs, 저장(충돌 시 한 번 더)은 store.updateMovePlan.
// 여기는 그리기와 체크 손동작만. 이사를 한 번의 비행편처럼 그린다: 검은 안내판 머리(D-day 글자판) 아래로 종이 장부.

import { h, skeleton, failure, empty, errorText, koDate } from '../dom.mjs';
import { today } from '../store.mjs';
import { flapBoard } from './passes.mjs';
import {
  dday,
  ddayLabel,
  progress,
  currentPeriodId,
  nextItem,
  setItemDone,
  formatMan,
  formatAmount,
  amountMax,
  runwaySeries,
  journeyRatio,
  leaseLedger,
  naverLandUrl,
  guardrailSteps,
} from '../move.mjs';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const longDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일 ${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}요일`;
};
const range = (from, to) => (from && to ? `${koDate(from)} ~ ${koDate(to)}` : '');
/** 들어오는 돈 줄의 금액. 음수(예: 전세대출 갚기)는 −, 나머지는 + */
const signed = (amount) => (typeof amount === 'number' ? `${amount < 0 ? '−' : '+'}${formatMan(amount)}` : formatAmount(amount));

/** D-day 글자판. 글자마다 한 칸(편명 글자판 .flap 과 같은 모양) */
function flap(text, cls = '') {
  return h('span', { class: `flap mv-flap ${cls}`, 'aria-label': text }, [...text].map((c) => h('i', { 'aria-hidden': 'true' }, c)));
}

// ─── 머리: 안내판 ──────────────────────────────────────────────────────────────

function journeyPath(ratio) {
  if (ratio === null) return h('span', { class: 'mv-path', 'aria-hidden': 'true' });
  const pct = `${(ratio * 100).toFixed(1)}%`;
  return h(
    'span',
    { class: 'mv-path', role: 'img', 'aria-label': `이사 준비 기간 ${Math.round(ratio * 100)}% 지남` },
    h('span', { class: 'mv-path-done', style: `width:${pct}` }),
    h('span', { class: 'mv-plane', style: `left:${pct}` })
  );
}

/** 화면을 처음 열 때 한 번만 D-day 글자판이 넘어간다(이 화면의 움직임은 이것 하나). 체크로 다시 그릴 때는 넘기지 않는다 */
function hero(plan, now, spin) {
  const n = dday(plan.moveDate, now);
  const board = flapBoard(spin ? ' '.repeat(ddayLabel(n).length) : ddayLabel(n), 'board-flap mv-flap');
  board.el.setAttribute('aria-hidden', 'true'); // 글자판은 '편명 …'으로 읽히므로 숨기고, 감싸는 칸이 '이사까지 D-36'으로 읽힌다
  if (spin) requestAnimationFrame(() => board.spin(ddayLabel(n)));
  const p = progress(plan);
  const next = nextItem(plan, now);
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  return h(
    'header',
    { class: 'mv-hero' },
    h(
      'div',
      { class: 'mv-route' },
      h('span', { class: 'mv-port' }, h('small', null, '출발'), plan.from ?? '지금 집'),
      // 노란 점은 출발일(journeyFrom)에서 이사 날까지 지난 날짜만큼 간다. 지나온 길은 실선, 남은 길은 점선
      journeyPath(journeyRatio(plan.journeyFrom, plan.moveDate, now)),
      h('span', { class: 'mv-port to' }, h('small', null, '도착'), plan.to ?? '새 집')
    ),
    h('div', { class: 'mv-count' }, h('span', { role: 'img', 'aria-label': `이사까지 ${ddayLabel(n)}` }, board.el), h('span', { class: 'mv-date' }, longDate(plan.moveDate))),
    h(
      'div',
      { class: 'mv-progress' },
      h('div', { class: 'mv-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.total), 'aria-valuenow': String(p.done), 'aria-label': '체크한 할 일' }, h('span', { style: `width:${pct}%` })),
      h('span', { class: 'mv-progress-text' }, `할 일 ${p.done} / ${p.total} 끝냄`)
    ),
    next
      ? h('p', { class: `mv-next${next.overdue ? ' late' : ''}` }, h('span', null, next.overdue ? '밀린 할 일' : '다음 할 일'), next.item.text)
      : p.total
        ? h('p', { class: 'mv-next done' }, h('span', null, '할 일'), '모두 끝냈어요')
        : null
  );
}

/** 숫자가 아직 가정일 때 띄우는 안내(12-14: 집단대출이 아니라 개인 대출로 바뀜). 데이터의 notice 가 있을 때만 */
function noticeBanner(plan) {
  const n = plan.notice;
  if (!n || typeof n.body !== 'string') return null;
  return h('p', { class: 'mv-notice', role: 'note' }, h('strong', null, typeof n.title === 'string' ? n.title : '확인 필요'), n.body);
}

/** 대출 한도가 줄 때 1월 19일 현금 표. 칸 수가 맞는 행만 그린다 */
function scenariosSection(plan) {
  const s = plan.scenarios;
  if (!s || !Array.isArray(s.columns) || !Array.isArray(s.rows) || !s.rows.length) return null;
  const rows = s.rows.filter((r) => Array.isArray(r) && r.length === s.columns.length);
  const tone = (cell) => (/^[−-]/.test(String(cell)) ? 'out' : /^\+/.test(String(cell)) ? 'in' : '');
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, s.title ?? '경우별 계산'),
    h(
      'table',
      { class: 'mv-table' },
      h('thead', null, h('tr', null, s.columns.map((c) => h('th', { scope: 'col' }, String(c))))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, String(c)) : h('td', { class: `mv-amt ${tone(c)}` }, String(c)))))))
    ),
    typeof s.note === 'string' ? h('p', { class: 'mv-hint' }, s.note) : null
  );
}

// ─── 반전세 날짜별 돈, 지역별 월세 (12-16 사용자 요청) ──────────────────────────

/** 배수진: 정해 둔 날에 '내 주식 전체'가 기준 금액보다 적으면 할 일. 날짜별 돈과 따로 그린다(12-16 사용자 요청). 단계가 없으면 그리지 않는다 */
function guardrailSection(plan) {
  const g = plan.guardrail;
  const steps = guardrailSteps(g?.steps, today());
  if (!g || !steps.length) return null;
  // 줄마다 새로 만든다. 한 요소를 여러 줄이 같이 쓰면 마지막 줄로 옮겨 가서 앞줄 표시가 사라진다
  const stateTag = (state) => (state === 'past' ? h('span', { class: 'mv-tag quiet' }, '지남') : state === 'next' ? h('span', { class: 'mv-tag now' }, '다음') : null);
  return h(
    'section',
    { class: 'mv-card mv-guard' },
    h('h2', null, g.title ?? '배수진'),
    typeof g.rule === 'string' ? h('p', { class: 'mv-notice', role: 'note' }, h('strong', null, '판정 기준'), g.rule) : null,
    h(
      'ol',
      { class: 'mv-guard-list' },
      steps.map((s) =>
        h(
          'li',
          { class: `mv-guard-step is-${s.state}` },
          h('div', { class: 'mv-day-head' }, h('strong', null, longDate(s.date)), s.label ? h('span', { class: 'mv-tag late' }, s.label) : null, stateTag(s.state)),
          h('p', { class: 'mv-guard-if' }, '내 주식 전체가 ', h('strong', null, formatMan(s.below)), '보다 적으면'),
          typeof s.action === 'string' ? h('p', { class: 'mv-guard-do' }, s.action) : null
        )
      )
    ),
    typeof g.note === 'string' ? h('p', { class: 'muted mv-lease-note' }, g.note) : null
  );
}

/** [최소, 최대]를 부호 붙여 쓴다. 남는 돈이 마이너스일 수 있어서 formatAmount(부호를 뗀다) 대신 쓴다 */
const signedRange = ([a, b]) => {
  const one = (v) => `${v < 0 ? '−' : ''}${formatMan(v)}`;
  return a === b ? one(a) : `${one(a)} ~ ${one(b)}`;
};

/** 날짜별로 들어오고 나가는 돈과 출처, 그날까지 통장에 남는 돈. 데이터에 leaseOut 이 없으면 그리지 않는다 */
function leaseSection(plan) {
  const l = plan.leaseOut;
  if (!l || !Array.isArray(l.days) || !l.days.length) return null;
  const days = leaseLedger(l.days.filter((d) => typeof d?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date)));
  return h(
    'section',
    { class: 'mv-card mv-lease' },
    h('h2', null, l.title ?? '반전세로 갈 때 날짜별 돈'),
    typeof l.warning === 'string' ? h('p', { class: 'mv-notice', role: 'note' }, h('strong', null, '먼저 알아 둘 것'), l.warning) : null,
    Array.isArray(l.assumptions) && l.assumptions.length
      ? h('details', { class: 'mv-more' }, h('summary', null, '계산 조건'), h('ul', { class: 'mv-bullets' }, l.assumptions.map((a) => h('li', null, String(a)))))
      : null,
    days.length
      ? h(
          'ol',
          { class: 'mv-ledger' },
          days.map((d) => {
            const items = Array.isArray(d.items) ? d.items : [];
            const short = d.balance && d.balance[0] < 0;
            return h(
              'li',
              { class: `mv-day${d.balance ? '' : ' is-gap'}${d.unfunded ? ' is-unfunded' : ''}` },
              h('div', { class: 'mv-day-head' }, h('strong', null, longDate(d.date)), d.label ? h('span', { class: 'mv-tag now' }, d.label) : null, d.unfunded ? h('span', { class: 'mv-tag late' }, '낼 돈 없음') : null),
              items.length
                ? h(
                    'ul',
                    { class: 'mv-lines' },
                    items.map((i) =>
                      h(
                        'li',
                        null,
                        h('span', { class: 'mv-line-label' }, i.label, i.from ? h('small', null, i.from) : null),
                        h('span', { class: `mv-amt ${i.dir === 'out' ? 'out' : i.dir === 'in' ? 'in' : 'quiet'}` }, `${i.dir === 'out' ? '−' : i.dir === 'in' ? '+' : ''}${formatAmount(i.amount)}`)
                      )
                    )
                  )
                : null,
              d.note ? h('p', { class: 'mv-hint' }, d.note) : null,
              d.balance
                ? h('p', { class: `mv-day-bal${short ? ' short' : ''}` }, h('span', null, short ? '통장에 남는 돈 (마이너스면 모자라요)' : '통장에 남는 돈'), h('strong', null, signedRange(d.balance)))
                : h('p', { class: 'mv-day-bal gap' }, h('span', null, '통장 계산에 넣지 않은 날짜예요'))
            );
          })
        )
      : empty('날짜별 돈이 아직 없어요'),
    typeof l.note === 'string' ? h('p', { class: 'muted mv-lease-note' }, l.note) : null
  );
}

/** 강서구, 김포, 수원처럼 지역별로 월세 매물. 매물마다 네이버 부동산 검색 링크 */
function rentalsSection(plan) {
  const r = plan.rentals;
  if (!r || !Array.isArray(r.regions) || !r.regions.length) return null;
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  return h(
    'section',
    { class: 'mv-card mv-rentals' },
    h('h2', null, r.title ?? '어디로 이사 갈까 (월세)'),
    typeof r.note === 'string' ? h('p', { class: 'muted' }, r.note) : null,
    r.regions.map((g, gi) => {
      const items = Array.isArray(g.items) ? g.items : [];
      return h(
        'details',
        { class: 'mv-region', open: gi === 0 || g.open === true },
        h('summary', null, h('span', { class: 'mv-period-label' }, g.name), g.verdict ? h('span', { class: `mv-tag ${g.best ? 'now' : 'quiet'}` }, g.verdict) : null, h('span', { class: 'mv-period-count' }, `${items.length}곳`)),
        Array.isArray(g.facts) && g.facts.length ? h('ul', { class: 'mv-bullets' }, g.facts.map((f) => h('li', null, String(f)))) : null,
        items.length
          ? h(
              'ul',
              { class: 'mv-rental-list' },
              items.map((i) => {
                const url = naverLandUrl(i.naver ?? `${g.name} ${i.name}`);
                const monthly = num(i.rent) ? i.rent + (num(i.fee) ? i.fee : 0) : null;
                return h(
                  'li',
                  { class: `mv-rental${i.pick ? ' is-pick' : ''}${i.blocked ? ' is-blocked' : ''}` },
                  h('div', { class: 'mv-rental-head' }, h('strong', null, i.name), i.pick ? h('span', { class: 'mv-tag now' }, '추천') : null, i.blocked ? h('span', { class: 'mv-tag late' }, i.blocked) : null),
                  h(
                    'p',
                    { class: 'mv-rental-price' },
                    num(i.deposit) && num(i.rent) ? `보증금 ${formatMan(i.deposit)} / 월세 ${formatMan(i.rent)}` : '',
                    monthly !== null ? h('small', null, `관리비 포함 한 달 약 ${formatMan(monthly)}`) : null
                  ),
                  i.meta ? h('p', { class: 'mv-rental-meta' }, i.meta) : null,
                  i.note ? h('p', { class: 'mv-hint' }, i.note) : null,
                  url ? h('a', { class: 'mv-rental-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, '네이버 부동산에서 찾기') : null
                );
              })
            )
          : h('p', { class: 'muted' }, '이 지역에는 조건에 맞는 매물을 찾지 못했어요')
      );
    })
  );
}

// ─── 1월 19일 돈 ───────────────────────────────────────────────────────────────

/** 막대 길이는 total(화면에 적힌 합계)/max, 칸은 그 안에서 항목 비율대로 나눈다 */
function ledgerBar(items, total, max, tone) {
  const shown = items.filter((i) => amountMax(i.amount) > 0);
  const sum = shown.reduce((s, i) => s + amountMax(i.amount), 0) || 1;
  const width = Math.max(total, 0) / max;
  return h(
    'div',
    { class: `mv-stack ${tone}` },
    shown.map((i) => h('span', { style: `flex-basis:${(amountMax(i.amount) / sum) * width * 100}%`, title: `${i.label} ${formatAmount(i.amount)}` }))
  );
}

function moneySection(plan) {
  const inflow = Array.isArray(plan.inflow) ? plan.inflow : [];
  const outflow = Array.isArray(plan.outflow) ? plan.outflow : [];
  if (!inflow.length && !outflow.length) return null;
  const inPlus = inflow.filter((i) => typeof i.amount === 'number' && i.amount > 0);
  const inTotal = inflow.reduce((s, i) => s + (typeof i.amount === 'number' ? i.amount : 0), 0);
  const outMax = outflow.reduce((s, i) => s + amountMax(i.amount), 0);
  const outBar = amountMax(plan.outTotal ?? outMax);
  // 두 막대를 같은 자로 잰다. 들어오는 막대는 갚는 돈(음수)을 뺀 합계 길이
  const max = Math.max(inTotal, outBar, 1);
  const list = (items, out) =>
    h(
      'ul',
      { class: 'mv-lines' },
      items.map((i) =>
        h(
          'li',
          null,
          h('span', { class: 'mv-line-label' }, i.label, i.when ? h('small', null, i.when) : null),
          h('span', { class: `mv-amt ${out || (typeof i.amount === 'number' && i.amount < 0) ? 'out' : 'in'}` }, out ? `−${formatAmount(i.amount)}` : signed(i.amount))
        )
      )
    );
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, `${koDate(plan.moveDate)} 돈`),
    h('div', { class: 'mv-flow' }, h('span', { class: 'mv-flow-label' }, '들어와요'), ledgerBar(inPlus, inTotal, max, 'in'), h('strong', null, formatMan(inTotal))),
    h('div', { class: 'mv-flow' }, h('span', { class: 'mv-flow-label' }, '나가요'), ledgerBar(outflow, outBar, max, 'out'), h('strong', null, formatAmount(plan.outTotal ?? outMax))),
    plan.leftover
      ? h(
          'div',
          { class: `mv-left${amountMax(plan.leftover) < 0 ? ' short' : ''}` },
          // formatAmount 는 부호를 떼고 보여 주므로, 마이너스면 '모자라는 돈'으로 바꿔 부른다
          h('span', null, amountMax(plan.leftover) < 0 ? '그날 모자라는 돈' : '그날 남는 돈'),
          h('strong', null, formatAmount(plan.leftover)),
          plan.leftoverNote ? h('small', null, plan.leftoverNote) : null
        )
      : null,
    h('details', { class: 'mv-more' }, h('summary', null, '항목 전부 보기'), h('h3', null, '들어오는 돈'), list(inflow, false), h('h3', null, '나가는 돈'), list(outflow, true))
  );
}

// ─── 이사 날 순서 ──────────────────────────────────────────────────────────────

function daySection(plan) {
  const steps = Array.isArray(plan.dayOf) ? plan.dayOf : [];
  if (!steps.length) return null;
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, '이사 날 순서'),
    h(
      'ol',
      { class: 'mv-steps' },
      steps.map((s) =>
        h(
          'li',
          { class: s.dir ? `is-${s.dir}` : '' },
          h('span', { class: 'mv-step-text' }, s.text, s.note ? h('small', null, s.note) : null),
          s.amount !== undefined ? h('span', { class: `mv-amt ${s.dir === 'out' ? 'out' : 'in'}` }, `${s.dir === 'out' ? '−' : '+'}${formatAmount(s.amount)}`) : null
        )
      )
    )
  );
}

// ─── 할 일 (체크) ──────────────────────────────────────────────────────────────

/** 화면에 보이는 플랜 = 서버가 확인해 준 플랜 위에 아직 저장 중인 체크를 얹은 것. 실패한 체크만 빠지고 다른 체크는 그대로 남는다 */
function viewOf(state) {
  let plan = state.confirmed;
  const ids = new Set(plan.periods.flatMap((p) => p.items.map((i) => i.id)));
  // 다른 기기에서 그 할 일을 지웠으면 얹지 않는다(없는 항목이면 setItemDone 이 throw 해서 화면이 멈춘다)
  for (const [id, { done, on }] of state.pending) if (ids.has(id)) plan = setItemDone(plan, id, done, on);
  return plan;
}

function checklistSection(store, state, redraw) {
  const plan = viewOf(state);
  const now = today();
  const cur = currentPeriodId(plan, now);
  // 펼친 기간을 기억한다. 처음에는 지금 기간과 강조한 기간만 펼치고, 그 뒤로는 사용자가 펼치고 접은 대로 둔다(체크해서 다시 그려도 접히지 않게)
  if (!state.open) state.open = new Set(plan.periods.filter((p) => p.id === cur || p.highlight === true).map((p) => p.id));
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, '날짜별 할 일'),
    state.saveError ? failure(`체크를 저장하지 못했어요 (${state.saveError}). 다시 눌러 주세요`, null) : null,
    plan.periods.length
      ? plan.periods.map((p) => {
          const done = p.items.filter((i) => i.done).length;
          const late = p.to && p.to < now && done < p.items.length;
          return h(
            'details',
            {
              class: `mv-period${p.id === cur ? ' is-now' : ''}${late ? ' is-late' : ''}`,
              open: state.open.has(p.id),
              ontoggle: (ev) => (ev.currentTarget.open ? state.open.add(p.id) : state.open.delete(p.id)),
            },
            h(
              'summary',
              null,
              h('span', { class: 'mv-period-label' }, p.label),
              h('span', { class: 'mv-period-meta' }, range(p.from, p.to)),
              p.id === cur ? h('span', { class: 'mv-tag now' }, '지금') : late ? h('span', { class: 'mv-tag late' }, '밀림') : null,
              h('span', { class: 'mv-period-count' }, `${done}/${p.items.length}`)
            ),
            p.items.length
              ? h(
                  'ul',
                  { class: 'mv-checks' },
                  p.items.map((i) => {
                    const saving = state.pending.has(i.id);
                    return h(
                      'li',
                      null,
                      h(
                        'button',
                        {
                          type: 'button',
                          role: 'checkbox',
                          class: `mv-check${i.done ? ' on' : ''}${saving ? ' saving' : ''}`,
                          'aria-checked': i.done ? 'true' : 'false',
                          'aria-busy': saving ? 'true' : null,
                          'aria-disabled': saving ? 'true' : null, // disabled 를 쓰면 저장 중에 포커스가 빠진다. 누름은 toggle 이 막는다
                          'data-item': i.id,
                          onclick: () => void toggle(store, state, i.id, !i.done, redraw),
                        },
                        h('span', { class: 'mv-box', 'aria-hidden': 'true' }),
                        h('span', { class: 'mv-check-text' }, i.text, i.note ? h('small', null, i.note) : null),
                        saving ? h('small', { class: 'mv-saving' }, '저장 중') : i.done && i.doneOn ? h('small', { class: 'mv-done-on' }, koDate(i.doneOn)) : null
                      )
                    );
                  })
                )
              : h('p', { class: 'muted' }, '이 기간에는 할 일이 없어요')
          );
        })
      : empty('아직 적어 둔 할 일이 없어요')
  );
}

/**
 * 체크는 먼저 화면에 보여 주고(pending), 저장은 한 줄로 세워 차례로 한다(chain).
 * 차례로 하므로 늦게 끝난 옛 응답이 새 결과를 덮지 않고, 하나가 실패해도 그 체크만 빠진다(12-14 리뷰 지적)
 */
function toggle(store, state, id, done, redraw) {
  if (state.pending.has(id)) return;
  const on = today();
  const item = state.confirmed.periods.flatMap((p) => p.items).find((i) => i.id === id);
  state.pending.set(id, { done, on });
  state.saveError = null;
  redraw();
  state.chain = state.chain
    .then(async () => {
      try {
        const r = await store.updateMovePlan((data) => setItemDone(data, id, done, on), `이사 체크: ${done ? '완료' : '되돌림'} ${item?.text ?? id}`);
        state.confirmed = r.data;
      } catch (e) {
        state.saveError = e?.kind ? errorText(e) : String(e?.message ?? e);
      } finally {
        state.pending.delete(id);
        redraw();
      }
    })
    .catch(() => {}); // 그리다 실패해도 다음 체크 저장은 계속 차례가 오게
}

// ─── 미뤄도 되는 돈, 축하금 나누기, 2년 생활 몫 ────────────────────────────────

function deferredSection(plan) {
  const items = Array.isArray(plan.deferred) ? plan.deferred : [];
  if (!items.length) return null;
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, plan.deferredTitle ?? '나중에 내도 되는 돈'),
    h(
      'ul',
      { class: 'mv-lines' },
      items.map((i) => h('li', null, h('span', { class: 'mv-line-label' }, i.label, i.when ? h('small', null, i.when) : null), h('span', { class: 'mv-amt quiet' }, formatAmount(i.amount))))
    )
  );
}

function splitSection(plan) {
  const s = plan.split;
  if (!s || !Array.isArray(s.parts) || !s.parts.length) return null;
  const total = s.total ?? s.parts.reduce((a, p) => a + p.amount, 0);
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, s.title ?? '돈 나누기'),
    h(
      'div',
      { class: 'mv-split', role: 'img', 'aria-label': s.parts.map((p) => `${p.label} ${formatMan(p.amount)}`).join(', ') },
      s.parts.map((p, i) => h('span', { class: `seg s${i}`, style: `flex-grow:${Math.max(p.amount, total * 0.02)}` }))
    ),
    h(
      'ul',
      { class: 'mv-legend' },
      s.parts.map((p, i) => h('li', null, h('span', { class: `dot s${i}`, 'aria-hidden': 'true' }), h('span', null, p.label), h('strong', null, formatMan(p.amount)), p.note ? h('small', null, p.note) : null))
    ),
    s.reserve ? h('p', { class: 'mv-reserve' }, h('span', null, s.reserve.label), h('strong', null, formatMan(s.reserve.amount)), s.reserve.note ? h('small', null, s.reserve.note) : null) : null
  );
}

function runwaySection(plan) {
  const r = plan.runway;
  // 그림 글자(SVG)에 그대로 넣는 값이라 모양을 검사한다(이상한 글자가 들어가 화면을 망가뜨리지 않게)
  if (!r || typeof r.amount !== 'number' || r.amount <= 0 || typeof r.monthly !== 'number' || !/^\d{4}-\d{2}$/.test(String(r.start)) || !Number.isInteger(r.months) || r.months < 1 || r.months > 120) return null;
  const series = runwaySeries(r);
  const W = 320;
  const H = 120;
  const pad = { l: 4, r: 4, t: 10, b: 18 };
  const x = (i) => pad.l + (i / (series.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - Math.max(v, 0) / r.amount) * (H - pad.t - pad.b);
  const d = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
  const lumpIdx = series.map((p, i) => ((r.lumps ?? []).some((l) => l.month === p.month) ? i : -1)).filter((i) => i >= 0);
  const svg = [
    `<svg viewBox="0 0 ${W} ${H}" class="mv-runway-svg" role="img" aria-label="생활 몫 ${formatMan(r.amount)}이 ${r.months}개월 동안 줄어드는 그래프">`,
    `<path class="area" d="${d} L${x(series.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z"/>`,
    `<path class="line" d="${d}"/>`,
    ...lumpIdx.map((i) => `<circle class="lump" cx="${x(i).toFixed(1)}" cy="${y(series[i].balance).toFixed(1)}" r="3"/>`),
    `<line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>`,
    `<text x="${pad.l}" y="${H - 4}">${r.start.replace('-', '.')}</text>`,
    `<text x="${W - pad.r}" y="${H - 4}" text-anchor="end">${series.at(-1).month.replace('-', '.')}</text>`,
    '</svg>',
  ].join('');
  const mid = series[Math.floor(series.length / 2)];
  return h(
    'section',
    { class: 'mv-card' },
    h('h2', null, r.title ?? '생활 몫이 줄어드는 모습'),
    h('div', { class: 'mv-runway', html: svg }),
    h(
      'ul',
      { class: 'mv-runway-facts' },
      h('li', null, h('span', null, '시작'), h('strong', null, formatMan(r.amount))),
      h('li', null, h('span', null, `${mid.month.slice(0, 4)}년 ${Number(mid.month.slice(5))}월`), h('strong', null, formatMan(Math.max(mid.balance, 0)))),
      h('li', null, h('span', null, '매달'), h('strong', null, `−${formatMan(r.monthly)}`))
    ),
    lumpIdx.length ? h('p', { class: 'mv-hint' }, h('span', { class: 'dot lump', 'aria-hidden': 'true' }), r.lumpNote ?? '목돈이 더 나가는 달') : null,
    r.note ? h('p', { class: 'muted' }, r.note) : null
  );
}

// ─── 화면 ─────────────────────────────────────────────────────────────────────

function loadingView() {
  return h(
    'div',
    { class: 'mv-page', 'aria-busy': 'true' },
    h('header', { class: 'mv-hero mv-hero-skeleton' }, skeleton(3)),
    h('section', { class: 'mv-card' }, skeleton(4)),
    h('section', { class: 'mv-card' }, skeleton(5))
  );
}

export function moveScreen(store) {
  const root = h('div', { class: 'mv-root' }, loadingView());
  // confirmed: 서버가 확인해 준 플랜, pending: 저장 중인 체크(id → {done, on}), open: 펼친 기간, chain: 저장 차례
  const state = { confirmed: null, pending: new Map(), saveError: null, open: null, chain: Promise.resolve(), spun: false };

  const redraw = () => {
    const plan = viewOf(state);
    const spin = !state.spun;
    state.spun = true;
    document.title = `${plan.title ?? '이사'} ${ddayLabel(dday(plan.moveDate, today()))} | 작업노트`;
    // 다시 그려도 키보드 위치를 잃지 않게, 포커스가 있던 체크 칸을 기억했다가 돌려준다
    const focusedItem = root.contains(document.activeElement) ? document.activeElement.dataset?.item : null;
    root.replaceChildren(
      h(
        'div',
        { class: 'mv-page' },
        hero(plan, today(), spin),
        noticeBanner(plan),
        plan.leaseOut || plan.rentals ? h('div', { class: 'mv-grid' }, h('div', { class: 'mv-col' }, leaseSection(plan)), h('div', { class: 'mv-col' }, rentalsSection(plan))) : null,
        guardrailSection(plan),
        h(
          'div',
          { class: 'mv-grid' },
          h('div', { class: 'mv-col' }, moneySection(plan), scenariosSection(plan), daySection(plan), deferredSection(plan)),
          h('div', { class: 'mv-col' }, checklistSection(store, state, redraw), splitSection(plan), runwaySection(plan))
        ),
        plan.updatedOn ? h('p', { class: 'mv-foot muted' }, `숫자 기준일 ${koDate(plan.updatedOn)}. 은행, 시행사, 법무사 답을 받으면 고쳐요`) : null
      )
    );
    if (focusedItem) [...root.querySelectorAll('[data-item]')].find((b) => b.dataset.item === focusedItem)?.focus({ preventScroll: true });
  };

  const load = async () => {
    root.replaceChildren(loadingView());
    try {
      const r = await store.movePlan();
      if (r.state === 'missing') return root.replaceChildren(h('div', { class: 'mv-page' }, empty('이사 플랜 파일이 아직 없어요 (personal-docs/worknote/move-plan.json)')));
      if (r.state === 'invalid') return root.replaceChildren(h('div', { class: 'mv-page' }, failure(`이사 플랜 형식이 맞지 않아요 (${r.error})`, () => void load())));
      state.confirmed = r.data;
      redraw();
    } catch (e) {
      root.replaceChildren(h('div', { class: 'mv-page' }, failure(`이사 플랜을 읽지 못했어요 (${errorText(e)})`, () => void load())));
    }
  };
  void load();
  return root;
}

/** 상태판 옆 작은 카드. 받는 동안 자리를 잡고, 파일이 없으면 카드를 치우고, 실패하면 알린다 */
export function moveCard(store) {
  // 카드 전체는 링크(정상일 때). 실패하면 링크를 빼고 다시 시도 버튼을 둔다(링크 안에 버튼을 넣지 않는다)
  const card = h('section', { class: 'side-card mv-mini', 'aria-busy': 'true' }, skeleton(2, 'mv-mini-sk'));
  const load = async () => {
    card.setAttribute('aria-busy', 'true');
    card.replaceChildren(skeleton(2, 'mv-mini-sk'));
    try {
      const r = await store.movePlan();
      card.removeAttribute('aria-busy');
      if (r.state === 'missing') return card.remove();
      if (r.state === 'invalid') return card.replaceChildren(h('a', { class: 'mv-mini-link', href: '#/move' }, h('span', { class: 'mv-mini-title' }, '이사 플랜'), h('span', { class: 'mv-mini-err' }, '플랜 형식이 맞지 않아요')));
      const plan = r.data;
      const now = today();
      const p = progress(plan);
      const next = nextItem(plan, now);
      card.replaceChildren(
        h(
          'a',
          { class: 'mv-mini-link', href: '#/move' },
          h('span', { class: 'mv-mini-head' }, h('span', { class: 'mv-mini-title' }, plan.title ?? '이사'), flap(ddayLabel(dday(plan.moveDate, now)), 'small')),
          h('span', { class: 'mv-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%` })),
          h('span', { class: `mv-mini-next${next?.overdue ? ' late' : ''}` }, next ? `${next.overdue ? '밀림 ' : ''}${next.item.text}` : '할 일을 모두 끝냈어요'),
          h('span', { class: 'mv-mini-foot' }, `할 일 ${p.done}/${p.total}`)
        )
      );
    } catch (e) {
      card.removeAttribute('aria-busy');
      if (e?.kind === 'unauthorized') return card.remove();
      card.replaceChildren(
        h('span', { class: 'mv-mini-title' }, '이사 플랜'),
        h(
          'span',
          { class: 'mv-mini-err' },
          `못 읽었어요 (${errorText(e)}) `,
          h('button', { type: 'button', class: 'link', onclick: () => void load() }, '다시 시도')
        )
      );
    }
  };
  void load();
  return card;
}
