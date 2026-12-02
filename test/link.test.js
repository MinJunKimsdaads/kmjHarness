// 레포 주소로 알아보기 · kmjh link / unlink / find · 이 기기에만 남는 settings.local.json
import { ws, write, git } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeRemote } from '../core/remote.js';
import { linkRepo, unlinkRepo, findRepos } from '../core/link.js';
import { readWorkspace, findLink, listLinks } from '../core/registry.js';
import { scanRepo } from '../core/scan.js';
import { planLevel, legacySettingsCleanup } from '../core/plan.js';
import { applyPlan, LOCAL_SETTINGS } from '../core/apply.js';
import { diagnose } from '../core/doctor.js';
import { harnessRoot } from '../core/paths.js';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const kmjh = (...args) => spawnSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });

// 원격 주소가 있는 git 레포를 만든다. 임시 폴더 바로 아래가 아닌 곳에도 둘 수 있다.
function repoAt(rel, remote) {
  write(`${rel}/a.txt`, 'x\n');
  git(rel, 'init', '-q');
  git(rel, 'add', '-A'); git(rel, 'commit', '-qm', 'init');
  if (remote) git(rel, 'remote', 'add', 'origin', remote);
  return path.join(ws, rel);
}
const localSettings = (dir) => JSON.parse(fs.readFileSync(path.join(dir, LOCAL_SETTINGS), 'utf8'));

test('주소 맞추기: 여러 모양이 같은 키가 된다', () => {
  const key = 'https://github.com/owner/repo';
  for (const u of ['https://github.com/Owner/Repo.git', 'https://github.com/owner/repo', 'http://github.com/owner/repo/',
    'git@github.com:Owner/Repo.git', 'ssh://git@github.com/owner/repo.git', 'ssh://git@github.com:22/owner/repo',
    'https://user:ghp_secret@github.com/owner/repo.git', 'github.com:owner/repo', '  https://GitHub.com/OWNER/REPO.git/  ']) {
    assert.equal(normalizeRemote(u), key, u);
  }
  // 하위 그룹이 있는 주소도 그대로 (GitLab 등)
  assert.equal(normalizeRemote('git@gitlab.com:group/sub/repo.git'), 'https://gitlab.com/group/sub/repo');
  // 토큰은 키에 남지 않는다
  assert.ok(!normalizeRemote('https://x:ghp_secret@github.com/o/r').includes('secret'));
});

test('주소 맞추기: 네트워크 주소가 아니면 null', () => {
  for (const u of ['', null, undefined, '../.remotes/origin.git', '/abs/path/repo.git', 'C:\\repos\\x.git', 'C:/repos/x.git',
    'file:///tmp/x.git', 'https://github.com/', 'https://github.com/owner/../x', 'not a url']) {
    assert.equal(normalizeRemote(u), null, String(u));
  }
});

test('link: 레포 주소로 등록하고, 하위 폴더에서 실행해도 레포 루트를 잡는다', () => {
  const dir = repoAt('projects/Alpha', 'git@github.com:Owner/Alpha.git');
  fs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true });
  const r = linkRepo(path.join(dir, 'src', 'deep'));
  assert.equal(r.key, 'https://github.com/owner/alpha');
  assert.equal(r.name, 'Alpha');
  assert.equal(fs.realpathSync(r.dir), fs.realpathSync(dir));
  assert.equal(r.level, null);
  assert.equal(r.local, null, '미편입 레포에는 settings.local.json 을 쓰지 않는다');
  assert.ok(!fs.existsSync(path.join(dir, LOCAL_SETTINGS)));
  // 이름 · 주소(어느 모양이든) · 경로로 찾을 수 있다
  for (const ref of ['Alpha', 'https://github.com/OWNER/alpha.git', 'github.com/owner/alpha', dir]) {
    assert.equal(findLink(ref)?.key, r.key, ref);
  }
  assert.equal(scanRepo('Alpha').key, r.key);
  assert.equal(linkRepo(dir).already, true, '두 번 연결해도 그대로');
});

