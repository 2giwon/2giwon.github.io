// 저장소 최신화 도우미의 계산(12-03 사용자 요청). 실행은 pull-agent.mjs 가 하고, 여기는 Node 테스트가 그대로 불러오는 판단만 둔다.
// 결정 기록: personal-docs/2giwon.github.io/decisions.md (12-03 저장소 최신화)

/** 작업노트 주소만 실행을 허락한다. 다른 웹사이트가 Mac 의 git pull 을 부르지 못하게 git 실행 전에 거절한다 */
export const ALLOWED_ORIGINS = ['https://2giwon.github.io', 'http://localhost:5300', 'http://127.0.0.1:5300'];
/** 작업노트만 붙이는 헤더. 이 헤더가 있으면 브라우저가 실행 전에 사전 확인(OPTIONS)을 먼저 보낸다 */
export const WORKNOTE_HEADER = 'X-Worknote';
export const PULL_TIMEOUT_MS = 60_000;

/** 받은 요청 글자에서 첫 줄과 헤더를 읽는다. 빈 줄(헤더 끝)이 아직 안 왔으면 null */
export function parseRequest(text) {
  const end = text.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const [first, ...lines] = text.slice(0, end).split('\r\n');
  const [method = '', target = ''] = first.split(' ');
  const headers = {};
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { method: method.toUpperCase(), path: target.split('?')[0], headers };
}

const corsFor = (origin) => ({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });

/**
 * 요청을 어떻게 처리할지 정한다.
 * @returns {{kind:'preflight'|'repos'|'pull'|'reject', status:number, headers:object, error?:string}}
 */
export function decide({ method, path, headers }) {
  const origin = headers.origin ?? '';
  if (!ALLOWED_ORIGINS.includes(origin)) return { kind: 'reject', status: 403, headers: {}, error: '허용하지 않은 주소' };
  const cors = corsFor(origin);
  if (method === 'OPTIONS') {
    return {
      kind: 'preflight',
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': WORKNOTE_HEADER,
        // Chrome 이 https 페이지에서 Mac 안의 주소를 부를 때 사전 확인에 요구하는 헤더
        'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Max-Age': '600',
      },
    };
  }
  if (headers[WORKNOTE_HEADER.toLowerCase()] !== '1') return { kind: 'reject', status: 403, headers: cors, error: '작업노트 요청이 아니에요' };
  if (method === 'GET' && path === '/repos') return { kind: 'repos', status: 200, headers: cors };
  if (method === 'POST' && path === '/pull') return { kind: 'pull', status: 200, headers: cors };
  return { kind: 'reject', status: 404, headers: cors, error: '모르는 요청' };
}

/**
 * 설정 파일(~/.config/worknote-pull/repos.json) 글자를 읽는다. text 가 null 이면 파일이 없음.
 * 이름은 폴더 이름, 겹치면 부모 폴더까지 붙인다
 */
export function parseConfig(text, home) {
  if (text === null || text === undefined) return { ok: false, error: '설정 파일이 없어요' };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: '설정 파일이 JSON 형식이 아니에요' };
  }
  if (!Array.isArray(raw?.repos) || !raw.repos.every((p) => typeof p === 'string')) {
    return { ok: false, error: '설정 파일의 repos 는 폴더 경로 목록이어야 해요' };
  }
  const expanded = raw.repos.map((p) => (p === '~' || p.startsWith('~/') ? home + p.slice(1) : p).replace(/\/+$/, ''));
  const bad = expanded.find((p) => !p.startsWith('/'));
  if (bad !== undefined) return { ok: false, error: `절대 경로가 아니에요 (${bad})` };
  const paths = [...new Set(expanded)]; // 같은 경로를 두 번 적어도 한 번만 pull 한다
  const tail = (p, n) => p.split('/').filter(Boolean).slice(-n).join('/');
  // 이름은 진행 줄에서 저장소를 가리키는 열쇠라 겹치면 안 된다. 겹치지 않을 때까지 부모 폴더를 더 붙인다(codex P2 12-03)
  const repos = paths.map((path) => {
    const depth = path.split('/').filter(Boolean).length;
    let n = 1;
    while (n < depth && paths.some((q) => q !== path && tail(q, n) === tail(path, n))) n += 1;
    return { name: tail(path, n), path };
  });
  return { ok: true, repos };
}

/** git pull 결과를 받음, 이미 최신, 실패로 나눈다. message 는 화면 목록 옆에 보일 한 줄 */
export function pullResult({ code, stdout = '', stderr = '', timedOut = false, missing = false, denied = false, blocked = false }) {
  if (blocked) {
    return { status: 'failed', message: '폴더를 읽는 동안 멈췄어요. Mac 화면에 macOS 접근 허용 창이 떠 있으면 허용을 누르고 다시 실행해 주세요' };
  }
  // launchd 로 켠 프로그램은 macOS 개인정보 보호(TCC)에 막혀 ~/Documents 같은 폴더를 못 읽는다(12-03 실제 확인)
  if (denied || /Operation not permitted/.test(stderr)) {
    return { status: 'failed', message: 'macOS 가 이 폴더 접근을 막았어요. 시스템 설정 > 개인정보 보호 및 보안 > 전체 디스크 접근 권한에 node 를 추가해 주세요' };
  }
  if (missing) return { status: 'failed', message: '폴더가 없거나 git 저장소가 아니에요' };
  if (timedOut) return { status: 'failed', message: `${PULL_TIMEOUT_MS / 1000}초가 지나 멈췄어요` };
  const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  if (code !== 0) {
    const err = lines(stderr);
    return { status: 'failed', message: err.find((l) => /^(error|fatal):/.test(l)) ?? err[0] ?? `git 이 ${code} 로 끝났어요` };
  }
  if (/Already up to date/i.test(stdout)) return { status: 'current', message: '이미 최신' };
  const out = lines(stdout);
  return { status: 'updated', message: out.find((l) => /changed|\|/.test(l)) ?? out.at(-1) ?? '받음' };
}

/** 따라갈 원격 브랜치가 없어 fetch 만 했을 때의 결과(12-03). branch 가 'HEAD' 면 브랜치가 아닌 상태(detached) */
export function fetchResult({ code, stderr = '', timedOut = false, branch = '' }) {
  if (timedOut || code !== 0) {
    const r = pullResult({ code, stderr, timedOut });
    return { status: 'failed', message: r.message };
  }
  const message =
    branch && branch !== 'HEAD'
      ? `원격에 따라갈 브랜치가 없어서 fetch만 했어요 (${branch})`
      : '브랜치가 아닌 상태(detached HEAD)라서 fetch만 했어요';
  return { status: 'fetched', message };
}

const REASON = { 200: 'OK', 204: 'No Content', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 500: 'Internal Server Error' };

/** 응답 머리. 본문 길이를 미리 모르므로 연결을 닫아 끝을 알린다 */
export function responseHead(status, headers) {
  const all = { 'Cache-Control': 'no-store', Connection: 'close', ...headers };
  return `HTTP/1.1 ${status} ${REASON[status] ?? ''}\r\n${Object.entries(all)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n')}\r\n\r\n`;
}
