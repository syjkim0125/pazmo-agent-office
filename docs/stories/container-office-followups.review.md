# 최종 리뷰: 컨테이너 Office로 옮긴 뒤 남은 안내·상태 글자와 멈춤을 바로잡는다

Plan: docs/stories/container-office-followups.md
열어 보기: `bash qa/container-office-followups.run.sh --serve` (router-mode 허브 사본과 시험 팀원 세션을 보내는 프록시를 띄우고 주소를 출력; E1·E2 화면). E3~E6은 `docs/qa.md`의 QA 허브와 시험 홈 컨테이너 Office가 필요하다(`--container`).

## 1 의도
- 왜: office-in-container Epic(2026-12-03 수락)은 팀원 Office를 이미지 안에서 돌리게 했지만, 최종 리뷰에서 다섯 가지를 뒤로 미뤘다.
- 결과: 사람이 고르는 항목마다, 컨테이너 Mac의 팀원과 PL이 보는 글자가 실제 상태와 실제로 할 수 있는 일을 말하고, 멈춘 Task가 멈췄다고 보인다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨(F1 (a)로 고친 E5 기준: 바로 다음 시도·세 번이면 `멈춤(실패)`와 이유·실행 칸 풀림, PL이 취소하자 12초 뒤 다음 Task) · E6 됨
- 더한 것: QA 전용 설정 `PAZMO_QA_ENGINEER_MS`(설치 한 줄이 검사해 Office에 넘김, D3). 한도를 넘긴 실행이 엔진의 실행 칸을 붙들지 않게 함(D2; 전에는 두 번 넘기면 그 repo의 다음 구현이 시작되지 못함)
- 뺀 것: 없음

## 2 해 보기
1. (E1) `--serve` 주소에서 맡은 팀원으로 `RUNNER_LOGIN`으로 멈춘 Task 화면 → `Mac의 AI 로그인이 풀렸습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요.`, `내 Mac 화면`은 `/mac` 링크. PL로 보면 첫 문장과 `맡은 사람이 다시 시도할 수 있습니다…`, 링크 없음   [ ]
2. (E2) 결과를 승인한 Story의 화면과 `/tasks` → 머리 글자와 Story 줄이 `머지 중`, 단계 줄은 `승인 대기`   [ ]
3. (E3) 컨테이너 Office의 Claude API 연결을 막은 동안 `/mac` → `실행기 준비됨 아직: Claude에 연결하지 못합니다…`, Office 기록의 claude 확인은 1분에 한 번 이하   [ ]
4. (E4) 허브 연결이 없는 repo가 있는 컨테이너 Office의 `docker logs` → `not claiming yet: no Hub link yet; 허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`   [ ]
5. (E5) `PAZMO_QA_ENGINEER_MS=60000`으로 1분 넘게 구현하는 Task → 약 1분마다 다음 시도, 세 번째 뒤 Task 화면에 `멈춤(실패)`와 `AI 구현이 한 번에 쓸 수 있는 시간(10분)을 넘겨 멈췄습니다. 메모로 범위를 좁혀 다시 시도하세요.`   [ ]
6. (E6) 운영 한도에서 약 6분 구현하는 Task → 4분에 잘리지 않고 `진행 중(리뷰)`로 넘어감   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 한도를 넘겨 끝난 구현 실행은 엔진 실행 칸을 풀고 바로 멈춤으로 봄(`unknown`으로 칸을 붙드는 지금 규칙 대신, 닫혔다고 보고된 Engineer만). 틀렸다면 한도를 넘긴 Task가 `진행 중(구현)`으로 오래 남거나, 두 번 넘긴 뒤 그 repo의 다음 Task가 시작되지 않거나, 넘긴 실행의 변경이 PR에 들어감. 확인: 해 보기 5번.   유지
- D3. 구현 실행 한도 600초, 리뷰는 240초 그대로, QA만 `PAZMO_QA_ENGINEER_MS`로 줄임. 틀렸다면 검증 명령이 많은 Task가 세 번째 시도 전에 `TIME_BUDGET`으로 멈춤(구현 세 번이 Task 예산 60분 중 30분을 예약함). 확인: 해 보기 6번.   유지
- D1. 실행기 확인에서 `ok`가 아닌 답을 1분 담아 둠(D9의 "거절은 매번 다시 봄"을 바꿈). 틀렸다면 네트워크가 돌아온 뒤 `/mac`이 1분 넘게 더 `아직`이거나, 설치 한 줄을 다시 실행해도 1분을 기다림. 확인: 해 보기 3번.   유지
- D4. Task 화면의 `내 Mac 화면` 링크는 맡은 팀원에게만, `머지 중`은 Story 보드 카드와 같은 판단(D33; 사람이 머지할 PR이 남았을 때도 `머지 중`). 틀렸다면 PL 화면에 `/mac` 링크가 있거나 화면마다 글자가 다름. 확인: 해 보기 1·2번.   유지
- 나머지: docs/stories/container-office-followups.decisions.md