test('link: 연결할 수 없는 경우는 이유를 알려 준다', () => {
  write('plainfolder/x.txt', 'x');
  assert.throws(() => linkRepo(path.join(ws, 'plainfolder')), /git 레포가 아닙니다/);
  repoAt('noremote', null);
  assert.throws(() => linkRepo(path.join(ws, 'noremote')), /origin 원격이 없습니다/);
  repoAt('localremote', '../somewhere/bare.git');
  assert.throws(() => linkRepo(path.join(ws, 'localremote')), /알아볼 수 없습니다/);
  assert.throws(() => linkRepo(harnessRoot), /kmjHarness 자신/);
  assert.throws(() => linkRepo(path.join(ws, '없는폴더')), /폴더가 아닙니다/);
});

test('link: 같은 레포를 다른 폴더에서 연결하면 거부, 옛 폴더가 사라졌으면 옮긴다', () => {
  const a = repoAt('copyA', 'https://github.com/o/dup.git');
  const b = repoAt('elsewhere/copyB', 'https://github.com/o/dup.git');
  linkRepo(a);
  assert.throws(() => linkRepo(b), /이미 다른 폴더로 연결돼 있습니다/);
  fs.rmSync(a, { recursive: true, force: true });
  assert.equal(listLinks().find((l) => l.key === 'https://github.com/o/dup').missing, true);
  const moved = linkRepo(b);
  assert.equal(moved.moved, true);
  assert.equal(fs.realpathSync(readWorkspace().links['https://github.com/o/dup'].path), fs.realpathSync(b));
});

test('link: 원격 주소를 바꾼 폴더는 옛 연결과 기록을 새 주소로 옮긴다', () => {
  const dir = repoAt('renamed', 'https://github.com/o/old-name.git');
  linkRepo(dir);
  const w = readWorkspace();
  w.repos['https://github.com/o/old-name'] = { level: 0 };
  fs.writeFileSync(process.env.KMJH_REGISTRY, JSON.stringify(w));
  git('renamed', 'remote', 'set-url', 'origin', 'https://github.com/o/new-name.git');
  linkRepo(dir);
  const after = readWorkspace();
  assert.ok(!after.links['https://github.com/o/old-name']);
  assert.ok(after.links['https://github.com/o/new-name']);
  assert.deepEqual(after.repos['https://github.com/o/new-name'], { level: 0 });
  assert.ok(!after.repos['https://github.com/o/old-name']);
});

test('이름이 겹치는 두 폴더는 ~2 를 붙여 구분한다', () => {
  linkRepo(repoAt('team1/app', 'https://github.com/team1/app.git'));
  linkRepo(repoAt('team2/app', 'https://github.com/team2/app.git'));
  const names = listLinks().filter((l) => l.key.endsWith('/app')).map((l) => l.name).sort();
  assert.deepEqual(names, ['app', 'app~2']);
  assert.equal(scanRepo('app~2').name, 'app~2');
});

