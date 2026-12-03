# kmjHarness

> 모든 레포가 같은 방식으로 개발되게 만드는 하네스.
> `kmjh` CLI와 로컬 대시보드로 표준을 배포하고, 레포마다 `verify` 한 줄로 검증합니다.

React 레포, Next 레포, Node 서비스, 바닐라 HTML 프로젝트가 뒤섞여 있어도
**어느 레포를 열든 명령어와 규칙이 같아지도록** 만드는 것이 목적입니다.

```
kmjHarness/           ← 표준의 단일 출처 (이 레포) — 어디에 두든 된다
Documents/github/
├─ age-of-sail/       ← React + Electron       ┐
├─ synex-ladder-view/ ← React (Ladder-View-Lib) │ kmjh link 로 이 기기에 연결.
└─ work/resume/       ← Next.js                 ┘ 레포 주소로 알아보므로 위치·폴더 이름은 자유
```

---

## 핵심 아이디어

### 1. `verify` 하나로 통일한다

스택이 무엇이든 모든 레포가 같은 이름의 스크립트를 갖습니다.

```bash
pnpm verify     # = lint && typecheck && test && build
```

CI도, git 훅도, AI 에이전트도 이 이름만 알면 됩니다.
새 스택이 추가돼도 그것들은 고칠 필요가 없습니다.

### 2. 표준은 한 번에 밀지 않는다 — 편입 레벨

새 레포를 곧바로 100% 표준으로 맞추면 린트 에러가 수백 개 쏟아지고 하루가 날아갑니다.
그래서 **L0부터 한 칸씩** 올립니다.

| 레벨 | 하는 일 | 깨질 위험 |
|---|---|---|
| **L0** 관찰 | 등록만. 파일을 건드리지 않고 진단만 | 없음 |
| **L1** 기본 | `AGENTS.md` · `.editorconfig` · `.claude/` · 검증 워크플로(경고 모드) | 없음 |
| **L2** 계약 | 스크립트 계약(`verify`) · Prettier · 줄바꿈 정규화 · 워크플로 차단 모드 | 낮음 |
| **L3** 린트 | ESLint 9 flat config 통일 · 린트 툴체인 상향 | 중간 |
| **L4** 완전 | 툴체인 버전까지 완전 일치 (React 19 · Node 22 · pnpm) | 높음 |

레벨은 건너뛸 수 없습니다. 각 레포는 자기 속도로 올라갑니다.

### 3. 문서는 부탁, 설정은 규칙, 훅은 강제

`AGENTS.md`에 "커밋 전 verify"라고 써도 지켜진다는 보장은 없습니다.
반드시 지켜져야 하는 것은 git 훅과 CI로 내립니다.

### 4. 단일 출처는 복사하지 않는다

복사하는 순간 진실이 N개가 됩니다. 복사할 것은 *틀*(템플릿·명령·스키마)이고,
복사하면 안 되는 것은 *내용*입니다.
단, **빌드와 CI가 실제로 쓰는 설정은 예외** — GitHub 러너에는 이 레포가 없으므로
`.kmjharness/` 로 각 레포에 벤더링합니다.

---

## 시작하기

의존성이 없습니다. **Node 20 이상만 있으면 됩니다.**

```bash
git clone https://github.com/MinJunKimsdaads/kmjHarness.git
cd kmjHarness && npm link                 # kmjh 명령 등록 (선택)

cd ~/Documents/github/age-of-sail && kmjh link   # 프로젝트 폴더에서 한 번
kmjh find ~/Documents/github                     # 여러 개면 찾아서 골라 연결
kmjh dashboard                                   # → http://127.0.0.1:4321
```

**프로젝트는 레포 주소(git origin)로 알아봅니다.** 폴더 이름이 기기마다 달라도 같은 프로젝트입니다.
어느 폴더가 어느 레포인지는 기기마다 `kmjh link` 로 등록하고, 그 기록은 이 기기의 `workspace.json`(커밋 안 함)에만 남습니다.
origin 원격이 없는 폴더는 연결할 수 없습니다.

예전 버전(0.2 이하, 하네스와 같은 폴더의 레포를 자동으로 훑던 방식)의 `workspace.json` 은 처음 실행할 때 한 번 새 형식으로 바뀌고,
원본은 `workspace.json.bak` 으로 남습니다.

