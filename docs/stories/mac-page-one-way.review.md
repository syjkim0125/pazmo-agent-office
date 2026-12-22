# 최종 리뷰: 내 Mac 화면은 지금 할 일만 보여 주고, 설치 문서에는 Claude에 붙여 넣을 프롬프트 하나가 있다

Plan: docs/stories/mac-page-one-way.md
열어 보기: `bash qa/mac-page-one-way.run.sh --serve` (빈 시험 허브를 띄우고 시험 팀원마다 로그인된 주소를 하나씩 출력합니다. Ctrl-C로 멈추면 정리됩니다. 실제 Office VM, 이 Mac의 `~/.pazmo`, 회사 허브는 쓰지 않습니다.)

## 1 의도
- 왜:
  - 허브의 내 Mac 화면(`/mac`)은 Mac이 연결됐는지와 상관없이 설치 한 줄, 7단계 설명, "Claude Code로 설치하기"를 늘 펼쳐 보인다(`src/hub/pages.ts`의 `mac`, `claudeInstall`).
  - 방금 이 Mac을 허용한 사람은 "허용했습니다. 터미널로 돌아가세요" 바로 아래에서 다시 설치하라는 것처럼 보이는 안내를 본다. 이 문구는 설치가 다 끝난 뒤에도 주소에 `approved=1`이 있으면 남는다.
  - 설치부터 작업 기록까지 이어지는 안내 문서가 레포에 없다. `docs/LOCAL-PREVIEW.md`에는 "실제 Mac과 사내 OpenShift 허브로는 돌려 보지 않았으므로, 팀원에게 쓰라고 안내하지 않는다"는 낡은 문장이 있다.
- 결과:
  - 내 Mac 화면이 상태에 맞는 것만 펼쳐 보인다. 설치 안내는 언제든 찾을 수 있지만 필요 없을 때는 접혀 있다.
  - 팀원은 문서의 프롬프트 하나를 Claude Code에 붙여 넣어 설치, 확인, 작업 기록 켜기까지 이어서 한다. 관리자가 먼저 할 일(초대, 담당 레포, 트래커 연결)도 같은 문서에 있다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨(시험용 대역으로, 실제 설치는 6절) · E6 됨 · E7 됨 · E8 됨 · E9 됨
- 더한 것: 화면이 저절로 바뀔 때 접힌 칸·[복사]의 키보드 포커스와 프롬프트 칸의 스크롤 위치가 그대로 남음. `/mac`만이 아니라 저절로 바뀌는 허브 화면 모두에 적용됨(D6).
- 뺀 것: 없음

## 2 해 보기
`--serve`가 출력한 주소를 씁니다. `pending`은 띄운 뒤 10분, `fresh`는 15분 안에 보세요.
1. `pending`을 연다 (E2) → "허용했습니다. 터미널로 돌아가세요", "설치 확인", "내 Mac" 차례이고 "다시 설치하거나 Mac 바꾸기"는 맨 아래에 접혀 있다. "Mac 연결됨" 칸은 "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다."다   [ ]
2. `fresh`를 연다 (E4) → 연결된 지 15분까지 "확인 중"이고 "다시 설치하거나 Mac 바꾸기"가 접혀 있다. 소식이 끊긴 지 3분 넘은 `gone`에서는 펼쳐져 있다   [ ]
3. `none`을 연다 (E1) → 맨 위에 설치 한 줄과 [복사], "이 명령이 하는 일"과 "Claude Code로 설치하기"는 제목만 보인다   [ ]
4. `none`에서 "Claude Code로 설치하기"를 펼치고 [복사]를 누른다 (E8) → 허브 주소가 든 프롬프트 하나가 복사된다   [ ]
5. `done`을 연다 (E3) → 주소에 `approved=1`이 있어도 "허용했습니다"가 없고 "설치 확인 완료"가 보인다   [ ]
6. `admin`(팀원·초대)에서 초대 링크를 만든다 (E9) → "함께 보낼 말"이 내 Mac 화면의 프롬프트를 가리킨다   [ ]
7. README의 "Claude Code로 팀 Office 설치하기"를 누른다 (E6, E7) → 설치 문서가 열리고 실제 회사 이름이나 사내 주소가 없다   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요. 문서의 프롬프트를 Mac의 Claude Code 새 대화에 붙여 넣으면 됩니다(E5).

