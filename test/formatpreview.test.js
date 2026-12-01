// 포맷 미리보기 — '무엇이 바뀌는지 먼저 보여준다'.
// 서드파티가 포맷 대상에 섞여 들어오는 것을 사람이 알아볼 수 있어야 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { previewCommand, summarize, renderSummary } from '../core/formatpreview.js';
import { startRun } from '../core/run.js';
import { fakeRepo } from './helpers.js';

test('미리보기 명령은 레포의 prettier 를 쓰고, 조용히 내려받지 않는다', () => {
  assert.deepEqual(previewCommand('pnpm'), ['pnpm', ['exec', 'prettier', '--list-different', '.']]);
  assert.deepEqual(previewCommand('yarn'), ['yarn', ['exec', 'prettier', '--list-different', '.']]);
  for (const pm of ['npm', 'none', undefined]) {
    const [cmd, args] = previewCommand(pm);
    assert.equal(cmd, 'npx');
    assert.ok(args.includes('--no-install'), 'npx 가 조용히 prettier 를 내려받으면 안 된다');
  }
  for (const pm of ['pnpm', 'yarn', 'npm']) {
    assert.ok(previewCommand(pm)[1].includes('--list-different'), '쓰기 없는 플래그여야 한다');
    assert.ok(!previewCommand(pm)[1].includes('--write'), '미리보기가 파일을 쓰면 안 된다');
  }
});

test('경로를 앞 두 칸으로 묶어 많은 쪽부터 보여준다', () => {
  // flight-plan-3D 에서 실제로 나온 모양
  const s = summarize([
    'public/cesium/Cesium.js',
    'public/cesium/Widgets/BaseLayerPicker/BaseLayerPicker.css',
    'public/cesium/ThirdParty/Workers/pako_inflate.min.js',
    'src/App.tsx',
    'vite.config.ts',
  ]);
  assert.equal(s.total, 5);
  assert.deepEqual(s.groups[0], { path: 'public/cesium', count: 3 }, '많은 쪽이 먼저');
  assert.ok(s.groups.some((g) => g.path === '(루트)' && g.count === 1), '루트 파일은 따로 묶는다');
  assert.deepEqual(s.minified, ['public/cesium/ThirdParty/Workers/pako_inflate.min.js']);

  const out = renderSummary(s).join('\n');
  assert.match(out, /5개/);
  assert.match(out, /public\/cesium/);
  assert.match(out, /minify/, 'minify 된 파일은 따로 경고한다');
  assert.match(out, /\.prettierignore/, '무엇을 해야 하는지 알려 준다');
});

test('prettier 자기 메시지와 Windows 경로를 걸러낸다', () => {
  const s = summarize([
    '[warn] Ignored unknown option.',
    'src\\components\\Map.tsx',
    '',
    '$ npx prettier --list-different .',
    '  (C:\\repo)',
  ]);
  assert.equal(s.total, 1);
  assert.deepEqual(s.groups, [{ path: 'src/components', count: 1 }], '역슬래시도 묶인다');
});

test('바뀔 것이 없으면 그렇다고 말한다', () => {
  const s = summarize([]);
  assert.equal(s.total, 0);
  assert.match(renderSummary(s).join('\n'), /바뀌는 파일이 없습니다/);
});

test('prettier 가 선언돼 있지 않으면 띄우지 않고 무엇을 해야 하는지 말한다', () => {
  // npx 는 'prettier 없음'도 exit 1 로 끝낸다 — 종료 코드만 보면 '바뀔 파일 있음'과 구별되지 않는다.
  // 그래서 띄우기 전에 막는다.
  const repo = { ...fakeRepo('fp-none', { pkg: { name: 'fp-none', devDependencies: {} } }), packageManager: 'npm' };
  const job = startRun(repo, 'format:preview');
  assert.equal(job.status, 'error');
  assert.equal(job.child, undefined, '프로세스를 띄우지 않았다');
  assert.match(job.lines.join('\n'), /prettier 가 package\.json 에 없습니다/);
  assert.match(job.lines.join('\n'), /L2 를 재적용/, '무엇을 해야 하는지 알려 준다');
});
