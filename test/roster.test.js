// 편입 명단(registry.json) · 한쪽만 된 핸드셰이크 · 이 기기에 없는 프로젝트 · 하네스 자신의 상태
import { ws, write, git, readRosterFile, resetWorkspace } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { linkRepo, unlinkRepo } from '../core/link.js';
import { readWorkspace, readRoster, enroll, handshake, notHere, harnessVersion } from '../core/registry.js';
import { scanRepo, quickScanWorkspace } from '../core/scan.js';
import { planLevel } from '../core/plan.js';
import { applyPlan, applyBlocker } from '../core/apply.js';
import { nowTask } from '../core/steps.js';
import { diagnose } from '../core/doctor.js';
import { harnessNotices, harnessState } from '../core/harness.js';
import { startServer } from '../server/index.js';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const kmjh = (...args) => spawnSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });

function repoAt(rel, remote) {
  write(`${rel}/a.txt`, 'x\n');
  git(rel, 'init', '-q'); git(rel, 'add', '-A'); git(rel, 'commit', '-qm', 'init');
  git(rel, 'remote', 'add', 'origin', remote);
  return path.join(ws, rel);
}

test('handshake: 다섯 가지 판정', () => {
  const roster = { repos: { k: { since: 'x' } } };
  const cfg = { harness: harnessVersion() };
  assert.equal(handshake('k', cfg, roster).state, 'linked');
  assert.equal(handshake('k', { harness: '0.0.1' }, roster).state, 'stale');
  assert.equal(handshake('k', null, roster).state, 'orphan-ws');
  assert.equal(handshake('other', cfg, roster).state, 'orphan-repo');
  assert.equal(handshake('other', null, roster).state, 'unmanaged');
  assert.equal(handshake(undefined, null, roster).state, 'unmanaged');
});

