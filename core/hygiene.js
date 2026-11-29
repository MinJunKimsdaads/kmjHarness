// 레벨과 무관하게 언제나 보는 진단: 지원이 끝난 런타임, 새기 쉬운 비밀값, 커밋된 큰 파일.
// 표준을 "맞추는" 규칙(L4 툴체인 스큐)과 달리, 이것들은 레포가 어느 레벨에 있든 위험하다.
// 그래서 sinceLevel 0 — 미편입(L0) 레포에서도 보인다. 쓰기는 하지 않는다.
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const major = (r) => parseInt(String(r ?? '').replace(/^[^\d]*/, '').split('.')[0], 10);

// 워크플로 파일 목록 (없으면 빈 배열)
function workflows(dir) {
  const wfDir = path.join(dir, '.github', 'workflows');
  try {
    return fs.readdirSync(wfDir)
      .filter((n) => /\.ya?ml$/.test(n))
      .map((n) => ({ name: n, text: fs.readFileSync(path.join(wfDir, n), 'utf8') }));
  } catch { return []; }
}

// git 이 추적하는 파일과 크기. git 레포가 아니면 null.
function trackedFiles(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'ls-files', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    return out.split('\0').filter(Boolean).map((rel) => {
      let size = 0;
      try { size = fs.statSync(path.join(dir, rel)).size; } catch { /* 지워진 파일 */ }
      return { rel, size };
    });
  } catch { return null; }
}

const SECRETISH = /(SECRET|PASSWORD|PASSWD|TOKEN|PRIVATE|API_?KEY|CREDENTIAL)/i;
const MB = 1024 * 1024;

export function hygieneFindings(repo, tc) {
  const f = [];
  const floors = tc.supportFloors || {};
  const deps = { ...(repo.pkg?.dependencies || {}), ...(repo.pkg?.devDependencies || {}) };
  const wfs = workflows(repo.dir);

  // — 지원이 끝난 런타임·프레임워크 (패키지)
  for (const [name, floor] of Object.entries(floors.packages || {})) {
    if (!(name in deps)) continue;
    const m = major(deps[name]);
    if (Number.isFinite(m) && m < floor) {
      f.push({ id: `eol:${name}`, sinceLevel: 0, severity: 'warn',
        title: `${name} ${deps[name]} — 지원이 끝난 버전`,
        detail: `보안 패치를 받는 가장 낮은 메이저는 ${floor} 입니다 (toolchain.json supportFloors, ${floors.asOf ?? '날짜 미기재'} 기준).`,
        fix: `${name} 를 ${floor} 이상으로 상향` });
    }
  }

  // — 지원이 끝난 Node (워크플로 · .nvmrc)
  const nodeFloor = floors.node;
  if (nodeFloor) {
    const old = [];
    for (const wf of wfs) {
      for (const m of wf.text.matchAll(/node-version:\s*['"]?(\d+)(?:[.\d]*)['"]?/g)) {
        if (Number(m[1]) < nodeFloor) old.push(`${wf.name}: ${m[1]}`);
      }
    }
    try {
      const nvmrc = fs.readFileSync(path.join(repo.dir, '.nvmrc'), 'utf8').trim();
      const v = major(nvmrc);
      if (Number.isFinite(v) && v < nodeFloor) old.push(`.nvmrc: ${nvmrc}`);
    } catch { /* .nvmrc 없음 */ }
    if (old.length) {
      f.push({ id: 'eol:node', sinceLevel: 0, severity: 'warn',
        title: `지원이 끝난 Node 버전 — ${old.length}곳`,
        detail: `${old.join(', ')} — 유지보수 중인 가장 낮은 메이저는 ${nodeFloor} 입니다.`,
        fix: `Node ${tc.node} 로 (.nvmrc 를 두고 워크플로는 node-version-file: .nvmrc)` });
    }
  }

  // — 비밀값을 Actions 변수(vars)로 읽음 — 변수는 암호화되지 않고 로그에서 가려지지 않는다
  const leaked = [];
  for (const wf of wfs) {
    for (const m of wf.text.matchAll(/\$\{\{\s*vars\.([A-Za-z0-9_]+)\s*\}\}/g)) {
      if (SECRETISH.test(m[1])) leaked.push(`${wf.name}: vars.${m[1]}`);
    }
  }
  if (leaked.length) {
    f.push({ id: 'secret-in-vars', sinceLevel: 0, severity: 'error',
      title: `비밀값을 Actions 변수로 읽음 — ${leaked.length}곳`,
      detail: `${leaked.join(', ')} — 변수(vars)는 평문이고 로그에서 가려지지 않습니다.`,
      fix: 'Settings → Secrets 에 같은 이름으로 등록하고 ${{ secrets.이름 }} 으로 바꾼 뒤 변수는 삭제' });
  }

  const tracked = trackedFiles(repo.dir);
  if (tracked) {
    // — 커밋된 .env (예시 파일 제외). 값이 비어 있지 않은 비밀 이름이 있으면 error, 아니면 info.
    for (const { rel } of tracked) {
      const base = path.basename(rel);
      if (!/^\.env(\.|$)/.test(base) || /\.(example|sample|template)$/.test(base)) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(repo.dir, rel), 'utf8'); } catch { continue; }
      const risky = text.split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+?)\s*$/))
        .filter((m) => m && SECRETISH.test(m[1]) && m[2] && !m[2].startsWith('#'))
        .map((m) => m[1]);
      f.push(risky.length
        ? { id: `env-tracked:${rel}`, sinceLevel: 0, severity: 'error', title: `커밋된 ${rel} 에 비밀값`,
            detail: `${risky.join(', ')} — git 이력에 남습니다.`, fix: '값을 교체(재발급)하고 파일을 git 에서 빼기 (.gitignore)' }
        : { id: `env-tracked:${rel}`, sinceLevel: 0, severity: 'info', title: `${rel} 가 커밋돼 있음`,
            detail: '비밀처럼 보이는 값은 없습니다. 공개 설정만 담는 파일이면 그대로 두어도 됩니다.', fix: '' });
    }

    // — 커밋된 큰 파일 · 큰 public/ 하위 폴더 (벤더링된 빌드 결과물을 커밋한 흔적)
    const big = tracked.filter((t) => t.size > (floors.bigFileMB ?? 5) * MB)
      .map((t) => `${t.rel} (${(t.size / MB).toFixed(1)}MB)`);
    const byPublicDir = {};
    for (const t of tracked) {
      const m = t.rel.match(/^((?:[^/]+\/)?public\/[^/]+)\//);
      if (m) byPublicDir[m[1]] = (byPublicDir[m[1]] ?? 0) + t.size;
    }
    const bigDirs = Object.entries(byPublicDir).filter(([, s]) => s > (floors.bigDirMB ?? 10) * MB)
      .map(([d, s]) => `${d}/ (${(s / MB).toFixed(0)}MB)`);
    if (big.length || bigDirs.length) {
      f.push({ id: 'big-tracked', sinceLevel: 0, severity: 'warn',
        title: `커밋된 큰 파일·폴더 — ${big.length + bigDirs.length}개`,
        detail: `${[...bigDirs, ...big].slice(0, 6).join(', ')} — 빌드 도구가 만드는 결과물이면 커밋하지 않고, 이미지·영상이면 압축(WebP·AVIF·MP4)을 검토합니다.`,
        fix: '결과물: .gitignore 에 추가하고 git rm -r --cached <경로> · 미디어: 압축 후 교체' });
    }
  }

  return f;
}
