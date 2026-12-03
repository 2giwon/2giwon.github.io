// 저장소 최신화 도우미(12-03 사용자 요청). Mac 에서 launchd 가 켜는 pull 프로그램(tools/pull-agent.mjs)의 계산과 실제 실행
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRequest, decide, parseConfig, pullResult, fetchResult } from '../tools/pull-agent-lib.mjs';

const ORIGIN = 'https://2giwon.github.io';
const req = (method, path, headers = {}) => ({ method, path, headers });

test('P1. 작업노트 주소에서 온 요청만 실행하고, 다른 주소와 Origin 없는 요청은 git 실행 전에 거절', () => {
  assert.equal(decide(req('POST', '/pull', { origin: ORIGIN, 'x-worknote': '1' })).kind, 'pull');
  assert.equal(decide(req('GET', '/repos', { origin: 'http://localhost:5300', 'x-worknote': '1' })).kind, 'repos');
  const evil = decide(req('POST', '/pull', { origin: 'https://evil.example', 'x-worknote': '1' }));
  assert.equal(evil.kind, 'reject');
  assert.equal(evil.status, 403);
  assert.equal(decide(req('POST', '/pull', { 'x-worknote': '1' })).kind, 'reject');
  // 작업노트만 붙이는 헤더가 없으면(사전 확인을 건너뛰는 단순 요청) 거절
  assert.equal(decide(req('POST', '/pull', { origin: ORIGIN })).kind, 'reject');
});

test('P2. 사전 확인 요청에는 Chrome 이 요구하는 Private Network 허용 헤더를 붙여 답한다', () => {
  const d = decide(req('OPTIONS', '/pull', { origin: ORIGIN, 'access-control-request-private-network': 'true' }));
  assert.equal(d.kind, 'preflight');
  assert.equal(d.status, 204);
  assert.equal(d.headers['Access-Control-Allow-Origin'], ORIGIN);
  assert.equal(d.headers['Access-Control-Allow-Private-Network'], 'true');
  assert.match(d.headers['Access-Control-Allow-Headers'], /X-Worknote/);
  assert.equal(decide(req('OPTIONS', '/pull', { origin: 'https://evil.example' })).kind, 'reject');
});

test('P3. 설정 파일: ~ 를 홈 폴더로 펴고, 빈 목록과 깨진 JSON 과 상대 경로는 오류', () => {
  const ok = parseConfig('{"repos":["~/Documents/a-front","/opt/b"]}', '/Users/me');
  assert.deepEqual(ok, {
    ok: true,
    repos: [
      { name: 'a-front', path: '/Users/me/Documents/a-front' },
      { name: 'b', path: '/opt/b' },
    ],
  });
  assert.equal(parseConfig('{"repos":[]}', '/Users/me').ok, true); // 빈 목록은 오류가 아니라 빈 상태
  assert.equal(parseConfig('{"repos":[]}', '/Users/me').repos.length, 0);
  assert.equal(parseConfig('{깨짐', '/Users/me').ok, false);
  assert.equal(parseConfig('{"repos":["relative/path"]}', '/Users/me').ok, false);
  assert.equal(parseConfig('{"repos":"x"}', '/Users/me').ok, false);
  assert.equal(parseConfig(null, '/Users/me').ok, false); // 파일이 없음
  // 이름이 겹치면 구분되게 부모 폴더까지 붙인다
  const dup = parseConfig('{"repos":["/a/web","/b/web"]}', '/Users/me');
  assert.deepEqual(dup.repos.map((r) => r.name), ['a/web', 'b/web']);
  // 부모 폴더까지 같으면 겹치지 않을 때까지 더 올라간다(codex P2 12-03). 같은 경로를 두 번 적으면 한 번만
  const deep = parseConfig('{"repos":["/a/projects/web","/b/projects/web","/c/api","/a/projects/web/"]}', '/Users/me');
  assert.deepEqual(deep.repos.map((r) => r.name), ['a/projects/web', 'b/projects/web', 'api']);
});

test('P4. 받은 요청 글자에서 메서드, 경로, 헤더(소문자)를 읽고, 덜 왔으면 null. 모르는 경로는 404', () => {
  assert.equal(parseRequest('POST /pull HTTP/1.1\r\nOrigin: x'), null);
  assert.deepEqual(parseRequest('POST /pull?x=1 HTTP/1.1\r\nOrigin: https://2giwon.github.io\r\nX-Worknote: 1\r\n\r\n'), {
    method: 'POST',
    path: '/pull',
    headers: { origin: 'https://2giwon.github.io', 'x-worknote': '1' },
  });
  const d = decide(req('GET', '/etc', { origin: ORIGIN, 'x-worknote': '1' }));
  assert.equal(d.kind, 'reject');
  assert.equal(d.status, 404);
});