### 새 기기에서 처음 시작할 때

```bash
git clone https://github.com/MinJunKimsdaads/kmjHarness.git
cd kmjHarness && npm link

git clone https://github.com/MinJunKimsdaads/<프로젝트>.git   # 위치는 자유
cd <프로젝트> && kmjh link                                    # 이 기기에 연결
kmjh skills <프로젝트> --fetch                                # 선언된 스킬 받기 (스킬을 쓰는 프로젝트만)
kmjh dashboard                                               # 편입 상태 확인 → '연결됨'이면 끝
```

### 여러 기기에서 쓰기

| 파일 | 위치 | 담는 것 | 커밋 |
|---|---|---|---|
| `kmjharness.json` | 프로젝트 | 프로파일 · 레벨 (핸드셰이크의 프로젝트 쪽) | 함 |
| `registry.json` | kmjHarness | 편입된 레포 주소 명단 (핸드셰이크의 하네스 쪽) | 함 |
| `workspace.json` | kmjHarness | 레포 주소 → 이 기기의 경로 | 안 함 |
| `.claude/settings.local.json` | 프로젝트 | 이 기기의 kmjHarness 경로 | 안 함 |

1. 기기 A에서 편입하면 프로젝트(`kmjharness.json`)와 kmjHarness(`registry.json`)가 함께 바뀝니다. **둘 다 커밋·push** 하세요.
   kmjHarness 쪽을 잊으면 `kmjh list` 와 대시보드가 알려 줍니다.
2. 기기 B에서 kmjHarness 를 pull 하면 편입된 프로젝트가 전부 보이고, 클론하지 않은 것은 **이 기기에 없음**으로 나옵니다.
3. 프로젝트를 클론하고 그 폴더에서 `kmjh link` 하면 같은 레벨로 바로 이어집니다.
4. 스킬은 커밋되지 않으므로 `kmjh skills <repo> --fetch` 로 이 기기에 받습니다.

한쪽만 등록된 프로젝트(명단에만 있거나 `kmjharness.json` 에만 있음)에는 하네스를 적용하지 않고, 무엇을 pull 해야 하는지 알려 줍니다.

### 스킬

Claude Code 스킬은 kmjHarness 의 `skills.json` 한 곳에서 관리하고, 프로젝트는 쓸 스킬의 **이름만** `kmjharness.json` 에 적습니다.

| 스킬 | 출처 | 고정 버전 | 라이선스 | 프로파일 |
|---|---|---|---|---|
| `impeccable` | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) `.claude/skills/impeccable` | `5af4319` | Apache-2.0 | react-vite · next · static · game |
| `design-taste-frontend` | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) `skills/taste-skill` | `12af471` | MIT | react-vite · next · static |

- **남이 만든 스킬은 출처와 고정 커밋만** 적습니다. 파일은 각 기기가 받아 `.cache/skills/` 에 두고, 프로젝트의 `.claude/skills/<이름>/` 으로 복사합니다.
  루트의 `LICENSE` · `NOTICE` 도 함께 옵니다. 줄바꿈은 원본 레포의 `.gitattributes` 를 따릅니다.
- **직접 만든 스킬은** `skills/<이름>/SKILL.md` 로 kmjHarness 에 파일째 둡니다.
- 프로젝트에 받은 스킬 폴더는 **커밋하지 않습니다** (`.gitignore` 에 그 폴더만 추가). 다른 기기에서는 `kmjh skills <repo> --fetch` 로 같은 버전을 받습니다.
- 스킬은 L1 이상인 프로젝트에만 씁니다.

```bash
kmjh skill add https://github.com/<owner>/<repo>/tree/main/<스킬 폴더>              # 미리보기 (이름·라이선스·용량)
kmjh skill add https://github.com/<owner>/<repo>/tree/main/<스킬 폴더> --profiles react-vite --apply
kmjh skill check                         # 원본에 새 버전이 있는지
kmjh skill update impeccable             # 고정 버전을 원본의 지금 커밋으로
kmjh skills age-of-sail --add impeccable --apply   # 프로젝트에 쓰기
kmjh skills age-of-sail --migrate        # 레포에 커밋돼 있던 스킬을 목록으로 옮기기 (먼저 미리보기)
```

### 대시보드

