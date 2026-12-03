// 이 기기의 기록(workspace.json)과 양방향 핸드셰이크.
//
// workspace.json 은 기기마다 다르므로 커밋하지 않는다 (.gitignore). 형식 2:
//   {
//     "version": 2,
//     "links": { "<레포 주소>": { "path": "<이 기기의 절대 경로>", "linkedAt": "…", "excluded"?: true } },
//     "repos": { "<레포 주소>": { profile, addons, level, lastSync } }   ← 하네스 쪽 핸드셰이크 기록
//   }
// 프로젝트는 폴더 이름이 아니라 레포 주소(core/remote.js 의 normalizeRemote)로 알아본다.
// 위치는 kmjh link 로 기기마다 등록한다 — 하네스와 같은 폴더에 둘 필요가 없다.
//
// 형식 1(폴더 이름 기준, 하네스의 부모 폴더를 전부 훑던 방식)을 만나면 처음 읽을 때 한 번 변환하고
// 원본은 workspace.json.bak 으로 남긴다.
import fs from 'node:fs';
import path from 'node:path';
import { harnessRoot, legacyWorkspaceRoot, readJson, writeJson } from './paths.js';
import { normalizeRemote, originOf } from './remote.js';

export const WS_VERSION = 2;

// KMJH_REGISTRY: 테스트·시험용으로 진짜 workspace.json 을 건드리지 않으려고 쓴다. 평소엔 비워 둔다.
export const wsPath = process.env.KMJH_REGISTRY
  ? path.resolve(process.env.KMJH_REGISTRY)
  : path.join(harnessRoot, 'workspace.json');

const empty = () => ({ version: WS_VERSION, links: {}, repos: {} });

// 이 프로세스에서 일어난 형식 변환 (CLI 가 한 번 알려 주는 데 쓴다)
export let lastMigration = null;

export function readWorkspace() {
  if (!fs.existsSync(wsPath)) return empty();
  const ws = readJson(wsPath, null);
  if (!ws || typeof ws !== 'object' || Array.isArray(ws)) return empty();
  if (ws.version !== WS_VERSION) return migrateWorkspace(ws);
  ws.links = ws.links && typeof ws.links === 'object' ? ws.links : {};
  ws.repos = ws.repos && typeof ws.repos === 'object' ? ws.repos : {};
  return ws;
}

export function writeWorkspace(ws) {
  writeJson(wsPath, { ...ws, version: WS_VERSION, links: ws.links || {}, repos: ws.repos || {} });
}

// ── 형식 1 → 2 ──────────────────────────────────────────────
// 옛 방식은 하네스의 부모 폴더(legacyWorkspaceRoot)의 하위 폴더 전부가 관리 대상이었다.
// 그 폴더들 중 origin 주소가 있는 git 레포를 연결로 옮긴다. 주소가 없는 폴더는 옮기지 못하고 알린다.
function migrateWorkspace(old) {
  const now = new Date().toISOString();
  const next = empty();
  if (old.harnessVersion) next.harnessVersion = old.harnessVersion;
  const oldRepos = old.repos && typeof old.repos === 'object' ? old.repos : {};
  const oldExcluded = new Set(Array.isArray(old.exclude) ? old.exclude : []);
  const moved = [], skipped = [];
  const harnessName = path.basename(harnessRoot);
  let names = [];
  try {
    names = fs.readdirSync(legacyWorkspaceRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== harnessName && e.name !== 'node_modules')
      .map((e) => e.name).sort();
  } catch { /* 부모 폴더를 못 읽으면 옮길 것이 없다 */ }

  for (const name of names) {
    const dir = path.join(legacyWorkspaceRoot, name);
    const key = fs.existsSync(path.join(dir, '.git')) ? normalizeRemote(originOf(dir)) : null;
    if (!key) { skipped.push(name); continue; }
    if (next.links[key]) { skipped.push(name); continue; }   // 같은 레포를 두 번 클론한 경우 — 먼저 것만
    next.links[key] = { path: dir, linkedAt: now, ...(oldExcluded.has(name) ? { excluded: true } : {}) };
    if (oldRepos[name]) next.repos[key] = oldRepos[name];
    moved.push(name);
  }

  // 원본은 지우지 않고 남긴다. 이미 .bak 이 있으면 덮지 않고 시각을 붙인다.
  let backup = `${wsPath}.bak`;
  if (fs.existsSync(backup)) backup = `${wsPath}.${now.replace(/[:.]/g, '-')}.bak`;
  fs.copyFileSync(wsPath, backup);
  writeWorkspace(next);
  lastMigration = { moved, skipped, backup, from: legacyWorkspaceRoot };
  return next;
}

