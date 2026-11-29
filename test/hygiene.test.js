import { write, fakeRepo, git } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { hygieneFindings } from '../core/hygiene.js';

const tc = {
  node: '24',
  supportFloors: { node: 22, packages: { electron: 43, next: 15 }, bigFileMB: 1, bigDirMB: 2 },
};
const ids = (f) => f.map((x) => x.id).sort();

test('지원이 끝난 electron · next 메이저는 경고, 지원 중이면 조용', () => {
  const old = fakeRepo('hy-old', { pkg: { devDependencies: { electron: '^40.2.1' }, dependencies: { next: '^14.2.3' } } });
  const f = hygieneFindings(old, tc);
  assert.deepEqual(ids(f), ['eol:electron', 'eol:next']);
  assert.ok(f.every((x) => x.sinceLevel === 0 && x.severity === 'warn'));

  const fresh = fakeRepo('hy-new', { pkg: { devDependencies: { electron: '^45.0.0' }, dependencies: { next: '^16.0.0' } } });
  assert.deepEqual(hygieneFindings(fresh, tc), []);
});

test('워크플로 · .nvmrc 의 오래된 Node 를 찾는다 (따옴표·소수점 무관)', () => {
  const r = fakeRepo('hy-node', { pkg: {} });
  write('hy-node/.github/workflows/a.yml', 'steps:\n  - uses: actions/setup-node@v4\n    with:\n      node-version: "18"\n');
  write('hy-node/.github/workflows/b.yml', "      node-version: '20.19.0'\n      node-version: 24\n");
  write('hy-node/.nvmrc', 'v20\n');
  const f = hygieneFindings(r, tc).find((x) => x.id === 'eol:node');
  assert.ok(f);
  assert.match(f.detail, /a\.yml: 18/);
  assert.match(f.detail, /b\.yml: 20/);
  assert.match(f.detail, /\.nvmrc: v20/);
  assert.doesNotMatch(f.detail, /24/);
});

test('비밀처럼 보이는 이름을 vars 로 읽으면 error, 평범한 변수는 괜찮다', () => {
  const r = fakeRepo('hy-vars', { pkg: {} });
  write('hy-vars/.github/workflows/s.yml',
    'env:\n  ID: ${{ vars.OPENSKY_CLIENT_ID }}\n  S: ${{ vars.OPENSKY_CLIENT_SECRET }}\n  T: ${{ secrets.GITHUB_TOKEN }}\n');
  const f = hygieneFindings(r, tc).filter((x) => x.id === 'secret-in-vars');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'error');
  assert.match(f[0].detail, /vars\.OPENSKY_CLIENT_SECRET/);
  assert.doesNotMatch(f[0].detail, /CLIENT_ID/);
});

test('커밋된 .env: 비밀 값이 있으면 error, 공개 설정뿐이면 info, 예시 파일은 무시', () => {
  write('hy-env/.env.production', '# 공개 설정\nVITE_ASSET_BASE=https://example.com/\n');
  write('hy-env/.env.staging', 'API_KEY=abc123\nVITE_BASE=/\n');
  write('hy-env/.env.example', 'API_KEY=\n');
  git('hy-env', 'init', '-q'); git('hy-env', 'add', '-A'); git('hy-env', 'commit', '-qm', 'x');
  const r = fakeRepo('hy-env', { pkg: {} });
  const f = Object.fromEntries(hygieneFindings(r, tc).map((x) => [x.id, x]));
  assert.equal(f['env-tracked:.env.production'].severity, 'info');
  assert.equal(f['env-tracked:.env.staging'].severity, 'error');
  assert.match(f['env-tracked:.env.staging'].detail, /API_KEY/);
  assert.ok(!f['env-tracked:.env.example']);
});

test('커밋된 큰 파일과 public/ 아래 큰 폴더를 알린다', () => {
  write('hy-big/public/cesium/a.js', 'x'.repeat(1.5 * 1024 * 1024));
  write('hy-big/public/cesium/b.js', 'x'.repeat(0.8 * 1024 * 1024));
  write('hy-big/src/small.ts', 'export {}\n');
  git('hy-big', 'init', '-q'); git('hy-big', 'add', '-A'); git('hy-big', 'commit', '-qm', 'x');
  const r = fakeRepo('hy-big', { pkg: {} });
  const f = hygieneFindings(r, tc).find((x) => x.id === 'big-tracked');
  assert.ok(f);
  assert.match(f.detail, /public\/cesium\//);
  assert.match(f.detail, /public\/cesium\/a\.js/);
});

test('git 레포가 아니면 파일 검사는 건너뛴다', () => {
  const r = fakeRepo('hy-nogit', { pkg: {} });
  assert.deepEqual(hygieneFindings(r, tc), []);
});