## 4 근거
- 예시: E1 → `src/hub/story-pages.ts` `FAILURES`(RUNNER_LOGIN·RUNNER_NOT_READY), `linkMacScreen`; tests/hub-story-pages.test.mjs "container-office-followups E1" · E2 → `src/hub/story-pages.ts` `storyWord`, `storyPage` 머리, `src/hub/board-pages.ts` `storyPill`; tests/hub-board-page.test.mjs "container-office-followups E2" · E3 → `src/runtime/container-runner.ts` `NOT_OK_RECHECK_MS`; tests/container-runner.test.mjs · E4 → `src/team/office.ts` `why()`; tests/team-office.test.mjs "container-office-followups E4" · E5 → `src/core/handoffs.ts` `finish`, `src/core/budgets.ts` `closedPastDeadline`·`releaseClosedPastDeadline`, `src/runners/engineer.ts`, `FAILURES`의 DEADLINE_EXCEEDED 줄; tests/handoffs.test.mjs "container-office-followups E5" · E6 → `src/runtime/live.ts` `ENGINEER_RUN_MS`·`taskRunMs`; tests/runner-jobs.test.mjs "container-office-followups E6"
- QA (local + QA 허브, 시험 홈 컨테이너 Office):

| 시나리오 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | `PASS E1: member /tasks/<A>: "Mac의 AI 로그인이 풀렸습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요." with 내 Mac 화면 → /mac`. The PL sees "Mac의 AI 로그인이 풀렸습니다. 맡은 사람이 다시 시도할 수 있습니다. 오래 멈춰 있으면 풀 수 있습니다." with no /mac link. RUNNER_NOT_READY gives the expected text with the link for its assignee (the PL) and the first sentence plus "…PL이 풀 수 있습니다." with no link for the other member. |
| E2 | script | PASS | After approval, as both the PL and the member: `Story page head: "머지 중" (pill run)`, `Story page step: "승인 대기"`, `/tasks Story #1 row: "머지 중" (pill run)`. The same holds after a handed PR and after a merge `problem` report. After merged + done: head and /tasks row show "완료" (pill done). |
| E3 | agent | PASS | QA container Office with its Claude API address REJECTed in the VM. /mac showed `실행기 준비됨 아직: Claude에 연결하지 못합니다. Mac의 네트워크가 연결되면 통과합니다.` The script check `E3: 2 probe starts in 328 s, gaps 181s` (Office probes started at +5, +158, +339, +519 s; each began 63–91 s after the previous one ended). After a token change the next check started 33 s after the change and 36 s after the previous check ended. With the real token back and the network open it started 11 s later, and /mac passed 72 s after the fix. |
| E4 | agent | PASS | `team: /home/node/.local/share/pazmo-agent-office/repos/pazmo-story-test-be: not claiming yet: no Hub link yet; 허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.` State reached by removing the repo's hub-link.json and restarting the container while the Hub was REJECTed for it. |
| E5 | agent | 일부 | (1) On a0831f9: the Engineer lease hit its deadline (`engineer unknown 600000 … DEADLINE_EXCEEDED`), the handoff stayed `running`, and the Hub still showed 진행 중(구현) 6 min after the deadline. Cause: a lease read (`list`/status poll) expires the lease before the supervisor's closed report arrives, so the late path never runs. Fixed in 70d22e9. (2) After the fix, with `PAZMO_QA_ENGINEER_MS=60000`: `attempt 1 of 3 failed (구현이 멈췄습니다: DEADLINE_EXCEEDED); starting again` 60 s after building began, the same for attempt 2, attempt 3 → `reported failed to the Hub`. The script check `PASS E5: … "멈춤(실패)", "AI 구현이 한 번에 쓸 수 있는 시간(10분)을 넘겨 멈췄습니다. 메모로 범위를 좁혀 다시 시도하세요."`; all three leases `released`, handoffs `human_required DEADLINE_EXCEEDED`. (3) Still failing: "claim을 풀어 PL의 머지와 다음 일을 막지 않는다". After the failed report the Office keeps an open claim record (`team_claims` state open, phase failed) until the Task is rerun or cancelled. canRunStory (src/team/office.ts:939) then holds the PL merge finisher and every new claim. The Hub also keeps the failed Task as the member's open Task (src/hub/story-store.ts:1103-1165). The next Task was taken 12 s after the PL cancelled the failed one, and not before. |
| E6 | agent | PASS | On a0831f9 at the production limit: the Task was 진행 중(구현) from 16:29:56, then `PASS E6: Task …: "진행 중(리뷰)"` at 16:35:47 (Engineer run about 5 m 51 s; lease `timeout_ms 600000`, released). A run of two `sleep 540`: its lease reached its 600 s deadline (07:47:26Z) and the role container was gone, so the run was cut. The cut at the production 600 s was not rerun on 70d22e9; the 60 s cut was (E5). |
| U: 쉬는 중 (D30) | script | PASS | `PASS U:resting: member /tasks/<A>: "Mac의 실행기가 준비되지 않아 쉬는 중입니다."` and the same on /me. `"AI 사용 한도라 쉬는 중입니다."` on the Task page and /me. |
| U: other stop reasons | script | PASS | RUNNER_LIMIT, RUNNER_BILLING and BUILD_TIMEOUT each show the exact plan text on the Task page, with no /mac link. |
| U: board card, 확인할 것, chip, 승인 전 | script | PASS | Before approval: `Story board card: "승인 대기" in column awaiting_g4`, `approval listed=1, need chip=1`, and the Story head and /tasks row show "승인 대기" (pill need). After approval: `"머지 중" in column awaiting_g4`, `approval listed=0, need chip=0`. After done: `"완료" in column done`. |
| U: /mac four rows; first check; 6 h `ok` hold | agent | 일부 | The runner row's network wording and the "통과" rows were seen. A runner check ran at Office start (a probe at +5 s after restart). The full wording of all four rows and the 6 h `ok` hold were not checked. |
| U: Office outside a container | agent | PASS | `team: <tmp>/repo: not claiming yet: no Hub link yet; connect it with pazmo-office hub-link --project <tmp>/repo` |

