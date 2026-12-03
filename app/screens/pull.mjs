// 저장소 최신화 화면(12-03 사용자 요청). Mac 의 pull 도우미(tools/pull-agent.mjs)에게 대상 저장소 목록을 묻고,
// "최신화 실행"을 누르면 저장소를 차례로 git pull 하면서 오는 진행 줄을 목록 상태와 로그 칸에 바로바로 그린다.
// 도우미는 launchd 가 요청이 올 때만 켠다. 그 Mac 에서 연 브라우저만 부를 수 있어서 폰에서는 "응답하지 않아요"가 보인다.
// 계산은 pull.mjs, 여기는 그리기와 요청만.

import { h, skeleton, failure, empty } from '../dom.mjs';
import { PULL_AGENT, PULL_HEADER, LIST_TIMEOUT_MS, initialState, applyEvent, endState, statusLabel, splitLines } from '../pull.mjs';

const CONFIG_HINT = '~/.config/worknote-pull/repos.json';
const NO_AGENT = 'Mac 도우미가 응답하지 않아요. 이 Mac 에서 열었는지, 도우미를 설치했는지 확인해 주세요(설치 방법은 작업노트 README)';

async function errorOf(res) {
  try {
    return (await res.json()).error ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export function pullScreen() {
  const listBox = h('div', { class: 'pull-list', 'aria-busy': 'true' }, skeleton(3));
  const runBtn = h('button', { type: 'button', class: 'primary', disabled: true }, '최신화 실행');
  const logBox = h('pre', { class: 'pull-log', 'aria-live': 'polite' }, '아직 실행하지 않았어요');
  const root = h(
    'div',
    { class: 'pull-page' },
    h('h1', null, '저장소 최신화'),
    h('p', { class: 'muted' }, `Mac 의 설정 파일(${CONFIG_HINT})에 적은 저장소를 git pull --ff-only 로 받아요. 이 Mac 의 브라우저에서만 동작해요.`),
    listBox,
    h('div', { class: 'pull-actions' }, runBtn),
    h('h2', null, '로그'),
    logBox
  );

  let state = null;

  function drawList() {
    listBox.removeAttribute('aria-busy');
    listBox.replaceChildren(
      h(
        'ul',
        { class: 'pull-repos' },
        state.repos.map((r) =>
          h(
            'li',
            { class: `pull-repo is-${r.status}` },
            h('span', { class: 'pull-name' }, r.name),
            h('span', { class: 'pull-status' }, statusLabel(r.status)),
            h('span', { class: 'pull-path' }, r.path),
            r.message ? h('span', { class: 'pull-msg' }, r.message) : null
          )
        )
      )
    );
  }

  function draw() {
    drawList();
    runBtn.disabled = state.running || state.repos.length === 0;
    runBtn.textContent = state.running ? '최신화 중' : '최신화 실행';
    if (state.log.length) {
      logBox.textContent = state.log.join('\n');
      logBox.scrollTop = logBox.scrollHeight;
    }
  }

  async function loadList() {
    listBox.setAttribute('aria-busy', 'true');
    listBox.replaceChildren(skeleton(3));
    runBtn.disabled = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LIST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(`${PULL_AGENT}/repos`, { headers: PULL_HEADER, signal: ctrl.signal, cache: 'no-store' });
    } catch {
      listBox.removeAttribute('aria-busy');
      listBox.replaceChildren(failure(NO_AGENT, () => void loadList()));
      return;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      listBox.removeAttribute('aria-busy');
      listBox.replaceChildren(failure(`목록을 받지 못했어요 (${await errorOf(res)})`, () => void loadList()));
      return;
    }
    let body;
    try {
      body = await res.json();
    } catch {
      listBox.removeAttribute('aria-busy');
      listBox.replaceChildren(failure('목록 응답을 읽지 못했어요', () => void loadList()));
      return;
    }
    state = initialState(Array.isArray(body?.repos) ? body.repos : []);
    if (!state.repos.length) {
      listBox.removeAttribute('aria-busy');
      listBox.replaceChildren(empty(`설정 파일(${CONFIG_HINT})에 저장소가 없어요`));
      return;
    }
    draw();
  }

  async function run() {
    if (!state || state.running) return;
    state = { ...initialState(state.repos), running: true };
    logBox.textContent = '시작하는 중…';
    draw();
    let res;
    try {
      res = await fetch(`${PULL_AGENT}/pull`, { method: 'POST', headers: PULL_HEADER, cache: 'no-store' });
    } catch {
      state = endState(state, NO_AGENT);
      draw();
      return;
    }
    if (!res.ok) {
      // 이미 진행 중(409)이나 설정 파일 문제(500). 저장소 상태는 건드리지 않는다
      state = { ...state, running: false, log: [...state.log, `실행하지 못했어요 (${await errorOf(res)})`] };
      draw();
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parts = splitLines(rest + decoder.decode(value, { stream: true }));
        rest = parts.rest;
        for (const line of parts.lines) {
          try {
            state = applyEvent(state, JSON.parse(line));
          } catch {
            state = { ...state, log: [...state.log, line] };
          }
        }
        draw();
      }
    } catch {
      /* 아래에서 끊김으로 처리한다 */
    }
    if (!state.finished) state = endState(state, '연결이 끊겼어요. 끝나지 않은 저장소는 확인하지 못했어요');
    draw();
  }

  runBtn.addEventListener('click', () => void run());
  void loadList();
  return root;
}
