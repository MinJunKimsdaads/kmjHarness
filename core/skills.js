// 스킬 — kmjHarness 의 skills.json 한 곳에서 관리하고, 프로젝트는 쓸 스킬의 이름만 kmjharness.json 에 적는다.
//
// skills.json (커밋한다):
//   { "skills": {
//       "impeccable": { "source": "git", "repo": "https://github.com/pbakaus/impeccable", "ref": "main",
//                       "path": ".claude/skills/impeccable", "commit": "<40자>", "license": "Apache-2.0",
//                       "profiles": ["react-vite", …], "description": "…" },
//       "my-skill":   { "source": "local", "path": "skills/my-skill", "profiles": […] } } }
//
// 남이 만든 스킬은 출처와 고정 커밋만 적고 파일은 넣지 않는다 (README 원칙 4). 받은 파일은 하네스의
// .cache/skills/<이름>@<커밋>/ 에 두고, 프로젝트에는 .claude/skills/<이름>/ 로 복사한다 (커밋하지 않음).
// 직접 만든 스킬은 kmjHarness 의 skills/<이름>/ 에 파일째 둔다.
//
// 이 파일은 하네스 쪽(skills.json · 캐시)만 쓴다. 프로젝트에 쓰는 것은 apply.js 가 한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { harnessRoot, readJson, writeJson } from './paths.js';

// KMJH_SKILLS: 테스트용으로 진짜 skills.json 을 건드리지 않으려고 쓴다. 직접 만든 스킬 폴더와 캐시는 그 옆.
export const skillsPath = process.env.KMJH_SKILLS ? path.resolve(process.env.KMJH_SKILLS) : path.join(harnessRoot, 'skills.json');
const home = path.dirname(skillsPath);
export const localSkillsDir = path.join(home, 'skills');
const cacheDir = path.join(home, '.cache', 'skills');

const COMMENT = '스킬 목록. 남이 만든 스킬은 출처·고정 커밋만, 직접 만든 스킬은 skills/ 에 파일째. kmjh skill 이 관리합니다.';
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SHA_RE = /^[0-9a-f]{40}$/i;
const LICENSE_RE = /^(licen[cs]e|notice|copying)(\.[a-z0-9]+)?$/i;
export const MARKER = '.kmjh-skill.json';

export class SkillError extends Error {
  constructor(message) { super(message); this.code = 'SKILL_ERROR'; }
}

// ── 목록 ────────────────────────────────────────────────────
function readFile() {
  const j = readJson(skillsPath, null);
  return j && typeof j.skills === 'object' && j.skills && !Array.isArray(j.skills) ? j.skills : {};
}
function writeFile(skills) {
  const sorted = Object.fromEntries(Object.entries(skills).sort(([a], [b]) => a.localeCompare(b)));
  writeJson(skillsPath, { $comment: COMMENT, skills: sorted });
}

