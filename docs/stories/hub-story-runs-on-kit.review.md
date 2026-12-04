# 최종 리뷰: 허브 Story가 레포마다 kit 세션으로 돈다

Plan: docs/stories/hub-story-runs-on-kit.md
열어 보기: 허브 쪽만 보려면 `QA_KIT_SOURCE=<kit 저장소의 로컬 git 사본> bash qa/hub-story-runs-on-kit.run.sh --serve` (router 모드 허브 A가 첫 kit 확인을 마친 뒤, PL로 로그인시켜 주는 프록시 주소를 찍음; Office는 없음). Office까지 보려면 docs/qa.md의 QA 허브(`pazmo-hub-qa`, 이 브랜치의 628f680로 배포돼 있음, `PAZMO_OFFICE_COMMIT=628f680…`)에 PL로 로그인한다. 시험 비밀번호는 `~/.pazmo-probe/qa-secrets/`(권한 600)에 있고, 시험 Office는 docs/qa.md대로 `node scripts/qa-office-images.mjs`로 만든다.

## 1 의도
- 왜: Today: 허브와 Office는 자체 엔진(PM·Lead·개발·리뷰어 역할 프롬프트, 그 출력 형식, 형식 검사 코드)으로 돈다. kit(pazmo-story-to-dev)는 사람이 직접 쓰는 claude에서만 쓰이고, Office는 kit 형식을 코드에 옮겨 적어 흉내 낸다(`src/runners/planning.ts:869`, `src/core/contract-shape.ts:8`). 그래서 kit가 바뀔 때마다 Office 코드를 고쳐야 하고(Office는 story-qa 0.2 형식, kit는 0.5.3), 그 사이 팀은 두 형식을 읽으며, kit의 보안·QA·최종 리뷰 단계가 Office에는 없다.
- 결과: 허브+Office가 kit 위에서 도는 협업 도구가 된다. 허브 Story는 레포마다 kit 세션 하나로 나뉘어 차례로 돌고, 각 세션은 그 레포 담당자의 Office(또는 "직접 수행"이면 PL Office)가 허브가 정한 kit로 실행한다. Office는 kit 글을 해석하지 않고 허브 웹의 사람과 이어 주기만 한다. kit 새 버전은 Office 재배포 없이 다음 세션부터 쓰인다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 일부: 보내기·계획 글 그대로·계획 승인 전 커밋 없음·승인 뒤와 작은 작업이 만드는 동안 "만들고 확인"은 됨(실제 Office, 2차), 작은 작업의 "작은 작업(바로 진행): 지금 → 바뀐 뒤" 줄은 화면에 안 나옴(5절) · E5 됨 · E6 됨 · E7 됨 · E8 됨 · E9 됨 · E10 됨 · E11 됨
- 더한 것: 보드 기획 중 칸·/tasks·/me의 kit 기획 카드와 PL의 확인할 것 줄(D34, F4) · 수락한 레포 몫의 머지 실패가 카드와 확인할 것에 "머지 실패"로 남고 다시 하기로 다시 머지(D37, D18, F7) · 멈춘 옛 Story의 Story 화면 멈춤 문장과 취소 폼(D21, D22) · 새 Story 화면의 "아직 kit를 받지 못했습니다" 줄과, 첫 kit를 받기 전 확인 실패 때의 이유 줄(D10, D36) · 레포 몫이 멈췄을 때 Office가 다시 하기로 "앞 차례가 끝나지 못해 이어서 합니다"를 보냄(D30) · 작은 작업·직접 진행에서 kit의 보고를 최종 리뷰로 보임(경로 칸 "kit의 보고(최종 리뷰 파일 없음)", D32, F6) · kit 출처·고정 허브 환경 변수 `PAZMO_HUB_KIT_SOURCE`·`PAZMO_HUB_KIT_PIN`(D10) · 문서(README, CONCEPTS, AGENTS, LOCAL-PREVIEW, STATUS 초안)가 `/story`와 kit 기획을 가리킴(T8)
- 뺀 것: 없음