test('P5. git 결과를 받음, 이미 최신, 실패로 나누고 실패는 오류 문구를 담는다', () => {
  assert.deepEqual(pullResult({ code: 0, stdout: 'Updating 1a..2b\nFast-forward\n a.txt | 1 +\n', stderr: '' }), {
    status: 'updated',
    message: 'a.txt | 1 +',
  });
  assert.deepEqual(pullResult({ code: 0, stdout: 'Already up to date.\n', stderr: '' }), { status: 'current', message: '이미 최신' });
  const fail = pullResult({ code: 1, stdout: '', stderr: 'error: Your local changes to the following files would be overwritten by merge:\n\ta.txt\nAborting\n' });
  assert.equal(fail.status, 'failed');
  assert.match(fail.message, /local changes/);
  assert.deepEqual(pullResult({ code: null, stdout: '', stderr: '', timedOut: true }), { status: 'failed', message: '60초가 지나 멈췄어요' });
  assert.deepEqual(pullResult({ code: 0, stdout: '', stderr: '', missing: true }), { status: 'failed', message: '폴더가 없거나 git 저장소가 아니에요' });
});

test('P8. 따라갈 원격 브랜치가 없으면 fetch 만 하고 "fetch만 함", fetch 가 실패하면 실패(12-03 MOBILE 로컬 브랜치)', () => {
  assert.deepEqual(fetchResult({ code: 0, branch: 'feature/#1108-withdraw-new-ui' }), {
    status: 'fetched',
    message: '원격에 따라갈 브랜치가 없어서 fetch만 했어요 (feature/#1108-withdraw-new-ui)',
  });
  assert.deepEqual(fetchResult({ code: 0, branch: 'HEAD' }), {
    status: 'fetched',
    message: '브랜치가 아닌 상태(detached HEAD)라서 fetch만 했어요',
  });
  const fail = fetchResult({ code: 128, branch: 'x', stderr: 'fatal: Could not read from remote repository.\n' });
  assert.equal(fail.status, 'failed');
  assert.match(fail.message, /Could not read/);
  assert.equal(fetchResult({ timedOut: true, branch: 'x' }).status, 'failed');
});

test('P7. macOS 가 폴더 접근을 막으면(launchd 로 켠 프로그램의 ~/Documents) 60초 기다리지 않고 바로 이유를 알린다', () => {
  const denied = pullResult({ denied: true });
  assert.equal(denied.status, 'failed');
  assert.match(denied.message, /macOS 가 이 폴더 접근을 막았어요/);
  assert.match(denied.message, /전체 디스크 접근/);
  // 폴더 읽기가 끝나지 않으면(macOS 허용 창이 떠서 기다리는 중) 허용 창을 보라고 알린다
  assert.match(pullResult({ blocked: true }).message, /허용 창/);
  // git 이 같은 이유로 실패해도 같은 안내
  assert.equal(pullResult({ code: 128, stderr: 'fatal: Unable to read current working directory: Operation not permitted\n' }).message, denied.message);
});

// ---- P6: 임시 git 저장소로 pull 프로그램을 실제로 돌린다 ----
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', cwd, ...args], { stdio: 'pipe' }).toString();

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pull-agent-'));
  const origin = join(dir, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const seed = join(dir, 'seed');
  execFileSync('git', ['clone', '-q', origin, seed], { stdio: 'pipe' });
  writeFileSync(join(seed, 'a.txt'), 'one\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'one');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const behind = join(dir, 'behind');
  const dirty = join(dir, 'dirty');
  const fresh = join(dir, 'fresh');
  const local = join(dir, 'local');
  const unfetched = join(dir, 'unfetched');
  for (const p of [behind, dirty, local, unfetched]) execFileSync('git', ['clone', '-q', origin, p], { stdio: 'pipe' });
  git(local, 'checkout', '-qb', 'feature/only-here'); // 원격에 없는 로컬 브랜치(따라갈 브랜치 없음)
  // 따라갈 브랜치 설정은 있는데 원격 브랜치 정보를 아직 받지 않은 상태. pull 하면 받아진다(codex P2 12-03)
  git(unfetched, 'update-ref', '-d', 'refs/remotes/origin/main');
  writeFileSync(join(seed, 'a.txt'), 'two\n');
  git(seed, 'commit', '-qam', 'two');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  execFileSync('git', ['clone', '-q', origin, fresh], { stdio: 'pipe' });
  writeFileSync(join(dirty, 'a.txt'), 'local edit\n'); // 들어올 커밋과 같은 파일을 고쳐 둔다 → pull 거절
  const config = join(dir, 'repos.json');
  writeFileSync(config, JSON.stringify({ repos: [behind, dirty, fresh, local, unfetched, join(dir, 'nothing')] }));
  return { dir, config, behind, local, seed };
}

function runAgent(request, env, { closeOutput = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../tools/pull-agent.mjs', import.meta.url))], {
      env: { ...process.env, ...env },
    });
    let out = '';
    let stderr = '';
    if (closeOutput) child.stdout.destroy(); // 브라우저가 닫혀 연결이 끊긴 것처럼
    else child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (stderr += b));
    child.on('error', reject);
    child.on('close', (code) => resolve(closeOutput ? { code, stderr } : out));
    child.stdin.write(request);
  });
}