- 품질: 접근성 위반 0 (기준 0; Task 화면 팀원·PL, Story 화면, `/tasks`) · 키보드 PASS(`내 Mac 화면`이 10번째 Tab, 3px 외곽선) · 좁은 화면 PASS(320px·확대 2배에서 가로 스크롤 없음; 글자만 200%는 px CSS라 페이지 확대로 봄) · 상태 해당 없음 · 성능 해당 없음 · 코드 건강: `npm run typecheck` exit 0, 이 저장소에는 lint 명령이 없음
- 테스트: 전체 2306/2306, 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0 (8e3c06d, `npm test` exit 0; 첫 회 a0831f9는 2304/2305로 새 E5 시험이 20ms 한도에 기대어 부하에서 실패, 70d22e9에서 고침; `npm run typecheck` exit 0)
- 보안: 지적 없음; 스캐너 ran(base 3edbfa6, complete, new 0), security-review ran(확실도 8 이상 없음). QA 수정 뒤 스캐너 다시(base a0831f9): ran, complete, new 0
- 리뷰(4건): 고침 1 — 마감과 supervisor 보고 사이에 다른 읽기가 lease를 `unknown`으로 바꾸면 E5가 동작하지 않음(70d22e9, QA에서도 같은 원인으로 실패한 뒤 고쳐 통과). 남김 3 — 마감이 지난 뒤 handle이 맞지 않는 보고가 오면 그 lease가 다음 읽기까지 `running`으로 남음(다음 lease 읽기가 곧 `unknown`으로 바꾸고, 엔진 칸은 그때까지만 잡힘); QA 설정으로 한도를 줄여도 이유 글자가 "(10분)"(계획 E5의 글자, 운영 한도와 같음); 사람이 머지할 PR이 남았을 때도 `머지 중`(D33과 계획 E2가 그렇게 정함)
- QA 스크립트: qa/container-office-followups.sh, qa/container-office-followups.run.sh