test('편입하면 명단에 레포 주소와 날짜가 들어가고, 다시 적용해도 파일을 다시 쓰지 않는다', () => {
  resetWorkspace({ roster: {} });
  const dir = repoAt('enrollme', 'https://github.com/o/enrollme.git');
  linkRepo(dir);
  const res = applyPlan(scanRepo('enrollme'), planLevel(scanRepo('enrollme'), 0));
  assert.equal(res.enrolled, true);
  const file = JSON.parse(fs.readFileSync(process.env.KMJH_ROSTER, 'utf8'));
  assert.match(file.$comment, /커밋·push/);
  assert.match(file.repos['https://github.com/o/enrollme'].since, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(scanRepo('enrollme').handshake.state, 'linked');
  const before = fs.statSync(process.env.KMJH_ROSTER).mtimeMs;
  const again = applyPlan(scanRepo('enrollme'), planLevel(scanRepo('enrollme'), 1));
  assert.equal(again.enrolled, false);
  assert.equal(fs.statSync(process.env.KMJH_ROSTER).mtimeMs, before);
  // 명단에는 레벨·프로파일을 적지 않는다 (kmjharness.json 이 단일 출처)
  assert.deepEqual(Object.keys(readRosterFile()['https://github.com/o/enrollme']), ['since']);
});

test('한쪽만 등록되면 적용을 막고, 무엇을 pull 할지 알려 준다', () => {
  // 명단에 없음 (kmjHarness 를 pull 안 함)
  const a = repoAt('repoonly', 'https://github.com/o/repoonly.git');
  write('repoonly/kmjharness.json', { harness: harnessVersion(), profile: 'data', level: 1 });
  linkRepo(a);
  const ra = scanRepo('repoonly');
  assert.equal(ra.handshake.state, 'orphan-repo');
  assert.match(applyBlocker(ra), /kmjHarness 를 git pull/);
  assert.throws(() => applyPlan(ra, planLevel(ra, 1)), /kmjHarness 를 git pull/);
  assert.equal(nowTask(ra).kind, 'block');
  assert.match(nowTask(ra).text, /kmjHarness 를 pull/);
  assert.equal(diagnose(ra).findings.find((f) => f.id === 'handshake').severity, 'warn');
  // kmjh scan 으로 명단에 넣으면 풀린다
  const p = kmjh('scan');
  assert.match(p.stdout, /명단에 추가: repoonly/);
  assert.equal(scanRepo('repoonly').handshake.state, 'linked');
  assert.equal(applyBlocker(scanRepo('repoonly')), null);

  // 프로젝트 쪽 선언 없음 (프로젝트를 pull 안 함)
  const b = repoAt('wsonly', 'https://github.com/o/wsonly.git');
  linkRepo(b);
  enroll('https://github.com/o/wsonly');
  const rb = scanRepo('wsonly');
  assert.equal(rb.handshake.state, 'orphan-ws');
  assert.match(applyBlocker(rb), /프로젝트를 git pull/);
  assert.match(nowTask(rb).text, /프로젝트를 pull/);
});

test('명단에만 있는 레포는 이 기기에 없음으로 보이고, unlink 해도 명단은 그대로', () => {
  enroll('https://github.com/o/elsewhere');
  const away = notHere().find((n) => n.key === 'https://github.com/o/elsewhere');
  assert.equal(away.name, 'elsewhere');
  const row = quickScanWorkspace().find((r) => r.key === 'https://github.com/o/elsewhere');
  assert.equal(row.notHere, true);
  assert.equal(row.handshake.state, 'not-here');
  const p = kmjh('list');
  assert.match(p.stdout, /이 기기에 없는 편입 프로젝트/);
  assert.match(p.stdout, /git clone https:\/\/github\.com\/o\/elsewhere\.git/);

  const dir = repoAt('leaving', 'https://github.com/o/leaving.git');
  linkRepo(dir);
  enroll('https://github.com/o/leaving');
  unlinkRepo('leaving');
  assert.ok(readRoster().repos['https://github.com/o/leaving'], '다른 기기와 공유하는 명단은 지우지 않는다');
  assert.ok(notHere().some((n) => n.key === 'https://github.com/o/leaving'));
});

test('이 기기에 없는 레포의 이름이 연결된 레포와 겹치면 ~2 를 붙인다', () => {
  linkRepo(repoAt('dupname/tool', 'https://github.com/a/tool.git'));
  enroll('https://github.com/b/tool');
  const names = quickScanWorkspace().filter((r) => r.key.endsWith('/tool')).map((r) => r.name).sort();
  assert.deepEqual(names, ['tool', 'tool~2']);
});

test('0.3.0 초기 형식(workspace.json 의 repos)은 읽을 때 명단으로 옮긴다', () => {
  const w = readWorkspace();
  fs.writeFileSync(process.env.KMJH_REGISTRY, JSON.stringify({ ...w, repos: { 'https://github.com/o/early': { level: 2 } } }));
  const after = readWorkspace();
  assert.equal(after.repos, undefined);
  assert.equal(JSON.parse(fs.readFileSync(process.env.KMJH_REGISTRY, 'utf8')).repos, undefined);
  assert.ok(readRoster().repos['https://github.com/o/early']);
});

test('하네스 알림: 커밋 안 한 명단 · 뒤처짐 · push 안 함', () => {
  const base = { root: '/h', dirty: [], ahead: 0, behind: 0 };
  assert.deepEqual(harnessNotices(base), []);
  const n = harnessNotices({ ...base, dirty: ['registry.json'], behind: 2, ahead: 1 });
  assert.deepEqual(n.map((x) => x.kind), ['commit', 'pull']);
  assert.match(n[0].command, /add registry\.json/);
  assert.match(n[1].command, /pull$/);
  assert.deepEqual(harnessNotices({ ...base, ahead: 3 }).map((x) => x.kind), ['push']);
  // 실제 하네스 레포에서도 돌아간다 (테스트용 명단은 밖에 있으므로 registry.json 은 보지 않는다)
  const h = harnessState();
  assert.equal(typeof h.version, 'string');
  assert.ok(!h.dirty.includes('registry.json'));
});

test('대시보드: /api/harness 는 따로, 이 기기에 없는 레포의 상세는 클론 안내', async () => {
  const server = startServer(0, { quiet: true });
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const h = await (await fetch(`${base}/api/harness`)).json();
    assert.equal(h.version, harnessVersion());
    assert.ok(Array.isArray(h.notices));
    const list = await (await fetch(`${base}/api/repos`)).json();
    assert.equal(list.harness, undefined, '목록은 git 을 부르지 않는다');
    const away = list.repos.find((r) => r.key === 'https://github.com/o/elsewhere');
    const d = await fetch(`${base}/api/repo?name=${encodeURIComponent(away.name)}`);
    assert.equal(d.status, 404);
    assert.match((await d.json()).error, /이 기기에 없습니다 — git clone https:\/\/github\.com\/o\/elsewhere\.git/);
  } finally { server.close(); }
});
