// 이 기기의 어느 폴더가 어느 레포인지 등록한다 (kmjh link · unlink · find).
//
// 연결은 이 기기에만 남는다 — workspace.json(커밋 안 함)과, 편입된 레포라면
// 그 레포의 .claude/settings.local.json(git 의 info/exclude 로 커밋에서 뺀다).
// 편입(kmjharness.json · 레벨)과는 다른 단계다. 연결만 해서는 레포에 표준이 들어가지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { harnessRoot } from './paths.js';
import { normalizeRemote, originOf } from './remote.js';
import { readWorkspace, writeWorkspace, listLinks, findLink, readRepoConfig, samePath, renameInRoster } from './registry.js';
import { writeLocalLink, removeLocalLink } from './apply.js';

export class LinkError extends Error {
  constructor(message) { super(message); this.code = 'LINK_ERROR'; }
}

// git 레포의 맨 위 폴더. 하위 폴더에서 실행해도 레포 루트를 연결한다.
function topLevel(dir) {
  try {
    const out = execFileSync('git', ['--no-optional-locks', '-C', dir, 'rev-parse', '--show-toplevel'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out ? path.resolve(out) : null;
  } catch { return null; }
}

const realDir = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

export function linkRepo(input = process.cwd()) {
  const start = path.resolve(input);
  if (!fs.existsSync(start) || !fs.statSync(start).isDirectory()) throw new LinkError(`폴더가 아닙니다: ${start}`);
  const top = topLevel(start);
  if (!top) throw new LinkError(`git 레포가 아닙니다: ${start}`);
  const dir = realDir(top);
  if (samePath(dir, realDir(harnessRoot))) throw new LinkError('kmjHarness 자신은 연결할 수 없습니다. 관리할 프로젝트 폴더에서 실행하세요.');

  const url = originOf(dir);
  if (!url) throw new LinkError(`origin 원격이 없습니다: ${dir}\n  레포 주소로 프로젝트를 알아보므로 먼저 git remote add origin <주소> 를 하세요.`);
  const key = normalizeRemote(url);
  if (!key) throw new LinkError(`원격 주소를 알아볼 수 없습니다: ${url}\n  https · ssh 주소만 쓸 수 있습니다 (로컬 경로 원격은 기기마다 뜻이 달라 쓸 수 없음).`);

  const ws = readWorkspace();
  const prev = ws.links[key];
  if (prev && !samePath(prev.path, dir) && fs.existsSync(prev.path)) {
    throw new LinkError(`이 레포는 이미 다른 폴더로 연결돼 있습니다: ${prev.path}\n  그 연결을 끊으려면 kmjh unlink ${prev.path}`);
  }
  // 같은 폴더가 다른 주소로 연결돼 있었다면(원격 주소를 바꾼 경우) 옛 연결을 옮긴다.
  // 편입 명단의 키도 함께 옮긴다 (명단은 커밋되므로 kmjHarness 를 커밋·push 해야 다른 기기에 반영된다).
  let renamed = null;
  for (const [k, v] of Object.entries(ws.links)) {
    if (k !== key && samePath(v.path, dir)) {
      delete ws.links[k];
      if (renameInRoster(k, key)) renamed = k;
    }
  }
  const already = Boolean(prev && samePath(prev.path, dir));
  ws.links[key] = { path: dir, linkedAt: already ? prev.linkedAt : new Date().toISOString(), ...(already && prev.excluded ? { excluded: true } : {}) };
  writeWorkspace(ws);

  // 편입된 레포(L1 이상)라면 이 기기의 하네스 위치를 레포에 알려 준다
  const cfg = readRepoConfig(dir);
  const local = Number.isInteger(cfg?.level) && cfg.level >= 1 ? writeLocalLink(dir) : null;
  const link = listLinks(readWorkspace()).find((l) => l.key === key);
  return { key, dir, name: link?.name ?? path.basename(dir), level: cfg?.level ?? null, already, moved: Boolean(prev && !already), renamed, local };
}

export function unlinkRepo(ref) {
  const ws = readWorkspace();
  const link = findLink(ref, ws);
  if (!link) throw new LinkError(`연결된 레포가 아닙니다: ${ref}`);
  // 이 기기의 연결만 끊는다. 편입 명단(다른 기기와 공유)은 그대로 — 이 기기에서는 '이 기기에 없음'으로 보인다.
  delete ws.links[link.key];
  writeWorkspace(ws);
  const local = link.missing ? null : removeLocalLink(link.dir);
  return { key: link.key, dir: link.dir, name: link.name, local };
}

// root 아래의 git 레포를 찾는다 (기본 두 단계 아래까지). 쓰기 없음.
// 찾은 레포 안으로는 더 들어가지 않고, 숨김 폴더와 node_modules 는 건너뛴다.
export function findRepos(root, { depth = 2 } = {}) {
  const base = path.resolve(root);
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) throw new LinkError(`폴더가 아닙니다: ${base}`);
  const links = listLinks();
  const found = [];
  const walk = (dir, level) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.name === '.git')) {
      if (samePath(dir, harnessRoot)) return;
      const url = originOf(dir);
      const key = normalizeRemote(url);
      const linked = key ? links.find((l) => l.key === key) : null;
      found.push({
        dir, name: path.basename(dir), remote: url, key,
        adopted: fs.existsSync(path.join(dir, 'kmjharness.json')),
        linked: Boolean(linked && samePath(linked.dir, dir)),
        linkedElsewhere: linked && !samePath(linked.dir, dir) ? linked.dir : null,
      });
      return;
    }
    if (level >= depth) return;
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      walk(path.join(dir, e.name), level + 1);
    }
  };
  walk(base, 0);
  return found.sort((a, b) => a.dir.localeCompare(b.dir));
}