## 5 사람이 정할 것
- E5 [예시가 틀린 듯]: (decisions F1) E5의 "claim을 풀어 PL의 머지와 다음 일을 막지 않는다"는 지금 구조와 맞지 않는다: 실패를 보고한 Task는 다시 시도하거나 PL이 풀거나 취소할 때까지 그 팀원의 열린 Task로 남고 PL의 머지와 새 일을 막는다(이 브랜치 전에도 실패한 모든 Task가 같음). (a) 그대로 두고 E5의 그 문장을 "`멈춤(실패)`로 보이고, 다시 시도하거나 PL이 풀면 다음 일로 넘어간다"로 고침 / (b) 실패한 Task가 열린 일에서 빠지게 바꿈(허브 사람당 하나 규칙, Office claim 기록, PL 머지 조건을 바꾸는 별도 Story). 막은 것: E5의 그 문장만. → 답: (a) (syjkim0125, 2026-12-03). 계획 E5를 고침.

## 6 확인하지 못한 것
- `qa/container-office-followups.run.sh --container` 전체를 한 번에 돌리지 않음(그 단계들은 손으로 돌림).
- 운영 한도 600초에서 잘리는 실행을 70d22e9(수정 뒤)에서 다시 보지 않음(수정 전 a0831f9에서 잘림을 봄, 수정 뒤에는 60초 한도로 E5를 봄).
- `/mac` 네 칸 문구 전체와 `ok` 답의 6시간 유지.
- 화면 낭독기: 최종 리뷰에서 사람이 VoiceOver로 E1 이유와 링크를 읽음.
- 리뷰 칸에 적은 대로, 구현 세 번이 Task 예산 60분 중 30분을 예약하므로 검증 명령이 많은 Task는 전보다 일찍 `TIME_BUDGET`에 걸릴 수 있음(실제 Task로 보지 않음).
- QA 중 본 것(이번 범위 밖): 켜진 Office는 repo 연결 파일이 없어지면 허브가 돌아와도 다시 만들지 않음(`src/team/office.ts:836`, 컨테이너를 다시 켤 때까지 4분 넘게 "no Hub link"); QA 허브의 옛 승인 Story #22가 PL Office의 머지를 매번 `GIT_FAILED`로 시도함.
- 남은 시험 데이터: QA 허브 "QA 시험 pazmo-story-test-be"의 Story #49·#52·#55·#58(Task 취소됨)과 시험 repo의 `feature/story-<N>/base` 브랜치. QA 허브 시험 관리자·PL 비밀번호를 QA 중 새로 정함(저장소 밖 scratchpad에만 있음). QA 허브는 이 브랜치(70d22e9)를 알리는 상태로 배포돼 있음.

## 7 판단
수락 (syjkim0125, 2026-12-03): "F1 (a)로 수락". D1~D4 유지.

---
Status: Accepted
