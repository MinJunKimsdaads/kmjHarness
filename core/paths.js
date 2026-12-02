// 하네스 루트를 찾는다.
//
// 프로젝트의 위치는 하네스와 상관없다 — 기기마다 kmjh link 로 등록한다 (core/registry.js).
// legacyWorkspaceRoot 는 옛 방식(하네스의 부모 폴더 = 워크스페이스)의 workspace.json 을
// 새 형식으로 한 번 옮길 때와, 찾기의 기본 폴더로만 쓴다.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

export const harnessRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// KMJH_WORKSPACE: 테스트·비교용으로 옛 워크스페이스 위치를 바꿀 때만 쓴다. 평소엔 비워 둔다.
export const legacyWorkspaceRoot = process.env.KMJH_WORKSPACE
  ? path.resolve(process.env.KMJH_WORKSPACE)
  : path.dirname(harnessRoot);

export const readJson = (p, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
};
export const writeJson = (p, obj) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
};
export const exists = (p) => fs.existsSync(p);
export const toolchain = () => readJson(path.join(harnessRoot, 'toolchain.json'));