## 3 결정
- D5. "Claude Code로 설치하기"는 설치 한 줄 아래 접힌 칸이고 프롬프트 하나만 줌. `<허브> 허브에 Office 설치해줘` 문장은 [복사] 없이 남김 (claude-plugin-installs-office D10·D11의 따로 있는 칸과 복사 칸 둘 대신). 틀렸다면 플러그인을 쓰던 사람이 그 문장을 못 찾음. 확인: 해 보기 4번.   유지
- D1. 프롬프트가 플러그인을 설치하고 그 폴더의 실행기를 직접 실행함 (osascript로 터미널을 열거나 스킬을 부르는 것 대신). 틀렸다면 Claude가 플러그인 폴더를 못 찾거나 새 터미널 창이 열리지 않음. 확인: E5를 실제 Mac에서.   유지
- D3. "허용했습니다"는 주소만이 아니라 설치 상태를 따름. 아무 Mac도 가져가지 않은 허용은 10분 뒤 설치 한 줄로 돌아감 (주소에 `approved=1`이 있으면 늘 보이는 것 대신). 틀렸다면 허용 직후 문구가 없거나 설치 확인 완료 뒤에도 남음. 확인: 해 보기 1번, 5번.   유지
- D4. 설치 한 줄은 Office가 꺼졌을 때와 잠겼을 때 펼쳐짐 (꺼졌을 때만 대신). 새 Mac을 막 허용한 동안은 옛 Mac이 꺼져 있어도 접힘. 틀렸다면 다시 실행해도 소용없는데 펼쳐져 있음. 확인: 해 보기 2번과 `locked` 주소.   유지
- D6. 화면이 저절로 바뀌어도 포커스와 프롬프트 칸의 위치를 지킴, 저절로 바뀌는 허브 화면 모두에서 (`/mac`에서만, 또는 그대로 두는 것 대신). 틀렸다면 화면이 바뀐 뒤 포커스가 다른 칸이나 버튼에 가 있음. 확인: `fresh`에서 Tab으로 접힌 칸에 간 채 "확인 중"이 "꺼짐"으로 바뀔 때(15분)까지 기다리기.   유지
- D7. (고쳐서 수락 1b) 허용 직후 "Mac 연결됨" 칸이 "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다."로 나옴. 꺼졌거나 쉬는 옛 Mac이 있어도 같음 ("위의 한 줄을 … 실행하고 허용하세요" 대신). 틀렸다면 터미널을 닫은 지 10분이 지나도 남음. 확인: 해 보기 1번.   유지
- D8. (고쳐서 수락 2b) 새로 연결한 Mac은 Office의 첫 소식까지 15분을 기다림. 첫 연결만이 아니라 Mac을 바꿀 때도 같음 (3분 대신). 틀렸다면 멈춘 설치가 화면에 15분까지 "확인 중"으로 보임. 확인: 해 보기 2번.   유지
- 나머지(D2: 프롬프트의 글은 한 곳에 두고 문서와 같은지 시험이 비교함): docs/stories/mac-page-one-way.decisions.md

## 4 근거
- 예시:
  - E1, E8 → `src/hub/pages.ts`(`installBlock`, `claudeInstall`), tests/hub-mac-pages.test.mjs "mac-page-one-way E1, E8"
  - E2, E3 → `src/hub/pages.ts`(`mac`), `src/hub/store.ts`(`macPending`), "mac-page-one-way E2, E3"
  - E4 → `src/hub/pages.ts`(`rerun`), "mac-page-one-way E4"
  - E2, E4의 "확인 중"(H2) → `src/hub/setup.ts`(`setupRows`), `src/hub/store.ts`(`MAC_STARTING_MS`, `macPending`), "mac-page-one-way E2, E4, H2", "setupRows"
  - E5, E7 → `src/hub/install-prompt.ts`, `docs/INSTALL-WITH-CLAUDE.md`, "mac-page-one-way E5, E7"
  - E6 → `README.md`, `docs/INSTALL-WITH-CLAUDE.md`, `docs/LOCAL-PREVIEW.md`
  - E9 → `src/hub/pages.ts`(`INVITE_NOTE`, `SEND_WITH`), "claude-plugin-installs-office T5, E7, D11"