test('L1 적용: 하네스 위치는 커밋되지 않는 settings.local.json 에, git 은 그 파일을 보지 않는다', () => {
  const dir = repoAt('adoptme', 'https://github.com/o/adoptme.git');
  linkRepo(dir);
  const repo = scanRepo('adoptme');
  const plan = planLevel(repo, 1);
  assert.ok(!plan.actions.some((a) => a.rel === '.claude/settings.json'), 'settings.json 은 더 이상 만들지 않는다');
  const res = applyPlan(repo, plan);
  assert.equal(res.local.changed, true);
  assert.deepEqual(localSettings(dir).permissions.additionalDirectories, [harnessRoot]);
  // git 의 info/exclude 로 빠져서 untracked 로도 보이지 않는다
  const status = git('adoptme', 'status', '--porcelain', '--untracked-files=all');
  assert.ok(!status.includes('settings.local.json'), status);
  assert.match(fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8'), /^\/\.claude\/settings\.local\.json$/m);
  // AGENTS.md 에는 기기별 경로가 아니라 하네스 주소가 들어간다
  const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.ok(!agents.includes('../kmjHarness'));
  assert.match(agents, /github\.com\/MinJunKimsdaads\/kmjHarness/);
  // 진단: 이 기기의 위치가 있으면 경고 없음
  assert.equal(diagnose(scanRepo('adoptme')).findings.find((f) => f.id === 'claude-settings'), undefined);
});

test('settings.local.json: 다른 설정은 보존하고, unlink 는 이 하네스 경로만 뺀다', () => {
  const dir = repoAt('keepsettings', 'https://github.com/o/keepsettings.git');
  write('keepsettings/kmjharness.json', { harness: '0.0.1', profile: 'data', level: 1 });
  write(`keepsettings/${LOCAL_SETTINGS}`, { permissions: { allow: ['Bash(ls)'], additionalDirectories: ['/other'] }, model: 'x' });
  const r = linkRepo(dir);
  assert.equal(r.local.changed, true, '편입된 레포(L1)는 link 할 때 위치를 적는다');
  assert.deepEqual(localSettings(dir), { permissions: { allow: ['Bash(ls)'], additionalDirectories: ['/other', harnessRoot] }, model: 'x' });
  assert.equal(linkRepo(dir).local.changed, false, '이미 있으면 다시 쓰지 않는다');
  const u = unlinkRepo('keepsettings');
  assert.equal(u.local.changed, true);
  assert.deepEqual(localSettings(dir), { permissions: { allow: ['Bash(ls)'], additionalDirectories: ['/other'] }, model: 'x' });
  assert.equal(findLink('keepsettings'), null);
  assert.ok(fs.existsSync(path.join(dir, 'kmjharness.json')), 'unlink 는 레포 파일을 건드리지 않는다');
});

test('settings.local.json: 하네스만 있던 파일은 unlink 때 지우고, 깨진 JSON 은 건드리지 않는다', () => {
  const dir = repoAt('onlyharness', 'https://github.com/o/onlyharness.git');
  write('onlyharness/kmjharness.json', { harness: '0.0.1', profile: 'data', level: 2 });
  linkRepo(dir);
  unlinkRepo(dir);
  assert.ok(!fs.existsSync(path.join(dir, LOCAL_SETTINGS)));

  const broken = repoAt('brokenjson', 'https://github.com/o/brokenjson.git');
  write('brokenjson/kmjharness.json', { harness: '0.0.1', profile: 'data', level: 1 });
  write(`brokenjson/${LOCAL_SETTINGS}`, '{ not json');
  const r = linkRepo(broken);
  assert.match(r.local.error, /올바른 JSON 이 아니라/);
  assert.equal(fs.readFileSync(path.join(broken, LOCAL_SETTINGS), 'utf8'), '{ not json');
});

test('진단: L1 이상인데 이 기기의 하네스 위치가 없으면 kmjh link 를 안내한다', () => {
  const dir = repoAt('nolocal', 'https://github.com/o/nolocal.git');
  linkRepo(dir);
  write('nolocal/kmjharness.json', { harness: '0.0.1', profile: 'data', level: 1 });
  const f = diagnose(scanRepo('nolocal')).findings.find((x) => x.id === 'claude-settings');
  assert.equal(f.severity, 'warn');
  assert.match(f.fix, /kmjh link/);
});

test('옛 settings.json 의 ../kmjHarness 는 L1 적용 때 그것만 정리한다', () => {
  assert.equal(legacySettingsCleanup(null), null);
  assert.equal(legacySettingsCleanup({ permissions: { additionalDirectories: ['/x'] } }), null);
  assert.equal(legacySettingsCleanup({ permissions: { additionalDirectories: ['../kmjHarness'] } }), 'remove');
  assert.deepEqual(legacySettingsCleanup({ permissions: { allow: ['a'], additionalDirectories: ['../kmjHarness', '/x'] }, env: {} }),
    { permissions: { allow: ['a'], additionalDirectories: ['/x'] }, env: {} });

  const only = repoAt('legacyonly', 'https://github.com/o/legacyonly.git');
  write('legacyonly/.claude/settings.json', { permissions: { additionalDirectories: ['../kmjHarness'] } });
  linkRepo(only);
  const p1 = planLevel(scanRepo('legacyonly'), 1);
  assert.equal(p1.actions.find((a) => a.rel === '.claude/settings.json').kind, 'delete');
  applyPlan(scanRepo('legacyonly'), p1);
  assert.ok(!fs.existsSync(path.join(only, '.claude', 'settings.json')));

  const mixed = repoAt('legacymixed', 'https://github.com/o/legacymixed.git');
  write('legacymixed/.claude/settings.json', { permissions: { allow: ['Bash(ls)'], additionalDirectories: ['../kmjHarness'] } });
  linkRepo(mixed);
  applyPlan(scanRepo('legacymixed'), planLevel(scanRepo('legacymixed'), 1));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(mixed, '.claude', 'settings.json'), 'utf8')), { permissions: { allow: ['Bash(ls)'] } });
});

