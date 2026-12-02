## 공통 규약 (kmjHarness base)

- 작업을 마치기 전에 반드시 `{{VERIFY}}`를 통과시킬 것. lint · typecheck · test · build를 한 번에 돌린다.
- 커밋 메시지는 Conventional Commits (`feat:`, `fix:`, `chore:` …).
- `.kmjharness/`, `.github/workflows/ci.yml` 등 **관리 파일은 직접 수정하지 말 것.** 변경은 `kmjh sync`로만 이뤄진다.
- 공통 표준 문서: https://github.com/MinJunKimsdaads/kmjHarness/tree/main/docs
- 표준은 https://github.com/MinJunKimsdaads/kmjHarness 에서 관리한다. 이 기기에 하네스가 연결돼 있으면 그 위치는 `.claude/settings.local.json`의 `additionalDirectories`에 있다.
