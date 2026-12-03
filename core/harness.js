// kmjHarness 자신의 git 상태. 편입 명단(registry.json)과 스킬 목록(skills.json · skills/)은 커밋되는 파일이라,
// 바뀐 채로 두거나 원격보다 뒤처져 있으면 다른 기기와 어긋난다 — 대시보드와 list 가 알려 준다.
// fetch · push 는 하지 않는다 (사용자가 자기 인증으로 한다). 뒤처짐은 마지막 fetch 기준이다.
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { harnessRoot } from './paths.js';
import { rosterPath, harnessVersion } from './registry.js';

// 다른 기기와 공유해야 하는 하네스 파일들 (커밋 안 하면 다른 기기에 보이지 않는다)
export const SHARED_FILES = ['registry.json', 'skills.json', 'skills'];

// 명단 파일을 테스트용으로 다른 곳에 둔 경우엔 그 파일은 하네스의 git 상태와 상관없다
const sharedFiles = () => SHARED_FILES.filter((f) => f !== 'registry.json'
  || path.resolve(rosterPath) === path.join(harnessRoot, 'registry.json'));

// 묻는 것들. 동기(CLI)와 비동기(대시보드 서버)가 같은 목록과 같은 해석(parse)을 쓴다.
const QUERIES = () => ({
  inside: ['rev-parse', '--is-inside-work-tree'],
  branch: ['branch', '--show-current'],
  status: ['status', '--porcelain', '--untracked-files=all', '--', ...sharedFiles()],
  counts: ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'],
});
const ARGS = (args) => ['--no-optional-locks', '-C', harnessRoot, ...args];

function parse(r) {
  const base = { version: harnessVersion(), root: harnessRoot, git: false, branch: null, dirty: [], ahead: 0, behind: 0 };
  if (r.inside !== 'true') return base;
  const dirty = [...new Set((r.status || '').split('\n').filter(Boolean).map((l) => l.slice(3).split('/')[0]))];
  const [ahead, behind] = r.counts ? r.counts.split(/\s+/).map(Number) : [0, 0];
  return { ...base, git: true, branch: r.branch || null, dirty, ahead, behind };
}

export function harnessState() {
  const r = {};
  for (const [k, args] of Object.entries(QUERIES())) {
    try { r[k] = execFileSync('git', ARGS(args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { r[k] = null; }
  }
  return parse(r);
}

const run = promisify(execFile);
export async function harnessStateAsync() {
  const entries = await Promise.all(Object.entries(QUERIES()).map(async ([k, args]) => {
    try { return [k, (await run('git', ARGS(args), { encoding: 'utf8' })).stdout.trim()]; } catch { return [k, null]; }
  }));
  return parse(Object.fromEntries(entries));
}

// 사람이 읽을 알림들 (list · 대시보드 공용). command 는 복사해서 그대로 쓸 수 있는 한 줄.
export function harnessNotices(h) {
  const out = [];
  const g = `git -C "${h.root}"`;
  if (h.dirty.length) out.push({ kind: 'commit',
    text: `kmjHarness 에 커밋하지 않은 변경: ${h.dirty.join(', ')} — 커밋·push 해야 다른 기기에서도 보입니다`,
    command: `${g} add ${h.dirty.join(' ')} && ${g} commit -m "chore: 편입 명단·스킬 갱신" && ${g} push` });
  if (h.behind > 0) out.push({ kind: 'pull',
    text: `kmjHarness 가 원격보다 커밋 ${h.behind}개 뒤처짐 — 다른 기기에서 바꾼 명단·스킬이 아직 안 보입니다 (마지막 fetch 기준)`,
    command: `${g} pull` });
  if (h.ahead > 0 && !h.dirty.length) out.push({ kind: 'push', text: `kmjHarness 에 push 안 된 커밋 ${h.ahead}개`, command: `${g} push` });
  return out;
}
