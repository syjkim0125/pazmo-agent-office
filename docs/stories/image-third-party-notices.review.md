# 최종 리뷰: Office 이미지에 실리는 프로그램의 라이선스 고지

Plan: docs/stories/image-third-party-notices.md
열어 보기: 저장소의 `THIRD_PARTY_NOTICES.md`("Programs in the Office image" 절), `LICENSING.md`, `licenses/office-image/`. 이미지 안은 `bash qa/image-third-party-notices.run.sh`(시험 VM에 이미지를 빌드하고 `/usr/local/share/licenses/pazmo-office/`를 확인한 뒤 VM을 지움)

## 1 의도
- 왜: Today: 팀원 Mac마다 받는 Office 이미지(`deploy/office/Dockerfile`)에 다른 사람의 프로그램이 실린다: docker CLI 29.5.2, GitHub CLI(gh) 2.105.0, codex exec-server 0.154.0, Claude Code 2.1.280, Node.js 24.19.0(기반 이미지), 그리고 2026-12-09부터 gitleaks 8.30.1(MIT)과 opengrep 1.31.0(LGPL-2.1). `THIRD_PARTY_NOTICES.md`와 `LICENSING.md`는 이 중 어느 것도 적지 않고, `THIRD_PARTY_NOTICES.md`는 "The CLI binary is not redistributed"(Codex)라고 해서 이미지가 codex exec-server 실행 파일을 싣는 지금과 맞지 않는다. 이미지 안에도 이 프로그램들의 라이선스 글이 없다.
- 결과: Outcome: 저장소와 이미지 안에서 각 프로그램의 버전·라이선스·그 버전의 소스 위치를 찾을 수 있고, 라이선스 글이 이미지에 함께 실린다.
- 만든 것: E1 됨 · E2 됨 · E3 됨
- 더한 것: 기반 이미지가 싣는 Yarn 1.22.22의 줄과 라이선스 글, Node 줄의 npm·corepack 설명(D1) · 시험 이미지 빌드 스크립트(`scripts/qa-office-images.mjs`)의 빌드 목록에 `licenses/office-image` 추가(QA가 고침)
- 뺀 것: 없음

## 2 해 보기
1. 저장소의 `THIRD_PARTY_NOTICES.md`를 열어 "Programs in the Office image" 절을 본다 → 여덟 줄(Node.js, Yarn, Docker CLI, gh, codex-exec-server, Claude Code, gitleaks, opengrep)마다 버전, 라이선스, 그 버전의 소스 링크, 이미지 안 위치와 라이선스 파일 이름이 있고, Codex 문장이 exec-server를 이미지에 싣는다고 말한다 (E1)   [ ]
2. `LICENSING.md`의 표를 본다 → "Programs in the team Office image" 줄이 있다 (E1)   [ ]
3. `bash qa/image-third-party-notices.run.sh`를 돌린다(시험 VM에서 이미지를 빌드) → `/usr/local/share/licenses/pazmo-office/`에 열한 개 파일이 있고 opengrep은 LGPL-2.1 전문과 `opengrep-1.31.0-SOURCE.txt`가 있다 (E2)   [ ]
4. `deploy/office/Dockerfile`의 `COPY --from`과 `npm install -g`를 고지 표와 맞춰 본다 → 빠진 프로그램이 없다 (E3)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 라이선스 글을 저장소 `licenses/office-image/`에 버전이 붙은 이름으로 두고 이미지에 그대로 복사함 (빌드 때마다 내려받기 대신). 틀렸다면 Dockerfile 버전을 올렸는데 테스트가 통과함. 확인: 해 보기 4번과 `tests/office-image.test.mjs`.   유지
- D1. 기반 이미지의 Yarn 1.22.22를 표에 더하고 npm·corepack은 Node의 LICENSE가 덮는다고 적음 (기반 이미지의 일로 보고 빼기 대신). 틀렸다면 기반 이미지를 바꾼 뒤 `yarn --version`이 표와 다름. 확인: 해 보기 1번.   유지
- 나머지: 없음

