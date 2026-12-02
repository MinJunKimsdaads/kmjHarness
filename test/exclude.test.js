import { ws, write, fakeRepo, resetWorkspace, keyOf } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readWorkspace, setExcluded, excludedNames } from '../core/registry.js';
import { planLevel } from '../core/plan.js';
import { applyPlan } from '../core/apply.js';
import { TOP_LEVEL } from '../core/levels.js';
import { scanWorkspace, quickScanWorkspace } from '../core/scan.js';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const kmjh = (...args) => execFileSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });

write('keep/kmjharness.json', { harness: '0.0.1', profile: 'data', level: 0 });
write('datafolder/readme.txt', 'x');

test('레지스트리는 KMJH_REGISTRY 로 옮겨진다 (테스트가 진짜 workspace.json 을 건드리지 않음)', () => {
  resetWorkspace({ repos: {} });
  assert.ok(fs.existsSync(path.join(ws, 'workspace.json')));
});

test('setExcluded 는 중복 없이 넣고 빼며, 다른 키를 보존한다', () => {
  resetWorkspace({ harnessVersion: '9.9.9', repos: { a: { level: 1 } } });
  setExcluded('datafolder', true);
  setExcluded('datafolder', true);
  assert.deepEqual(excludedNames(), ['datafolder']);
  assert.equal(readWorkspace().repos.a.level, 1);
  setExcluded('datafolder', false);
  assert.deepEqual(excludedNames(), []);
});

test('scan 결과에 excluded 표시가 붙는다 (목록에서 숨기는 건 호출하는 쪽)', () => {
  resetWorkspace({ repos: {} });
  setExcluded('datafolder', true);
  const full = Object.fromEntries(scanWorkspace().map((r) => [r.name, r.excluded]));
  const quick = Object.fromEntries(quickScanWorkspace().map((r) => [r.name, r.excluded]));
  assert.equal(full.datafolder, true); assert.equal(full.keep, false);
  assert.deepEqual(quick, full);
});

test('kmjh scan 은 exclude 를 보존한다', () => {
  resetWorkspace({ repos: { ghost: { level: 0 } } });
  setExcluded('datafolder', true);
  kmjh('scan');
  const w = readWorkspace();
  assert.deepEqual(excludedNames(w), ['datafolder']);
  assert.ok(w.repos[keyOf('keep')]);  // 정상 동작도 그대로 (키는 레포 주소)
  assert.ok(!w.repos.ghost);          // 연결이 없는 기록은 지운다
});

test('applyPlan 은 exclude 를 보존한다', () => {
  resetWorkspace({ repos: {} });
  setExcluded('datafolder', true);
  const repo = fakeRepo('applied', { detectedProfile: 'data' });
  applyPlan(repo, planLevel(repo, 0));
  const w = readWorkspace();
  assert.deepEqual(excludedNames(w), ['datafolder']);
  assert.equal(w.repos[keyOf('applied')].level, 0);
});

test('kmjh exclude / include, list · doctor 는 제외한 폴더를 숨기고 개수만 알린다', () => {
  resetWorkspace({ repos: {} });
  kmjh('exclude', 'datafolder');
  assert.deepEqual(excludedNames(), ['datafolder']);
  const list = kmjh('list');
  assert.ok(!/^datafolder\s/m.test(list));
  assert.match(list, /제외한 폴더 1개/);
  assert.match(list, /지금 할 일/);
  const doctor = kmjh('doctor');
  assert.ok(!doctor.includes('datafolder'));
  assert.match(doctor, /제외한 폴더 1개/);
  assert.match(kmjh('doctor', 'datafolder'), /datafolder/);    // 이름을 주면 보여준다
  kmjh('include', 'datafolder');
  assert.deepEqual(excludedNames(), []);
  assert.match(kmjh('list'), /datafolder/);
  assert.throws(() => execFileSync(process.execPath, [cli, 'exclude', '없는폴더'], { env: process.env, stdio: 'pipe' }));
});

const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });

test('include 는 제외 목록에 없는 이름이면 workspace.json 을 다시 쓰지 않는다', () => {
  resetWorkspace({ repos: {} });
  const file = path.join(ws, 'workspace.json');
  const before = fs.readFileSync(file, 'utf8');
  fs.utimesSync(file, new Date(0), new Date(0));
  kmjh('include', 'keep');
  setExcluded('keep', false);
  assert.equal(fs.statSync(file).mtimeMs, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('CLI: 잘못된 명령 · 없는 레포 · 준비 중인 레벨은 0 이 아닌 값으로 끝난다', () => {
  for (const args of [['nope'], ['doctor', '없는레포'], ['plan', 'keep', '--to', String(TOP_LEVEL + 1)], ['plan', 'keep', '--to', 'x'],
    ['promote', 'keep', '--to', '-1', '--apply'], ['plan', '없는레포']]) {
    const p = run(...args);
    assert.notEqual(p.status, 0, args.join(' '));
    assert.ok((p.stderr + p.stdout).trim().length > 0, '이유를 알려준다');
  }
  assert.equal(run('help').status, 0);
  assert.equal(run('--help').status, 0);
});

test('CLI: 터미널이 아니면 색 코드를 넣지 않는다', () => {
  for (const args of [['list'], ['doctor'], ['plan', 'keep', '--to', '0']]) {
    assert.ok(!run(...args).stdout.includes('\x1b['), args.join(' '));
  }
});

test('CLI: 이미 최고 레벨인 레포를 --to 없이 plan 하면 안내만 하고 0 으로 끝난다', () => {
  write('top/kmjharness.json', { harness: '0.0.1', profile: 'data', level: TOP_LEVEL });
  const p = run('plan', 'top');
  assert.equal(p.status, 0);
  assert.match(p.stdout, new RegExp(`이미 구현된 최고 레벨\\(L${TOP_LEVEL}\\)입니다`));
  assert.equal(run('promote', 'top', '--apply').status, 0);
  assert.ok(!fs.existsSync(path.join(ws, 'top', 'AGENTS.md')), '아무것도 쓰지 않는다');
  assert.notEqual(run('plan', 'top', '--to', String(TOP_LEVEL + 1)).status, 0);   // 없는/준비 중인 레벨은 거부
});
