# 최종 리뷰: 허브에서 내 차례가 기다리면, Mac claude 새 대화 첫 답에서 무엇이 며칠째 기다리는지 알게 된다

Plan: docs/stories/my-turn-on-hub.md
열어 보기: `bash qa/my-turn-on-hub.run.sh --serve` (router-mode 허브 사본에 시험 PL·시험 Mac·기다리는 kit 기획(2일 전)·다른 사람의 기획을 만들고, PL로 로그인된 프록시 뒤에 둡니다. 출력된 주소를 브라우저에서 엽니다. 멈추면 정리됩니다.)

## 1 의도
- 왜:
  - 사람 차례는 허브 보드(`/`) 맨 위 **확인할 것**에만 나온다(`src/hub/board-pages.ts:269`). 이대로 시작, kit이 기다리는 답, 계획 승인, 최종 리뷰, 멈춘 기획·몫, 머지 실패가 여기에 있다.
  - 허브를 열지 않으면 아무 데서도 알 수 없다. 허브는 메일·메신저·Mac 어디에도 알리지 않는다.
  - 확인할 것에도 그 차례가 언제부터 기다렸는지는 나오지 않는다.
  - 실제로 2026-12-14 16:14에 다시 올라온 차단 API 최종 리뷰는 2일 넘게 기다렸고, 그 전 기획은 이대로 시작을 하루 넘게 기다리다 취소됐다.
- 결과:
  - Mac Claude Code에서 새 대화를 시작하면, Claude의 첫 답 맨 앞에서 허브가 그 사람에게 기다리는 것과 며칠째인지를 듣는다.
  - 확인할 것의 각 항목에도 기다린 시간이 붙는다.
  - 무엇을 누를지는 지금처럼 허브 화면(또는 이미 있는 대화 명령)에서 한다. 알림은 그곳으로 데려가기만 한다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨 (E2–E5는 `claude -p` 대화로 확인했고, 대화형 터미널과 데스크톱 앱 Code 탭에서는 보지 않음: 6절)
- 더한 것:
  - 확인할 것이 50건을 넘으면 첫 줄은 전체 건수를 말하고, 49건 다음 줄에 `· 그 밖에 N건 — <허브 주소>/`가 붙음(D9, 코드 리뷰에서 더함).
  - Mac 명령 `~/.pazmo/bin/pazmo-office mac waiting`(D3): 훅이 부르는 길이지만 사람이 직접 쳐도 같은 줄이 나옴.
- 뺀 것: 없음