// ── 연결 목록 ───────────────────────────────────────────────
const samePath = (a, b) => (process.platform === 'win32'
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b));
export { samePath };

// 연결마다 { key, name, dir, excluded, missing }. name 은 폴더 이름이고, 겹치면 '~2' 를 붙여 유일하게 만든다.
// CLI · 대시보드 · API 는 이 name 으로 레포를 가리킨다 (지금까지 쓰던 이름 그대로).
export function listLinks(ws = readWorkspace()) {
  const entries = Object.entries(ws.links || {})
    .filter(([, v]) => v && typeof v.path === 'string')
    .map(([key, v]) => ({ key, dir: path.resolve(v.path), base: path.basename(path.resolve(v.path)), excluded: v.excluded === true }))
    .sort((a, b) => a.base.localeCompare(b.base) || a.key.localeCompare(b.key));
  const seen = new Map();
  return entries.map((e) => {
    const n = (seen.get(e.base) ?? 0) + 1;
    seen.set(e.base, n);
    let missing = false;
    try { missing = !fs.statSync(e.dir).isDirectory(); } catch { missing = true; }
    return { key: e.key, name: n === 1 ? e.base : `${e.base}~${n}`, dir: e.dir, excluded: e.excluded, missing };
  });
}

// 이름 · 레포 주소(어느 모양이든) · 경로 중 무엇으로든 연결을 찾는다.
export function findLink(ref, ws = readWorkspace()) {
  if (typeof ref !== 'string' || !ref) return null;
  const links = listLinks(ws);
  const byName = links.find((l) => l.name === ref);
  if (byName) return byName;
  const key = normalizeRemote(ref) ?? normalizeRemote(`https://${ref}`);
  if (key) { const byKey = links.find((l) => l.key === key); if (byKey) return byKey; }
  if (/[\\/]/.test(ref) || ref === '.') return links.find((l) => samePath(l.dir, ref)) ?? null;
  return null;
}

export const readRepoConfig = (dir) => readJson(path.join(dir, 'kmjharness.json'));

// ── 제외 ────────────────────────────────────────────────────
// 이 기기에서 목록에 보이지 않게 할 연결. 연결 자체는 남는다 (다시 넣으면 그대로).
export const excludedNames = (ws = readWorkspace()) => listLinks(ws).filter((l) => l.excluded).map((l) => l.name);

export function setExcluded(name, excluded) {
  const ws = readWorkspace();
  const link = findLink(name, ws);
  if (!link) return excludedNames(ws);
  // 바뀐 게 없으면 workspace.json 을 다시 쓰지 않는다
  if (link.excluded === Boolean(excluded)) return excludedNames(ws);
  const entry = ws.links[link.key];
  if (excluded) entry.excluded = true; else delete entry.excluded;
  writeWorkspace(ws);
  return excludedNames(ws);
}

export function harnessVersion() {
  return readJson(path.join(harnessRoot, 'package.json'), {}).version ?? '0.0.0';
}

// 핸드셰이크 상태 판정. key 는 레포 주소.
export function handshake(key, repoCfg, ws) {
  const inWs = Boolean(ws.repos?.[key]);
  const inRepo = Boolean(repoCfg);
  if (!inWs && !inRepo) return { state: 'unmanaged', label: '미편입' };
  if (inWs && !inRepo) return { state: 'orphan-ws', label: '레포 쪽 선언 누락' };
  if (!inWs && inRepo) return { state: 'orphan-repo', label: '하네스 레지스트리 누락' };
  if (repoCfg.harness !== harnessVersion()) return { state: 'stale', label: '하네스 버전 지연' };
  return { state: 'linked', label: '연결됨' };
}