탭은 **현황** · **스킬** · **설명서** 셋이고, 첫 화면인 현황에서 전체 상태를 봅니다. 목록은 바로 뜨고, 레포별 상태(git · 진단 · 의존성)는 몇 개씩 나눠 읽으며 채워집니다.

- **레포마다 한 줄** — 레벨 막대(L0~L4), 상태 점, **지금 할 일** 하나, 버튼 하나
- **지금 할 일** — 막힘(머지 충돌 · 금지 의존성) → 먼저(설치 · 커밋 · 표준 재적용) → 다음 단계(한 레벨 올리기) → 완료. `kmjh list` 와 같은 계산(`core/steps.js` 의 `nowTask`)입니다
- **버튼 하나로 끝까지** — 누르면 바뀔 파일 목록이 먼저 나오고, **[적용하고 확인]**을 눌러야만 *적용 → install → verify* 가 차례로 돌아갑니다. 실패하면 거기서 멈추고 로그 끝부분을 보여줍니다
- **GitHub과의 차이** — 브랜치 옆 `↑N`(push 안 된 커밋) · `↓N`(뒤처진 커밋). 뒤처지면 pull 이 먼저, push 안 된 커밋은 할 일이 없을 때 알려 줍니다. 대시보드는 fetch·push 를 하지 않으므로 숫자는 마지막 fetch 기준입니다
- **줄을 누르면 펼침** — 지금 할 일 / 나중에(레벨을 올리면 해결되는 것, 접힘) / 참고(접힘), 순서, 버전 비교
- **폴더 제외** — 목록에서 숨기고 싶은 레포는 펼친 뒤 [이 폴더 제외]. 연결은 그대로이고, 이 기기의 `workspace.json` 에만 적힙니다
- **걸러 보기** — 전체 · 할 일 있음 · 이 기기에 없음 · 미편입
- **프로젝트 찾기 · 연결** — 폴더 경로로 바로 연결하거나, 폴더 아래 git 레포를 찾아 고른 것만 연결
- **펼침의 스킬 · 연결 정보** — 쓸 스킬 체크 · 이 기기에 받기 · 커밋된 스킬 옮기기 / 레포 주소 · 경로 · 핸드셰이크 양쪽 · 연결 끊기
- **스킬 탭** — 주소로 추가(미리보기 → 프로파일 고르기), 업데이트 확인, 쓰는 프로젝트 수
- **하네스 알림** — 명단·스킬을 커밋하지 않았거나 kmjHarness 가 원격보다 뒤처졌을 때 맨 위에 명령과 함께
- **설명서** 탭 — 원칙 · 표준 버전 · 레벨 상세 · 명령어 · 파일 소유권 · 용어 · FAQ

머지 충돌 중인 레포에는 적용 버튼이 없고, 서버도 적용을 거부합니다.

### CLI

대시보드와 완전히 같은 로직(`core/`)을 씁니다.

```bash
node cli/index.js link [폴더]                 # 이 기기의 프로젝트로 연결 (안 주면 지금 폴더)
node cli/index.js unlink <이름|주소|폴더>      # 이 기기에서 연결 끊기 (레포 파일은 그대로)
node cli/index.js find <폴더> [--depth N]     # 폴더 아래 git 레포 찾기 — 연결은 하지 않음 (기본 2단계)
node cli/index.js list                        # 연결된 프로젝트 · 편입 상태 · 지금 할 일
node cli/index.js doctor [repo] [--json]      # 진단 (쓰기 없음)
node cli/index.js plan <repo> --to 2          # 무엇이 바뀔지 미리보기
node cli/index.js promote <repo> --to 2 --apply
node cli/index.js scan                        # kmjharness.json 이 있는 연결 레포를 편입 명단에 추가
node cli/index.js adopt <repo> --apply        # L0 으로 등록만 (파일은 건드리지 않음)
node cli/index.js exclude <repo>              # 이 기기에서 목록에서 빼기 (연결은 유지)
node cli/index.js include <repo>              # 뺀 폴더 다시 넣기
node cli/index.js format-preview <repo>       # 포맷하면 무엇이 바뀌는지 먼저 보기 (쓰기 없음)
node cli/index.js levels                      # 편입 레벨 설명
node cli/index.js dashboard                   # 대시보드 실행

# 스킬 — 하네스 쪽 목록
node cli/index.js skill [list]                # skills.json + skills/ 의 스킬 목록
node cli/index.js skill add <주소> [--profiles a,b] [--name x] [--commit sha] [--apply]
node cli/index.js skill add <이름>            # skills/<이름>/ 에 직접 만든 스킬을 목록에 적기
node cli/index.js skill check [이름]          # 원본에 새 버전이 있는지 (네트워크)
node cli/index.js skill update <이름> [--commit sha]
node cli/index.js skill profiles <이름> --profiles a,b   # 쓸 프로파일 (빼면 모든 프로파일)
node cli/index.js skill remove <이름>

# 스킬 — 프로젝트 쪽
node cli/index.js skills <repo>                         # 그 프로젝트의 스킬 상태
node cli/index.js skills <repo> --add a,b [--remove c] --apply
node cli/index.js skills <repo> --fetch                 # 선언된 스킬을 이 기기에 받기
node cli/index.js skills <repo> --migrate [--apply]     # 커밋돼 있던 스킬을 목록으로 옮기기
```