## 2 해 보기
`--serve`로 띄운 허브에서, 시험 PL로 로그인된 상태입니다.
1. (E1) 보드 `/` → **확인할 것**의 링크마다 제목(과 레포) 뒤에 `· 2일째`, `· 1일째`, `· 3시간째`, `· 방금` 중 하나가 붙어 있음. 예: `QA 차단 API app-be · 2일째`. 이유 문장(`kit의 최종 리뷰가 나왔습니다. …`)은 그대로.   [ ]
2. (E2) 이 Mac의 실제 Office가 켜진 상태에서, pazmo-office 플러그인이 켜진 Claude Code(터미널 `claude`, 그리고 데스크톱 앱 Code 탭)로 새 대화를 열고 "안녕"을 보냄 → 첫 답이 `허브에서 기다리는 것 N건:`과 보드의 확인할 것과 같은 순서의 줄들로 시작함(회사 허브에 기다리는 것이 있을 때).   [ ]
3. (E3) 기다리는 것이 없을 때 새 대화 → 허브 이야기가 없음.   [ ]
4. (E4) Office VM을 끈 채 새 대화 → 허브 이야기·오류 없이 평소처럼 시작하고, VM은 꺼진 채로 남음.   [ ]
5. (E5) 2번 대화를 `claude --continue`로 이어 가거나 `/clear` → 다시 말하지 않음.   [ ]
6. (E6) 다른 팀원의 기획이 보드와 첫 답 어디에도 없음. 토큰이 어디에도 보이지 않음.   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D1. 알림을 Claude Code가 직접 띄우는 `systemMessage`가 아니라, 새 대화 훅의 평문 출력으로 Claude에게 건네 "첫 답 맨 앞에 그대로 보여 주라"고 함 (스킬을 사람이 부르는 기존 방식, systemMessage 대신). 틀렸다면 기다리는 것이 있는데 첫 답이 `허브에서 기다리는 것 N건:`으로 시작하지 않음. 확인: 해 보기 2번.   유지
- D2. 새 대화(`startup`)에서만 묻고 `--resume`·`--continue`·`/clear`·압축 뒤에는 묻지 않음 (모든 SessionStart 대신). 틀렸다면 이어 하는 대화에서 줄이 다시 나옴. 확인: 해 보기 5번.   유지
- D3. `mac waiting`은 켜진 Office 컨테이너에만 묻고, VM이나 컨테이너가 꺼져 있으면 아무것도 켜지 않고 말없이 끝남 (`mac status`처럼 일회용 컨테이너를 띄우는 것 대신). 틀렸다면 Office가 꺼진 Mac에서 Claude Code를 열 때 컨테이너나 VM이 켜짐. 확인: 해 보기 4번.   유지
- D5. 기다린 시간은 저장된 시각으로 셈: kit 몫은 단계가 마지막으로 바뀐 때, 멈춘(held) Task는 마지막 heartbeat, 실패한 Task는 실패한 때, Story·웹 기획은 마지막 변경 (새 "기다린 시각" 칼럼 대신). 틀렸다면 아무도 손대지 않았는데 시간이 `방금`으로 돌아감(예: Office 재시작 뒤). 확인: 해 보기 1번을 Office 재시작 뒤 다시.   유지
- D6. 허브의 `GET /api/mac/waiting`(Mac 토큰)이 보드와 같은 함수(`waitingItems`)로 항목을 만듦 (`team plan status`의 kit 기획 목록 대신). 틀렸다면 같은 사람의 보드와 첫 답의 항목이 다름. 확인: 해 보기 1번과 2번을 나란히.   유지
- D8. 훅은 첫 줄이 `허브에서 기다리는 것 N건:`일 때만, 51줄·줄마다 4000바이트까지, 제어 문자를 지우고 건넴 (명령이 낸 것을 그대로 건네는 것 대신). 틀렸다면 확인할 것에 없는 줄을 Claude가 말함. 확인: 해 보기 2번.   유지
- D9. 50건이 넘으면 첫 줄은 전체 건수, 49건, 그리고 `· 그 밖에 N건 — <허브 주소>/` (처음 50건만 보이고 `50건`이라 하던 것 대신). 틀렸다면 50건 넘는 사람이 보드와 다른 건수를 들음. 확인: tests/team-mac-cli.test.mjs (실행 중인 앱에서는 만들지 않음).   유지
- 나머지(D4 4초 제한, D7 플러그인 hooks 폴더): docs/stories/my-turn-on-hub.decisions.md

## 4 근거
- 예시:
  - E1 → `src/hub/board-pages.ts:279` (`waitedFor`), `:294` (`waitingItems`, since), `:340` (`waitLink`), `src/hub/kit-plan-store.ts` (current·mergeFailed의 `updatedAt`), `src/hub/story-store.ts` (`stateAt`, `clock()`); tests/hub-board-page.test.mjs "my-turn-on-hub E1, E2, E6", tests/hub-kit-plan-pages.test.mjs
  - E2 → `src/hub/mac-api.ts:119`, `src/hub/server.ts:202`, `src/team/mac.ts:359` (`parseWaiting`), `src/cli/mac.ts:774` (`waitingLines`), `src/cli/index.ts` (`container mac-waiting`), `src/hub/installer.ts:774` (`mac_waiting`), `plugins/pazmo-office/hooks/hooks.json`, `plugins/pazmo-office/scripts/office-waiting.sh`; tests/office-plugin-install.test.mjs "my-turn-on-hub E2, E6", tests/team-mac-cli.test.mjs "my-turn-on-hub E2, E3", tests/hub-board-page.test.mjs "my-turn-on-hub E2: waitingItems … row order"
  - E3 → `src/cli/mac.ts:774` (없으면 빈 출력), `office-waiting.sh` 머리 줄 검사; tests/office-plugin-install.test.mjs "my-turn-on-hub E3, E4"
  - E4 → `src/hub/installer.ts:774` (꺼진 VM·컨테이너는 exit 1), `office-waiting.sh` (`WAIT=4`); tests/hub-installer.test.mjs "my-turn-on-hub E2, E4", tests/office-plugin-install.test.mjs "my-turn-on-hub E3, E4"
  - E5 → `plugins/pazmo-office/hooks/hooks.json:5` (`"matcher": "startup"`); tests/office-plugin-install.test.mjs (hooks.json 모양)
  - E6 → `src/hub/mac-api.ts:119` (Mac 토큰의 멤버만), `src/hub/board-pages.ts:294` (PL·담당만); tests/hub-board-page.test.mjs "my-turn-on-hub E1, E2, E6"
