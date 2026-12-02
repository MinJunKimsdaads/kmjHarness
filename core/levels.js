// 편입 레벨. 새 레포는 항상 L0으로 들어와 한 칸씩 올라간다.
//
// implemented: false 인 레벨은 plan/apply가 거부한다 — 파일은 그대로인데
// 레벨 숫자만 올라가 대시보드가 거짓말하는 사고를 막기 위한 것.
//
// 각 레벨의 detail/writes/risk/after/revert 는 대시보드 설명서 탭이, label/short 는 현황 탭 카드가 그대로 보여준다.
// 여기가 레벨 설명의 단일 출처다.
export const LEVELS = [
  {
    id: 0,
    // 대시보드 현황 탭의 짧은 카드용 (label: 한 단어, short: 한두 문장)
    label: '등록',
    short: '하네스 명단에 올리기만 함. kmjharness.json 하나만 생기고 다른 파일은 그대로.',
    name: 'L0 관찰',
    summary: '등록만. 파일을 건드리지 않고 진단만 한다.',
    detail: '레포와 하네스가 서로를 가리키게만 만듭니다. 코드도 설정도 손대지 않으므로 아무것도 깨질 수 없습니다. '
          + '먼저 이 상태로 두고 진단 결과만 보면서, 이 레포를 어디까지 표준에 맞출지 판단하면 됩니다.',
    writes: ['kmjharness.json (핸드셰이크 선언)'],
    keeps: ['모든 기존 파일'],
    risk: 'none',
    after: null,
    revert: 'kmjharness.json 파일 하나만 지우면 원래대로입니다.',
    implemented: true,
  },
  {
    id: 1,
    label: '기본',
    short: 'AI 안내문(AGENTS.md)·.editorconfig·검사 워크플로(경고만) 추가. 코드·설정은 그대로.',
    name: 'L1 기본',
    summary: '에이전트 컨텍스트와 공통 파일을 배포. 검증 워크플로는 경고 모드.',
    detail: 'AI 에이전트가 이 레포의 규칙을 알게 만드는 단계입니다. 기존 CLAUDE.md가 있으면 그 내용을 '
          + 'AGENTS.md의 사용자 영역으로 옮기고, 공통 규약은 마커 안쪽에 넣습니다. '
          + 'GitHub 검증 워크플로도 이때 들어가지만 경고 모드라 실패해도 머지를 막지 않습니다.',
    writes: [
      'AGENTS.md — 마커 안쪽은 kmjh, 바깥은 당신',
      'CLAUDE.md — "@AGENTS.md" 한 줄',
      '.editorconfig',
      '.claude/settings.local.json — 이 기기의 하네스 위치 (커밋하지 않음 · 옛 settings.json 의 ../kmjHarness 는 정리)',
      '.github/workflows/kmjh-verify.yml — 경고 모드',
    ],
    keeps: ['기존 ci.yml', 'package.json', '린트·포맷 설정'],
    risk: 'low',
    after: null,
    revert: '추가된 파일들을 지우면 됩니다. 기존 파일은 CLAUDE.md 외에 바뀐 게 없습니다.',
    implemented: true,
  },
  {
    id: 2,
    label: '계약',
    short: 'verify 등 표준 스크립트, Prettier, 줄바꿈 통일. CI 실패 시 머지가 막힘. 린트 규칙은 그대로.',
    name: 'L2 계약',
    summary: '스크립트 계약(verify) · 포맷터 통일 · 줄바꿈 정규화. 린트 규칙은 그대로 둔다.',
    detail: '이 하네스의 핵심인 verify 스크립트가 생기는 단계입니다. 없는 스크립트만 채우고 '
          + '기존 스크립트는 절대 덮어쓰지 않습니다. 검증 워크플로가 차단 모드로 바뀌어 '
          + 'CI 실패 시 머지가 막힙니다. 린트 규칙 자체는 아직 손대지 않으므로 위험이 낮습니다.',
    writes: [
      'package.json scripts — 없는 것만 추가 (verify · test:coverage 등)',
      '.prettierrc — 공통 포맷 규칙',
      '.gitattributes — 줄바꿈 정규화',
      '.github/workflows/kmjh-verify.yml — 차단 모드로 교체',
      '.kmjharness/manifest.json — 관리 파일 해시',
    ],
    keeps: ['기존 스크립트', '기존 린트 규칙', '기존 ci.yml'],
    risk: 'low',
    after: 'verify 를 한 번 돌려 실제로 통과하는지 확인하세요.',
    revert: 'package.json에서 추가된 스크립트를 지우고 .prettierrc · .gitattributes를 삭제하면 됩니다.',
    implemented: true,
  },
  {
    id: 3,
    label: '린트',
    short: 'ESLint를 공용 규칙으로 통일. 새 경고가 생길 수 있음(오류 아닌 경고로 시작). 적용 뒤 install 필수.',
    name: 'L3 린트',
    summary: 'ESLint 9 flat config 통일. 린트 툴체인 상향 + 구식 .eslintrc 제거.',
    detail: '린트 규칙이 실제로 바뀌는 첫 단계라 새 경고나 오류가 나올 수 있습니다. '
          + '공용 flat config는 기존 문제를 error가 아닌 warn으로 두어 편입 시 레포가 깨지지 않게 합니다. '
          + '정리가 끝난 뒤 루트 eslint.config.js에서 원하는 규칙만 error로 올리면 됩니다.',
    writes: [
      '.kmjharness/eslint.config.js — 공용 flat config',
      'eslint.config.js — 공용 설정을 import 하는 얇은 파일',
      '.eslintrc.* 삭제 — ESLint 9가 대체',
      'package.json — 린트 의존성 교체 (eslint 9 · typescript-eslint 8)',
    ],
    keeps: ['소스 코드', 'ci.yml', '빌드·테스트 설정'],
    risk: 'medium',
    after: '반드시 의존성을 다시 설치한 뒤 verify 를 돌리세요. 설치 전에는 lint가 실패합니다.',
    revert: 'git으로 되돌리는 것이 가장 안전합니다. 적용 전에 커밋해두세요.',
    implemented: true,
  },
  {
    id: 4,
    label: '자동 검사',
    short: '커밋·푸시 때 자동으로 검사하고, 모든 브랜치에서 CI 가 돈다. 포맷이 verify 에 들어간다.',
    name: 'L4 자동 검사',
    summary: '커밋·푸시 순간과 모든 브랜치에서 자동으로 검사한다. 포맷을 verify 에 넣는다.',
    detail: 'L1~L3 이 "설정을 깔아둔" 단계라면 L4 는 "어긋나면 바로 드러나는" 단계입니다. '
          + 'git 훅이 커밋할 때 변경한 파일만 빠르게 검사하고, 푸시할 때 verify 전체를 돌립니다. '
          + '다만 훅은 --no-verify 로 건너뛸 수 있습니다 — 실수를 빨리 알려주는 장치이지 못 지나가게 막는 장치가 아닙니다. '
          + '정말로 막으려면 GitHub 의 branch protection 이 필요하고, 그건 레포 설정이라 하네스가 대신 켜지 않습니다 '
          + '(docs/branch-protection.md 참고). 설치된 패키지의 버전은 올리지 않습니다.',
    writes: [
      'lefthook.yml — pre-commit(변경 파일만) · pre-push(verify)',
      'package.json — prettier · lefthook 추가, prepare 스크립트, verify 에 format:check 끼워 넣기',
      '.nvmrc · engines.node — Node 버전 고정',
      'packageManager 필드 — 지금 쓰는 매니저로 고정',
      '.git-blame-ignore-revs — 전체 포맷 커밋을 blame 에서 건너뛰기 (없을 때만)',
    ],
    keeps: ['소스 코드', '기존 ci.yml', '설치된 패키지의 버전', 'verify 에 넣어 둔 레포 고유 스텝'],
    risk: 'medium',
    after: '의존성 설치 → 포맷 1회 적용 → 그 결과를 단독 커밋 → verify. 포맷을 안 돌리면 format:check 에서 멈춥니다.',
    revert: 'lefthook.yml 과 prepare 스크립트를 지우고 .git/hooks 를 정리하면 됩니다. 소스는 포맷 커밋만 되돌리면 됩니다.',
    implemented: true,
  },
];

export const RISK_LABEL = { none: '위험 없음', low: '낮음', medium: '중간', high: '높음' };
export const levelById = (id) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];

// 구현된 가장 높은 레벨. 이보다 높은 레벨은 계획도 적용도 하지 않는다.
export const TOP_LEVEL = Math.max(...LEVELS.filter((l) => l.implemented).map((l) => l.id));

// 사람이나 요청이 준 레벨 값을 확인한다. 정수 0..TOP_LEVEL 만 받는다.
// 반환: { ok: true, level } 또는 { ok: false, error }
export function checkLevel(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n)) return { ok: false, error: `레벨은 0~${TOP_LEVEL} 사이의 정수여야 합니다 (받은 값: ${JSON.stringify(value) ?? '없음'})` };
  if (n < 0 || n > LEVELS[LEVELS.length - 1].id) return { ok: false, error: `레벨은 0~${TOP_LEVEL} 사이여야 합니다 (받은 값: ${n})` };
  if (n > TOP_LEVEL) return { ok: false, error: `L${n} 단계는 아직 구현되지 않았습니다. 지금은 L${TOP_LEVEL}까지 올릴 수 있습니다.` };
  return { ok: true, level: n };
}