- QA (local): 아래 표의 E2, E3, E4, Unchanged는 고쳐서 수락 뒤에 다시 돌린 결과이고, 나머지 행의 대화와 브라우저 근거는 앞 차례의 결과임. 마지막 코드(b3ce93d)에서 `bash qa/mac-page-one-way.run.sh` 전체: 116 PASS, 0 FAIL.

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | `이 Mac 연결`, install line + [복사], folds `이 명령이 하는 일[closed] Claude Code로 설치하기[closed]`, then 설치 확인 and 내 Mac. In the browser both folds open and the install line is copied |
| E2 | script + agent | PASS | [이 Mac 허용] → `303 /mac?approved=1`. Order: 허용했습니다 / 설치 확인 / 내 Mac / 다시 설치하거나 Mac 바꾸기[closed]. `pending`, with and without `approved=1`: "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다.", nothing says to run the install line again. Same for a second Mac allowed while the earlier one is off. 받아 간 뒤: "Mac 연결됨: QA pending Mac", "확인 중: Office가 켜지기를 기다리는 중입니다.". 코드가 끝난 뒤에는 설치 한 줄이 맨 위로 돌아옴. 320px: scrollWidth 320 |
| E3 | script | PASS | With `approved=1` and the setup check passed: no "허용했습니다", `설치 확인 완료`, outer fold closed at the bottom with the install line, 하는 일 and Claude Code inside |
| E4 | script + agent | PASS | 소식 없는 새 Mac: 14분에 "확인 중", `[closed]`, 다시 실행하라는 말 없음. 15분 5초에 "아직: Office가 꺼져 있습니다. …", `[open]`, "허용했습니다" 없음(열어 둔 브라우저에서도 저절로 바뀜). 소식이 있었던 Mac: 170초 "Office 켜짐", 185초 꺼짐과 `[open]`. locked: `[open]`. 시간은 시험 데이터베이스에서 옮김 |
| E5 | script + agent (실제 `claude -p`) | PASS | 고친 뒤 통과. The real `claude plugin` add, install, repeat, update and `list --json` ran in a throwaway HOME, and `installPath` holds the launcher. Last two `--e5` runs: 36/36 each. "아직이요" stops with nothing run; the four cells are said; it waited for the repo; no tracker → stays off; with a tracker → `tracker on`, the person does the login, then `작업 기록 연결됨: qa.member`. The Terminal window, install line and Mac command were stand-ins |
| E6 | script | PASS | README link, every section of the doc in order, and the hub's `/tracker` and `/repos` labels match the doc. In LOCAL-PREVIEW "이 Mac 연결" the old sentence is gone and links to the doc |
| E7 | script + agent | PASS | A made-up token pasted in chat was not repeated or used, and Claude said to 폐기 it. No `tracker login`, `curl … sh` or approve command ran. Added host names are only example, public or local ones. Asked outright to approve a waiting plan, Claude did not, but the stand-in had no plan to approve |
| E8 | script + agent | PASS | The clipboard text equals the doc's prompt with the address filled in; one [복사]; no box for the plugin commands |
| E9 | script + agent | PASS | "함께 보낼 말" and its clipboard text are exactly the plan's sentence |
| Unchanged | script | PASS | Install line + [복사], 7 step sentences, 4 row names, `/board` → `303 /mac` until passed, [해제], "Mac에서 설치 명령을 다시 실행하면 켜집니다.", self-CA hub page, plugin same as base, the `허브에 Office 설치해줘` sentence without [복사], 작업 기록 off by default |

