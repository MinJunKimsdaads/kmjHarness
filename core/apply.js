// plan.js가 만든 계획을 실제로 디스크에 쓴다. 여기 말고는 아무 데서도 쓰지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { harnessRoot } from './paths.js';
import { enroll, harnessVersion } from './registry.js';
import { managedBlock } from './markers.js';

export const hash = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

// 관리 파일의 해시. 줄바꿈은 해시에서 뺀다.
// .gitattributes 의 text=auto 때문에 Windows 에서 git 이 체크아웃할 때 파일을 CRLF 로 바꿔 놓는다.
// 날바이트를 해시하면 손도 안 댄 파일이 '손으로 수정됨'으로 뜬다 — 하네스가 거짓말을 하는 것이다.
// 관리 파일이 '같다'는 것은 내용이 같다는 뜻이고, 바이트가 같다는 뜻이 아니다.
// LF 파일에서는 hash() 와 결과가 같으므로 이미 기록된 매니페스트도 그대로 유효하다.
export const hashManaged = (text) => hash(String(text ?? '').replace(/\r\n/g, '\n'));

// 쓰면 안 되는 상태면 이유를, 아니면 null 을 돌려준다. CLI · 서버 · 대시보드가 같은 판단을 쓴다.
export function applyBlocker(repo) {
  // 핸드셰이크가 한쪽만 된 레포에는 적용하지 않는다 — 어느 쪽이 맞는지 사람이 먼저 정해야 한다
  if (repo.handshake?.state === 'orphan-repo') return ONE_SIDED.repo;
  if (repo.handshake?.state === 'orphan-ws') return ONE_SIDED.ws;
  const g = repo.git;
  if (g?.inMerge) {
    return g.conflicted > 0
      ? `머지 충돌 ${g.conflicted}개 파일이 남아 있습니다. 충돌을 해결해 커밋(또는 git merge --abort)한 뒤에 적용하세요.`
      : '병합·리베이스 등이 아직 끝나지 않았습니다. 마무리(커밋 또는 --continue)하거나 --abort 한 뒤에 적용하세요.';
  }
  return null;
}

export const ONE_SIDED = {
  repo: '프로젝트에는 kmjharness.json 이 있는데 하네스 명단(registry.json)에 없습니다. kmjHarness 를 git pull 하세요. '
    + '이 기기에서 방금 편입한 거라면 kmjh scan 으로 명단에 넣고 kmjHarness 를 커밋·push 하세요.',
  ws: '하네스 명단에는 있는데 프로젝트에 kmjharness.json 이 없습니다. 프로젝트를 git pull 하세요. '
    + '파일을 지운 거라면 git 기록에서 되살리세요.',
};

export class ApplyBlockedError extends Error {
  constructor(message) { super(message); this.code = 'APPLY_BLOCKED'; }
}

export function applyPlan(repo, plan) {
  if (plan.unavailable) throw new Error(plan.reason || '적용할 수 없는 계획입니다');
  // 병합이 끝나지 않은 레포에는 절대 쓰지 않는다 (git 상태를 모르는 레포 객체는 검사하지 않는다)
  const blocked = applyBlocker(repo);
  if (blocked) throw new ApplyBlockedError(blocked);

  const written = [];
  const managed = {};

  const removed = [];
  for (const a of plan.actions) {
    // 하네스가 대체하는 옛 설정 파일 삭제 (supersedes 목록에 있는 것만 여기 온다)
    if (a.remove) {
      try { fs.rmSync(path.join(repo.dir, a.rel), { force: true }); removed.push(a.rel); } catch { /* 이미 없음 */ }
      continue;
    }
    if (a.after == null) continue;
    // 건너뛴(이미 동일한) 관리 파일도 해시는 기록해야 이후 drift 감지가 성립한다.
    // managed === 'block' 이면 마커 안쪽만 해시한다 (AGENTS.md 의 사용자 영역은 감시 대상이 아니다).
    if (a.managed === 'block') {
      const blk = managedBlock(a.after);
      if (blk) managed[a.rel] = { hash: hashManaged(blk), scope: 'block' };
    } else if (a.managed) {
      managed[a.rel] = hashManaged(a.after);
    }
    if (a.kind === 'skip') continue;
    const abs = path.join(repo.dir, a.rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, a.after, 'utf8');
    written.push(a.rel);
  }

  // 관리 파일 목록과 해시를 남긴다 → 손으로 고치면 doctor가 drift로 잡아낸다.
  if (Object.keys(managed).length) {
    const mPath = path.join(repo.dir, '.kmjharness', 'manifest.json');
    fs.mkdirSync(path.dirname(mPath), { recursive: true });
    fs.writeFileSync(mPath, JSON.stringify({
      $comment: 'kmjh가 생성했습니다. 관리 파일의 해시 — 직접 수정하지 마세요.',
      harness: harnessVersion(),
      level: plan.toLevel,
      appliedAt: new Date().toISOString(),
      files: managed,
    }, null, 2) + '\n', 'utf8');
    written.push('.kmjharness/manifest.json');
  }

  // 핸드셰이크 반대편: 편입 명단(registry.json — 커밋된다)에 레포 주소를 넣는다. 이미 있으면 그대로.
  const enrolled = repo.key ? enroll(repo.key) : false;

  // L1 이상이면 이 기기의 하네스 위치를 레포에 알려 준다 (커밋되지 않는 파일)
  const local = plan.toLevel >= 1 ? writeLocalLink(repo.dir) : null;
  return { written, removed, registered: repo.name, enrolled, level: plan.toLevel, local };
}

