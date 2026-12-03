// 스킬: skills.json · 주소로 추가 · 받기 · 업데이트 확인 · 프로젝트에 적용 · 커밋된 스킬 옮기기
import { ws, write, git } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSkillUrl, previewSkill, addSkill, addLocalSkill, listSkills, checkUpdates, updateSkill, repoSkillStatus, skillsPath, localSkillsDir, MARKER } from '../core/skills.js';
import { setRepoSkills, fetchRepoSkills, migrateSkill } from '../core/apply.js';
import { linkRepo } from '../core/link.js';
import { enroll, harnessVersion } from '../core/registry.js';
import { scanRepo } from '../core/scan.js';
import { planLevel } from '../core/plan.js';
import { applyPlan } from '../core/apply.js';
import { startServer } from '../server/index.js';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const kmjh = (...args) => spawnSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });
const read = (p) => fs.readFileSync(p, 'utf8');

// 스킬을 담은 '원본 레포' (점으로 시작하는 폴더라 프로젝트로 연결되지 않는다)
const UP = '.upstream/design-kit';
const upDir = path.join(ws, UP);
write(`${UP}/LICENSE`, 'MIT License\n\nPermission is hereby granted, free of charge, …\n');
write(`${UP}/NOTICE.md`, 'notice\n');
write(`${UP}/.gitattributes`, '*.cmd text eol=crlf\n');
write(`${UP}/README.md`, 'not part of the skill\n');
write(`${UP}/skills/kit/SKILL.md`, '---\nname: design-kit\ndescription: >-\n  Helps design\n  nice screens.\n---\n# kit\n');
write(`${UP}/skills/kit/run.cmd`, '@echo off\ncall :x\n:x\n');
write(`${UP}/skills/kit/ref/a.md`, 'a\n');
git(UP, 'init', '-q', '-b', 'main');
git(UP, 'add', '-A'); git(UP, 'commit', '-qm', 'v1');
const v1 = git(UP, 'rev-parse', 'HEAD').trim();
const SRC = `${upDir}#main:skills/kit`;

// L1 로 편입된 프로젝트 (핸드셰이크 양쪽 다 됨)
function project(name, level = 1, profile = 'react-vite') {
  write(`${name}/a.txt`, 'x\n');
  write(`${name}/kmjharness.json`, { harness: harnessVersion(), profile, level });
  git(name, 'init', '-q'); git(name, 'add', '-A'); git(name, 'commit', '-qm', 'init');
  git(name, 'remote', 'add', 'origin', `https://github.com/o/${name}.git`);
  linkRepo(path.join(ws, name));
  enroll(`https://github.com/o/${name}`);
  return path.join(ws, name);
}

test('주소 해석: GitHub 화면 주소 · SKILL.md 주소 · 레포 루트 · #ref:경로', () => {
  assert.deepEqual(parseSkillUrl('https://github.com/pbakaus/impeccable/tree/main/.claude/skills/impeccable'),
    { repo: 'https://github.com/pbakaus/impeccable', ref: 'main', path: '.claude/skills/impeccable' });
  assert.deepEqual(parseSkillUrl('https://github.com/o/r/blob/dev/skills/x/SKILL.md'), { repo: 'https://github.com/o/r', ref: 'dev', path: 'skills/x' });
  assert.deepEqual(parseSkillUrl('https://github.com/o/r.git'), { repo: 'https://github.com/o/r', ref: 'HEAD', path: '' });
  assert.deepEqual(parseSkillUrl('git@gitlab.com:g/r.git#v2:a/b'), { repo: 'git@gitlab.com:g/r.git', ref: 'v2', path: 'a/b' });
  assert.throws(() => parseSkillUrl('https://github.com/o/r/tree/main/../x'), /\.\./);
  assert.throws(() => parseSkillUrl('그냥 글자'), /알아볼 수 없습니다/);
  assert.throws(() => parseSkillUrl(''), /필요합니다/);
});

test('미리보기: 이름·설명은 SKILL.md, 라이선스는 루트 LICENSE, skills.json 은 건드리지 않는다', () => {
  const p = previewSkill(SRC);
  assert.equal(p.name, 'design-kit');
  assert.equal(p.description, 'Helps design nice screens.');
  assert.equal(p.license, 'MIT');
  assert.equal(p.commit, v1);
  assert.equal(p.files, 5, 'SKILL.md · run.cmd · ref/a.md + 루트의 LICENSE · NOTICE.md');
  assert.ok(!fs.existsSync(skillsPath));
});

