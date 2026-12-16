import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMovePlan,
  serializeMovePlan,
  dday,
  ddayLabel,
  progress,
  currentPeriodId,
  nextItem,
  setItemDone,
  formatMan,
  formatAmount,
  runwaySeries,
  journeyRatio,
  leaseLedger,
  naverLandUrl,
  guardrailSteps,
} from '../app/move.mjs';

test('J1. 여정 위치: 출발일 0, 이사 날 1, 그 사이는 지난 날짜 비율, 범위 밖은 0과 1로 자른다', () => {
  assert.equal(journeyRatio('2026-12-14', '2027-01-19', '2026-12-14'), 0);
  assert.equal(journeyRatio('2026-12-14', '2027-01-19', '2027-01-19'), 1);
  assert.equal(journeyRatio('2026-12-14', '2027-01-19', '2027-01-01'), 18 / 36);
  assert.equal(journeyRatio('2026-12-14', '2027-01-19', '2026-12-01'), 0);
  assert.equal(journeyRatio('2026-12-14', '2027-01-19', '2027-02-01'), 1);
});

test('J2. 출발일이 없거나 이사 날보다 늦으면 null(점을 그리지 않는다)', () => {
  assert.equal(journeyRatio(undefined, '2027-01-19', '2026-12-20'), null);
  assert.equal(journeyRatio('2027-02-01', '2027-01-19', '2026-12-20'), null);
  assert.equal(journeyRatio('12월 14일', '2027-01-19', '2026-12-20'), null);
});

const plan = (over = {}) => ({
  version: 1,
  title: '마곡 이사',
  moveDate: '2027-01-19',
  periods: [
    {
      id: 'p1',
      label: '돈과 날짜 확정',
      from: '2026-12-15',
      to: '2026-12-19',
      items: [
        { id: 'bank', text: '은행 확인', done: false, doneOn: null },
        { id: 'owner', text: '집주인 확인', done: true, doneOn: '2026-12-15' },
      ],
    },
    {
      id: 'p2',
      label: '치수 재기',
      from: '2026-12-20',
      to: '2026-12-31',
      items: [{ id: 'measure', text: '치수 재기', done: false, doneOn: null }],
    },
  ],
  ...over,
});

// ─── 읽기 ─────────────────────────────────────────────────────────────────────

test('1. 정상 파일을 읽고 돈 칸, 체크 칸을 그대로 둔다', () => {
  const r = parseMovePlan(JSON.stringify(plan({ inflow: [{ label: '보증금', amount: 12345 }] })));
  assert.equal(r.ok, true);
  assert.equal(r.data.moveDate, '2027-01-19');
  assert.equal(r.data.periods[0].items[1].done, true);
  assert.deepEqual(r.data.inflow, [{ label: '보증금', amount: 12345 }]);
});

test('2. JSON 이 아니거나 이사 날짜, 기간 목록이 없으면 형식 오류', () => {
  assert.equal(parseMovePlan('{').ok, false);
  assert.equal(parseMovePlan(JSON.stringify({ periods: [] })).ok, false);
  assert.equal(parseMovePlan(JSON.stringify({ moveDate: '2027-01-19' })).ok, false);
});

test('3. 글자나 id 가 없는 항목, 같은 id 의 두 번째 항목은 빼고 나머지는 읽는다', () => {
  const p = plan();
  p.periods[0].items.push({ id: 'bank', text: '중복' }, { id: 'x' }, { text: 'id 없음' });
  const r = parseMovePlan(JSON.stringify(p));
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.data.periods[0].items.map((i) => i.id),
    ['bank', 'owner']
  );
});

test('4. 저장 글은 2칸 들여쓰기 JSON 이고 다시 읽으면 같다', () => {
  const r = parseMovePlan(JSON.stringify(plan()));
  const text = serializeMovePlan(r.data);
  assert.ok(text.endsWith('\n'));
  assert.ok(text.includes('\n  "version": 1'));
  assert.deepEqual(parseMovePlan(text).data, r.data);
});

// ─── D-day ────────────────────────────────────────────────────────────────────

test('5. D-day: 남은 날, 당일, 지난 날', () => {
  assert.equal(dday('2027-01-19', '2026-12-14'), 36);
  assert.equal(dday('2027-01-19', '2027-01-19'), 0);
  assert.equal(dday('2027-01-19', '2027-01-22'), -3);
  assert.equal(ddayLabel(36), 'D-36');
  assert.equal(ddayLabel(0), 'D-DAY');
  assert.equal(ddayLabel(-3), 'D+3');
});

