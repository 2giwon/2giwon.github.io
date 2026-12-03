// 저장소 최신화 화면 계산(12-03 사용자 요청). 진행 줄을 받아 저장소별 상태와 로그 칸을 정한다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialState, applyEvent, endState, statusLabel, splitLines, PULL_AGENT } from '../app/pull.mjs';

test('W5. 사이트 CSP connect-src 가 Mac 도우미 주소를 허락한다(빠지면 브라우저가 요청을 막는다)', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)[1];
  const connect = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src'));
  assert.ok(connect.split(/\s+/).includes(PULL_AGENT), connect);
});

const repos = [
  { name: 'a', path: '/x/a' },
  { name: 'b', path: '/x/b' },
];

test('W1. 진행 줄을 차례로 넣으면 저장소별 상태가 대기 → 받는 중 → 받음, 이미 최신, 실패로 바뀐다', () => {
  let s = initialState(repos);
  assert.deepEqual(
    s.repos.map((r) => r.status),
    ['idle', 'idle']
  );
  assert.equal(s.running, false);
  s = { ...s, running: true };
  s = applyEvent(s, { type: 'start', name: 'a' });
  assert.equal(s.repos[0].status, 'running');
  s = applyEvent(s, { type: 'log', name: 'a', line: 'Fast-forward' });
  s = applyEvent(s, { type: 'result', name: 'a', status: 'updated', message: 'a.txt | 1 +' });
  s = applyEvent(s, { type: 'start', name: 'b' });
  s = applyEvent(s, { type: 'log', name: 'b', line: 'error: Your local changes would be overwritten' });
  s = applyEvent(s, { type: 'result', name: 'b', status: 'failed', message: 'error: Your local changes would be overwritten' });
  assert.deepEqual(
    s.repos.map((r) => [r.status, r.message]),
    [
      ['updated', 'a.txt | 1 +'],
      ['failed', 'error: Your local changes would be overwritten'],
    ]
  );
  assert.deepEqual(s.log, ['[a] Fast-forward', '[b] error: Your local changes would be overwritten']);
  s = applyEvent(s, { type: 'done' });
  assert.equal(s.running, false);
  assert.equal(s.finished, true);
  // 모르는 저장소 이름이나 모르는 종류는 무시한다
  assert.deepEqual(applyEvent(s, { type: 'start', name: 'zzz' }), s);
  assert.deepEqual(applyEvent(s, { type: 'what' }), s);
});

test('W2. 연결이 중간에 끊기면 끝나지 않은 저장소는 "확인 못 함", 로그 마지막 줄에 이유', () => {
  let s = { ...initialState(repos), running: true };
  s = applyEvent(s, { type: 'start', name: 'a' });
  s = applyEvent(s, { type: 'result', name: 'a', status: 'current', message: '이미 최신' });
  s = applyEvent(s, { type: 'start', name: 'b' });
  s = endState(s, '연결이 끊겼어요');
  assert.deepEqual(
    s.repos.map((r) => r.status),
    ['current', 'unknown']
  );
  assert.equal(s.running, false);
  assert.equal(s.log.at(-1), '연결이 끊겼어요');
});

test('W4. 상태 글자와, 받은 조각을 줄 단위로 자르기(마지막 덜 온 줄은 남긴다)', () => {
  assert.equal(statusLabel('idle'), '대기');
  assert.equal(statusLabel('running'), '받는 중');
  assert.equal(statusLabel('updated'), '받음');
  assert.equal(statusLabel('current'), '이미 최신');
  assert.equal(statusLabel('failed'), '실패');
  assert.equal(statusLabel('unknown'), '확인 못 함');
  assert.equal(statusLabel('fetched'), 'fetch만 함');
  assert.deepEqual(splitLines('{"a":1}\n{"b"'), { lines: ['{"a":1}'], rest: '{"b"' });
  assert.deepEqual(splitLines('\n\n'), { lines: [], rest: '' });
});
