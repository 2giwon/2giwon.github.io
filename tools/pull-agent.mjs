#!/usr/bin/env node
// 저장소 최신화 도우미(12-03 사용자 요청). 계속 켜 두는 서버가 아니다.
// macOS launchd 가 127.0.0.1:5310 을 지켜보다가 연결이 오면 이 프로그램을 켜고, 그 연결을 표준 입력과 표준 출력으로 넘겨준다
// (launchd 의 inetdCompatibility). 요청 하나에 답하면 이 프로그램은 끝난다. 설치: tools/com.2giwon.worknote-pull.plist 와 README
//   GET  /repos  설정 파일의 저장소 목록
//   POST /pull   목록의 저장소를 차례로 git pull --ff-only, 진행을 한 줄에 JSON 하나씩 바로바로 보낸다
// 웹 페이지는 경로를 보낼 수 없다. 설정 파일에 적힌 폴더만 pull 한다. 계산은 pull-agent-lib.mjs

import { spawn } from 'node:child_process';
import { readFileSync, existsSync, openSync, closeSync, writeSync, statSync, unlinkSync, mkdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { parseRequest, decide, parseConfig, pullResult, fetchResult, responseHead, PULL_TIMEOUT_MS } from './pull-agent-lib.mjs';

const HOME = homedir();
const CONFIG = process.env.WORKNOTE_PULL_CONFIG || join(HOME, '.config/worknote-pull/repos.json');
const LOCK = process.env.WORKNOTE_PULL_LOCK || join(HOME, '.config/worknote-pull/pull.lock');
const LOCK_STALE_MS = 10 * 60 * 1000; // 프로그램이 죽어 잠금 파일이 남아도 10분 뒤에는 다시 실행할 수 있게
const READ_TIMEOUT_MS = 5000;
const FOLDER_TIMEOUT_MS = 10_000;

const out = process.stdout;
// 브라우저가 닫히거나 새로 고쳐 연결이 끊기면 쓰기가 EPIPE 로 실패한다. 죽지 않고 표시만 해 두고,
// 지금 저장소까지만 하고 멈춘 뒤 잠금 파일을 지운다(codex P2 12-03)
let gone = false;
out.on('error', () => {
  gone = true;
});
const send = (s) =>
  new Promise((resolve) => {
    if (gone || out.destroyed) {
      gone = true;
      return resolve();
    }
    if (out.write(s)) return resolve();
    out.once('drain', resolve);
    out.once('error', resolve);
  });
const sendLine = (obj) => send(`${JSON.stringify(obj)}\n`);

function finish() {
  if (gone || out.destroyed) process.exit(0);
  out.end(() => process.exit(0));
}

function readConfig() {
  let text = null;
  try {
    text = readFileSync(CONFIG, 'utf8');
  } catch {
    text = null;
  }
  const r = parseConfig(text, HOME);
  return r.ok ? r : { ...r, error: `${r.error} (${CONFIG.replace(HOME, '~')})` };
}

/** 잠금 파일로 동시에 두 번 돌지 않게 한다. 잡으면 true */
function takeLock() {
  mkdirSync(dirname(LOCK), { recursive: true });
  for (let i = 0; i < 2; i += 1) {
    try {
      const fd = openSync(LOCK, 'wx');
      writeSync(fd, String(Date.now()));
      closeSync(fd);
      return true;
    } catch {
      try {
        if (Date.now() - statSync(LOCK).mtimeMs < LOCK_STALE_MS) return false;
        unlinkSync(LOCK);
      } catch {
        return false;
      }
    }
  }
  return false;
}

function releaseLock() {
  try {
    unlinkSync(LOCK);
  } catch {
    /* 이미 없으면 그대로 */
  }
}

/**
 * 폴더를 먼저 읽어 본다(12-03 실제 확인). launchd 로 켠 node 가 ~/Documents 를 처음 읽으면 macOS 가 허용 창을 띄우고
 * 답이 올 때까지 읽기가 끝나지 않는다. 그래서 다른 일꾼 스레드에서 읽고(readdir) 10초가 지나면 멈춘 것으로 본다
 */
async function checkFolder(path) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(() => resolve('blocked'), FOLDER_TIMEOUT_MS)));
  const read = readdir(path).then(
    () => 'ok',
    (e) => (e?.code === 'EPERM' || e?.code === 'EACCES' ? 'denied' : 'missing')
  );
  const r = await Promise.race([read, late]);
  clearTimeout(timer);
  return r;
}