전체 목록은 `kmjh help` 와 같습니다.

`npm link` 하면 `kmjh` 로 줄여 쓸 수 있습니다.
`npm run dashboard:watch` 는 `core/` 수정 시 서버를 자동 재시작합니다.

---

## 구조

```
core/        순수 로직. CLI와 UI가 공유하는 유일한 진실
  paths        하네스 경로
  remote       레포 주소 맞추기 (프로젝트를 알아보는 키)
  link         이 기기의 폴더 ↔ 레포 연결 · 찾기
  detect       package.json 지문 → 프로파일 판별 (모노레포는 하위 패키지까지)
  profiles     프로파일 상속(extends) · 바깥 층(layers)
  scan         연결된 레포 스캔 + git 상태 분류
  doctor       진단 규칙 (쓰기 없음)
  levels       편입 레벨 L0~L4 정의
  plan         레벨별 변경 계획 — dry-run 전용, 절대 쓰지 않음
  apply        계획을 실제로 디스크에 쓰는 유일한 곳
  registry     이 기기의 기록(workspace.json) · 편입 명단(registry.json) · 양방향 핸드셰이크
  harness      kmjHarness 자신의 커밋·pull 상태 (명단·스킬을 다른 기기와 맞추기)
  skills       스킬 목록(skills.json) · 주소로 추가 · 고정 커밋 받기 · 업데이트 확인
  deps         선언 ≠ 설치 감지
  versions     툴체인 버전 비교
  steps        "지금 뭘 눌러야 하는가" 계산 (nowTask — 대시보드와 list 공용)
  run          install / verify 실행기
cli/         터미널 인터페이스
server/      로컬 API (127.0.0.1 전용) + UI 서빙
ui/          대시보드 — 의존성 0인 단일 HTML
profiles/    프로파일별 템플릿
  base · react-vite · game(react-vite 상속) · next · node-service · static · data
  addons/ electron · release
toolchain.json   모든 툴체인 버전을 여기서만 관리
docs/            ADR · 학습 문서 · CI 이관 가이드
test/            자체 테스트 (node --test, 의존성 없음)
```

### 각 레포에 심어지는 것

```
your-repo/
├─ .kmjharness/            kmjh 소유. 직접 편집 금지
│  ├─ eslint.config.js       공용 flat config
│  └─ manifest.json          관리 파일 해시 (drift 감지용)
├─ .claude/settings.local.json  이 기기의 kmjHarness 절대 경로 (커밋 안 함 — .git/info/exclude)
├─ .github/workflows/
│  ├─ ci.yml                 당신 것 — 하네스가 절대 건드리지 않음
│  └─ kmjh-verify.yml        하네스 것 — 이름이 달라 충돌 없음
├─ kmjharness.json         핸드셰이크: 프로파일 · 레벨 · 애드온
├─ AGENTS.md               마커 안쪽은 kmjh, 바깥은 당신
└─ CLAUDE.md               "@AGENTS.md" 한 줄
```

---

## 층 쌓기 — 프로파일 상속과 바깥 층

규칙은 위에서 아래로 물려받습니다. 아래 층은 위 층의 언어·프레임워크·버전을 그대로 따르고 자기 규칙만 더합니다.