test('추가: 출처·고정 커밋만 적고, 받은 파일은 원본의 줄바꿈 규칙을 따른다', () => {
  const p = addSkill(SRC, { profiles: ['react-vite', 'next'] });
  const j = JSON.parse(read(skillsPath));
  assert.match(j.$comment, /출처/);
  assert.deepEqual(j.skills['design-kit'], { source: 'git', repo: upDir, ref: 'main', path: 'skills/kit', commit: v1,
    license: 'MIT', profiles: ['react-vite', 'next'], description: 'Helps design nice screens.' });
  assert.throws(() => addSkill(SRC), /이미 목록에 있는 이름/);
  assert.equal(p.commit.length, 40);
});

test('업데이트 확인과 고정 버전 바꾸기', () => {
  assert.deepEqual(checkUpdates().map((u) => [u.name, u.outdated]), [['design-kit', false]]);
  write(`${UP}/skills/kit/ref/a.md`, 'a2\n');
  git(UP, 'commit', '-qam', 'v2');
  const v2 = git(UP, 'rev-parse', 'HEAD').trim();
  const u = checkUpdates()[0];
  assert.equal(u.outdated, true); assert.equal(u.latest, v2);
  const r = updateSkill('design-kit');
  assert.deepEqual([r.from, r.to, r.changed], [v1, v2, true]);
  assert.equal(updateSkill('design-kit').changed, false);
  // 특정 커밋으로 되돌리기
  assert.equal(updateSkill('design-kit', { commit: v1 }).to, v1);
});

test('프로젝트에 적용: 받은 폴더는 커밋하지 않고, kmjharness.json · .gitignore 만 바뀐다', () => {
  const dir = project('webapp');
  write('webapp/.gitignore', 'node_modules/\r\n');      // CRLF .gitignore 는 CRLF 로 유지
  const r = setRepoSkills(scanRepo('webapp'), ['design-kit']);
  assert.deepEqual(r.installed, ['design-kit']);
  const target = path.join(dir, '.claude', 'skills', 'design-kit');
  assert.ok(fs.existsSync(path.join(target, 'SKILL.md')));
  assert.equal(read(path.join(target, 'LICENSE')).startsWith('MIT'), true, '루트의 LICENSE 도 함께');
  assert.match(read(path.join(target, 'run.cmd')), /\r\n/, '원본 .gitattributes 의 eol=crlf');
  assert.equal(JSON.parse(read(path.join(target, MARKER))).commit, v1);
  assert.deepEqual(JSON.parse(read(path.join(dir, 'kmjharness.json'))).skills, ['design-kit']);
  const gi = read(path.join(dir, '.gitignore'));
  assert.match(gi, /\/\.claude\/skills\/design-kit\/\r\n/);
  assert.ok(!/[^\r]\n/.test(gi), '줄바꿈 모양을 유지');
  const status = git('webapp', 'status', '--porcelain', '--untracked-files=all');
  assert.ok(!status.includes('.claude/skills/'), status);
  // 다시 해도 바뀌는 것 없음
  const again = setRepoSkills(scanRepo('webapp'), ['design-kit']);
  assert.deepEqual([again.installed, again.changed], [[], { gitignore: false, config: false }]);
  // 레벨을 바꿔도 skills 는 남는다
  applyPlan(scanRepo('webapp'), planLevel(scanRepo('webapp'), 2));
  assert.deepEqual(JSON.parse(read(path.join(dir, 'kmjharness.json'))).skills, ['design-kit']);
  // 빼면 받은 폴더와 줄이 지워진다
  const off = setRepoSkills(scanRepo('webapp'), []);
  assert.deepEqual(off.removed, ['design-kit']);
  assert.ok(!fs.existsSync(target));
  assert.ok(!read(path.join(dir, '.gitignore')).includes('design-kit'));
  assert.equal(JSON.parse(read(path.join(dir, 'kmjharness.json'))).skills, undefined);
});