## 2 해 보기
1. 허브를 띄우고 프로젝트의 새 Story 화면(`/projects/<id>/new-story`)을 연다 → "kit 0.5.3으로 진행합니다" 줄, 위험도 고르기 없음, **직접 수행** 스위치 꺼짐 (E1)   [ ]
2. 하고 싶은 일을 적고 기획 시작 → 몇 분 안에 `/plans/<id>`에 레포 나누기 제안(레포마다 한 줄, 순서, 실행 Office 이름); 레포 하나를 빼고 순서를 바꾼 뒤 **이대로 시작** (E2)   [ ]
3. 이대로 시작 직후 → 레포별 칸(1. be 담당자 Office / 2. fe "앞 레포 몫이 수락되면 시작합니다."), 몇 분 안에 be 칸에 kit의 첫 말이 그대로, 아래에 답 칸과 **보내기** (E3)   [ ]
4. 답을 적고 보내기 → kit의 다음 말; 계획이 나오면 계획 글 그대로와 **계획 승인**; 승인 전 be 레포의 kit 브랜치에 커밋이 없음; 승인 뒤 "만들고 확인" (E4)   [ ]
5. kit 최종 리뷰가 나오면 → 리뷰 글 그대로와 **수락 / 고쳐서 수락 / 방향이 다름**; 수락 → be 칸 "수락됨 · 커밋 …", GitHub에 be PR이 열리고 머지됨, fe 칸이 시작하고 fe의 첫 요청에 be의 수락 커밋·계획·최종 리뷰 경로가 있음 (E5)   [ ]
6. 직접 수행을 켜고 새 Story → 레포 나누기와 레포 칸의 실행 Office가 모두 "PL Office" (E6)   [ ]
7. kit 출처(로컬 사본)에 plugin.json 버전 0.6.0 커밋 → 10분 안에(재시작 없이) 새 Story 화면이 "kit 0.6.0으로 진행합니다"; 진행 중이던 기획은 0.5.3 그대로 (E7)   [ ]
8. 최종 리뷰 틀의 `Status:` 줄을 지운 0.6.0 커밋 → "kit 0.6.0은 이 허브와 맞지 않습니다: …", 새 Story는 지금 버전으로 (E8)   [ ]
9. 담당자 Mac(Office)을 끈 채 그 레포 몫이 차례가 되게 함 → 그 칸에 "담당 <이름>의 Mac이 꺼져 있습니다(마지막 확인 …). 켜지면 이어서 합니다.", 켜면 이어서 돎 (E9)   [ ]
10. 업그레이드 전 코드(dd74974)로 만든 진행 중 기획이 있는 데이터로 이 브랜치 허브를 띄움 → 그 기획이 "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요", 다시 시도 없음, 글은 그대로 (E10)   [ ]
11. 팀원 Mac의 `~/.claude`에 플러그인이 없는지, 허브 화면·DB에 claude·GitHub 토큰이 없는지, kit 컨테이너에서 목록 밖 주소와 `git push`가 막히는지 → 모두 막힘·없음 (E11)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. kit 세션 컨테이너에 GitHub 토큰을 넣지 않고, Office가 받아 둔 레포 작업 사본(쓰기)과 앞 레포의 수락 커밋 파일(읽기 전용)을 넣어 줌 (H2의 "그 Story 레포만 읽는 GitHub 토큰" 대신; H2에서 벗어난 결정). 틀렸다면 다음 레포의 kit가 앞 레포 코드를 읽지 못했다고 말하거나, kit가 GitHub에서 무언가를 읽어야 하는데 막힘. 확인: 해 보기 5번(fe의 첫 요청과 `/prev`), 11번.   유지
- D31. 수락한 레포 몫은 수락 차례가 끝나면 Office가 사람의 git 로그인으로 `<kit 브랜치>-<몫 id 앞 8자>`에 push하고, PR "<Story 제목> · <레포>"를 열어 수락한 커밋 그대로 merge commit으로 머지함 (kit 브랜치 이름 그대로, 머지 때 push 대신). 틀렸다면 수락했는데 GitHub에 브랜치·PR이 없거나 다음 몫이 앞 커밋을 받지 못함. 확인: 해 보기 5번.   유지
- D21. 옛 방식 Story 멈춤은 허브가 kit 기획으로 처음 뜰 때 한 번만 정함: 그때 초안·열린 Story만 멈추고, 그 뒤 `team upload`로 올린 Story는 지금처럼 Task를 내줌 (모든 옛 Story를 멈추기 대신). 틀렸다면 업그레이드 뒤 올린 Story의 Task를 아무도 못 가져가거나, 업그레이드 전 Story의 새 Task가 시작됨. 확인: 해 보기 10번, 업그레이드 뒤 보드.   유지
- D23. 끝나지 않은 옛 기획은 허브가 뜰 때마다 실패와 E10 문장이 되고 다시 시도가 없음; 이미 열린 Story가 있는 나누는 중 기획은 그 Story로 열림 (다시 시도 남기기 대신). 틀렸다면 옛 기획 화면에 다시 시도가 보이거나 옛 기획이 다시 질문함. 확인: 해 보기 10번.   유지
- D13. 새 Story는 새 표 넷(`hub_kit_plans`·`hub_kit_shares`·`hub_kit_messages`·`hub_kit_plan_events`)에 따로 저장하고 옛 `hub_plans`는 그대로 둠 (`hub_plans`에 kind 열 더하기 대신). 틀렸다면 업그레이드 뒤 옛 기획 화면이 깨지거나 새 Story가 옛 PM 질문으로 시작함. 확인: 해 보기 2번, 10번.   유지
- D9. kit 세션의 claude는 컨테이너 안에서 권한 확인 없이(`bypassPermissions`) 돌고, 허브가 정한 kit 하나와 내장 것만 실림 (지금 역할 실행처럼 Office 도구만 주기 대신). 틀렸다면 kit 세션이 "권한이 없어 실행하지 못했습니다"를 말하거나, 컨테이너 밖에 영향이 생김. 확인: 해 보기 11번.   유지
- D28. 허용 목록은 `api.anthropic.com`, `registry.npmjs.org`, 그 레포의 Git 호스트, 443만; 한 차례 2시간, kit 컨테이너 메모리 4 GB·CPU 2 (Anthropic의 다른 주소까지 열기 대신). 틀렸다면 kit가 필요한 것을 받지 못해 멈춤. 실제로 QA의 kit 차례마다 kit의 시크릿 스캔이 엔진(gitleaks)을 받지 못해 "확인하지 못한 것: 시크릿 스캔"으로 남았다(5절). 확인: 해 보기 11번.   유지
- 나머지: docs/stories/hub-story-runs-on-kit.decisions.md (D1, D3–D8, D10–D12, D14–D20, D22, D24–D27, D29, D30, D32–D37)