async function pullOne(repo) {
  const folder = await checkFolder(repo.path);
  if (folder !== 'ok') return pullResult({ [folder]: true });
  if (!existsSync(join(repo.path, '.git'))) return pullResult({ missing: true });
  // 원격에 따라갈 브랜치(upstream)가 없으면 git pull 은 받을 곳을 몰라 실패한다(12-03 MOBILE 로컬 기능 브랜치).
  // 그때는 fetch 만 해서 원격 최신 커밋(origin/dev 같은)만 받아 두고, 작업 중인 브랜치와 파일은 건드리지 않는다.
  // 판단은 브랜치 설정(branch.<이름>.merge)으로 한다. @{u} 로 판단하면 설정은 있는데 원격 브랜치 정보를 아직 안 받은
  // 경우까지 fetch 만 하게 된다(codex P2 12-03). 브랜치가 아닌 상태(detached HEAD)도 fetch 만
  const head = await runGit(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], { log: false });
  if (head.spawnError) return head.spawnError;
  const branch = head.code === 0 ? head.stdout.trim() : '';
  const merge = branch ? await runGit(repo, ['config', '--get', `branch.${branch}.merge`], { log: false }) : null;
  if (!branch || merge.code !== 0) {
    const fetched = await runGit(repo, ['fetch']);
    return fetched.spawnError ?? fetchResult({ ...fetched, branch: branch || 'HEAD' });
  }
  const pulled = await runGit(repo, ['pull', '--ff-only']);
  return pulled.spawnError ?? pullResult(pulled);
}

/**
 * 저장소에서 git 명령 하나를 실행한다. log 가 참이면 출력 줄을 바로바로 보낸다.
 * @returns {Promise<{code:number|null, stdout:string, stderr:string, timedOut:boolean, spawnError?:{status:string,message:string}}>}
 */
function runGit(repo, args, { log = true } = {}) {
  return new Promise((resolve) => {
    const child = spawn('git', ['-C', repo.path, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }, // 비밀번호 창을 띄우지 않고, 결과 문구는 영어로 고정
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const buf = { stdout: '', stderr: '' };
    let rest = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, PULL_TIMEOUT_MS);
    const onData = (key) => (chunk) => {
      const s = chunk.toString();
      buf[key] += s;
      const parts = (rest + s).split(/\r|\n/);
      rest = parts.pop();
      if (log) for (const line of parts) if (line.trim()) void sendLine({ type: 'log', name: repo.name, line });
    };
    child.stdout.on('data', onData('stdout'));
    child.stderr.on('data', onData('stderr'));
    let spawnError = null;
    child.on('error', (e) => {
      spawnError = { status: 'failed', message: `git 을 실행하지 못했어요 (${e.message})` };
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (log && rest.trim()) void sendLine({ type: 'log', name: repo.name, line: rest });
      resolve({ code, stdout: buf.stdout, stderr: buf.stderr, timedOut, ...(spawnError ? { spawnError } : {}) });
    });
  });
}

async function handle(req) {
  const d = decide(req);
  if (d.kind === 'reject') {
    await send(responseHead(d.status, { ...d.headers, 'Content-Type': 'application/json; charset=utf-8' }));
    await send(JSON.stringify({ error: d.error }));
    return;
  }
  if (d.kind === 'preflight') {
    await send(responseHead(204, d.headers));
    return;
  }
  const json = { ...d.headers, 'Content-Type': 'application/json; charset=utf-8' };
  const config = readConfig();
  if (!config.ok) {
    await send(responseHead(500, json));
    await send(JSON.stringify({ error: config.error }));
    return;
  }
  const shown = config.repos.map((r) => ({ name: r.name, path: r.path.replace(HOME, '~') }));
  if (d.kind === 'repos') {
    await send(responseHead(200, json));
    await send(JSON.stringify({ repos: shown }));
    return;
  }
  if (!takeLock()) {
    await send(responseHead(409, json));
    await send(JSON.stringify({ error: '이미 최신화가 진행 중이에요' }));
    return;
  }
  try {
    await send(responseHead(200, { ...d.headers, 'Content-Type': 'application/x-ndjson; charset=utf-8' }));
    for (const repo of config.repos) {
      if (gone) break; // 받을 사람이 없으면 남은 저장소는 건드리지 않는다
      await sendLine({ type: 'start', name: repo.name });
      const r = await pullOne(repo);
      await sendLine({ type: 'result', name: repo.name, ...r });
    }
    await sendLine({ type: 'done' });
  } finally {
    releaseLock();
  }
}

// 요청 머리(빈 줄까지)만 읽는다. 본문은 쓰지 않는다
let text = '';
let started = false;
const giveUp = setTimeout(() => process.exit(0), READ_TIMEOUT_MS);
process.stdin.on('data', (chunk) => {
  if (started) return;
  text += chunk.toString('latin1');
  const req = parseRequest(text);
  if (!req && text.length < 16 * 1024) return;
  started = true;
  clearTimeout(giveUp);
  process.stdin.pause();
  if (!req) return finish();
  handle(req)
    .catch((e) => sendLine({ type: 'error', message: String(e?.message ?? e) }))
    .finally(finish);
});
process.stdin.on('end', () => {
  if (!started) process.exit(0);
});
process.stdin.on('error', () => process.exit(0));
