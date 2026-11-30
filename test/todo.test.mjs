import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTasks,
  todayView,
  addTask,
  completeTask,
  moveToToday,
  moveToLater,
  setStage,
  setBoarding,
  restoreTask,
  needsTicket,
} from '../app/todo.mjs';

const TODAY = '2026-11-11';

const task = (over) => ({
  id: 1,
  title: '할 일',
  stage: 'normal',
  doOn: TODAY,
  status: 'todo',
  project: '',
  due: null,
  note: '',
  createdOn: TODAY,
  doneOn: null,
  redmine: null,
  sheetRow: null,
  ...over,
});

const file = (tasks, nextId = 100) => ({ version: 1, nextId, tasks });

// ─── 1, 2: parseTasks ─────────────────────────────────────────────────────────

test('1. 정상 파일을 읽고, 모르는 단계는 보통, 빠진 칸은 기본값으로 채운다', () => {
  const r = parseTasks(
    JSON.stringify({ version: 1, nextId: 5, tasks: [{ id: 3, title: '가', stage: '아주급함', doOn: TODAY, status: 'todo' }] })
  );
  assert.equal(r.ok, true);
  assert.equal(r.data.nextId, 5);
  assert.deepEqual(r.data.tasks[0], task({ id: 3, title: '가', createdOn: null }));
});

test('1. 이상한 상태와 날짜는 기본값으로, nextId 가 없으면 가장 큰 id + 1', () => {
  const r = parseTasks(JSON.stringify({ tasks: [{ id: 7, title: '나', status: '??', doOn: '11월 11일', redmine: '489' }] }));
  assert.equal(r.ok, true);
  assert.equal(r.data.nextId, 8);
  assert.equal(r.data.tasks[0].status, 'todo');
  assert.equal(r.data.tasks[0].doOn, null);
  assert.equal(r.data.tasks[0].redmine, null);
});

test('2. JSON 이 깨졌거나 tasks 가 배열이 아니면 형식 오류', () => {
  assert.equal(parseTasks('{ 깨짐').ok, false);
  assert.equal(parseTasks(JSON.stringify({ tasks: {} })).ok, false);
  assert.equal(parseTasks('null').ok, false);
});

