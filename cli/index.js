#!/usr/bin/env node
// kmjh — kmjHarness CLI. UI와 동일한 core를 호출한다.
import { scanWorkspace, scanRepo, missingLinks, notHereRepos } from '../core/scan.js';
import { diagnose } from '../core/doctor.js';
import { planLevel } from '../core/plan.js';
import { applyPlan, applyBlocker } from '../core/apply.js';
import { levelById, LEVELS, checkLevel, TOP_LEVEL } from '../core/levels.js';
import { harnessRoot } from '../core/paths.js';
import { readWorkspace, setExcluded, excludedNames, findLink, listLinks, lastMigration, enroll, readRoster } from '../core/registry.js';
import { harnessNotices, harnessState } from '../core/harness.js';
import { linkRepo, unlinkRepo, findRepos } from '../core/link.js';
import { shortKey } from '../core/remote.js';
import { staleDeps } from '../core/deps.js';
import { nowTask, otherIssues } from '../core/steps.js';
import { startServer } from '../server/index.js';
import { startRun } from '../core/run.js';

const [, , cmd = 'list', ...rest] = process.argv;
const flag = (n) => rest.includes(n);
const arg = () => rest.find((r) => !r.startsWith('-'));

// 파이프·파일로 내보낼 때(그리고 NO_COLOR 일 때)는 색 코드를 넣지 않는다
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const C = color
  ? { r: '\x1b[31m', y: '\x1b[33m', g: '\x1b[32m', d: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' }
  : { r: '', y: '', g: '', d: '', b: '', x: '' };
const fail = (msg) => { console.error(msg); process.exit(1); };
const sevColor = { error: C.r, warn: C.y, info: C.d };

// 한글은 터미널에서 두 칸을 차지한다. padEnd 는 글자 수로 세므로 직접 맞춘다.
const width = (t) => [...t].reduce((n, ch) => n + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
const pad = (t, n) => t + ' '.repeat(Math.max(1, n - width(t)));

// 제외한 폴더 안내 한 줄 (목록 · 진단 공통)
function excludedNote(count) {
  if (count) console.log(`  ${C.d}제외한 폴더 ${count}개 — 다시 보려면 kmjh include <폴더>${C.x}`);
}

const TASK_TAG = { block: `${C.r}[막힘]${C.x}`, do: `${C.y}[먼저]${C.x}`, next: '[다음]', done: `${C.g}[완료]${C.x}` };

// 지금 할 일 — 대시보드와 같은 계산 (core/steps.js 의 nowTask)
function taskOf(r) {
  const deps = staleDeps(r);
  const pending = r.level == null || !levelById(r.level).implemented ? 0 : planLevel(r, r.level).changed;
  const diagnosis = diagnose(r);
  return { ...nowTask(r, diagnosis, deps, { pendingSync: pending }), others: otherIssues(diagnosis) };
}

// 연결이 하나도 없을 때의 안내 (목록 · 진단 공통)
function noLinksNote() {
  console.log(`\n  이 기기에 연결된 프로젝트가 없습니다.\n` +
    `  ${C.d}프로젝트 폴더에서  kmjh link${C.x}\n` +
    `  ${C.d}여러 개를 찾으려면  kmjh find <폴더>${C.x}\n`);
}

// 편입 명단에는 있는데 이 기기에 클론·연결되지 않은 레포
function notHereNote() {
  const list = notHereRepos();
  if (!list.length) return;
  console.log(`  ${C.b}이 기기에 없는 편입 프로젝트 ${list.length}개${C.x} ${C.d}— 클론한 뒤 그 폴더에서 kmjh link${C.x}`);
  for (const r of list) console.log(`    ${pad(r.name, 24)}${C.d}git clone ${r.key}.git${C.x}`);
}

// kmjHarness 자신을 커밋·push·pull 해야 하는 경우
function harnessNote() {
  for (const n of harnessNotices(harnessState())) console.log(`  ${C.y}${n.text}${C.x}\n    ${C.d}${n.command}${C.x}`);
}

// 연결은 남았는데 폴더가 사라진 것들
function missingNote() {
  const gone = missingLinks();
  if (!gone.length) return;
  console.log(`  ${C.y}경로를 찾을 수 없는 연결 ${gone.length}개${C.x} ${C.d}— 폴더를 옮겼다면 그 폴더에서 kmjh link, 아니면 kmjh unlink <이름>${C.x}`);
  for (const l of gone) console.log(`    ${l.name}  ${C.d}${shortKey(l.key)} · ${l.dir}${C.x}`);
}

function cmdList() {
  if (!listLinks().length) { noLinksNote(); notHereNote(); harnessNote(); return; }
  const all = scanWorkspace();
  const repos = all.filter((r) => !r.excluded);
  console.log(`\n${C.b}연결된 프로젝트${C.x} ${all.length}개  ${C.d}하네스 ${harnessRoot}${C.x}\n`);
  console.log(pad('레포', 22) + pad('프로파일', 24) + pad('레벨', 8) + pad('상태', 18) + pad('브랜치', 22) + '지금 할 일');
  console.log('─'.repeat(118));
  for (const r of repos) {
    const lvl = r.level == null ? '—' : `L${r.level}`;
    const eol = r.eolArtifact ? ' (줄바꿈 차이만)' : '';
    const dirty = r.dirtyCount ? ` ±${r.dirtyCount}` : '';
    // GitHub(추적 브랜치)과의 차이 — 마지막 fetch 기준
    const sync = (r.git?.ahead > 0 ? ` ↑${r.git.ahead}` : '') + (r.git?.behind > 0 ? ` ↓${r.git.behind}` : '')
      + (r.git?.remoteStale && !(r.git?.ahead > 0) && !(r.git?.behind > 0) ? ' ↕?' : '');
    const branch = (r.branch || '—') + dirty + sync + eol;
    const t = taskOf(r);
    console.log(
      pad(r.name, 22) +
      pad((r.profile ?? r.detectedProfile) + (r.detectedAddons.length ? ` +${r.detectedAddons.join(',')}` : ''), 24) +
      pad(lvl, 8) + pad(r.handshake.label, 18) + pad(branch, 22) + `${TASK_TAG[t.kind]} ${t.text}` +
      (t.others.length ? ` ${C.y}(+경고 ${t.others.length}: ${t.others.map((o) => o.title).join(', ')})${C.x}` : '')
    );
  }
  console.log('');
  if (repos.some((r) => r.git?.ahead > 0 || r.git?.behind > 0)) {
    console.log(`  ${C.d}↑ push 안 된 커밋 · ↓ GitHub보다 뒤처진 커밋 · ↕? 오래돼 확인 필요 (마지막 fetch·pull·push 기준 — kmjh 는 fetch 하지 않습니다)${C.x}`);
  }
  excludedNote(all.length - repos.length);
  missingNote();
  notHereNote();
  harnessNote();
  console.log('');
}

function cmdDoctor() {
  const only = arg();
  if (!only && !listLinks().length) return noLinksNote();
  // 이름(또는 주소·경로)을 직접 준 경우에는 제외한 레포라도 보여준다
  const target = only ? findLink(only) : null;
  if (only && !target) fail(`연결된 레포가 아닙니다: ${only}`);
  if (target?.missing) fail(`연결된 경로를 찾을 수 없습니다: ${target.dir}`);
  const all = only ? [] : scanWorkspace();
  const repos = only ? [scanRepo(target)] : all.filter((r) => !r.excluded);
  if (flag('--json')) {
    console.log(JSON.stringify(repos.map((r) => ({ ...diagnose(r), meta: r })), null, 2));
    return;
  }
  for (const r of repos) {
    const d = diagnose(r);
    const s = d.summary;
    console.log(`\n${C.b}${r.name}${C.x} ${C.d}(${r.profile ?? r.detectedProfile}, ${r.level == null ? '미편입' : 'L' + r.level})${C.x}` +
      `  ${C.r}${s.error} error${C.x}  ${C.y}${s.warn} warn${C.x}  ${C.d}${s.info} info${C.x}`);
    if (!d.findings.length) { console.log(`  ${C.g}이상 없음${C.x}`); continue; }
    for (const f of d.findings) {
      console.log(`  ${sevColor[f.severity]}●${C.x} ${f.title}${f.fix ? C.d + '  → ' + f.fix + C.x : ''}`);
      if (f.detail) console.log(`    ${C.d}${f.detail}${C.x}`);
    }
  }
  console.log('');
  if (!only) { excludedNote(all.filter((r) => r.excluded).length); if (all.some((r) => r.excluded)) console.log(''); }
}

// 이 머신에서 하네스를 적용하지 않을 폴더 (workspace.json 의 exclude — 커밋하지 않음)
function cmdExclude(excluded) {
  const name = arg();
  if (!name) { console.error(`폴더 이름이 필요합니다. 예: kmjh ${excluded ? 'exclude' : 'include'} Diablo2`); process.exit(1); }
  if (excluded && !findLink(name)) { console.error(`연결된 레포가 아닙니다: ${name}`); process.exit(1); }
  if (!excluded && !excludedNames().includes(name)) { console.log(`\n  ${name} 은(는) 제외 목록에 없습니다.\n`); return; }
  const list = setExcluded(name, excluded);
  console.log(`\n  ${excluded ? `${name} 을(를) 목록에서 뺐습니다` : `${name} 을(를) 다시 넣었습니다`}` +
    `  ${C.d}(제외 ${list.length}개 — 이 기기의 workspace.json 에만 기록)${C.x}\n`);
}

function cmdPlan(apply) {
  const name = arg();
  if (!name) fail('레포 이름이 필요합니다. 예: kmjh promote age-of-sail --to 1');
  const link = findLink(name);
  if (!link) fail(`연결된 레포가 아닙니다: ${name}\n  그 프로젝트 폴더에서 kmjh link 를 먼저 하세요.`);
  if (link.missing) fail(`연결된 경로를 찾을 수 없습니다: ${link.dir}`);
  const repo = scanRepo(link);
  const toIdx = rest.indexOf('--to');
  // --to 없이 불렀는데 이미 구현된 최고 레벨이면 할 일이 없다 → 안내만 하고 정상 종료(0)
  if (toIdx < 0 && repo.level != null && repo.level >= TOP_LEVEL) {
    console.log(`\n  ${repo.name} 은(는) 이미 구현된 최고 레벨(L${TOP_LEVEL})입니다.` +
      `\n  ${C.d}표준을 다시 적용하려면: kmjh promote ${repo.name} --to ${repo.level} --apply${C.x}\n`);
    return;
  }
  // --to 는 정수 0..구현된 최고 레벨만 받는다 (L4 처럼 준비 중인 레벨은 거부)
  const check = checkLevel(toIdx >= 0 ? rest[toIdx + 1] : (repo.level ?? -1) + 1);
  if (!check.ok) fail(check.error);
  const target = check.level;
  const lv = levelById(target);
  const plan = planLevel(repo, target);

  console.log(`\n${C.b}${repo.name}${C.x} → ${C.b}${lv.name}${C.x}  ${C.d}${lv.summary}${C.x}\n`);
  for (const a of plan.actions) {
    const mark = { create: `${C.g}+ 생성${C.x}`, update: `${C.y}~ 수정${C.x}`, merge: `${C.y}~ 병합${C.x}`,
      delete: `${C.r}- 삭제${C.x}`, skip: `${C.d}· 건너뜀${C.x}` }[a.kind];
    console.log(`  ${mark}  ${a.rel}${a.note ? C.d + '   ' + a.note + C.x : ''}`);
  }
  console.log(`\n  ${plan.changed}개 파일 변경 예정`);
  const blocked = applyBlocker(repo);
  if (blocked) console.log(`  ${C.r}적용할 수 없음${C.x} — ${blocked}`);
  if (!apply) { console.log(`  ${C.d}실제 적용: kmjh promote ${name} --to ${target} --apply${C.x}\n`); return; }
  if (blocked) process.exit(1);
  const res = applyPlan(repo, plan);
  console.log(`\n  ${C.g}적용 완료${C.x} — ${res.written.length}개 파일`);
  if (res.enrolled) console.log(`  ${C.y}편입 명단(registry.json)에 추가했습니다${C.x} — kmjHarness 를 커밋·push 해야 다른 기기에서 보입니다`);
  if (res.local?.error) console.log(`  ${C.y}${res.local.error}${C.x}`);
  else if (res.local?.changed) console.log(`  ${C.d}이 기기의 하네스 위치를 ${res.local.path} 에 적었습니다 (커밋되지 않음)${C.x}`);
  console.log('');
}

function cmdScan() {
  // 연결된 레포 중 kmjharness.json 이 있는데 편입 명단(registry.json)에 없는 것을 명단에 넣는다.
  // 명단은 커밋되는 파일이다 — 다른 기기의 레포가 들어 있으므로 여기서 지우지는 않는다.
  const repos = scanWorkspace();
  let added = 0, unmanaged = 0;
  for (const r of repos) {
    if (!r.config) { unmanaged++; continue; }
    if (enroll(r.key)) { added++; console.log(`  명단에 추가: ${r.name}  ${C.d}${shortKey(r.key)}${C.x}`); }
  }
  const total = Object.keys(readRoster().repos).length;
  console.log(`\n  편입 명단 ${total}개 (새로 추가 ${added}개) · 이 기기의 미편입 ${unmanaged}개`);
  if (added) console.log(`  ${C.y}registry.json 이 바뀌었습니다${C.x} — kmjHarness 를 커밋·push 해야 다른 기기에서 보입니다`);
  console.log('');
}

// 지금 폴더(또는 준 경로)를 이 기기의 프로젝트로 연결한다
function cmdLink() {
  const target = arg() ?? process.cwd();
  let res;
  try { res = linkRepo(target); } catch (e) { if (e.code === 'LINK_ERROR') fail(`\n  ${e.message}\n`); throw e; }
  const head = res.already ? '이미 연결돼 있습니다' : res.moved ? '연결 위치를 옮겼습니다' : '연결했습니다';
  console.log(`\n  ${C.g}${head}${C.x}  ${C.b}${res.name}${C.x}  ${C.d}${shortKey(res.key)}${C.x}`);
  console.log(`  ${C.d}${res.dir}${C.x}`);
  if (res.renamed) console.log(`  ${C.y}원격 주소가 바뀌어 명단의 키도 옮겼습니다${C.x} ${C.d}${shortKey(res.renamed)} → ${shortKey(res.key)} — kmjHarness 를 커밋·push 하세요${C.x}`);
  if (res.level == null) console.log(`  미편입 — 편입하려면 kmjh adopt ${res.name} --apply`);
  else console.log(`  L${res.level} 로 편입된 레포입니다.`);
  if (res.local?.error) console.log(`  ${C.y}${res.local.error}${C.x}`);
  else if (res.local) console.log(`  ${C.d}이 기기의 하네스 위치: ${res.local.path} (커밋되지 않음)${C.x}`);
  console.log('');
}

function cmdUnlink() {
  const target = arg() ?? process.cwd();
  let res;
  try { res = unlinkRepo(target); } catch (e) { if (e.code === 'LINK_ERROR') fail(`\n  ${e.message}\n`); throw e; }
  console.log(`\n  연결을 끊었습니다  ${C.b}${res.name}${C.x}  ${C.d}${shortKey(res.key)}${C.x}`);
  console.log(`  ${C.d}이 기기의 연결만 지웠습니다. 레포 파일과 편입 명단은 그대로입니다 (이 기기에서는 '이 기기에 없음'으로 보입니다).${C.x}\n`);
}

// 폴더 아래의 git 레포를 찾아 보여 준다. 자동으로 연결하지 않는다.
function cmdFind() {
  const root = arg();
  if (!root) fail('찾을 폴더가 필요합니다. 예: kmjh find C:\\Users\\me\\Documents\\github');
  const di = rest.indexOf('--depth');
  const depth = di >= 0 ? Number(rest[di + 1]) : 2;
  if (!Number.isInteger(depth) || depth < 0 || depth > 5) fail('--depth 는 0~5 사이의 정수여야 합니다');
  let found;
  try { found = findRepos(root, { depth }); } catch (e) { if (e.code === 'LINK_ERROR') fail(`\n  ${e.message}\n`); throw e; }
  console.log(`\n${C.b}찾은 git 레포${C.x} ${found.length}개  ${C.d}${root} 에서 ${depth}단계 아래까지${C.x}\n`);
  for (const f of found) {
    const state = f.linked ? `${C.g}연결됨${C.x}`
      : !f.key ? `${C.r}연결 불가${C.x} ${C.d}(${f.remote ? '알 수 없는 원격 주소' : 'origin 없음'})${C.x}`
      : f.linkedElsewhere ? `${C.y}다른 폴더로 연결됨${C.x} ${C.d}${f.linkedElsewhere}${C.x}`
      : '연결 안 됨';
    console.log(`  ${pad(f.name, 26)}${pad(f.adopted ? '편입됨' : '미편입', 10)}${state}`);
    console.log(`    ${C.d}${f.dir}${f.key ? ' · ' + shortKey(f.key) : ''}${C.x}`);
  }
  const todo = found.filter((f) => f.key && !f.linked && !f.linkedElsewhere);
  if (todo.length) {
    console.log(`\n  ${C.d}연결하려면 (고른 것만):${C.x}`);
    for (const f of todo) console.log(`    kmjh link "${f.dir}"`);
  }
  console.log('');
}

// 포맷을 돌리기 전에 '무엇이 바뀌는지' 먼저 본다. 쓰기 없음.
// 빌드 산출물 말고 레포에 커밋된 서드파티까지 섞여 들어오는 것을 사람이 눈으로 확인하는 자리다.
async function cmdFormatPreview() {
  const name = arg();
  if (!name) fail(`  레포 이름이 필요합니다.  예: kmjh format-preview flight-plan-3D`);
  let repo = null;
  try { repo = scanRepo(name); } catch { /* 아래에서 처리 */ }
  if (!repo) fail(`  그런 레포가 없습니다: ${name}`);

  const job = startRun(repo, 'format:preview');
  let i = 0;
  const flush = () => { while (i < job.lines.length) console.log(`  ${job.lines[i++]}`); };
  while (job.status === 'running') { flush(); await new Promise((r) => setTimeout(r, 150)); }
  flush();
  console.log('');
  process.exit(job.status === 'passed' ? 0 : 1);
}

const commands = {
  list: cmdList,
  scan: cmdScan,
  link: cmdLink,
  unlink: cmdUnlink,
  find: cmdFind,
  doctor: cmdDoctor,
  plan: () => cmdPlan(false),
  promote: () => cmdPlan(flag('--apply')),
  adopt: () => { rest.push('--to', '0'); cmdPlan(flag('--apply')); },
  exclude: () => cmdExclude(true),
  include: () => cmdExclude(false),
  'format-preview': cmdFormatPreview,
  levels: () => { console.log(''); for (const l of LEVELS) console.log(`  ${C.b}${l.name}${C.x}  ${l.summary}`); console.log(''); },
  dashboard: () => startServer(),
  help: () => console.log(`
  kmjh link [폴더]                   이 기기의 프로젝트로 연결 (폴더를 안 주면 지금 폴더)
  kmjh unlink <이름|주소|폴더>        이 기기에서 연결 끊기 (레포 파일은 그대로)
  kmjh find <폴더> [--depth N]       폴더 아래의 git 레포 찾기 (연결은 하지 않음, 기본 2단계)
  kmjh list                          연결된 프로젝트 · 편입 상태 · 지금 할 일
  kmjh scan                          kmjharness.json 이 있는 연결 레포를 편입 명단에 추가
  kmjh doctor [repo] [--json]        진단 (쓰기 없음)
  kmjh plan <repo> [--to N]          무엇이 바뀔지 미리보기 (--to 없으면 다음 레벨, 이미 L3면 안내만)
  kmjh promote <repo> [--to N] --apply   실제 적용
  kmjh exclude <repo>                이 기기에서 그 레포를 목록에서 빼기 (연결은 유지)
  kmjh include <repo>                뺀 폴더 다시 넣기
  kmjh format-preview <repo>         포맷하면 무엇이 바뀌는지 먼저 보기 (쓰기 없음)
  kmjh levels                        편입 레벨 설명
  kmjh dashboard                     UI 대시보드 실행
`),
};

// 옛 형식(폴더 이름 기준)의 workspace.json 이면 여기서 한 번 변환되고, 무엇을 옮겼는지 알린다
if (!['help', '--help', '-h'].includes(cmd)) {
  readWorkspace();
  if (lastMigration) {
    const m = lastMigration;
    console.log(`\n  ${C.y}workspace.json 을 새 형식으로 바꿨습니다${C.x} — 프로젝트를 폴더 이름 대신 레포 주소로 알아봅니다.`);
    console.log(`  ${C.d}옮긴 연결 ${m.moved.length}개 (${m.from}) · 원본: ${m.backup}${C.x}`);
    if (m.skipped.length) console.log(`  ${C.d}origin 주소가 없어 옮기지 못한 폴더: ${m.skipped.join(', ')}${C.x}`);
    if (m.enrolled?.length) console.log(`  편입돼 있던 ${m.enrolled.length}개는 명단(registry.json)으로 옮겼습니다 ${C.d}— kmjHarness 를 커밋·push 하세요${C.x}`);
  }
}

if (cmd === '--help' || cmd === '-h') commands.help();
else if (!Object.hasOwn(commands, cmd)) { console.error(`알 수 없는 명령입니다: ${cmd}`); commands.help(); process.exit(1); }
else commands[cmd]();
