// '포맷을 돌리면 무엇이 바뀌는가'를 먼저 보여준다.
//
// 왜 필요한가:
// 표준 .prettierignore 는 빌드 산출물(dist · build · coverage …)은 안다. 하지만
// 레포에 커밋된 서드파티 코드는 모른다 — 그 경로는 레포마다 다르기 때문이다
// (flight-plan-3D 의 public/cesium, 380개 커밋됨). 그대로 format 을 돌리면
// minify 된 번들을 전부 펼쳐 놓고, 자기 소스는 한 줄도 안 바뀐 채 89개 파일
// diff 가 남는다. 그리고 그 라이브러리를 다시 복사해 넣으면 또 깨진다.
//
// 하네스는 무엇이 서드파티인지 판단하지 않는다 — 알 수 없다.
// 대신 무엇이 바뀔지 경로별로 보여주고, .prettierignore 에 무엇을 더할지는 사람이 정한다.
// (원칙 ④ 위험한 것은 자동으로 하지 않는다 — 대신 무엇을 해야 하는지 알려준다)

// 레포의 prettier 를 그 레포의 패키지 매니저로 부른다.
// --list-different 는 바꾸지 않고 '바뀔 파일'만 출력한다 (쓰기 없음).
// npx 에 --no-install 을 붙이는 이유: 설치되지 않은 레포에서 조용히 내려받지 않게.
export function previewCommand(pm) {
  const a = ['prettier', '--list-different', '.'];
  if (pm === 'pnpm') return ['pnpm', ['exec', ...a]];
  if (pm === 'yarn') return ['yarn', ['exec', ...a]];
  return ['npx', ['--no-install', ...a]];
}

const MINIFIED = /\.min\.[a-z0-9]+$/i;

// prettier 출력에서 경로만 골라낸다. '[warn] …' 같은 자기 메시지는 버린다.
const paths = (lines) => lines
  .map((l) => String(l).trim().replaceAll('\\', '/'))
  // prettier 의 메시지('[warn] …')와 실행기가 붙인 머리글('$ …', '(C:/repo)')을 버린다.
  // 절대 경로도 버린다 — --list-different 는 항상 상대 경로를 낸다.
  .filter((l) => l && !/^[[$>(✓✗#]/.test(l) && !/^[A-Za-z]:\//.test(l) && !l.startsWith('/'));

// 경로를 '앞 두 칸'으로 묶는다. public/cesium/Widgets/... → public/cesium
// 루트 파일(vite.config.ts)은 따로 묶어 눈에 띄게 한다.
const bucket = (p) => {
  const seg = p.split('/');
  if (seg.length === 1) return '(루트)';
  return seg.slice(0, Math.min(2, seg.length - 1)).join('/');
};

export function summarize(lines) {
  const files = paths(lines);
  const counts = new Map();
  for (const f of files) counts.set(bucket(f), (counts.get(bucket(f)) ?? 0) + 1);
  return {
    total: files.length,
    minified: files.filter((f) => MINIFIED.test(f)),
    groups: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([path, count]) => ({ path, count })),
  };
}

export function renderSummary(s) {
  if (s.total === 0) return ['', '포맷으로 바뀌는 파일이 없습니다. 이미 전부 표준 포맷입니다.'];
  const out = ['', `포맷하면 바뀌는 파일: ${s.total}개`, ''];
  for (const g of s.groups.slice(0, 12)) out.push(`  ${g.path.padEnd(40)} ${String(g.count).padStart(5)}`);
  if (s.groups.length > 12) out.push(`  ${`… 그 외 ${s.groups.length - 12}개 경로`.padEnd(40)}`);
  if (s.minified.length) {
    out.push('', `  minify 된 파일 ${s.minified.length}개 — 포맷하면 통째로 펼쳐집니다:`);
    for (const f of s.minified.slice(0, 5)) out.push(`    ${f}`);
  }
  out.push('', '  자기 소스가 아닌 경로가 보이면 .prettierignore 에 추가하고 다시 보세요.',
    '  레포에 커밋해 둔 서드파티(vendoring)는 하네스가 알 수 없습니다 — 사람이 정해야 합니다.');
  return out;
}