```
kmjHarness base  →  react-vite  →  game  →  (바깥 층) hacknslash  →  각 게임 레포
     공통 규약        React 스택     three 캔버스      kmjHackNSlash/harness
```

**프로파일 상속** — `profiles/<이름>/profile.json` 에 `{ "extends": "부모" }` 를 두면

- `AGENTS.md` 관리 블록에 조상 → 자손 순서로 조각이 이어 붙습니다.
- `eslint.config.js` 같은 파일은 자식에 있으면 자식 것, 없으면 부모 것을 씁니다.
- `profile.json` 이 없는 프로파일은 예전과 똑같이 동작합니다.

**game 프로파일** — `react` + `vite` + `three` 가 함께 있으면 game 으로 감지됩니다.
react-vite 규칙에 더해 "`rules/` 에서는 React·three·DOM 금지" 를 ESLint 오류로 막습니다.

**선언이 감지보다 우선** — `kmjharness.json` 에 `profile` 이 적혀 있으면 감지 결과가 달라도 그것을 따릅니다.
감지 규칙이 늘어나도 이미 편입된 레포가 저절로 다른 프로파일로 바뀌지 않게 하기 위함입니다.
다를 때는 `doctor` 가 info 로 알려 줍니다.

**바깥 층(layers)** — 하네스 밖에 원본을 둔 규칙을 붙입니다. 단일 출처는 복사하지 않습니다.

```jsonc
// 게임 레포의 kmjharness.json
"layers": ["kmjHackNSlash/harness"]                                  // 레포의 부모 폴더 기준 경로
"layers": [{ "name": "hacknslash", "from": "../kmjHackNSlash/harness" }] // 또는 레포 폴더 기준 경로
```

층 폴더에는 `AGENTS.fragment.md`(필수), `layer.json`(이름·버전), `toolchain.json`(이 층이 더하는 버전)을 둡니다.
층은 하네스 표준에 없는 버전만 더할 수 있고, 위층 표준을 덮지 못합니다.
어느 모양이든 **레포의 부모 폴더 밖**을 가리키는 경로는 거부합니다 — 그래서 층 레포는 프로젝트와 같은 폴더에 클론해 둡니다.

**모노레포** — `pnpm-workspace.yaml`(또는 `package.json` 의 `workspaces`)이 있으면
하위 패키지 의존성까지 합쳐서 프로파일 감지와 버전 비교를 합니다. 스크립트 계약은 맨 위 `package.json` 기준입니다.

---

## 안전장치

- **`plan`은 절대 쓰지 않습니다.** 쓰는 곳은 `apply` 하나뿐입니다.
- **미리보기 없이 적용되지 않습니다.** 파일 이름을 누르면 적용될 내용(삭제될 파일은 현재 내용)을 볼 수 있습니다.
- **구현되지 않은 레벨은 계획 자체를 거부합니다.** 파일은 그대로인데 레벨 숫자만 올라가는 일이 없습니다.
- **병합·리베이스·체리픽이 끝나지 않은 레포에는 쓰지 않습니다.** 충돌을 풀고 add 만 한 상태도 포함하며, 대시보드와 `kmjh promote --apply` 가 같은 판단(`core/apply.js`)으로 거부합니다.
- **`AGENTS.md`의 마커 바깥, 기존 스크립트, 기존 `ci.yml`은 덮어쓰지 않습니다.**
- **관리 파일을 손으로 고치면 `doctor`가 drift로 잡아냅니다.** 조용히 덮어써서 작업을 날리지 않습니다.
- 서버는 `127.0.0.1`에만 바인딩하고, 다른 웹 페이지가 브라우저를 통해 보내는 요청(Host · Origin 이 다르거나 JSON 이 아닌 POST)은 거부합니다.
- 대시보드 서버는 `workspace.json` 의 `exclude` 로 뺀 폴더에 계획·적용·실행을 하지 않습니다 (먼저 다시 넣기).

---

## 문서

- [`docs/ci-migration.md`](docs/ci-migration.md) — 배포가 섞인 CI를 2-job으로 나누는 방법
- [`docs/branch-protection.md`](docs/branch-protection.md) — 알려 주는 것을 넘어 정말로 막고 싶을 때 (GitHub branch protection)

---

## 라이선스

MIT
