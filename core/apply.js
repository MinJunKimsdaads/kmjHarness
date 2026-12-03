// plan.js가 만든 계획을 실제로 디스크에 쓴다. 여기 말고는 아무 데서도 쓰지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { harnessRoot } from './paths.js';
import { enroll, harnessVersion } from './registry.js';
import { getSkill, skillSource, compareCommittedSkill, repoSkillStatus, SkillError, MARKER as SKILL_MARKER } from './skills.js';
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

// ── 스킬 ────────────────────────────────────────────────────
// 프로젝트의 .claude/skills/<이름>/ 에 받는다. 받은 폴더는 커밋하지 않는다 — .gitignore 에 그 폴더만 적는다
// (프로젝트가 직접 커밋한 다른 스킬 폴더는 그대로 두기 위해 .claude/skills/ 전체를 막지 않는다).
// 커밋되는 변경: kmjharness.json 의 skills · .gitignore 의 줄. 다른 기기에서는 '스킬 받기'로 같은 버전을 받는다.

const MIN_SKILL_LEVEL = 1;
const ignoreLine = (folder) => `/.claude/skills/${folder}/`;

function editGitignore(dir, add = [], remove = []) {
  const file = path.join(dir, '.gitignore');
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const eol = cur.includes('\r\n') ? '\r\n' : '\n';
  let lines = cur.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const before = lines.join('\n');
  lines = lines.filter((l) => !remove.includes(l.trim()));
  const missing = add.filter((l) => !lines.some((x) => x.trim() === l));
  if (missing.length) {
    if (!lines.some((l) => l.trim() === '# kmjHarness 스킬 (kmjh skills 가 받는 폴더 — 커밋하지 않음)')) {
      if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
      lines.push('# kmjHarness 스킬 (kmjh skills 가 받는 폴더 — 커밋하지 않음)');
    }
    lines.push(...missing);
  }
  if (lines.join('\n') === before) return false;
  fs.writeFileSync(file, lines.join(eol) + eol, 'utf8');
  return true;
}

// 디스크의 kmjharness.json 에 지금 적힌 스킬 (스캔한 뒤에 바뀌었을 수 있으므로 매번 다시 읽는다)
function currentSkills(repo) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(repo.dir, 'kmjharness.json'), 'utf8'));
    return Array.isArray(cfg.skills) ? cfg.skills : [];
  } catch { return []; }
}

function writeSkillList(repo, names) {
  const file = path.join(repo.dir, 'kmjharness.json');
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const next = [...new Set(names)].sort();
  const prev = Array.isArray(cfg.skills) ? [...cfg.skills].sort() : [];
  if (JSON.stringify(prev) === JSON.stringify(next)) return false;
  if (next.length) cfg.skills = next; else delete cfg.skills;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return true;
}

function copySkill(repo, skill) {
  const { dir: src, version } = skillSource(skill);
  const target = path.join(repo.dir, '.claude', 'skills', skill.name);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(src, target, { recursive: true });
  if (skill.source === 'local') {
    fs.writeFileSync(path.join(target, SKILL_MARKER), JSON.stringify({ name: skill.name, source: 'local', commit: 'local' }, null, 2) + '\n');
  }
  return version;
}

function skillGuard(repo) {
  const blocked = applyBlocker(repo);
  if (blocked) throw new ApplyBlockedError(blocked);
  if (!repo.config) throw new SkillError('편입하지 않은 레포입니다. 먼저 L1 까지 올리세요.');
  if ((repo.config.level ?? -1) < MIN_SKILL_LEVEL) throw new SkillError(`스킬은 L${MIN_SKILL_LEVEL} 이상에서 씁니다 (지금 L${repo.config.level}). L0 은 파일을 건드리지 않는 단계입니다.`);
}

