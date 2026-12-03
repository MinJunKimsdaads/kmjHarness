// 옛 workspace.json (폴더 이름 기준, 하네스의 부모 폴더를 전부 훑던 방식) → 새 형식(레포 주소 기준 연결) 한 번 변환
import { ws, write, git } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const REG = process.env.KMJH_REGISTRY;

function repo(name, remote) {
  write(`${name}/a.txt`, 'x\n');
  git(name, 'init', '-q'); git(name, 'add', '-A'); git(name, 'commit', '-qm', 'init');
  if (remote) git(name, 'remote', 'add', 'origin', remote);
}
// 옛 방식의 워크스페이스: 하네스 옆에 레포들이 나란히 (테스트에서는 KMJH_WORKSPACE 가 그 폴더)
repo('oldA', 'https://github.com/O/OldA.git');
repo('oldB', 'git@github.com:o/oldb.git');
repo('dup1', 'https://github.com/o/dup.git');
repo('dup2', 'https://github.com/o/dup.git');
repo('localremote', '../elsewhere.git');
write('plain/readme.txt', 'x');

const LEGACY = {
  harnessVersion: '0.2.0',
  repos: { oldA: { profile: 'data', level: 1, lastSync: 't' }, ghost: { level: 0 } },
  exclude: ['oldB'],
};
const writeLegacy = () => fs.writeFileSync(REG, JSON.stringify(LEGACY, null, 2));

test('형식 1 을 처음 읽으면 레포 주소 기준 연결로 옮기고 원본은 .bak 으로 남긴다', async () => {
  writeLegacy();
  const original = fs.readFileSync(REG, 'utf8');
  const reg = await import('../core/registry.js');
  const w = reg.readWorkspace();
  assert.equal(w.version, 2);
  assert.deepEqual(Object.keys(w.links).sort(), ['https://github.com/o/dup', 'https://github.com/o/olda', 'https://github.com/o/oldb']);
  assert.equal(w.links['https://github.com/o/olda'].path, path.join(ws, 'oldA'));
  assert.equal(w.links['https://github.com/o/oldb'].excluded, true, '제외 표시도 옮긴다');
  assert.equal(w.links['https://github.com/o/dup'].path, path.join(ws, 'dup1'), '같은 레포를 두 번 클론했으면 먼저 것만');
  assert.equal(w.repos, undefined, 'workspace.json 에는 연결만 남는다');
  const roster = JSON.parse(fs.readFileSync(process.env.KMJH_ROSTER, 'utf8')).repos;
  assert.deepEqual(Object.keys(roster), ['https://github.com/o/olda'], '편입돼 있던 레포는 명단으로, 폴더가 없는 기록(ghost)은 버린다');
  assert.deepEqual(reg.lastMigration.enrolled, ['oldA']);
  // 원본 보존
  assert.equal(fs.readFileSync(`${REG}.bak`, 'utf8'), original);
  // 무엇을 옮겼는지
  assert.deepEqual(reg.lastMigration.moved.sort(), ['dup1', 'oldA', 'oldB']);
  assert.deepEqual(reg.lastMigration.skipped.sort(), ['dup2', 'localremote', 'plain']);
  // 이름은 폴더 이름 그대로
  assert.deepEqual(reg.listLinks().map((l) => l.name), ['dup1', 'oldA', 'oldB']);
  assert.deepEqual(reg.excludedNames(), ['oldB']);
  // 다시 읽어도 변환하지 않는다
  const again = fs.readFileSync(REG, 'utf8');
  reg.readWorkspace();
  assert.equal(fs.readFileSync(REG, 'utf8'), again);
});

test('.bak 이 이미 있으면 덮지 않고 시각을 붙인 새 파일로 남긴다', () => {
  fs.writeFileSync(`${REG}.bak`, 'older backup');
  writeLegacy();
  const p = spawnSync(process.execPath, [cli, 'list'], { env: process.env, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /새 형식으로 바꿨습니다/);
  assert.match(p.stdout, /옮긴 연결 3개/);
  assert.match(p.stdout, /옮기지 못한 폴더: .*plain/);
  assert.equal(fs.readFileSync(`${REG}.bak`, 'utf8'), 'older backup');
  const stamped = fs.readdirSync(path.dirname(REG)).filter((f) => /^workspace\.json\..+\.bak$/.test(f) && f !== 'workspace.json.bak');
  assert.equal(stamped.length, 1);
  // 두 번째 실행에는 안내가 없다
  const q = spawnSync(process.execPath, [cli, 'list'], { env: process.env, encoding: 'utf8' });
  assert.ok(!/새 형식으로 바꿨습니다/.test(q.stdout));
});