- QA (local): qa-runner 첫 실행(bdda7f7 + 고침 54d065e, 실제 claude 모델 약 7회). a843792(D9 등) 뒤 `QA_CLAUDE=0 bash qa/my-turn-on-hub.run.sh`로 다시 돌려 68 PASS, 0 FAIL, claude 대화 검사는 SKIP(6절).

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | Each item in the PL's 확인할 것 on `/` shows how long it waited: "QA 차단 API app-be · 2일째", "QA 실패한 작업 Story Task Story #4 · 3시간째", "QA 승인 기다리는 Story · 1일째", "QA 나누기 기획 · 방금", "QA 두 번째 리뷰 기획 app-fe · 방금". Every link ends in 방금, N시간째 or N일째. The times did not move after Office heartbeats and kit calls. (재실행 a843792: PASS) |
| E2 | script + real claude | PASS (after fix 54d065e) | The first run failed: the board grouped the two 최종 리뷰 items into one row (K1, K4, then K2), but `mac waiting` listed K1, K2, K4. After the fix, `mac waiting`, the hook output and the first answer of a new `claude -p --plugin-dir plugins/pazmo-office` conversation (default model, claude-fable-5-2) all start with `허브에서 기다리는 것 5건:` and the five lines in the board's order, for example `· 최종 리뷰 — QA 차단 API (app-be), 2일째 — https://hub.example.test/plans/<id>`. The hook ran once, as `SessionStart:startup`, and printed plain stdout with no systemMessage. Claude did not approve or review anything; it said "승인이나 리뷰 판단은 직접 하실 일이라…". (재실행 a843792: `PASS E2 mac waiting (QA PL) header: 허브에서 기다리는 것 5건:` 등, claude 부분 SKIP) |
| E3 | script + real claude | PASS | For QA 셋째 (nothing waits), `mac waiting` printed nothing and exited 0. The hook printed nothing and exited 0 in 237 ms. In the claude conversation the hook output was empty and the first answer has no "허브". |
| E4 | script + real claude | PASS | In every case below the hook printed nothing, exited 0 and finished in under 5 s: Office VM off (659 ms; docker was only asked `version`, colima never called), Office container stopped (no docker run/start/exec), no Office command (455 ms), a HOME without `~/.pazmo` (56 ms), hub out of reach (808 ms), the base a8b205f Mac command (exit 2 with usage; hook 657 ms), and an Office that never answers (4087 ms). In claude with the Office that never answers, the hooks finished in 4062 ms and the conversation started normally ("안녕하세요, 만나서 반갑습니다!"). |
| E5 | script + real claude | PASS | A second QA plugin logged each session start: startup, resume (--continue), resume (--resume <id>), resume+compact (a compact_boundary was seen), resume+clear. The pazmo hook was asked 0 times after the new conversation, and neither the --continue nor the --resume answer contains "허브에서 기다리는 것". |
| E6 | script | PASS | QA 둘째's plan K3 is not in the PL's board or `mac waiting`. QA 둘째 sees only `· 최종 리뷰 — QA 둘째의 기획 (app-fe), 방금 — …/plans/<K3>`. QA 셋째 has no 확인할 것. `GET /api/mac/waiting` answers 401 without a Mac token and 401 with only a browser session. None of the 18 Mac, link or session tokens appear in the board, `mac waiting`, the hook output, stderr or the conversations. (재실행 a843792: `PASS E6 no Mac, link or session token … (10 tokens): 0`) |
| U1 확인할 것 title, words, reasons | script | PASS | `<h2 id="needs">확인할 것 <span class="count">5</span></h2>`. The final review reason "kit의 최종 리뷰가 나왔습니다. 기획 화면에서 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요." and the approval and split reasons are word for word. The words 멈춤(실패), 최종 리뷰 and 승인 대기 are present. |
| U2 skills and `office-manage.sh` | script | PASS | `git diff` from the base is empty for skills/*, office-manage.sh and office-install.sh. `sh office-manage.sh status` exits 0 with "Mac 연결됨: 통과". restart and disconnect were not run; only the file diff covers them. |
| U3 `mac status` and `team plan status` | script | PASS | `mac status` prints exactly what office-manage.sh printed. In the Mac command, `mac_status()` and `team_plan()` are byte-identical to the base. The only base line that changed is the usage line. `team plan status` exits 0 and lists the PL's 3 kit plans. |
| U4 waited time only shows | script | PASS | The 확인할 것 box has no form, button or input. A hash of the plans, shares, Stories and Tasks tables is the same before and after GET `/` and `/api/mac/waiting`. POST `/api/mac/waiting` answers 405. |
| quality: a11y-scan | script | PASS | "0 violations found" on `/` with 확인할 것, signed in as the PL (axe 4.14.0, chromedriver 159). (재실행 a843792: `PASS quality: a11y-scan /: 0 violations found`) |
| quality: narrow | agent | PASS | At 320 px: document scrollWidth 320 = innerWidth, no element outside the viewport, no clipped text. At the usual width with page zoom 2 (text alone cannot be enlarged here, as docs/qa.md says): scrollWidth equals clientWidth, nothing clipped. |
| quality: code health | agent | PASS | `npx tsc -p tsconfig.json` exits 0 with no output. The repository has no lint script. |

- 품질: 접근성 위반 0 (기준 0) · 키보드 해당 없음(새 컨트롤 없음) · 좁은 화면 통과 · 상태 해당 없음 · 성능 해당 없음 · 코드 건강: 린터 없음, `npm run typecheck` 오류 0 (a843792에서도 0)
- 테스트: 전체 2642/2643 통과(1개 건너뜀), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0. a843792에서 실행. 첫 실행(bdda7f7 + 54d065e)은 2640/2642(1 실패, 1 건너뜀): tests/hub-kit-plan-store.test.mjs "share-pool-distribution E8, E9"가 `mergeFailed`를 `{ repoName }`으로만 기대해 이 브랜치가 더한 `updatedAt` 때문에 깨짐 → 시험을 고침(a843792).
- 보안: 지적 없음; 스캐너 ran (기준 a8b205f: complete, 새 지적 0; 고친 뒤 기준 bdda7f7 재검사: complete, 새 지적 0), security-review ran (`/api/mac/waiting` 인가·IDOR, 응답의 데이터, 보드 링크의 XSS, 훅 스크립트, Mac 명령, SQL을 코드로 따라가 모두 배제)
- 리뷰: 고침 2 (a843792: 50건 넘는 확인할 것이 `50건`으로 잘려 보드와 건수가 달라지던 것 → D9; `stateAt` 주석이 "heartbeat는 바꾸지 않는다"고 잘못 말하던 것 → 고침, 동작은 그대로) / 사람에게 1 (5절: `claude -p` 실행에서도 줄이 나옴) / 남김 1 (다른 팀원이 지은 제목이 "그대로 보여 주라"는 안내와 함께 Claude 맥락에 들어가는 프롬프트 주입 통로: 보드에 이미 보이는 같은 팀원의 글이고, Claude가 그 안의 지시를 따르는지는 확인하지 못함. 6절). qa-runner의 고침 54d065e(보드의 줄 순서)에는 회귀 시험을 더함(tests/hub-board-page.test.mjs).
- QA 스크립트: qa/my-turn-on-hub.sh, qa/my-turn-on-hub.run.sh

## 5 사람이 정할 것
- 훅이 대화형이 아닌 실행에서도 돈다: 이 Mac에서 플러그인이 켜진 채 `claude -p "…"`나 Agent SDK 스크립트를 돌리면, 기다리는 것이 있을 때 그 출력 맨 앞에 `허브에서 기다리는 것 N건:` 줄들이 붙고(QA E2가 바로 이렇게 확인함), 허브가 느리면 실행마다 최대 4초 늦어진다. 선택지: (a) 그대로 둠 — 사람이 `-p`로 돌리는 스크립트의 출력이 섞일 수 있음; (b) 대화형이 아닐 때 말하지 않음 — 훅 입력에 대화형인지 알리는 문서화된 값이 없어 환경 신호로 가려야 하고, 데스크톱 앱 Code 탭이 SDK로 돌아 함께 꺼질 위험이 있으며, QA의 E2 검사(`claude -p`)도 바꿔야 함. 막은 것 없음.
- E2 줄 모양(읽기 확인, QA는 PASS): Task 줄은 레포 자리에 `(Story #4)`를 괄호로 넣는다(`· 멈춤(실패) — QA 실패한 작업 Story Task (Story #4), 3시간째 — …`). 계획의 "레포가 없으면 괄호를 뺀다"를 엄격히 읽으면 Task도 괄호가 없어야 한다. 보드에는 괄호 없이 `Story #4`. 지금대로 둘지(보드와 같은 정보), 괄호를 뺄지.

## 6 확인하지 못한 것
- E2–E5의 실제 대화는 `claude -p --plugin-dir plugins/pazmo-office`(비대화형)로만 확인함. 대화형 터미널 `claude`와 Claude 데스크톱 앱 Code 탭에서 훅 출력이 Claude에게 가고 첫 답이 그 줄로 시작하는지는 사람이 확인(해 보기 2번). `/clear`도 `claude -p --continue "/clear"`로만 확인했고 대화형 화면에서는 보지 않음.
- a843792(D9, 주석, 시험) 뒤 QA 재실행은 `QA_CLAUDE=0`으로 실제 claude 대화 검사(E2–E5의 claude 부분)를 건너뜀: 바뀐 것은 50건이 넘을 때의 줄뿐이라 모델 호출을 줄임. 50건 넘는 경우는 실행 중인 앱에서 만들지 않았고 단위 시험으로만 확인.
- 실제 Office 컨테이너 안의 `mac waiting`(QA Office VM pazmo-probe): 실행 안 함. QA는 이 브랜치의 Office 코드(`macWaitingLines`)를 돌리는 대역 docker와 이 브랜치의 실제 Mac 명령 글을 썼음. 실제 이미지와 회사 허브(TLS)에서는 머지·재배포 뒤 사람이 해 보기 2번으로 확인.
- 다른 팀원이 지은 제목 안의 지시를 Claude가 따르지 않는지(코드 리뷰 남김 1): 확인 안 함.
- kit 몫의 기다린 시간이 heartbeat·lease에 움직이지 않는다는 것(D5): 회사 허브 데이터와 QA(heartbeat·kit 호출 뒤에도 시간이 그대로)로만 확인했고, 그것을 지키는 단위 시험은 없음.
- 화면 낭독기로 확인할 것에서 기다린 시간 듣기: 사람이 확인.
- 출시 뒤에만 알 수 있음: 사람들이 첫 답의 알림을 보고 실제로 더 빨리 답하는지.

## 7 판단
- JongKun Kim, 2026-12-17: 수락. 5절 둘 다 (a): 대화형이 아닌 실행에서도 그대로 말한다(계획 H1), Task 줄의 `(Story #N)` 괄호는 그대로 둔다(계획 H2, E2 문구를 이 모양으로 고침). 결정 D1–D9 모두 유지.

---
Status: Accepted