// ─── 진행률, 지금 기간, 다음 할 일 ───────────────────────────────────────────

test('6. 진행률은 체크한 항목 수 / 전체 항목 수', () => {
  assert.deepEqual(progress(plan()), { done: 1, total: 3 });
});

test('7. 지금 기간: 오늘이 든 기간, 시작 전이면 첫 기간, 다 지났으면 마지막 기간', () => {
  assert.equal(currentPeriodId(plan(), '2026-12-16'), 'p1');
  assert.equal(currentPeriodId(plan(), '2026-12-25'), 'p2');
  assert.equal(currentPeriodId(plan(), '2026-12-01'), 'p1');
  assert.equal(currentPeriodId(plan(), '2027-02-01'), 'p2');
});

test('8. 다음 할 일: 앞 기간의 안 한 항목부터, 기간이 지났으면 밀림 표시', () => {
  assert.deepEqual(nextItem(plan(), '2026-12-16'), { item: plan().periods[0].items[0], period: 'p1', overdue: false });
  assert.equal(nextItem(plan(), '2026-12-22').overdue, true);
  const done = setItemDone(setItemDone(plan(), 'bank', true, '2026-12-16'), 'measure', true, '2026-12-16');
  assert.equal(nextItem(done, '2026-12-16'), null);
});

test('9. 체크 바꾸기는 원본을 건드리지 않고, 켜면 오늘 날짜, 끄면 날짜를 지운다', () => {
  const p = plan();
  const on = setItemDone(p, 'bank', true, '2026-12-16');
  assert.equal(p.periods[0].items[0].done, false);
  assert.deepEqual(on.periods[0].items[0], { id: 'bank', text: '은행 확인', done: true, doneOn: '2026-12-16' });
  const off = setItemDone(on, 'bank', false, '2026-12-17');
  assert.deepEqual(off.periods[0].items[0], { id: 'bank', text: '은행 확인', done: false, doneOn: null });
});

test('10. 없는 항목을 바꾸려 하면 오류(다른 곳에서 지웠을 때 조용히 넘어가지 않게)', () => {
  assert.throws(() => setItemDone(plan(), 'nope', true, '2026-12-16'), /항목/);
});

// ─── 돈 글자 ──────────────────────────────────────────────────────────────────

test('11. 만원 단위 숫자를 억, 만으로 읽기 쉽게 쓴다', () => {
  // 공개 repo 라 실제 이사 금액이 아닌 숫자로 시험한다
  assert.equal(formatMan(120345), '12억 345만');
  assert.equal(formatMan(4321), '4,321만');
  assert.equal(formatMan(10000), '1억');
  assert.equal(formatMan(50050), '5억 50만');
  assert.equal(formatMan(-25000), '2억 5,000만');
  assert.equal(formatMan(0), '0원');
});

test('12. 금액은 숫자 하나 또는 [최소, 최대] 범위', () => {
  assert.equal(formatAmount(120), '120만');
  assert.equal(formatAmount([4321, 5678]), '4,321만 ~ 5,678만');
  assert.equal(formatAmount([200, 200]), '200만');
  assert.equal(formatAmount('목록 받으면'), '목록 받으면');
});

// ─── 2년 생활 몫 ──────────────────────────────────────────────────────────────

test('13. 생활 몫: 매달 빼고, 목돈 나가는 달은 더 뺀다', () => {
  const s = runwaySeries({ start: '2027-11', amount: 1000, monthly: 100, lumps: [{ month: '2028-01', amount: 50 }], months: 3 });
  assert.deepEqual(s, [
    { month: '2027-10', balance: 1000 },
    { month: '2027-11', balance: 900 },
    { month: '2027-12', balance: 800 },
    { month: '2028-01', balance: 650 },
  ]);
});

// ─── 반전세 날짜별 돈, 지역별 월세 ─────────────────────────────────────────────