## 4 근거
- 예시: E1 → `THIRD_PARTY_NOTICES.md` "Programs in the Office image", `LICENSING.md` 표, tests/office-image.test.mjs "image-third-party-notices E1, E2, E3" · E2 → `deploy/office/Dockerfile`의 `COPY licenses/office-image/ /usr/local/share/licenses/pazmo-office/`, `.dockerignore`, `licenses/office-image/` · E3 → tests/office-image.test.mjs(모든 `COPY --from` 단계와 `npm install -g` 패키지가 표에 있음)
- QA (local, 시험 VM에 이미지 빌드):

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | 2차(3290e08 뒤, e238b25 스크립트): `PASS E1: opengrep \| 1.31.0 \| LGPL-2.1 \| https://github.com/opengrep/opengrep/tree/v1.31.0 \| opengrep-1.31.0-LICENSE opengrep-1.31.0-SOURCE.txt`, `PASS E1: LICENSING.md: Programs in the team Office image (Node.js with npm and corepack, Yarn, Docker CLI, GitHub CLI, Codex \`codex-exec-server\`, Claude Code, gitleaks, opengrep)`, 옛 Codex 문장 없음. 1차에서 업스트림 글 8개가 각 태그의 원문과 바이트 단위로 같음 |
| E2 | script | PASS | 2차(3290e08) 이미지: `ls /usr/local/share/licenses/pazmo-office/: claude-code-2.1.280-LICENSE.md codex-0.154.0-LICENSE codex-0.154.0-NOTICE docker-cli-29.5.2-LICENSE docker-cli-29.5.2-NOTICE gh-2.105.0-LICENSE gitleaks-8.30.1-LICENSE nodejs-24.19.0-LICENSE opengrep-1.31.0-LICENSE opengrep-1.31.0-SOURCE.txt yarn-1.22.22-LICENSE`, `PASS E2: yarn-1.22.22-LICENSE in the image = licenses/office-image/yarn-1.22.22-LICENSE`; 1차: `opengrep-1.31.0-LICENSE is the LGPL-2.1 in full (504 lines, sections 0-16, "END OF TERMS AND CONDITIONS")`, 모든 파일 sha256이 저장소와 같음 |
| E3 | script | PASS | `PASS E3: COPY --from=docker-cli / executor / gh is listed`, `COPY --from=scan-engines carries gitleaks, listed`, `carries opengrep, listed`, `npm install -g @anthropic-ai/claude-code is listed` |
| Unchanged: 이미지의 프로그램·버전, Office 동작 | script | PASS | Dockerfile 변경은 `COPY licenses/office-image/ …` 한 줄과 주석뿐; 컨테이너 안 node v24.19.0, Docker 29.5.2, gh 2.105.0, Claude Code 2.1.280, gitleaks 8.30.1, opengrep 1.31.0, `pazmo-office --help` 응답 |
| Unchanged: 기존 고지 | script | PASS | Claw-Empire, AI Workflow Kit, Codex 모델 목록 고지 그대로; 지운 줄은 고친 Codex 문장뿐 |

- 품질: 접근성 위반 해당 없음 · 키보드 해당 없음 · 좁은 화면 해당 없음 · 상태 해당 없음 · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0, `tests/office-image.test.mjs` 10/10
- 테스트: 전체 2416/2421, 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 (건너뜀 1 = 실제 docker 시험)
- 보안: 지적 없음; 스캐너 ran(complete, 새 항목 0; 리뷰 수정분 9250780...3290e08도 complete, 새 항목 0), security-review ran
- 리뷰 (code-review medium, 4건): 고침 3 (3290e08) — Codex 문장의 "below"를 "above"로; 표에 라이선스 파일 전체 이름을 쓰고 테스트가 전체 이름을 요구; 따옴표 없는 `npm install -g`까지 잡고 기반 이미지의 Yarn을 표에 더함(D1) / 사람 몫 1 (5절) / 남김 0
- QA 스크립트: qa/image-third-party-notices.sh, qa/image-third-party-notices.run.sh

## 5 사람이 정할 것
- opengrep(LGPL-2.1)의 소스 안내가 원 저장소의 그 버전 태그 링크뿐이다(`licenses/office-image/opengrep-1.31.0-SOURCE.txt`). 배포자가 직접 소스 사본을 함께 두거나 서면 제공 약속을 하지 않는다. gh·docker·gitleaks 같은 Go 실행 파일은 자기 최상위 LICENSE만 싣고, 그 안에 컴파일된 의존성의 고지는 싣지 않는다. 이것으로 충분한지는 법률 판단이다(계획 O2). 선택: (가) 그대로 둠, (나) opengrep에 서면 소스 제공 문구를 더함, (다) 그 버전의 소스 묶음을 이미지 옆(예: GitHub 릴리스)에 함께 둠; Go 실행 파일의 의존성 고지를 더할지도 함께. 막은 것: 없음.

## 6 확인하지 못한 것
- 이미지 안 Yarn의 실제 버전(`yarn --version`)은 보지 않았다: 버전은 docker-node의 bookworm-slim Dockerfile(`YARN_VERSION=1.22.22`)에서 읽었고, 고정된 기반 이미지 digest에서 직접 확인하지 않았다.
- 고지가 법적으로 충분한지는 판단하지 않았다(계획 O2, 5절).
- 전체 테스트에서 기준 커밋에서도 실패하는 4건(이 Mac의 지역 시간대·플러그인 문구): `tests/claude-plugins.test.mjs` "the refusal names each plugin once…", `tests/hub-board-page.test.mjs` "U45", 날짜 2건.

## 7 판단
수락 (2026-12-09, 사람: "수락"). 3절의 결정은 모두 유지. 5절의 항목(opengrep 소스 제공 방식, Go 실행 파일의 의존성 고지)은 이 수락에서 고르지 않았으므로 열린 채 남는다.

---
Status: Accepted