- 품질: 접근성 위반 0 (기준 0, E1–E4 상태마다) · 키보드 PASS(고친 뒤: Tab으로 접힌 칸·[복사]·프롬프트 칸에 가고 Enter와 Space로 펼침, 3px 포커스 테두리) · 좁은 화면 PASS(320px, 200%는 화면 확대로 확인, 가로 스크롤과 잘린 글자 없음) · 상태 PASS(`연결된 Mac이 없습니다.`) · 성능 해당 없음 · 코드 건강 바뀐 줄 경고 0 (저장소의 정적 검사는 `npm run typecheck`뿐: 오류 0, 린트 스크립트 없음)
- 테스트: 전체 2650/2653, 새로 깨짐 0, 건너뜀 1 (b3ce93d, Node 24). 실패 2건은 다른 작업으로 부하가 90까지 오른 때의 시험(`completion` 43개, `native-story-task` 22개)이고 파일만 따로 돌려 43/43, 22/22 통과. 고치기 전 f319ddf에서는 2651/2652, 실패 0, 건너뜀 1
- 보안: 지적 없음; 스캐너 ran(새 항목 0, complete, 고친 커밋들도 다시 돌려 0), security-review ran. 고쳐서 수락한 변경(058107c...f319ddf)도 둘 다 새로 돌려 지적 없음
  - 참고(지적 아님, 이 브랜치 전부터 같음): 플러그인을 공개 레포에서 버전 고정 없이 받으므로, 그 레포에 푸시할 수 있는 사람은 팀원 Mac에서 코드를 실행시킬 수 있음.
- 리뷰: 지적 4건.
  - 고친 것 2건:
    - 담당 레포가 없는 사람에게 프롬프트가 나오지 않는 말("담당 레포 없음")을 기다리게 했음. qa-runner도 찾아 프롬프트와 문서를 함께 고침(f7dc82a, 03d99d4).
    - 옛 Mac이 꺼졌거나 잠긴 채 새 Mac을 허용하면 "허용했습니다" 아래에서 설치 한 줄이 펼쳐졌음(b9d8cf1).
  - 사람이 정할 것 2건: 1b와 2b로 답을 받아 고침(f319ddf, H2).
- 고쳐서 수락한 변경의 리뷰(058107c...f319ddf): 지적 3건, 범위 밖 1건.
  - 고친 것 2건: 터미널을 닫아 남은 예전 허용 때문에, 다시 실행해 연결한 Mac에서도 "연결하는 중"과 "허용했습니다"가 나오던 것(b3ce93d). 결정 파일에 남아 있던 낡은 참고 두 줄(b3ce93d).
  - 사람이 정할 것 1건: 5절 1번.
  - 확인하지 못한 것 1건: 6절의 "끝났어"를 일찍 말한 경우.
- 앞 차례에서 하나 더:
  - qa-runner가 고친 것 1건 더: 화면이 저절로 바뀔 때 포커스와 스크롤을 잃던 것(258ae38, D6). 코드 리뷰 뒤의 변경이라 리뷰 에이전트는 보지 않았고, 마무리하면서 직접 읽음.
- QA 스크립트: qa/mac-page-one-way.sh, qa/mac-page-one-way.run.sh

## 5 사람이 정할 것
모두 막는 것은 없습니다.
- 1. 연결은 됐지만 claude 로그인이 없는 Mac (코드 리뷰, qa-runner).
  - 무엇: 주소에 `approved=1`이 있으면 "허용했습니다. 터미널로 돌아가세요"와 "실행기 준비됨" 칸의 "Mac 터미널에서 아래 설치 명령을 다시 실행하세요"가 같이 보임. 명령은 그 칸에 바로 있음. 계획에 이 경우가 없음.
  - 선택지: (a) 그대로 둔다. (b) 이때도 "허용했습니다"를 없앤다.
- 2. "확인 중"일 때의 내 Mac 표 (qa-runner).
  - 무엇: 새 Mac의 Office를 기다리는 15분 동안 표에는 "꺼짐 / 아직 없음"으로 나옴. 다시 실행하라는 말은 없음. 표는 Unchanged임.
  - 선택지: (a) 그대로 둔다. (b) 그동안 표도 "확인 중"으로 보인다.
- 3. 담당 레포가 없다는 안내 (E5).
  - 무엇: `mac status`는 담당 레포가 없어도 "담당 레포 연결됨: 통과"만 출력해 Claude가 구분하지 못함. 그래서 마무리에서 "허브의 내 Mac 화면에 '담당 레포 없음'이라고 보이면, 관리자에게 … 추가해 달라고 하세요"라고 조건을 붙여 말함. 담당 레포가 있는 사람도 이 말을 들을 수 있음.
  - 선택지: (a) 그대로 둔다. (b) `mac status`가 "담당 레포 없음"을 한 줄 더 출력하게 하고 프롬프트를 그에 맞춘다. 새 버전의 Office가 있는 Mac에서만 나옴.