test('find: 두 단계 아래까지 git 레포를 찾고, 찾은 레포 안과 node_modules 에는 들어가지 않는다', () => {
  repoAt('scan/a', 'https://github.com/o/scan-a.git');
  repoAt('scan/group/b', 'git@github.com:o/scan-b.git');
  repoAt('scan/group/deeper/c', 'https://github.com/o/scan-c.git');     // 세 단계 — 기본으로는 안 찾음
  repoAt('scan/a/nested', 'https://github.com/o/nested.git');            // 찾은 레포 안 — 안 찾음
  repoAt('scan/node_modules/pkg', 'https://github.com/o/pkg.git');
  repoAt('scan/noremote', null);
  linkRepo(path.join(ws, 'scan', 'a'));
  const found = findRepos(path.join(ws, 'scan'));
  const by = Object.fromEntries(found.map((f) => [f.name, f]));
  assert.deepEqual(Object.keys(by).sort(), ['a', 'b', 'noremote']);
  assert.equal(by.a.linked, true);
  assert.equal(by.b.linked, false);
  assert.equal(by.b.key, 'https://github.com/o/scan-b');
  assert.equal(by.noremote.key, null);
  assert.ok(findRepos(path.join(ws, 'scan'), { depth: 3 }).some((f) => f.name === 'c'));
  assert.equal(readWorkspace().links['https://github.com/o/scan-b'], undefined, 'find 는 연결하지 않는다');
});

test('CLI: link · find · unlink, 연결 없는 레포는 0 이 아닌 값으로 끝난다', () => {
  const dir = repoAt('clirepo', 'https://github.com/o/clirepo.git');
  let p = kmjh('link', dir);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /연결했습니다/);
  assert.match(p.stdout, /github\.com\/o\/clirepo/);
  assert.match(kmjh('list').stdout, /clirepo/);
  assert.match(kmjh('doctor', 'github.com/o/clirepo').stdout, /clirepo/);
  p = kmjh('find', path.join(ws, 'scan'));
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /kmjh link ".*b"/);
  assert.match(p.stdout, /연결 불가/);
  p = kmjh('unlink', 'clirepo');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /연결을 끊었습니다/);
  for (const args of [['plan', 'clirepo'], ['unlink', 'clirepo'], ['link', path.join(ws, 'noremote')], ['find'], ['find', dir, '--depth', '9']]) {
    const q = kmjh(...args);
    assert.notEqual(q.status, 0, args.join(' '));
    assert.ok((q.stderr + q.stdout).trim(), '이유를 알려준다');
  }
});

test('진단: L1 미만이면 하네스 위치 안내는 L1 에서 배포', () => {
  const dir = repoAt('below1', 'https://github.com/o/below1.git');
  linkRepo(dir);
  const f = diagnose(scanRepo('below1')).findings.find((x) => x.id === 'claude-settings');
  assert.equal(f.severity, 'info');
  assert.equal(f.fix, 'L1에서 배포');
});

test('대시보드: 폴더가 사라진 연결은 목록에 missing 으로 나오고, 상세는 이유를 알려 준다', async () => {
  const { startServer } = await import('../server/index.js');
  const { once } = await import('node:events');
  const dir = repoAt('gonefolder', 'https://github.com/o/gonefolder.git');
  linkRepo(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  const server = startServer(0, { quiet: true });
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const list = await (await fetch(`${base}/api/repos`)).json();
    const row = list.repos.find((r) => r.key === 'https://github.com/o/gonefolder');
    assert.equal(row.missing, true);
    const d = await fetch(`${base}/api/repo?name=${encodeURIComponent(row.name)}`);
    assert.equal(d.status, 404);
    assert.match((await d.json()).error, /폴더를 찾을 수 없습니다.*kmjh link/);
  } finally { server.close(); }
});

test('CLI: 경로가 사라진 연결은 목록 끝에 알린다', () => {
  const dir = repoAt('vanish', 'https://github.com/o/vanish.git');
  linkRepo(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  const p = kmjh('list');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /경로를 찾을 수 없는 연결/);
  assert.match(p.stdout, /vanish/);
});