// 쓸 스킬을 정한다. want 에 있는 것을 받고, 빠진 것은 지운다. 커밋된 스킬 폴더는 건드리지 않는다(migrateSkill 로).
export function setRepoSkills(repo, want) {
  skillGuard(repo);
  const status = Object.fromEntries(repoSkillStatus(repo).map((s) => [s.name, s]));
  const unknown = want.filter((n) => !getSkill(n));
  if (unknown.length) throw new SkillError(`목록에 없는 스킬: ${unknown.join(', ')}`);
  const committed = want.filter((n) => status[n]?.committed);
  if (committed.length) throw new SkillError(`레포에 커밋된 스킬 폴더가 있습니다: ${committed.join(', ')} — 먼저 kmjh skills ${repo.name} --migrate`);

  const declared = currentSkills(repo);
  const removed = declared.filter((n) => !want.includes(n));
  const installed = [];
  for (const name of want) {
    const st = status[name];
    if (st?.installed && st.upToDate && st.folder === name) continue;
    copySkill(repo, getSkill(name));
    installed.push(name);
  }
  for (const name of removed) {
    const target = path.join(repo.dir, '.claude', 'skills', name);
    // 하네스가 받은 폴더(표시 파일이 있는 것)만 지운다
    if (fs.existsSync(path.join(target, SKILL_MARKER))) fs.rmSync(target, { recursive: true, force: true });
  }
  const gitignore = editGitignore(repo.dir, want.map(ignoreLine), removed.map(ignoreLine));
  const config = writeSkillList(repo, want);
  return { installed, removed, changed: { gitignore, config } };
}

// 선언된 스킬 중 이 기기에 없거나 버전이 다른 것만 받는다 (다른 기기에서 처음 열 때)
export function fetchRepoSkills(repo) {
  skillGuard(repo);
  const declared = currentSkills(repo);
  const status = Object.fromEntries(repoSkillStatus({ ...repo, config: { ...repo.config, skills: declared } }).map((s) => [s.name, s]));
  const fetched = [], skipped = [];
  for (const name of declared) {
    const skill = getSkill(name);
    if (!skill) { skipped.push({ name, why: '하네스 목록에 없음 — kmjHarness 를 pull 하세요' }); continue; }
    if (status[name]?.committed) { skipped.push({ name, why: '레포에 커밋된 폴더가 있음 — --migrate' }); continue; }
    if (status[name]?.installed && status[name].upToDate) continue;
    copySkill(repo, skill);
    fetched.push(name);
  }
  editGitignore(repo.dir, declared.filter((n) => getSkill(n)).map(ignoreLine));
  return { fetched, skipped };
}

// 레포에 커밋된 스킬 폴더를 하네스 목록으로 옮긴다.
//   1) 목록의 고정 커밋과 비교 — 줄바꿈만 다른 파일은 같다고 본다. 내용이 다르면 멈춘다.
//   2) git rm --cached 로 커밋에서 빼고(작업 폴더의 파일은 남김) 받은 버전으로 다시 놓는다.
//   3) .gitignore 에 그 폴더를, kmjharness.json 에 이름을 적는다.
// 결과는 스테이지된 삭제 + 두 파일 수정. 커밋은 사람이 한다.
export function migrateSkill(repo, name, { dryRun = false } = {}) {
  skillGuard(repo);
  const st = repoSkillStatus(repo).find((s) => s.name === name);
  if (!st?.folder || !st.committed) throw new SkillError(`레포에 커밋된 '${name}' 스킬 폴더가 없습니다`);
  const cmp = compareCommittedSkill(repo, name, st.folder);
  const result = { name, folder: st.folder, ...cmp };
  if (!cmp.same) {
    result.blocked = `레포의 파일이 목록의 버전과 다릅니다 (다른 파일 ${cmp.differ.length} · 레포에만 ${cmp.onlyRepo.length} · 원본에만 ${cmp.onlyUpstream.length}). `
      + '레포에서 스킬을 고친 적이 있다면, 그 수정을 버릴지 직접 만든 스킬로 남길지 먼저 정하세요.';
    return result;
  }
  if (dryRun) return result;
  const blocked = applyBlocker(repo);
  if (blocked) throw new ApplyBlockedError(blocked);
  execFileSync('git', ['-C', repo.dir, 'rm', '-r', '-q', '--cached', '--', `.claude/skills/${st.folder}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (st.folder !== name) fs.rmSync(path.join(repo.dir, '.claude', 'skills', st.folder), { recursive: true, force: true });
  copySkill(repo, getSkill(name));
  editGitignore(repo.dir, [ignoreLine(name)]);
  writeSkillList(repo, [...currentSkills(repo), name]);
  return { ...result, migrated: true };
}