test('14. 날짜별 돈: 들어오면 더하고 나가면 빼며, 범위 금액은 남는 돈도 범위로 쌓는다', () => {
  const days = leaseLedger([
    { date: '2026-12-16', items: [{ label: '통장', amount: 1000, dir: 'in' }] },
    { date: '2027-01-28', items: [{ label: '대출', amount: 1000, dir: 'in' }, { label: '세금', amount: [300, 400], dir: 'out' }] },
    { date: '2027-02-19', items: [{ label: '월세', amount: 50, dir: 'out' }] },
  ]);
  assert.deepEqual(
    days.map((d) => d.balance),
    [
      [1000, 1000],
      [1600, 1700],
      [1550, 1650],
    ]
  );
  assert.deepEqual(days[1].net, [600, 700]);
});

test('15. 날짜별 돈: track:false 인 날은 남는 돈을 계산하지 않고(null) 뒤 날짜에도 더하지 않는다', () => {
  const days = leaseLedger([
    { date: '2027-01-19', items: [{ label: '보증금', amount: 100, dir: 'in' }] },
    { date: '2028-01-19', track: false, items: [{ label: '목돈', amount: 9000, dir: 'out' }] },
    { date: '2027-02-28', items: [{ label: '보너스', amount: 50, dir: 'in' }] },
  ]);
  assert.equal(days[1].balance, null);
  assert.deepEqual(days[1].net, [-9000, -9000]);
  assert.deepEqual(days[2].balance, [150, 150]);
});

test('16. 날짜별 돈: 금액이 글자(아직 모름)거나 방향이 없는 줄은 계산에서 빼고, 항목이 없으면 빈 목록', () => {
  const days = leaseLedger([{ date: '2027-02-28', items: [{ label: '모름', amount: '시행사 확인' , dir: 'in' }, { label: '방향 없음', amount: 10 }, { label: '이자', amount: 30, dir: 'out' }] }]);
  assert.deepEqual(days[0].balance, [-30, -30]);
  assert.deepEqual(leaseLedger(undefined), []);
  assert.deepEqual(leaseLedger([{ date: '2027-01-01' }])[0].balance, [0, 0]);
});

test('17. 네이버 부동산 검색 주소: 검색어를 주소용 글자로 바꾸고, 빈 검색어면 null', () => {
  assert.equal(naverLandUrl('서울 예시아파트'), 'https://m.land.naver.com/search/result/%EC%84%9C%EC%9A%B8%20%EC%98%88%EC%8B%9C%EC%95%84%ED%8C%8C%ED%8A%B8');
  assert.equal(naverLandUrl('  '), null);
  assert.equal(naverLandUrl(undefined), null);
});

test('18. 배수진 단계: 날짜 순서로 정렬하고, 오늘 이후 첫 단계를 다음 단계로 고른다', () => {
  const steps = guardrailSteps(
    [
      { date: '2027-03-01', label: '둘째', below: 500, action: '실행' },
      { date: '2027-01-01', label: '첫째', below: 900, action: '준비' },
      { date: '2027-05-01', label: '셋째', below: 300, action: '점검' },
    ],
    '2027-02-01'
  );
  assert.deepEqual(steps.map((s) => s.label), ['첫째', '둘째', '셋째']);
  assert.deepEqual(steps.map((s) => s.state), ['past', 'next', 'later']);
});

test('19. 배수진 단계: 오늘과 같은 날짜는 다음 단계이고, 모두 지나면 다음 단계가 없다', () => {
  const rows = [
    { date: '2027-01-01', label: '첫째', below: 900, action: '준비' },
    { date: '2027-03-01', label: '둘째', below: 500, action: '실행' },
  ];
  assert.deepEqual(guardrailSteps(rows, '2027-03-01').map((s) => s.state), ['past', 'next']);
  assert.deepEqual(guardrailSteps(rows, '2027-04-01').map((s) => s.state), ['past', 'past']);
});

test('20. 배수진 단계: 날짜나 기준 금액이 잘못된 단계는 빼고, 목록이 아니면 빈 목록', () => {
  const steps = guardrailSteps(
    [
      { date: '2027-13', label: '날짜 틀림', below: 100 },
      { date: '2027-01-01', label: '금액 없음' },
      { date: '2027-01-02', label: '금액 글자', below: '모름' },
      { date: '2027-01-03', label: '정상', below: 100 },
      null,
    ],
    '2026-12-01'
  );
  assert.deepEqual(steps.map((s) => s.label), ['정상']);
  assert.deepEqual(guardrailSteps(undefined, '2026-12-01'), []);
});