test('적용 조건: L1 미만 · 목록에 없는 스킬 · 한쪽만 등록이면 거부', () => {
  project('lowlevel', 0);
  assert.throws(() => setRepoSkills(scanRepo('lowlevel'), ['design-kit']), /L1 이상/);
  project('unknownskill');
  assert.throws(() => setRepoSkills(scanRepo('unknownskill'), ['nope']), /목록에 없는 스킬: nope/);
  write('orphan/a.txt', 'x');
  write('orphan/kmjharness.json', { harness: harnessVersion(), profile: 'static', level: 1 });
  git('orphan', 'init', '-q'); git('orphan', 'remote', 'add', 'origin', 'https://github.com/o/orphan.git');
  linkRepo(path.join(ws, 'orphan'));
  assert.throws(() => setRepoSkills(scanRepo('orphan'), ['design-kit']), /하네스 명단/);
});

test('다른 기기: 선언만 있고 폴더가 없으면 --fetch 로 받는다', () => {
  const dir = project('otherpc');
  setRepoSkills(scanRepo('otherpc'), ['design-kit']);
  fs.rmSync(path.join(dir, '.claude', 'skills'), { recursive: true, force: true });
  const st = repoSkillStatus(scanRepo('otherpc'));
  assert.deepEqual(st.map((s) => [s.name, s.declared, s.installed]), [['design-kit', true, false]]);
  assert.deepEqual(fetchRepoSkills(scanRepo('otherpc')).fetched, ['design-kit']);
  assert.equal(repoSkillStatus(scanRepo('otherpc'))[0].upToDate, true);
  assert.deepEqual(fetchRepoSkills(scanRepo('otherpc')).fetched, [], '이미 있으면 다시 받지 않는다');
});

test('커밋된 스킬 옮기기: 폴더 이름이 달라도 SKILL.md 이름으로 찾고, 줄바꿈만 다르면 같다고 본다', () => {
  const dir = project('legacyproj');
  // 예전에 손으로 복사해 커밋한 스킬 (폴더 이름은 kit, 줄바꿈은 LF)
  const copy = path.join(dir, '.claude', 'skills', 'kit');
  fs.mkdirSync(copy, { recursive: true });
  // 저장소에 들어 있는 그대로의 바이트(LF)를 쓴다 — 받을 때는 .gitattributes 때문에 run.cmd 가 CRLF 가 된다
  for (const f of ['SKILL.md', 'run.cmd', 'ref/a.md']) {
    fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true });
    fs.writeFileSync(path.join(copy, f), spawnSync('git', ['-C', upDir, 'show', `${v1}:skills/kit/${f}`]).stdout);
  }
  fs.copyFileSync(path.join(upDir, 'LICENSE'), path.join(copy, 'LICENSE'));
  fs.copyFileSync(path.join(upDir, 'NOTICE.md'), path.join(copy, 'NOTICE.md'));
  git('legacyproj', 'add', '-A'); git('legacyproj', 'commit', '-qm', 'add skill copy');

  const st = repoSkillStatus(scanRepo('legacyproj')).find((s) => s.name === 'design-kit');
  assert.deepEqual([st.folder, st.committed, st.declared], ['kit', true, false]);
  assert.throws(() => setRepoSkills(scanRepo('legacyproj'), ['design-kit']), /--migrate/);

  const dry = migrateSkill(scanRepo('legacyproj'), 'design-kit', { dryRun: true });
  assert.equal(dry.same, true);
  assert.deepEqual(dry.eolOnly, ['run.cmd']);
  assert.equal(dry.migrated, undefined);
  assert.ok(fs.existsSync(copy), '미리보기는 아무것도 바꾸지 않는다');

  const r = migrateSkill(scanRepo('legacyproj'), 'design-kit');
  assert.equal(r.migrated, true);
  const status = git('legacyproj', 'status', '--porcelain');
  assert.match(status, /^D  \.claude\/skills\/kit\/SKILL\.md$/m, '커밋에서 빠지는 것은 스테이지된 삭제');
  assert.ok(!status.includes('design-kit'), '새 폴더는 무시된다');
  assert.ok(!fs.existsSync(copy));
  assert.ok(fs.existsSync(path.join(dir, '.claude', 'skills', 'design-kit', 'SKILL.md')));
  assert.deepEqual(JSON.parse(read(path.join(dir, 'kmjharness.json'))).skills, ['design-kit']);
  assert.throws(() => migrateSkill(scanRepo('legacyproj'), 'design-kit'), /커밋된 'design-kit' 스킬 폴더가 없습니다/);
});