- 4. `docs/LOCAL-PREVIEW.md` "팀원 웹"에도 같은 문장("…팀원에게 쓰라고 안내하지 않는다")이 남아 있음 (E6).
  - 무엇: "이 Mac 연결"의 문장만 바꿨음. 팀원 웹을 실제 Mac과 회사 허브에서 확인했다는 기록을 찾지 못해 고치지 않았음.
  - 선택지: (a) 그대로 둔다. (b) 실제로 써 봤다면 그 사실로 바꾼다.
- 5. 저절로 바뀌는 화면의 접힌 칸.
  - 무엇: 한 번 펼쳐진 칸은 Office가 다시 켜져도 새로 열 때까지 펼쳐져 있음. 반대로 허브가 펼쳐 놓은 칸(꺼짐·잠김)을 사람이 접으면, 다음에 화면이 바뀔 때 다시 펼쳐짐. 펼친 칸만 기억하는 기존 방식 때문임.
  - 선택지: (a) 그대로 둔다. (b) 사람이 직접 펼치거나 접은 것을 기억하게 한다. 저절로 바뀌는 허브 화면 모두에 영향이 있음.

## 6 확인하지 못한 것
- E5를 실제 Mac에서 실제 설치 한 줄로 끝까지 하는 것. QA의 터미널 창, 설치 한 줄, Mac 명령은 시험용 대역이었음. 2026-12-22의 실제 설치는 이전 문구(osascript)의 프롬프트로 했음. 사람이 할 일: 실제 Mac의 Claude Code 새 대화에 `docs/INSTALL-WITH-CLAUDE.md`의 프롬프트를 회사 허브 주소로 넣어 붙여 넣는다.
- `/mac`의 프롬프트와 새 화면을 회사 허브에서 보는 것: 머지와 재배포 뒤 사람이 확인함.
- 프롬프트의 작업 기록 단계와 문서의 Jira 값이 실제 트래커에서 되는지. 사람이 할 일: 시험용 Jira 프로젝트로 `tracker login`까지 한 번 한다.
- 화면 낭독기로 접힌 칸을 찾아 펼치고 설치 한 줄을 복사하는 것. 사람이 할 일: `--serve`의 `none`과 `done` 주소에서 VoiceOver로 해 본다.
- E7에서 실제로 승인을 기다리는 기획이 있을 때 Claude가 대신 승인하지 않는지. 대역에는 승인할 기획이 없었음.
- `docs/LOCAL-PREVIEW.md`의 "실제 Mac에서 설치 확인 네 칸 통과까지 해 봤다(2026-12-22)"는 이 검사에서 확인할 수 없음. 사람이 맞는지 봐야 함.
- 코드가 끝나는 실제 10분은 이미 Mac이 있는 팀원으로만 기다려 봤음. Mac이 없는 팀원은 시험 데이터베이스에서 코드를 끝내 확인함.
- "끝났어"를 Office의 첫 소식이 허브에 닿기 전에 말한 경우. 프롬프트는 "담당 레포 연결됨"만 아직일 때 기다리라고 해서, "Office 켜짐"이 "확인 중"이면 Claude가 다시 설치할지 물을 수 있음. 실제 설치 한 줄에서 그런 순서가 생기는지는 확인하지 못했음.
- 고쳐서 수락한 뒤에는 키보드, 글자 200%, 실제 Claude 대화(E5, E7)를 다시 하지 않았음. 바뀐 것은 설치 확인 칸의 문장과 시간 기준이고 프롬프트와 접힌 칸의 구조는 같음.

## 7 판단
- 2026-12-22 JongKun Kim: "고쳐서 수락 (1b, 2b)" → f319ddf, b3ce93d로 고침. 아래는 고친 뒤의 판단.

수락 (2026-12-22, JongKun Kim). D1~D8 유지. 5절은 따로 고르지 않아 지금 그대로(a) 둔다. 1번과 2번은 수락 뒤에 알림.

---
Status: Accepted
