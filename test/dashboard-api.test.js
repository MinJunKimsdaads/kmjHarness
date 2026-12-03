// 대시보드의 프로젝트 연결 API (찾기 · 연결 · 끊기) 와 목록의 스킬 칸
import { ws, write, git } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { once } from 'node:events';
import { startServer } from '../server/index.js';
import { harnessVersion, enroll } from '../core/registry.js';

function repoAt(rel, remote) {
  write(`${rel}/a.txt`, 'x\n');
  git(rel, 'init', '-q'); git(rel, 'add', '-A'); git(rel, 'commit', '-qm', 'init');
  if (remote) git(rel, 'remote', 'add', 'origin', remote);
  return path.join(ws, rel);
}

test('찾기 → 연결 → 목록 → 끊기', async () => {
  const a = repoAt('.scan/proj-a', 'https://github.com/o/proj-a.git');
  repoAt('.scan/group/proj-b', 'https://github.com/o/proj-b.git');
  write('.scan/proj-a/kmjharness.json', { harness: harnessVersion(), profile: 'static', level: 1, skills: ['ghost-skill'] });
  enroll('https://github.com/o/proj-a');
  const server = startServer(0, { quiet: true });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const meta = await (await fetch(`${base}/api/meta`)).json();
    assert.equal(meta.findRoot, ws);
    let r = await post('/api/find', { root: path.join(ws, '.scan') });
    assert.deepEqual((await r.json()).found.map((f) => f.name).sort(), ['proj-a', 'proj-b']);
    assert.equal((await post('/api/find', { root: '' })).status, 400);
    assert.equal((await post('/api/find', { root: ws, depth: 9 })).status, 400);

    r = await post('/api/link', { path: a });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).key, 'https://github.com/o/proj-a');
    const bad = await post('/api/link', { path: path.join(ws, '없는폴더') });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /폴더가 아닙니다/);

    const list = await (await fetch(`${base}/api/repos`)).json();
    const row = list.repos.find((x) => x.key === 'https://github.com/o/proj-a');
    assert.deepEqual(row.skills, [{ name: 'ghost-skill', installed: false, upToDate: false, known: false }], '목록의 스킬 칸 (git 없이)');
    assert.equal(row.dir, a);

    assert.equal((await post('/api/unlink', { name: row.name })).status, 200);
    assert.equal((await post('/api/unlink', { name: row.name })).status, 404);
    const after = await (await fetch(`${base}/api/repos`)).json();
    assert.equal(after.repos.find((x) => x.key === 'https://github.com/o/proj-a').notHere, true, '명단에 있으므로 이 기기에 없음으로');
    // 다른 출처의 요청은 막힌다
    const cross = await fetch(`${base}/api/link`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: JSON.stringify({ path: a }) });
    assert.equal(cross.status, 403);
  } finally { server.close(); }
});