test('커밋된 스킬 내용이 다르면 옮기지 않고 무엇이 다른지 알려 준다', () => {
  const dir = project('edited');
  const copy = path.join(dir, '.claude', 'skills', 'design-kit');
  fs.mkdirSync(path.join(copy, 'ref'), { recursive: true });
  fs.writeFileSync(path.join(copy, 'SKILL.md'), spawnSync('git', ['-C', upDir, 'show', `${v1}:skills/kit/SKILL.md`]).stdout);
  fs.writeFileSync(path.join(copy, 'ref', 'a.md'), 'I changed this\n');
  fs.writeFileSync(path.join(copy, 'mine.md'), 'extra\n');
  git('edited', 'add', '-A'); git('edited', 'commit', '-qm', 'edited skill');
  const r = migrateSkill(scanRepo('edited'), 'design-kit');
  assert.match(r.blocked, /다릅니다/);
  assert.deepEqual(r.differ, ['ref/a.md']);
  assert.deepEqual(r.onlyRepo, ['mine.md']);
  assert.ok(r.onlyUpstream.includes('run.cmd'));
  assert.ok(fs.existsSync(path.join(copy, 'mine.md')), '아무것도 바꾸지 않는다');
  assert.equal(git('edited', 'status', '--porcelain'), '');
});

test('직접 만든 스킬: skills/<이름>/ 에 두면 보이고, 목록에 적어 프로젝트에 쓸 수 있다', () => {
  fs.mkdirSync(path.join(localSkillsDir, 'house-style'), { recursive: true });
  fs.writeFileSync(path.join(localSkillsDir, 'house-style', 'SKILL.md'), '---\nname: house-style\ndescription: 우리 규칙\n---\n');
  const s = listSkills().find((x) => x.name === 'house-style');
  assert.deepEqual([s.source, s.listed, s.profiles], ['local', false, null]);
  addLocalSkill('house-style', { profiles: ['react-vite'] });
  assert.deepEqual(JSON.parse(read(skillsPath)).skills['house-style'], { source: 'local', path: 'skills/house-style', profiles: ['react-vite'], description: '우리 규칙' });
  const dir = project('usesown');
  setRepoSkills(scanRepo('usesown'), ['house-style']);
  assert.equal(JSON.parse(read(path.join(dir, '.claude', 'skills', 'house-style', MARKER))).commit, 'local');
  assert.throws(() => addLocalSkill('nothere'), /SKILL\.md 가 없습니다/);
});

test('CLI: skill list · add 미리보기 · skills 상태 · --add --apply', () => {
  let p = kmjh('skill');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /design-kit/);
  assert.match(p.stdout, /house-style/);
  p = kmjh('skill', 'add', SRC, '--name', 'kit-copy');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /미리보기입니다/);
  assert.ok(!JSON.parse(read(skillsPath)).skills['kit-copy']);
  project('clip');
  p = kmjh('skills', 'clip');
  assert.match(p.stdout, /더 쓸 수 있는 스킬/);
  p = kmjh('skills', 'clip', '--add', 'design-kit', '--apply');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /받음 1개/);
  assert.match(kmjh('skills', 'clip').stdout, /design-kit\s+받음/);
  p = kmjh('skills', 'clip', '--add', 'nope', '--apply');
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /목록에 없는 스킬/);
});

test('대시보드 API: 목록과 쓰는 프로젝트, 프로젝트별 상태와 적용', async () => {
  const server = startServer(0, { quiet: true });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const list = await (await fetch(`${base}/api/skills`)).json();
    const kit = list.skills.find((s) => s.name === 'design-kit');
    assert.ok(kit.usedBy.includes('clip'));
    project('viaapi');
    let r = await post('/api/repo/skills', { name: 'viaapi', skills: ['design-kit'] });
    assert.equal(r.status, 200);
    const st = await (await fetch(`${base}/api/repo/skills?name=viaapi`)).json();
    assert.deepEqual(st.skills.map((s) => [s.name, s.installed]), [['design-kit', true]]);
    r = await post('/api/repo/skills', { name: 'viaapi', skills: ['nope'] });
    assert.equal(r.status, 400);
    r = await post('/api/skills/preview', { url: SRC });
    assert.equal((await r.json()).name, 'design-kit');
    r = await post('/api/repo/skills', { name: 'viaapi', skills: 'x' });
    assert.equal(r.status, 400);
  } finally { server.close(); }
});
