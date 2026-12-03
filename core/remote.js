// 레포 주소 맞추기. 프로젝트는 폴더 이름이 아니라 git 원격 주소로 알아본다.
//
// 같은 레포도 주소가 여러 모양으로 적힌다.
//   https://github.com/Owner/Repo.git    git@github.com:Owner/Repo.git
//   ssh://git@github.com/Owner/Repo      http://github.com/owner/repo/
// 비교하기 전에 하나로 맞춘다: https 꼴 · 끝의 .git 과 / 제거 · 소문자 · 사용자 정보(토큰) 제거.
// 결과 예: https://github.com/owner/repo
//
// 네트워크 주소가 아닌 원격(로컬 경로 · file://)은 기기마다 뜻이 달라 키로 쓸 수 없으므로 null.
import { execFileSync } from 'node:child_process';

export function normalizeRemote(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  // URL 파서는 '..' 를 조용히 풀어 다른 레포를 가리키게 만든다 — 파싱 전에 거부한다
  if (/(^|[\/:])\.\.?([\/]|$)/.test(s.replace(/^[a-z]+:\/\//i, ''))) return null;
  let host, rest;

  // scp 꼴: [user@]host:owner/repo  (윈도우 드라이브 'C:\…' 와 구분하려고 host 는 두 글자 이상)
  const scp = /^(?:[^@/\s]+@)?([A-Za-z0-9.-]{2,}):(?!\/\/)(.+)$/.exec(s);
  if (scp && !/^[A-Za-z]:[\\/]/.test(s)) {
    [, host, rest] = scp;
  } else {
    let u;
    try { u = new URL(s); } catch { return null; }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(u.protocol)) return null;
    host = u.hostname;           // 포트 · 사용자 정보(토큰 포함)는 버린다
    rest = u.pathname;
  }

  const p = decodeURIComponent(rest).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  // 최소 owner/repo 두 칸. 한 칸짜리 주소는 같은 레포인지 판단하기에 너무 넓다.
  const segs = p.split('/');
  if (!host || segs.length < 2 || segs.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return `https://${host.toLowerCase()}/${p.toLowerCase()}`;
}

// 사람이 읽기 좋은 짧은 꼴: github.com/owner/repo
export const shortKey = (key) => String(key ?? '').replace(/^https:\/\//, '');

// 폴더의 origin 주소. git 이 아니거나 origin 이 없으면 null.
export function originOf(dir) {
  try {
    return execFileSync('git', ['--no-optional-locks', '-C', dir, 'remote', 'get-url', 'origin'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch { return null; }
}