const bodyOf = (raw) => raw.slice(raw.indexOf('\r\n\r\n') + 4);

test('P6. 실제 저장소: 받을 커밋은 받고, 로컬 변경과 부딪히면 실패, 최신이면 그대로, 없는 폴더는 실패', async () => {
  const { dir, config, behind, local, seed } = fixture();
  try {
    const env = { WORKNOTE_PULL_CONFIG: config, WORKNOTE_PULL_LOCK: join(dir, 'lock') };
    const raw = await runAgent(`POST /pull HTTP/1.1\r\nOrigin: ${ORIGIN}\r\nX-Worknote: 1\r\n\r\n`, env);
    assert.match(raw, /^HTTP\/1\.1 200/);
    assert.match(raw, /Access-Control-Allow-Origin: https:\/\/2giwon\.github\.io/);
    const events = bodyOf(raw).trim().split('\n').map((l) => JSON.parse(l));
    const results = events.filter((e) => e.type === 'result').map((e) => [e.name, e.status]);
    assert.deepEqual(results, [
      ['behind', 'updated'],
      ['dirty', 'failed'],
      ['fresh', 'current'],
      ['local', 'fetched'],
      ['unfetched', 'updated'],
      ['nothing', 'failed'],
    ]);
    assert.ok(events.some((e) => e.type === 'log' && e.name === 'dirty' && /local changes/.test(e.line)));
    assert.equal(events.at(-1).type, 'done');
    assert.equal(git(behind, 'show', 'HEAD:a.txt'), 'two\n');
    // 로컬 브랜치는 그대로 두고 원격 최신 커밋(origin/main)만 받아 둔다. git pull 도움말은 로그에 남지 않는다
    assert.equal(git(local, 'rev-parse', 'origin/main'), git(seed, 'rev-parse', 'HEAD'));
    assert.equal(git(local, 'show', 'HEAD:a.txt'), 'one\n');
    assert.equal(git(local, 'branch', '--show-current').trim(), 'feature/only-here');
    assert.ok(!events.some((e) => e.type === 'log' && e.name === 'local' && /tracking information/.test(e.line)));

    // 목록 요청은 설정 파일의 저장소를 돌려준다
    const list = await runAgent(`GET /repos HTTP/1.1\r\nOrigin: ${ORIGIN}\r\nX-Worknote: 1\r\n\r\n`, env);
    assert.deepEqual(JSON.parse(bodyOf(list)).repos.map((r) => r.name), ['behind', 'dirty', 'fresh', 'local', 'unfetched', 'nothing']);

    // 다른 주소에서 온 요청은 git 을 돌리지 않는다
    const evil = await runAgent(`POST /pull HTTP/1.1\r\nOrigin: https://evil.example\r\nX-Worknote: 1\r\n\r\n`, env);
    assert.match(evil, /^HTTP\/1\.1 403/);

    // 브라우저가 중간에 끊겨도(출력 통로가 닫힘) 도우미가 비정상으로 죽지 않고 잠금 파일을 지운다(codex P2 12-03)
    const cut = await runAgent(`POST /pull HTTP/1.1\r\nOrigin: ${ORIGIN}\r\nX-Worknote: 1\r\n\r\n`, env, { closeOutput: true });
    assert.equal(cut.code, 0, cut.stderr);
    assert.equal(existsSync(join(dir, 'lock')), false);

    // 이미 실행 중(잠금 파일이 있음)이면 409
    writeFileSync(join(dir, 'lock'), String(Date.now()));
    const busy = await runAgent(`POST /pull HTTP/1.1\r\nOrigin: ${ORIGIN}\r\nX-Worknote: 1\r\n\r\n`, env);
    assert.match(busy, /^HTTP\/1\.1 409/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