// skills.json 항목 + skills/ 아래에 SKILL.md 가 있지만 목록에 안 적힌 직접 만든 스킬.
// 반환: [{ name, source, …, listed }]. profiles 가 null 이면 모든 프로파일.
export function listSkills() {
  const listed = readFile();
  const out = Object.entries(listed).map(([name, s]) => ({ name, ...s, profiles: Array.isArray(s.profiles) ? s.profiles : null, listed: true }));
  let dirs = [];
  try { dirs = fs.readdirSync(localSkillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* 없음 */ }
  for (const d of dirs) {
    if (listed[d] || !fs.existsSync(path.join(localSkillsDir, d, 'SKILL.md'))) continue;
    const meta = readSkillMeta(path.join(localSkillsDir, d));
    out.push({ name: d, source: 'local', path: `skills/${d}`, profiles: null, description: meta.description, listed: false });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const getSkill = (name) => listSkills().find((s) => s.name === name) ?? null;

// 이 프로파일에 맞는 스킬인가 (profiles 가 없으면 모두에 맞음)
export const fitsProfile = (skill, profile) => !skill.profiles || skill.profiles.includes(profile);

// ── 주소 해석 ───────────────────────────────────────────────
// 받는 모양:
//   https://github.com/owner/repo/tree/<ref>/<하위 경로>   (GitHub 화면에서 복사한 주소)
//   https://github.com/owner/repo                           (레포 루트가 스킬)
//   <git 주소>#<ref>:<하위 경로>                             (그 밖의 git 서버 · 로컬 레포)
export function parseSkillUrl(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new SkillError('스킬 주소가 필요합니다');
  const hash = /^(.+?)#([^:#]+)(?::(.*))?$/.exec(s);
  if (hash) return { repo: hash[1], ref: hash[2], path: cleanPath(hash[3] ?? '') };
  const gh = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/(.*))?)?\/?$/i.exec(s);
  if (gh) {
    const [, owner, repo, ref, sub] = gh;
    let p = cleanPath(sub ?? '');
    if (/(^|\/)SKILL\.md$/i.test(p)) p = p.replace(/\/?SKILL\.md$/i, '');   // SKILL.md 파일 주소를 붙여 넣은 경우
    return { repo: `https://github.com/${owner}/${repo}`, ref: ref ?? 'HEAD', path: p };
  }
  throw new SkillError(`스킬 주소를 알아볼 수 없습니다: ${s}\n  GitHub 의 스킬 폴더 주소(…/tree/<브랜치>/<경로>)를 붙여 넣으세요.`);
}
function cleanPath(p) {
  const c = decodeURIComponent(p).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (c.split('/').some((seg) => seg === '..')) throw new SkillError('경로에 .. 를 쓸 수 없습니다');
  return c;
}

// ── git ─────────────────────────────────────────────────────
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();

// 브랜치·태그(또는 HEAD)의 지금 커밋. 이미 40자 커밋이면 그대로.
export function resolveCommit(repo, ref = 'HEAD') {
  if (SHA_RE.test(ref)) return ref.toLowerCase();
  let out;
  try { out = git(['ls-remote', repo, ref]); } catch (e) { throw new SkillError(`원격에 연결하지 못했습니다: ${repo}\n  ${String(e.stderr || e.message).trim().split('\n')[0]}`); }
  const lines = out.split('\n').filter(Boolean).map((l) => l.split(/\s+/));
  const hit = lines.find(([, r]) => r === ref || r === `refs/heads/${ref}` || r === `refs/tags/${ref}^{}`)
    ?? lines.find(([, r]) => r === `refs/tags/${ref}`) ?? lines[0];
  if (!hit) throw new SkillError(`브랜치나 태그를 찾을 수 없습니다: ${ref}`);
  return hit[0];
}

// 고정 커밋의 하위 폴더를 캐시에 받는다. 루트의 LICENSE · NOTICE 가 하위 폴더에 없으면 함께 넣는다.
// 줄바꿈은 원본 레포의 .gitattributes 대로 (예: *.cmd 는 CRLF) — 이 기기의 core.autocrlf 는 무시한다.
export function fetchSkillTree(spec) {
  const { repo, commit } = spec;
  const sub = spec.path ?? '';
  if (!SHA_RE.test(commit ?? '')) throw new SkillError(`고정 커밋이 올바르지 않습니다: ${commit}`);
  // 캐시 키는 이름이 아니라 (레포 · 경로 · 커밋) — 같은 내용을 이름만 바꿔 다시 받지 않게
  const id = crypto.createHash('sha1').update(`${repo}\n${sub}`).digest('hex').slice(0, 10);
  const dest = path.join(cacheDir, `${id}@${commit}`);
  if (fs.existsSync(path.join(dest, MARKER))) return dest;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kmjh-skill-'));
  const g = (...args) => git(['-C', tmp, '-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', ...args]);
  try {
    g('init', '-q');
    g('remote', 'add', 'origin', repo);
    try { g('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', commit); }
    catch (e) { throw new SkillError(`스킬을 받지 못했습니다: ${repo} @ ${commit.slice(0, 7)}\n  ${String(e.stderr || e.message).trim().split('\n').pop()}`); }
    const rootNames = g('ls-tree', '--name-only', 'FETCH_HEAD').split('\n').filter(Boolean);
    if (rootNames.includes('.gitattributes')) g('checkout', '-q', 'FETCH_HEAD', '--', '.gitattributes');
    if (sub && !g('ls-tree', '--name-only', 'FETCH_HEAD', '--', sub)) throw new SkillError(`그 커밋에 경로가 없습니다: ${sub}`);
    g('checkout', '-q', 'FETCH_HEAD', '--', sub || '.');
    const src = path.join(tmp, sub);
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) throw new SkillError(`SKILL.md 가 없습니다: ${sub || '(레포 루트)'} — 스킬 폴더 주소인지 확인하세요`);
    const licenses = rootNames.filter((n) => LICENSE_RE.test(n));
    const missing = sub ? licenses.filter((n) => !fs.existsSync(path.join(src, n))) : [];
    if (missing.length) g('checkout', '-q', 'FETCH_HEAD', '--', ...missing);

    const staging = `${dest}.tmp-${process.pid}`;
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(staging), { recursive: true });
    fs.cpSync(src, staging, { recursive: true, filter: (p) => path.basename(p) !== '.git' });
    for (const n of missing) fs.copyFileSync(path.join(tmp, n), path.join(staging, n));
    fs.writeFileSync(path.join(staging, MARKER), JSON.stringify({ name: spec.name, repo, path: sub, commit }, null, 2) + '\n');
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(staging, dest);
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// 프로젝트에 복사할 원본 폴더 (남의 스킬은 캐시, 직접 만든 스킬은 하네스의 skills/)
export function skillSource(skill) {
  if (skill.source === 'local') {
    const dir = path.join(home, skill.path ?? `skills/${skill.name}`);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new SkillError(`직접 만든 스킬을 찾을 수 없습니다: ${dir}`);
    return { dir, version: 'local' };
  }
  return { dir: fetchSkillTree(skill), version: skill.commit };
}

// ── 스킬 정보 읽기 ──────────────────────────────────────────
export function readSkillMeta(dir) {
  const text = (() => { try { return fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'); } catch { return ''; } })();
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const field = (key) => {
    const lines = fm.split(/\r?\n/);
    const i = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (i < 0) return null;
    let v = lines[i].slice(key.length + 1).trim();
    if (/^[>|][-+]?$/.test(v) || v === '') {
      const more = [];
      for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) more.push(lines[j].trim());
      v = more.join(' ');
    }
    return v.replace(/^["']|["']$/g, '') || null;
  };
  const desc = field('description');
  return { name: field('name'), description: desc && desc.length > 240 ? `${desc.slice(0, 237)}…` : desc };
}

export function detectLicense(dir) {
  const file = fs.readdirSync(dir).find((n) => /^licen[cs]e(\.[a-z0-9]+)?$/i.test(n) || /^copying/i.test(n));
  if (!file) return null;
  const head = fs.readFileSync(path.join(dir, file), 'utf8').slice(0, 1500);
  if (/Apache License/i.test(head)) return 'Apache-2.0';
  if (/MIT License|Permission is hereby granted, free of charge/i.test(head)) return 'MIT';
  if (/Mozilla Public License/i.test(head)) return 'MPL-2.0';
  if (/ISC License/i.test(head)) return 'ISC';
  if (/GNU (LESSER|LIBRARY) GENERAL PUBLIC/i.test(head)) return 'LGPL';
  if (/GNU GENERAL PUBLIC/i.test(head)) return 'GPL';
  if (/BSD/i.test(head)) return 'BSD';
  return 'unknown';
}

function dirStats(dir) {
  let files = 0, bytes = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name !== MARKER) { files++; bytes += fs.statSync(p).size; }
    }
  };
  walk(dir);
  return { files, bytes };
}

// ── 추가 · 업데이트 ─────────────────────────────────────────
// 주소를 읽어 미리 보여 줄 내용을 만든다 (받기는 하지만 skills.json 은 건드리지 않는다)
// commit 을 주면 그 커밋에 고정한다 (ref 는 업데이트 확인에 쓰는 브랜치로 남는다)
export function previewSkill(url, { name, commit: pin } = {}) {
  const loc = parseSkillUrl(url);
  const commit = pin ? resolveCommit(loc.repo, pin) : resolveCommit(loc.repo, loc.ref);
  const guess = name || path.posix.basename(loc.path || loc.repo.replace(/\.git$/, ''));
  const dir = fetchSkillTree({ ...loc, commit, name: guess });
  const meta = readSkillMeta(dir);
  const finalName = name || meta.name || guess;
  if (!NAME_RE.test(finalName)) throw new SkillError(`스킬 이름으로 쓸 수 없습니다: ${finalName}`);
  const license = detectLicense(dir);
  return {
    name: finalName, source: 'git', repo: loc.repo, ref: loc.ref, path: loc.path, commit,
    license: license ?? '확인 필요', description: meta.description, ...dirStats(dir),
    exists: Boolean(readFile()[finalName]),
  };
}

export function addSkill(url, { name, profiles = null, commit } = {}) {
  const p = previewSkill(url, { name, commit });
  const skills = readFile();
  if (skills[p.name]) throw new SkillError(`이미 목록에 있는 이름입니다: ${p.name} — 버전을 바꾸려면 kmjh skill update ${p.name}`);
  skills[p.name] = {
    source: 'git', repo: p.repo, ref: p.ref, path: p.path, commit: p.commit, license: p.license,
    ...(Array.isArray(profiles) && profiles.length ? { profiles } : {}),
    ...(p.description ? { description: p.description } : {}),
  };
  writeFile(skills);
  return p;
}

// 직접 만든 스킬을 목록에 적는다 (파일은 이미 skills/<이름>/ 에 있어야 한다)
export function addLocalSkill(name, { profiles = null } = {}) {
  if (!NAME_RE.test(name)) throw new SkillError(`스킬 이름으로 쓸 수 없습니다: ${name}`);
  const dir = path.join(localSkillsDir, name);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new SkillError(`skills/${name}/SKILL.md 가 없습니다`);
  const skills = readFile();
  const meta = readSkillMeta(dir);
  skills[name] = { source: 'local', path: `skills/${name}`, ...(profiles?.length ? { profiles } : {}), ...(meta.description ? { description: meta.description } : {}) };
  writeFile(skills);
  return skills[name];
}

export function setSkillProfiles(name, profiles) {
  const skills = readFile();
  if (!skills[name]) throw new SkillError(`목록에 없는 스킬입니다: ${name}`);
  if (Array.isArray(profiles) && profiles.length) skills[name].profiles = profiles; else delete skills[name].profiles;
  writeFile(skills);
}

export function removeSkillFromList(name) {
  const skills = readFile();
  if (!skills[name]) throw new SkillError(`목록에 없는 스킬입니다: ${name}`);
  delete skills[name];
  writeFile(skills);
}

// 원본의 지금 커밋과 비교한다 (네트워크). 반환: [{ name, commit, latest, outdated, error? }]
export function checkUpdates(names = null) {
  return listSkills().filter((s) => s.source === 'git' && (!names || names.includes(s.name))).map((s) => {
    try {
      const latest = resolveCommit(s.repo, s.ref ?? 'HEAD');
      return { name: s.name, commit: s.commit, latest, outdated: latest !== s.commit };
    } catch (e) { return { name: s.name, commit: s.commit, latest: null, outdated: false, error: e.message }; }
  });
}

// 고정 커밋을 바꾼다 (기본: 원본 브랜치의 지금 커밋). 받아서 SKILL.md 가 있는지 먼저 확인한다.
export function updateSkill(name, { commit } = {}) {
  const skills = readFile();
  const s = skills[name];
  if (!s) throw new SkillError(`목록에 없는 스킬입니다: ${name}`);
  if (s.source !== 'git') throw new SkillError('직접 만든 스킬은 파일을 고치면 됩니다 (고정 커밋이 없음)');
  const next = commit ? resolveCommit(s.repo, commit) : resolveCommit(s.repo, s.ref ?? 'HEAD');
  if (next === s.commit) return { name, from: s.commit, to: next, changed: false };
  fetchSkillTree({ ...s, name, commit: next });
  const from = s.commit;
  skills[name] = { ...s, commit: next };
  writeFile(skills);
  return { name, from, to: next, changed: true };
}

// ── 프로젝트 쪽 상태 (읽기만) ───────────────────────────────
// 프로젝트의 .claude/skills/<이름>/ 이 지금 어떤가.
//   declared: kmjharness.json 에 적혀 있다      installed: 이 기기에 받아져 있다 (표시 파일 기준)
//   committed: 그 폴더가 git 에 커밋돼 있다      upToDate: 받은 버전이 목록의 고정 커밋과 같다
// git: false 면 git 에 묻지 않는다 (committed 는 false) — 대시보드 목록용
export function repoSkillStatus(repo, { git: useGit = true } = {}) {
  const declared = Array.isArray(repo.config?.skills) ? repo.config.skills : [];
  const all = listSkills();
  const byName = Object.fromEntries(all.map((s) => [s.name, s]));
  const base = path.join(repo.dir, '.claude', 'skills');
  const folders = skillFolders(repo.dir);          // 폴더 이름 → SKILL.md 의 name
  const tracked = useGit ? trackedSkillDirs(repo.dir) : new Set();
  // 목록에 있는 스킬과 같은 것: 폴더 이름이 같거나, SKILL.md 의 name 이 같다
  const folderOf = (name) => (folders[name] !== undefined ? name : Object.keys(folders).find((f) => folders[f] === name) ?? null);
  const names = [...new Set([...declared, ...all.map((s) => s.name).filter((n) => folderOf(n))])].sort();
  return names.map((name) => {
    const skill = byName[name] ?? null;
    const folder = folderOf(name);
    const marker = folder ? readJson(path.join(base, folder, MARKER), null) : null;
    const want = skill ? (skill.source === 'local' ? 'local' : skill.commit) : null;
    return {
      name, known: Boolean(skill), declared: declared.includes(name),
      installed: Boolean(marker), installedVersion: marker?.commit ?? null,
      upToDate: Boolean(marker && want && marker.commit === want),
      folder, committed: Boolean(folder && tracked.has(folder)),
      fits: skill ? fitsProfile(skill, repo.profile) : null,
      license: skill?.license ?? null,
    };
  });
}

// 프로젝트의 .claude/skills/ 아래 폴더 → SKILL.md 의 name (없으면 null)
export function skillFolders(dir) {
  const base = path.join(dir, '.claude', 'skills');
  const out = {};
  try {
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      if (e.isDirectory()) out[e.name] = readSkillMeta(path.join(base, e.name)).name;
    }
  } catch { /* 없음 */ }
  return out;
}

// git 에 커밋된 .claude/skills/<이름>/ 폴더들
export function trackedSkillDirs(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return new Set();
  try {
    const out = git(['-C', dir, 'ls-files', '--', '.claude/skills']);
    return new Set(out.split('\n').filter(Boolean).map((f) => f.split('/')[2]).filter(Boolean));
  } catch { return new Set(); }
}

// 레포에 커밋된 스킬 폴더를 목록의 고정 커밋과 비교한다. 줄바꿈(CRLF/LF)만 다른 파일은 같은 것으로 보고 따로 알린다.
// 반환: { same, eolOnly: [..], differ: [..], onlyRepo: [..], onlyUpstream: [..] }
export function compareCommittedSkill(repo, name, folder = name) {
  const skill = getSkill(name);
  if (!skill) throw new SkillError(`목록에 없는 스킬입니다: ${name}`);
  const { dir: src } = skillSource(skill);
  const repoDir = path.join(repo.dir, '.claude', 'skills', folder);
  const rel = (root) => {
    const out = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (e.name !== MARKER) out.push(path.relative(root, p).split(path.sep).join('/'));
      }
    };
    if (fs.existsSync(root)) walk(root);
    return out.sort();
  };
  const a = rel(repoDir), b = rel(src);
  const setB = new Set(b), setA = new Set(a);
  const eolOnly = [], differ = [];
  for (const f of a.filter((x) => setB.has(x))) {
    const x = fs.readFileSync(path.join(repoDir, f)), y = fs.readFileSync(path.join(src, f));
    if (x.equals(y)) continue;
    const strip = (buf) => buf.toString('latin1').replace(/\r\n/g, '\n');
    (strip(x) === strip(y) ? eolOnly : differ).push(f);
  }
  const onlyRepo = a.filter((x) => !setB.has(x)), onlyUpstream = b.filter((x) => !setA.has(x));
  return { same: !differ.length && !onlyRepo.length && !onlyUpstream.length, eolOnly, differ, onlyRepo, onlyUpstream, files: a.length };
}
