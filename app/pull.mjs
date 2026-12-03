// 저장소 최신화 화면 계산(12-03 사용자 요청). Mac 의 pull 도우미(tools/pull-agent.mjs)가 보내는 진행 줄을 받아
// 저장소별 상태와 로그 칸을 정한다. 계산만 둔다(Node 테스트가 그대로 불러온다). 그리기는 screens/pull.mjs

/** launchd 가 지켜보는 Mac 안의 주소. 이 주소는 그 Mac 에서 연 브라우저만 부를 수 있다 */
export const PULL_AGENT = 'http://127.0.0.1:5310';
export const PULL_HEADER = { 'X-Worknote': '1' };
export const LIST_TIMEOUT_MS = 4000;

// fetched: 원격에 따라갈 브랜치가 없어 fetch 만 한 저장소(12-03)
const LABEL = { idle: '대기', running: '받는 중', updated: '받음', current: '이미 최신', fetched: 'fetch만 함', failed: '실패', unknown: '확인 못 함' };
export const statusLabel = (status) => LABEL[status] ?? status;

export function initialState(repos) {
  return { repos: repos.map((r) => ({ ...r, status: 'idle', message: null })), log: [], running: false, finished: false };
}

const setRepo = (state, name, patch) => {
  if (!state.repos.some((r) => r.name === name)) return state;
  return { ...state, repos: state.repos.map((r) => (r.name === name ? { ...r, ...patch } : r)) };
};

/** 진행 줄 하나를 반영한다. 모르는 저장소, 모르는 종류는 그대로 둔다 */
export function applyEvent(state, ev) {
  if (ev?.type === 'start') return setRepo(state, ev.name, { status: 'running', message: null });
  if (ev?.type === 'log') {
    if (!state.repos.some((r) => r.name === ev.name)) return state;
    return { ...state, log: [...state.log, `[${ev.name}] ${ev.line}`] };
  }
  if (ev?.type === 'result') return setRepo(state, ev.name, { status: ev.status, message: ev.message ?? null });
  if (ev?.type === 'error') return { ...state, log: [...state.log, `오류: ${ev.message}`] };
  if (ev?.type === 'done') return { ...state, running: false, finished: true };
  return state;
}

/** 연결이 끊기거나 실패로 끝났을 때. 끝나지 않은 저장소는 "확인 못 함" */
export function endState(state, reason) {
  return {
    ...state,
    running: false,
    finished: true,
    repos: state.repos.map((r) => (r.status === 'idle' || r.status === 'running' ? { ...r, status: 'unknown' } : r)),
    log: [...state.log, reason],
  };
}

/** 받은 조각을 줄 단위로 자른다. 마지막 덜 온 줄은 rest 로 남긴다 */
export function splitLines(text) {
  const parts = text.split('\n');
  const rest = parts.pop();
  return { lines: parts.filter((l) => l.trim()), rest };
}