test('2. 제목이나 id 가 없는 할 일은 빼고 읽는다', () => {
  const r = parseTasks(JSON.stringify({ tasks: [{ title: 'id 없음' }, { id: 2 }, { id: 3, title: '정상' }] }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.tasks.map((t) => t.id), [3]);
});

// ─── 3~6: todayView ──────────────────────────────────────────────────────────

test('3. 할 날이 오늘과 지난 날이면 오늘, 미래면 안 보이고, null 이면 나중에', () => {
  const v = todayView(
    [
      task({ id: 1, doOn: TODAY }),
      task({ id: 2, doOn: '2026-11-10' }),
      task({ id: 3, doOn: '2026-11-12' }),
      task({ id: 4, doOn: null }),
    ],
    TODAY
  );
  assert.deepEqual(v.today.map((x) => x.task.id), [2, 1]);
  assert.deepEqual(v.later.map((t) => t.id), [4]);
  assert.deepEqual(v.doneToday, []);
});

// 11-30 사용자 결정: 새 할 일이 위에 보이게. 파일에는 끝에 붙이고, 화면은 번호(id)가 큰 할 일을 위에 둔다
test('4. 긴급 → 보통 → 여유, 같은 단계는 번호 큰 순(최근에 넣은 순). 파일 순서는 쓰지 않는다', () => {
  const v = todayView(
    [
      task({ id: 1, stage: 'relaxed' }),
      task({ id: 4, stage: 'normal' }),
      task({ id: 3, stage: 'urgent' }),
      task({ id: 2, stage: 'normal' }),
      task({ id: 5, stage: 'urgent' }),
    ],
    TODAY
  );
  assert.deepEqual(v.today.map((x) => x.task.id), [5, 3, 4, 2, 1]);
});

// 11-30 사용자 결정: 탑승 중은 같은 단계 안에서 맨 앞. 단계 순서(긴급, 보통, 여유)는 넘지 않는다
test('4. 같은 단계 안에서는 탑승 중이 먼저, 그다음 번호 큰 순. 탑승 중이어도 더 급한 단계를 넘지 않는다', () => {
  const v = todayView(
    [
      task({ id: 1, stage: 'normal', boarding: true }),
      task({ id: 2, stage: 'urgent' }),
      task({ id: 3, stage: 'normal' }),
      task({ id: 4, stage: 'normal', boarding: true }),
      task({ id: 5, stage: 'relaxed', boarding: true }),
      task({ id: 6, stage: 'normal' }),
    ],
    TODAY
  );
  assert.deepEqual(v.today.map((x) => x.task.id), [2, 4, 1, 6, 3, 5]);
});

test('4. 나중에 목록도 번호 큰 순(최근에 넣은 순)', () => {
  const v = todayView([task({ id: 2, doOn: null }), task({ id: 9, doOn: null }), task({ id: 5, doOn: null })], TODAY);
  assert.deepEqual(v.later.map((t) => t.id), [9, 5, 2]);
});

test('5. 이월 일수: 오늘 0, 어제 1, 월을 넘어가도 맞다', () => {
  const v = todayView(
    [task({ id: 1, doOn: TODAY }), task({ id: 2, doOn: '2026-11-10' }), task({ id: 3, doOn: '2026-10-30' })],
    TODAY
  );
  assert.deepEqual(v.today.map((x) => x.carryDays), [12, 1, 0]);
});

test('6. 오늘 끝낸 것만 doneToday, 어제 끝낸 것과 끝난 나중에는 안 보인다', () => {
  const v = todayView(
    [
      task({ id: 1, status: 'done', doneOn: TODAY }),
      task({ id: 2, status: 'done', doneOn: '2026-11-10' }),
      task({ id: 3, status: 'done', doOn: null, doneOn: '2026-11-01' }),
    ],
    TODAY
  );
  assert.deepEqual(v.doneToday.map((t) => t.id), [1]);
  assert.deepEqual(v.today, []);
  assert.deepEqual(v.later, []);
});

// ─── 7: 바꾸기 함수 ──────────────────────────────────────────────────────────

test('7. 추가는 끝에 붙고 nextId 가 하나 는다. 원본은 그대로', () => {
  const before = file([task({ id: 1 })], 9);
  const after = addTask(before, { title: '  새 일  ', stage: 'urgent', doOn: TODAY, project: 'X' }, TODAY);
  assert.equal(after.nextId, 10);
  assert.deepEqual(after.tasks.at(-1), task({ id: 9, title: '새 일', stage: 'urgent', project: 'X' }));
  assert.equal(before.tasks.length, 1);
  assert.equal(before.nextId, 9);
});

test('7. 빈 제목은 추가하지 않는다', () => {
  assert.throws(() => addTask(file([]), { title: '   ' }, TODAY));
});

test('7. 완료, 오늘로, 나중에로, 단계 바꾸기. 원본은 그대로', () => {
  const before = file([task({ id: 1, doOn: null }), task({ id: 2 })]);
  const done = completeTask(before, 2, TODAY);
  assert.equal(done.tasks[1].status, 'done');
  assert.equal(done.tasks[1].doneOn, TODAY);
  assert.equal(moveToToday(before, 1, TODAY).tasks[0].doOn, TODAY);
  assert.equal(moveToLater(before, 2).tasks[1].doOn, null);
  assert.equal(setStage(before, 2, 'urgent').tasks[1].stage, 'urgent');
  assert.equal(before.tasks[1].status, 'todo');
  assert.equal(before.tasks[0].doOn, null);
});

// 11-30 사용자 결정: 탑승 중은 사용자가 고른 할 일이고 여러 장일 수 있다. 파일에는 탑승 중일 때만 "boarding": true 를 적는다
test('7. 탑승 중 켜고 끄기. 켤 때만 boarding 칸이 생기고, 끄면 칸이 없어진다', () => {
  const before = file([task({ id: 1 }), task({ id: 2 })]);
  const on = setBoarding(before, 1, true);
  assert.equal(on.tasks[0].boarding, true);
  assert.equal('boarding' in on.tasks[1], false);
  const off = setBoarding(on, 1, false);
  assert.equal('boarding' in off.tasks[0], false);
  assert.equal('boarding' in before.tasks[0], false);
  const both = setBoarding(setBoarding(before, 1, true), 2, true);
  assert.deepEqual(both.tasks.map((t) => t.boarding), [true, true]);
});

test('7. 파일의 boarding 은 true 일 때만 읽고, 다른 값은 칸을 만들지 않는다', () => {
  const r = parseTasks(JSON.stringify({ tasks: [{ id: 1, title: '가', boarding: true }, { id: 2, title: '나', boarding: 'yes' }, { id: 3, title: '다', boarding: false }] }));
  assert.equal(r.data.tasks[0].boarding, true);
  assert.equal('boarding' in r.data.tasks[1], false);
  assert.equal('boarding' in r.data.tasks[2], false);
});

test('7. 완료하거나 나중에로 옮기면 탑승 중이 꺼지고, 되돌리기는 탑승 중도 돌려놓는다', () => {
  const before = file([task({ id: 1, boarding: true })]);
  const done = completeTask(before, 1, TODAY);
  assert.equal('boarding' in done.tasks[0], false);
  assert.equal('boarding' in moveToLater(before, 1).tasks[0], false);
  const back = restoreTask(done, 1, { status: 'todo', doOn: TODAY, doneOn: null, boarding: true });
  assert.equal(back.tasks[0].boarding, true);
  assert.equal(back.tasks[0].status, 'todo');
  const backOff = restoreTask(completeTask(file([task({ id: 1 })]), 1, TODAY), 1, { status: 'todo', doOn: TODAY, doneOn: null, boarding: false });
  assert.equal('boarding' in backOff.tasks[0], false);
});

test('7. 없는 id 나 모르는 단계는 오류', () => {
  assert.throws(() => completeTask(file([task()]), 99, TODAY));
  assert.throws(() => setStage(file([task()]), 1, '아주급함'));
});

// ─── 8: needsTicket ─────────────────────────────────────────────────────────

test('8. 랩매니저 할 일이면서 Redmine 번호가 없을 때만 티켓 없음', () => {
  assert.equal(needsTicket(task({ project: 'KP-LABMANAGER-WEB' })), true);
  assert.equal(needsTicket(task({ project: 'KP-LABMANAGER-MOBILE', redmine: 489 })), false);
  assert.equal(needsTicket(task({ project: 'Aide-Android' })), false);
  assert.equal(needsTicket(task({ project: 'KP-LABMANAGER-WEB', status: 'done' })), false);
});