## 4 근거
- 예시: E1 → src/hub/kit.ts:141, src/hub/kit-plan-pages.ts:144, tests/hub-kit-plan-pages.test.mjs "E1, D6" · E2 → src/runners/repo-split.ts, src/team/kit-splitter.ts:65, src/hub/kit-plan-store.ts:417 (confirmSplit), tests/team-kit-splitter.test.mjs, tests/hub-kit-plan-pages.test.mjs "E2, E6" · E3 → src/team/kit-lane.ts:121, src/team/kit-session.ts:385 (kitFirstRequest), tests/hub-kit-plan-pages.test.mjs "E3–E5, H5", tests/team-kit-lane.test.mjs · E4 → src/team/kit-session.ts:494 (readKitStage), src/hub/kit-plan-store.ts (approvePlan), tests/team-kit-session.test.mjs (E3/E4/E5, F6) · E5 → src/hub/kit-plan-store.ts:533 (review), src/team/kit-lane.ts:203 (merge), tests/team-kit-lane.test.mjs (E5, D7 on real git), tests/hub-kit-plan-store.test.mjs (E5, E7) · E6 → src/hub/kit-plan-store.ts (D14 executor), tests/hub-kit-plan-pages.test.mjs "E2, E6" · E7 → src/hub/kit.ts (#check, D1, D35), tests/hub-kit.test.mjs (E7/E8) · E8 → src/hub/kit.ts:109, 147, tests/hub-kit.test.mjs (compatibility check) · E9 → src/hub/kit-plan-pages.ts:136, tests/hub-kit-plan-pages.test.mjs "E9" · E10 → src/hub/old-way.ts:9, tests/hub-old-way.test.mjs · E11 → src/team/kit-session.ts (컨테이너 설정 검사, D27 hook 검사), src/team/kit-proxy.cjs, tests/team-kit-session.test.mjs (proxy, kit 0.5.2 hooks, E11)
- QA (local + QA 허브 배포; 1차 = 전체 실행, 2차 = 리뷰 수정 뒤 `qa/hub-story-runs-on-kit.run.sh` 재실행):

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | `PASS E1: new Story page kit line "kit 0.5.3으로 진행합니다"`, `PASS E1: ... switch "직접 수행", off: <input type="checkbox" role="switch" name="direct" ...>` |
| E2 | script | PASS (Hub side only) | The PL's Office was played through the link API, so no AI wrote the split. Evidence: AI order app-fe→app-be became `shares in the PL's order: app-be app-fe`; `seg shows "실행 Office: 담당 QA 담당"` and `"실행 Office: PL Office"`; the edited line `"쿠폰 화면에 만료 3일 전 알림 배너를 보여 준다 (PL이 고침)"` was kept; `이대로 시작` form is there. The real split by the PL Office's AI was not run (see 6절). |
| E3 | script | PASS (Hub side) | `1. app-be 시작 대기 · 실행 Office: 담당 QA 담당`, `2. app-fe 대기 · 앞 레포 몫이 수락되면 시작합니다.`; `the kit's first message shown verbatim (275 bytes)`; `first request line: /pazmo-story-to-dev:story 쿠폰 만료 알림을 보내는 API와 스케줄을 만든다`; answer box and 보내기 present. In a real kit turn (E11 runs) the kit's words reached /plans/<id>: `PASS E11: /plans/<id> shows the share's reported turn: "Now the report."` |
| E4 | script | PASS (Hub side); commit-before-approval not run | `seg shows "1. app-be 계획 승인 대기"`, `the kit's plan shown verbatim (2083 bytes)`, 계획 승인 sends `승인`, then `1. app-be 만들고 확인`. Small path: `2. app-fe 만들고 확인`, the small line shown verbatim, no approve form. A real small turn (run 3) ended with `stage=review branch=story/readme-period-be commit=41a798c review=kit의 보고(최종 리뷰 파일 없음)`. "No commit before 계획 승인" needs a live medium turn and was not run. |
| E5 | script | PASS (Hub side); push and PR merge not run | The review doc is shown verbatim with sections 1–6 and the 수락 / 고쳐서 수락 / 방향이 다름 forms; `고쳐서 수락: 배너 문구를 고쳐 주세요` reached the kit. After 수락: `수락됨 · 커밋 abbbbbbbbbbb`, `2. app-fe 시작 대기`, `머지됨: https://example.test/team/app-be/pull/7`. app-fe's share record names app-be's commit, plan and review, and the real `kitFirstRequest` output names `커밋 abbb…`, `계획 /prev/…/docs/stories/coupon-expiry.md`, `최종 리뷰 /prev/…review.md`; that request is shown verbatim. |
| E6 | script | PASS | `page shows "· 직접 수행"`; split rows `실행 Office: PL Office` for app-be (which has a non-PL owner) and `PL Office · AI 제안에 없던 레포`; app-be taken out, app-fe added, `one share`; `the PL's Office (app-fe link) leased p6's app-fe share` |
| E7 | script | PASS | `the Hub showed 0.6.0 608 s after the commit, with no restart`; `kit-files 76db7e1: 200, version 0.5.3` still served |
| E8 | script | PASS | `kit 0.6.0은 이 허브와 맞지 않습니다: 최종 리뷰 틀(skills/story/assets/REVIEW.md)에 Accepted를 적는 Status: 줄이 없습니다.`; current stays 0.5.3 76db7e1; refused files 404 |
| E9 | script | PASS | `app-be box: "담당 QA 담당의 Mac이 꺼져 있습니다(마지막 확인 3분 전). 켜지면 이어서 합니다."`; after a heartbeat the line is gone, then `시작하는 중 / kit 세션을 시작하고 있습니다.` |
| E10 | script | PASS | 3 old plans show `옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요` with cancel and no retry; title, request, questions, repos and PL kept; `plan-next: 200 {"lease":null}` |
| E11 | script | PASS | install.sh has no plugin or kit. Kit container: internal network only, read-only /prev /kit /kit-ca, no token in env or inspect, direct egress blocked, proxy allows only the three hosts, `git push ... refused: could not read Username`. In 3 real kit turns with the test claude token: no token in the turn result or Hub data, nothing left over, the Mac-side home has no .claude. |
| Unchanged: PL answers and approves | script | PASS | owner posting send/approve/review: `403` each; owner page shows `의 답을 기다립니다.` and no form |
| Unchanged: no claude plugin on members' Macs | script | PASS | E11: install line above |
| Unchanged: push and merge outside the kit session | script | PASS (push refused in the container) | `git push --dry-run origin from the kit container refused` |
| Unchanged: finished and board Stories look as now; story hash | — | not run | no old-engine Story on a local copy; `src/core/story-hash.ts` is not in `git diff dd74974...HEAD` |
| Unchanged (T9/F7): failed merge on the board | script | PASS | `머지하지 못했습니다: PR을 머지하지 못했습니다: …`, a 다시 하기 form, `/board` shows `머지 실패` |
| 2차 (리뷰 수정 5dca7d7 뒤: E1–E10, Unchanged, states, a11y) | script | PASS 171, FAIL 0, SKIP 1 | `bash qa/hub-story-runs-on-kit.run.sh` exit 0; PASS lines E1 2, E2 14, E3 19, E4 21, E5 36, E6 10, E7 6 (`the Hub showed 0.6.0 613 s after the commit, with no restart`), E8 7, E9 5, E10 13, Unchanged 9, states 20, a11y 5 (`0 violations found` on new-story and plan states split, talk, review, done); `SKIP quality:a11y-scan plan /plans/…: the scan did not start: … DevToolsActivePort file doesn't exist` (1차에서는 PASS); `Left running: none`. E11 not rerun (6절). |

- 품질: 접근성 위반 0 (기준 0; `/projects/<id>/new-story`와 `/plans/<id>` 5상태(split, talk, plan, review, done), axe 4.14.0; `/stories/<id>`는 실행 안 함) · 키보드 PASS (직접 수행 → 기획 시작, 나누기 체크·순서·한 줄·이대로 시작, 답 칸·보내기, 계획 승인, 수락·고쳐서 수락·방향이 다름; 초점 링 보임, 가려지지 않음; Escape: 해당 없음, 겹치는 창 없음) · 좁은 화면 PASS (320 px와 page zoom 2, 가로 스크롤·잘린 글 없음; 레포 칸 2개로 확인, 3개는 실행 안 함) · 상태 PASS (나누기 대기·나누는 중·멈춤과 다시 시도; kit가 쓰고 있습니다·멈춤과 다시 하기·쓴 답 남음; 옛 차례의 보내기는 409와 "그사이 기획이 바뀌어…", 쓴 답 남음) · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0 (HEAD ec81bba와 5dca7d7 모두) · 하드코딩 문구: 해당 없음(계획에 언어 목록 없음, 번역 파일 없음)
- 실제 Office (QA 허브, 3차 4ba2e34 · 4차 628f680; 시험 컨테이너 Office 두 대(PL, QA 팀원), kit 0.5.3 github.com 76db7e1):

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E2 | agent | PASS | PL Office 기록 `kit plan adcee685…: leased for its repo split` → `posted proposal (2 repos)`, 시작 약 25초 뒤 제안이 `/plans/<id>`에; AI 줄 be "README.md 끝에 'Pazmo QA 시험용' 안내 문장 한 줄 추가"·fe "…동일한…", `실행 Office: PL Office`·`실행 Office: 담당 QA 팀원`; 이대로 시작 303 뒤 `1. pazmo-story-test-be 시작 대기`·`2. pazmo-story-test-fe 대기 … 앞 레포 몫이 수락되면 시작합니다.` |
| E3 | agent | PASS | `turn 1 starts (start)` → `turn … ended at plan`(약 2분), kit의 첫 말 그대로("…중간(medium) 크기로 분류했습니다 … 이대로 진행해도 될까요?")와 보내기; 2·3·4차례는 kit 컨테이너 안 `claude -p … --plugin-dir /kit … --resume 4eaf91c3-…`(state.json의 sessionId); fe 몫은 QA 팀원 Office에서 같은 방식으로 돎 |
| E4 | agent | 일부 | 3차: 보내기 → 다음 말, 계획 글 `docs/stories/payment-limit-500000.md` 그대로, 승인 전 `rev-list --count 9037f58..HEAD` = 0(차례 1·2 뒤), 승인 뒤 커밋 3개; 이때 "만들고 확인"이 안 보여 FAIL → 4c5f211(D38)로 고침. 4차: 계획 승인 14:20:22 → 같은 시각 `1. pazmo-story-test-be 만들고 확인`, kit 첫 커밋 69efb52 14:20:33(승인 뒤), 14:24:51 최종 리뷰; 작은 작업 fe: 14:25:58 시작하는 중 → 14:26:39 `만들고 확인 … kit가 쓰고 있습니다.`(Office `turn 1 is building`) → 14:26:56 최종 리뷰. FAIL 남음: "작은 작업(바로 진행): 지금 → 바뀐 뒤" 줄이 화면에 없음 — kit는 이 줄을 차례 중간에 말하고 Office는 차례의 마지막 결과만 넘김(`src/team/kit-session.ts:16`, `:1206`) |
| E5 | agent | PASS | 수락 → `merged into qa/hub-story-runs-on-kit (…/pazmo-story-test-be/pull/19)`, head `story/readme-qa-test-notice-66b91668`, 머지 커밋 9037f58(부모 b66f4e2, cd29473); 화면 `수락됨 · 커밋 cd2947385bc2 머지됨: …/pull/19 · 머지 커밋 9037f5827401`; 이어 fe 몫이 QA 팀원 Office에서 시작, 첫 요청에 `- 1. pazmo-story-test-be (/prev/pazmo-story-test-be): 커밋 cd2947385bc2…`와 be의 kit 보고; fe PR #3 머지(5e8906d), `4/4단계 · 모두 수락`; 중간 작업 PR be#20 머지(1d13dc0); 두 레포 main 그대로 |
| E9 | agent | PASS | QA 팀원 시험 VM을 13:25:27에 끔 → 13:27:53 fe 칸 `담당 QA 팀원의 Mac이 꺼져 있습니다(마지막 확인 3분 전). 켜지면 이어서 합니다.` → 13:28:33 켬 → `Office 4ba2e34 켜짐` → `kit share 5507c2a2… leased` → 13:29:08 `시작하는 중` → 13:29:55 차례 끝 |
| 4차 허브 쪽 (`QA_ONLY=FLOW`) | script | PASS 147, FAIL 0 | 새 줄 `PASS E4: seg shows "1. app-be 만들고 확인"`(계획 승인 직후, 보고 전), `PASS E4: seg shows "2. app-fe 만들고 확인"`과 `HTML has no /send"`(`kit-share-progress` 뒤) |

- 테스트: 전체 2396/2401 (4차, 628f680; 건너뜀 1 = 실제 docker 시험), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 (6절). 2차 (5dca7d7): 2391/2396.
- (이전) 테스트: 전체 2391/2396 (2차, 5dca7d7; 건너뜀 1 = 실제 docker 시험, `PAZMO_KIT_DOCKER_TEST=1`일 때만), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 (6절). 1차(a0ce1c8): 2384/2390, 실패 5 = 기준 실패 4 + `tests/team-executor.test.mjs` "a verified change that still holds conflict markers…" 1건(부하 중 실패, 그 파일만 다시 돌리면 41/41 통과)
- 보안: 지적 없음; 스캐너 ran, partial: 코드 약점 검사 엔진이 파일 하나를 끝내지 못함(스캐너가 파일 이름을 주지 않음), security-review ran. 리뷰 수정(a0ce1c8...5dca7d7)에 다시 돌린 스캐너: complete, 새 항목 0. E4 수정(1218b4c...628f680)에 다시 돌린 스캐너: complete, 새 항목 0. 기준 아래 강화 제안 1건(남김): `kitHooks`가 kit plugin.json의 `hooks` 경로에서 `..`를 받음 — kit는 허브가 믿는 출처에서만 오고 JSON을 읽어 허용 목록을 만들 뿐이라 공격 경로를 찾지 못함
- 리뷰 (code-review medium, 9건): 고침 6 (5dca7d7) — R1 `src/team/kit-session.ts` runTurn: 깨진 hooks.json·세션 기록이 차례 실패(KIT_HOOKS_UNREADABLE·KIT_STATE_UNREADABLE)로 돌아옴(전에는 lane이 로그만 남기고 몫이 그 자리에 멈춤); R2 같은 파일: 세션이 보이는 순간 `started` 기록(전에는 첫 차례 중 Office가 죽으면 같은 `--session-id`로 다시 열어 매번 실패); R3 같은 파일: 차례 시작 전에 그 몫의 앞 차례 컨테이너·프록시·네트워크를 지움; R4 `src/hub/kit-plan-store.ts:397` 제목의 제어 문자를 공백으로(전에는 붙여 넣은 탭 하나로 레포 나누기가 매번 실패); R6 `src/hub/server.ts:726` 다른 기획의 몫 버튼은 404; R9 `src/hub/kit.ts` 받아들인 kit의 파일 폴더가 없으면 다시 받고 검사 / 사람 몫 2 (5절: R7, R8) / 남김 1 — R5 `src/hub/kit-plan-store.ts:557`: 수락 차례가 실패한 뒤 다시 하기를 누르면 최종 리뷰로 돌아와 PL이 수락을 한 번 더 눌러야 하고 kit에도 수락이 두 번 감; 고치면 PL이 보는 흐름(두 번째 수락이 없어짐)이 바뀌어 남김, 잃는 것은 없음
- QA 스크립트: qa/hub-story-runs-on-kit.sh, qa/hub-story-runs-on-kit.run.sh

## 5 사람이 정할 것
- F1. 배포한 허브에 `git`과 kit 출처(github.com)로 나가는 길이 필요함. 회사 허브 이미지에 git이 있는지, github.com에 닿는지는 확인 안 함. 선택: (가) 배포 때 확인(O8), (나) 닿는 미러를 `PAZMO_HUB_KIT_SOURCE`로 둠. 둘 다 안 되면 그 허브는 kit를 받지 못하고 새 Story를 시작할 수 없음. 막은 것: 없음(회사 허브 배포 때).
- F3. 레포 몫의 실행 Office는 이대로 시작 때 정해짐(D14). 그 담당자가 몫이 끝나기 전에 레포 담당에서 빠지거나 팀을 떠나면 어느 Office도 그 몫을 가져가지 못하고 그 자리에 머묾; 예시에 없음. 선택: (가) 관리자가 담당을 되돌릴 때까지 둠(PL은 취소 가능), (나) PL이 그 몫의 다른 담당자를 고름, (다) 다음 리스 때 D14 규칙으로 다시 고름. 막은 것: 없음.
- F8. `team upload`의 거절 문장이 아직 `/story-qa`를 쓰라고 함(kit 0.5.x에는 없음; `src/team/upload.ts:95, 162, 182, 188`; 이 작업 전부터 그렇고 O2가 `team upload`를 그대로 둠). 선택: (가) story-qa 모양을 설명하고 `/story` 계획은 허브 웹 새 Story로 가라고 고침, (나) Epic 3(O2)까지 둠. 막은 것: 없음.
- kit의 시크릿 스캔이 kit 세션에서 돌지 못함(QA의 실제 kit 차례마다 "gitleaks 다운로드 실패" → kit 최종 리뷰의 "확인하지 못한 것: 시크릿 스캔"). gitleaks를 받는 주소가 H2 허용 목록(D28, `src/team/kit-proxy.cjs`)에 없기 때문. 선택: (가) 그 주소를 허용 목록에 더함(H2를 바꿈), (나) Office 이미지에 gitleaks를 미리 넣음, (다) 그대로 두고 kit 리뷰에 남게 함. 막은 것: 없음.
- R7 [결정과 충돌] `src/runners/repo-split.ts:122`: 한국어 요청에서 AI가 한 레포 줄을 영어로만 쓰면(예: "Add GET /coupons endpoint") 제안 전체가 거절되고 PL은 다시 시도만 할 수 있음. 고치려면 D24("요청이 한국어면 한국어 줄")를 바꿔야 함. 선택: (가) D24 유지, (나) 한 줄이라도 한글이면 받거나 거절된 줄을 실패 문장에 넣음.
- R8 [결정과 충돌] `src/hub/kit-plan-store.ts:824` (shareNext): 한 담당자 Office의 같은 레포에 두 기획의 몫이 있으면, 앞 기획의 몫이 PL의 계획 승인을 며칠 기다리는 동안 뒤 기획의 몫은 그 Mac이 켜져 있어도 "시작 대기"에 머묾(리스가 세션 내내 유지되고 Office는 한 번에 한 몫, D29). 선택: (가) 그대로, (나) PL을 기다리는 몫은 리스를 놓아 다른 몫이 돌게 함, (다) 최소한 막힌 칸에 "다른 기획의 레포 몫 뒤에서 기다립니다"를 보임.

- E4 [두 번 고쳐도 실패]: 작은 작업에서 "작은 작업(바로 진행): 지금 → 바뀐 뒤" 줄이 화면에 나오지 않음(4차 실제 Office). kit는 이 줄을 차례 중간에 말하고(kit 직접 진행 1단계), Office는 차례의 마지막 결과만 허브로 넘김(`src/team/kit-session.ts:16`, `:1206`); 화면에는 kit의 마지막 보고("변경: … 머지: 브랜치 …")만 보임. 선택: (가) Office가 한 차례의 kit 말을 모두 순서대로 넘김(작은 고침, kit 글은 그대로), (나) E4의 이 문장을 "작은 작업은 kit의 보고가 최종 리뷰로 보인다"로 고침.

## 6 확인하지 못한 것
- 실제 Office에서 같은 Story의 두 번째 몫 첫 요청에 앞 몫의 계획 파일 경로가 들어가는 경우: 실제로 돌린 두 레포 Story는 작은 작업(계획 파일 없음)이었고 중간 작업은 be 하나였음. 첫 차례의 `--session-id`는 기록을 못 잡음(같은 id가 state.json에 있음).
- 시험 중 13:xx~14:18 사이 이 Mac과 시험 Office에서 QA 허브 주소 DNS가 실패함(`ENOTFOUND`); Office가 리스를 잃었다가(`404 KIT_GONE`) 다시 잡고 이어서 돎.
- 시험 PL Office가 옛 QA 데이터의 Story 머지를 주기마다 다시 시도하며 실패(`GIT_FAILED: … refs/heads/feature/story-22/base`): 옛 엔진 데이터, 이 기획과 무관.
- kit 차례 안에서 kit가 "원격(main) 접속 불가"로 로컬 기준에서 브랜치를 땀: kit 컨테이너에 GitHub 인증이 없기 때문(D2); 앞 레포·기준 코드는 Office가 넣어 줌.
- E11의 실제 docker 실행은 리뷰 수정(R1–R3, 5dca7d7) 뒤 다시 하지 않음: 시험 VM(/tmp/pq)을 QA가 지웠음. 수정은 tests/team-kit-session.test.mjs로만 확인.
- QA 허브 `pazmo-hub-qa`는 지금 이 브랜치 628f680(`PAZMO_OFFICE_COMMIT=628f680…`)로 돈다. 전에는 a0831f9(container-office-followups)였으므로 그 허브에 기대는 다른 세션은 바뀐 것을 보게 됨. QA 허브에 남은 것: 시험 프로젝트 "QA hub-story-runs-on-kit live", 기획 A·B·C와 4차 기획 둘(최종 리뷰에서 답하지 않은 채), fe 레포 등록과 담당 변경(qa-member2의 `qa-q13-be` 담당을 관리자에게), PL·QA 팀원의 Mac 짝은 지워진 시험 VM을 가리킴.
- 시험 레포 `syjkim0125/pazmo-story-test-be`·`-fe`의 브랜치 `qa/hub-story-runs-on-kit`에 PR be#19·#20, fe#3이 머지됨(main·dev는 그대로).
- Unchanged "이미 끝난 Story와 보드에 있는 Story는 지금처럼 보인다": 로컬 데이터에 옛 엔진 Story가 없어 실행 안 함(Story 해시 `src/core/story-hash.ts`는 이 브랜치에서 바뀌지 않음). `/stories/<id>` 접근성 검사도 같은 이유로 실행 안 함.
- 좁은 화면의 레포 칸 3개: 시험 프로젝트에 레포가 2개라 실행 안 함.
- 2차 실행의 계획 단계(`/plans/<id>` plan 상태) 접근성 검사: 브라우저가 뜨지 않아 실행 안 함(1차에서는 0 위반). 리뷰 수정은 그 화면을 바꾸지 않음. 키보드·좁은 화면 검사는 리뷰 수정 뒤 다시 하지 않음(화면 변경 없음).
- 화면 읽기 프로그램으로 E2~E5 흐름 끝까지 하기: 사람이 최종 리뷰 때.
- 스캐너 partial: 코드 약점 검사 엔진이 파일 하나를 끝내지 못함(파일 이름 없음).
- 전체 테스트에서 기준 커밋(dd74974)에서도 실패하는 4건(이 Mac의 node 경로·지역 시간대): `tests/claude-plugins.test.mjs` "the refusal names each plugin once…", `tests/hub-board-page.test.mjs` "U45", `tests/hub-design-invariants.test.mjs` 날짜 2건.
- D36의 이유 줄에 출처 주소가 보이는 것: 출처 주소에 사용자 정보가 있으면 허브가 뜨지 않으므로(`src/hub/kit.ts:81`, tests/hub-kit.test.mjs) 비밀번호는 보이지 않음; 사설 미러 주소 자체는 새 Story 화면을 여는 누구에게나 보임.
- kit 0.5.3 이후 버전의 hook 적는 방식이 바뀌면 D27 검사가 그 버전을 멈출 수 있음: 출시 뒤에만 앎.
- 성공 지표(모든 레포 몫이 수락까지 간 비율, 걸린 시간)와 실제 사용 성능: 출시 뒤에만.

## 7 판단
수락 (2026-12-04, 사람: "수락"). 3절의 결정은 모두 유지. 5절의 항목(E4 작은 작업 줄, F1, F3, F8, 시크릿 스캔, R7, R8)은 이 수락에서 고르지 않았으므로 열린 채 남는다.

---
Status: Accepted