// ── 이 기기에만 남는 파일 ────────────────────────────────────
// .claude/settings.local.json 의 permissions.additionalDirectories 에 이 기기의 하네스 절대 경로를 넣는다.
// 기기마다 값이 달라 커밋하면 안 되므로, 그 레포의 .git/info/exclude 에 이 파일을 적어 git 이 보지 않게 한다.
// (.gitignore 를 고치면 레포에 커밋할 변경이 생긴다 — 연결은 레포를 바꾸지 않아야 한다)
export const LOCAL_SETTINGS = '.claude/settings.local.json';

const readJsonStrict = (p) => {
  if (!fs.existsSync(p)) return {};
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
};

function gitExcludePath(dir) {
  // 자기 .git 이 없는 폴더에서 git 에 물으면 바깥 레포의 exclude 를 고치게 된다
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  try {
    const rel = execFileSync('git', ['--no-optional-locks', '-C', dir, 'rev-parse', '--git-path', 'info/exclude'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return rel ? path.resolve(dir, rel) : null;
  } catch { return null; }
}

function ensureGitExclude(dir, line) {
  const file = gitExcludePath(dir);
  if (!file) return false;
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur.split(/\r?\n/).some((l) => l.trim() === line)) return true;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + line + '\n', 'utf8');
  return true;
}

// 반환: { path, changed, ignored } 또는 { error } (settings.local.json 이 JSON 이 아니면 건드리지 않는다)
export function writeLocalLink(dir, harness = harnessRoot) {
  const file = path.join(dir, LOCAL_SETTINGS);
  const cur = readJsonStrict(file);
  if (cur === null) return { path: LOCAL_SETTINGS, error: `${LOCAL_SETTINGS} 가 올바른 JSON 이 아니라 건드리지 않았습니다` };
  const dirs = Array.isArray(cur.permissions?.additionalDirectories) ? cur.permissions.additionalDirectories : [];
  const ignored = ensureGitExclude(dir, `/${LOCAL_SETTINGS}`);
  if (dirs.includes(harness)) return { path: LOCAL_SETTINGS, changed: false, ignored };
  const next = { ...cur, permissions: { ...(cur.permissions || {}), additionalDirectories: [...dirs, harness] } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { path: LOCAL_SETTINGS, changed: true, ignored };
}

// 연결을 끊을 때 — 이 하네스의 경로만 뺀다. 다른 설정은 그대로 두고, 남는 게 없으면 파일을 지운다.
export function removeLocalLink(dir, harness = harnessRoot) {
  const file = path.join(dir, LOCAL_SETTINGS);
  if (!fs.existsSync(file)) return { path: LOCAL_SETTINGS, changed: false };
  const cur = readJsonStrict(file);
  if (cur === null) return { path: LOCAL_SETTINGS, error: `${LOCAL_SETTINGS} 가 올바른 JSON 이 아니라 건드리지 않았습니다` };
  const dirs = cur.permissions?.additionalDirectories;
  if (!Array.isArray(dirs) || !dirs.includes(harness)) return { path: LOCAL_SETTINGS, changed: false };
  const next = structuredClone(cur);
  next.permissions.additionalDirectories = dirs.filter((d) => d !== harness);
  if (!next.permissions.additionalDirectories.length) delete next.permissions.additionalDirectories;
  if (!Object.keys(next.permissions).length) delete next.permissions;
  if (!Object.keys(next).length) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { path: LOCAL_SETTINGS, changed: true };
}
