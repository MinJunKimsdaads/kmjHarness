// 테스트용 임시 폴더. paths.js · registry.js 가 import 시점에 환경 변수를 읽으므로
// 이 파일을 다른 core 모듈보다 먼저 import 해야 한다.
//
// 실제로는 프로젝트마다 kmjh link 로 이 기기에 연결한다 (레포 주소가 키).
// 테스트에서는 임시 폴더 바로 아래 폴더를 만들 때(write · fakeRepo) 자동으로 연결해 두고,
// 키는 가짜 주소 https://example.test/ws/<폴더> 를 쓴다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'kmjh-test-'));
process.env.KMJH_WORKSPACE = ws;
// 진짜 kmjHarness/workspace.json 을 건드리지 않도록 레지스트리도 임시 폴더로 (파일이라 레포로 잡히지 않는다)
process.env.KMJH_REGISTRY = path.join(ws, 'workspace.json');
// 편입 명단(registry.json)도 마찬가지
process.env.KMJH_ROSTER = path.join(ws, 'registry.json');
// 스킬 목록 · 직접 만든 스킬 · 캐시도 임시 폴더로 (점으로 시작해 레포로 잡히지 않는다)
process.env.KMJH_SKILLS = path.join(ws, '.harness', 'skills.json');
export const readRosterFile = () => { try { return JSON.parse(fs.readFileSync(process.env.KMJH_ROSTER, 'utf8')).repos || {}; } catch { return {}; } };

const REGISTRY = process.env.KMJH_REGISTRY;
const readReg = () => { try { return JSON.parse(fs.readFileSync(REGISTRY, 'utf8')); } catch { return {}; } };
const writeReg = (obj) => fs.writeFileSync(REGISTRY, JSON.stringify({ version: 2, links: {}, ...obj }, null, 2) + '\n');

export const keyOf = (rel) => `https://example.test/ws/${rel.replaceAll('\\', '/').toLowerCase()}`;

// 임시 폴더 아래의 폴더를 연결한다 (kmjh link 가 하는 일 중 workspace.json 부분만)
export function linkDir(rel) {
  const reg = readReg();
  const links = reg.links || {};
  const dir = path.join(ws, rel);
  // 이미 (진짜 주소로든) 연결된 폴더면 그대로 둔다
  const existing = Object.entries(links).find(([, v]) => v && path.resolve(v.path) === path.resolve(dir));
  if (existing) return existing[0];
  const key = keyOf(rel);
  writeReg({ ...reg, links: { ...links, [key]: { path: dir, linkedAt: 'test' } } });
  return key;
}

// workspace.json 을 통째로 다시 쓰되, 지금까지의 연결은 남긴다. roster 를 주면 편입 명단도 그것으로 바꾼다.
export function resetWorkspace({ roster, ...extra } = {}) {
  writeReg({ links: readReg().links || {}, ...extra });
  if (roster) fs.writeFileSync(process.env.KMJH_ROSTER, JSON.stringify({ repos: roster }, null, 2) + '\n');
}

const topOf = (rel) => rel.replaceAll('\\', '/').split('/')[0];
const autoLink = (rel) => {
  const top = topOf(rel);
  if (top && !top.startsWith('.') && rel.includes('/') && top !== 'workspace.json') linkDir(top);
};

export function write(rel, content) {
  autoLink(rel);
  const abs = path.join(ws, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return abs;
}

// planLevel 이 받는 모양의 레포 객체를 만든다 (scan 없이)
export function fakeRepo(name, { pkg = null, config = null, detectedProfile = 'react-vite', profile } = {}) {
  const dir = path.join(ws, name);
  fs.mkdirSync(dir, { recursive: true });
  const key = linkDir(name);
  if (pkg) write(`${name}/package.json`, pkg);
  return {
    name, key, dir, pkg, config, level: config?.level ?? null,
    packageManager: 'pnpm', detectedProfile, profile: profile ?? detectedProfile,
    detectedAddons: [], files: fs.readdirSync(dir),
  };
}

// 테스트가 끝나면 임시 워크스페이스를 지운다
process.on('exit', () => { try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* 이미 없음 */ } });

// 테스트용 git — 사용자 설정과 무관하게 동작하도록 이름·메일·기본 브랜치를 고정한다
export function git(rel, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main',
    '-c', 'commit.gpgsign=false', '-C', path.join(ws, rel), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// 충돌 파일 하나가 남은 병합 상태의 레포를 만든다
export function mergeConflictRepo(rel) {
  write(`${rel}/a.txt`, 'base\n');
  git(rel, 'init', '-q');
  git(rel, 'add', '-A'); git(rel, 'commit', '-qm', 'base');
  git(rel, 'checkout', '-qb', 'other');
  write(`${rel}/a.txt`, 'other\n'); git(rel, 'commit', '-qam', 'other');
  git(rel, 'checkout', '-q', 'main');
  write(`${rel}/a.txt`, 'mine\n'); git(rel, 'commit', '-qam', 'mine');
  try { git(rel, 'merge', 'other'); } catch { /* 충돌로 실패하는 게 정상 */ }
}

// 두 번 스캔한 결과 비교용. lastCommit 의 '(3 seconds ago)' 같은 상대 시각은 두 스캔 사이에
// 초가 넘어가면 달라지므로 그 부분만 떼고 비교한다.
export const stableScan = (r) => ({ ...r, lastCommit: r.lastCommit?.replace(/ \([^()]*\)$/, '') ?? r.lastCommit });
