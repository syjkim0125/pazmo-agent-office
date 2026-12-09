# Story: Office 이미지에 실리는 프로그램의 라이선스 고지

## Why
- Today: 팀원 Mac마다 받는 Office 이미지(`deploy/office/Dockerfile`)에 다른 사람의 프로그램이 실린다: docker CLI 29.5.2, GitHub CLI(gh) 2.105.0, codex exec-server 0.154.0, Claude Code 2.1.280, Node.js 24.19.0(기반 이미지), 그리고 2026-12-09부터 gitleaks 8.30.1(MIT)과 opengrep 1.31.0(LGPL-2.1). `THIRD_PARTY_NOTICES.md`와 `LICENSING.md`는 이 중 어느 것도 적지 않고, `THIRD_PARTY_NOTICES.md`는 "The CLI binary is not redistributed"(Codex)라고 해서 이미지가 codex exec-server 실행 파일을 싣는 지금과 맞지 않는다. 이미지 안에도 이 프로그램들의 라이선스 글이 없다.
- Outcome: 저장소와 이미지 안에서 각 프로그램의 버전·라이선스·그 버전의 소스 위치를 찾을 수 있고, 라이선스 글이 이미지에 함께 실린다.

## What the person will see
- E1. 저장소 `THIRD_PARTY_NOTICES.md` · 열기 → "Office 이미지에 실리는 프로그램" 절에 docker CLI, gh, codex exec-server, Claude Code, Node.js, gitleaks, opengrep마다 버전, 라이선스 이름, 그 버전의 소스(태그) 링크, 이미지 안 라이선스 글 경로가 있고, Codex 문장은 exec-server를 이미지에 싣는다고 바르게 말한다. `LICENSING.md`의 표에도 "Office 이미지의 프로그램" 줄이 있다.
- E2. Office 이미지로 띄운 컨테이너 · `ls /usr/local/share/licenses/pazmo-office/` → 위 일곱 프로그램마다 라이선스 글 파일이 있고, opengrep의 글은 LGPL-2.1 전문이며 그 옆에 1.31.0 소스 위치를 적은 글이 있다.
- E3. (must not happen) 이미지에 실린 프로그램(Dockerfile의 `COPY --from`과 `npm install -g`)인데 `THIRD_PARTY_NOTICES.md`에 없는 것.
- QA reaches these states by: E1·E3은 저장소 글과 Dockerfile을 읽는다. E2는 `docs/qa.md`의 시험 이미지 빌드(`node scripts/qa-office-images.mjs`)로 만든 이미지에서 확인한다.

## Scope
- Smallest reading: `THIRD_PARTY_NOTICES.md`와 `LICENSING.md`에 이미지의 프로그램을 적는다(E1, E3).
- A fuller reading adds:
  - [x] S1. 각 프로그램의 라이선스 글을 저장소 `licenses/`에 그 버전 그대로 두고 이미지의 `/usr/local/share/licenses/pazmo-office/`에 복사함: 지금 이미지에는 우리 `LICENSE`·`LICENSING.md`·`THIRD_PARTY_NOTICES.md`만 들어감(`deploy/office/Dockerfile:148`) → would add: E2
- Chosen by the owner on 2026-12-09: S1 ("S1 넣고 승인").
- Out of scope:
  - O1. 기반 이미지(Debian bookworm)의 패키지 하나하나: 기반 이미지가 이미 `/usr/share/doc/*/copyright`에 싣는다.
  - O2. 법률 검토: 이 Story는 고지를 갖추는 일이고, 그것으로 충분한지의 판단은 하지 않는다.
  - O3. 허브 번들(OpenShift)과 Mac 설치 한 줄이 받는 것: 이번에는 Office 이미지만.
- Unchanged:
  - 이미지에 실리는 프로그램과 버전, Office의 동작.
  - Claw-Empire, AI Workflow Kit, Codex 모델 목록 항목의 기존 고지.

## Human decides
- 없음.

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Code health | `npm run typecheck` 경고 0, `tests/office-image.test.mjs` 통과 | code-reading check | none |

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: medium
Status: Approved (owner, 2026-12-09, "S1 넣고 승인")
Owner: syjkim0125
