# 최종 리뷰: 작업 기록을 팀원은 질문 하나로 켜고, 팀은 Jira 주소와 프로젝트 키만으로 연결한다

Plan: docs/stories/easy-tracker-setup.md
열어 보기: `bash qa/easy-tracker-setup.run.sh --serve` (예전 허브의 시험 데이터를 이 브랜치로 열고, 시험 팀원마다 로그인된 주소를 하나씩 출력합니다. Ctrl-C로 멈추면 정리됩니다. 회사 허브, 실제 Jira, 이 Mac의 `~/.pazmo`와 `~/.claude.json`은 쓰지 않습니다.)

## 1 의도
- 왜:
  - Today:
    - 팀원은 작업 기록을 쓰려면 셋을 따로 한다: 스위치 켜기(`tracker on`이나 허브 화면), 트래커에서 토큰 만들기, 터미널에서 `tracker login`으로 넣기. 이 Mac의 Claude Code에 같은 Jira가 이미 연결돼 있어도 토큰을 다시 넣는다(`src/hub/installer.ts:702`의 `tracker_login`).
    - 관리자는 `작업 기록 연동` 화면에서 다섯 칸을 채운다: sha256으로 고정한 MCP 이미지, 서버 설정, 토큰을 넘길 이름, 이슈 주소, 프로젝트마다 긴 기록 안내 글(`src/hub/tracker-pages.ts`의 `teamForm`). 이슈 유형, 날짜 칸 번호, 상태 이름은 Jira에서 직접 찾아 적어야 한다.
    - 팀마다 다른 Jira 프로젝트를 쓰려면 관리자가 안내 글을 고쳐 줘야 한다(`src/hub/tracker-store.ts`의 `save`).
- 결과:
  - 팀원은 설치 끝에 나오는 질문에 Enter만 누르면 작업 기록이 켜지고 자기 이름으로 연결된다. Claude에 Jira가 연결돼 있지 않은 사람만 토큰을 한 번 붙여 넣는다.
  - 관리자는 "Jira"를 고르고 주소만 넣는다. 팀은 프로젝트 키(예: `ABC`)만 넣는다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨(가짜 Jira로, 실제 Jira는 6절) · E7 됨 · E8 됨 · E9 됨 · E10 됨 · E11 됨(가짜 Jira로)
- 더한 것:
  - 안내 글이 없는 프로젝트의 문구가 "허브 관리자에게 …" 대신 "작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다."로 바뀜. 기획 화면(D7)과 `tracker guide`(D19).
  - 설치 프롬프트에서 Claude가 작업 기록을 대신 켜던 단계가 없어지고, 설치 창이 직접 물음(D18).
  - Jira가 응답하지 않을 때 새 토큰을 넣으면 허브가 예전 토큰의 상태를 잊고 다시 확인함(D20).
  - QA 전용 허브 환경 변수 `PAZMO_HUB_TRACKER_JIRA_IMAGE`(D8). 회사 허브에는 두지 않음.
- 뺀 것: 없음

## 2 해 보기
1~5번은 `--serve`가 출력한 주소를 이 차례로 씁니다. 6~9번은 실제 Mac과 새 버전 허브가 있어야 합니다(6절의 실제 Jira 확인과 함께).
1. `admin` 주소를 연다 (E7) → 트래커가 `직접 입력`으로 골라져 있고 예전에 넣은 서버, 설정, 토큰 이름, 이슈 주소, 안내 글이 그대로 있다   [ ]
2. `admin`에서 `Jira`를 고르고 주소에 `https://jira.example.com`을 넣어 [저장]을 누른다 (E1) → "저장했습니다."가 보이고 직접 입력의 네 칸이 사라진다   [ ]
3. `maker`에서 "QA 쿠폰"의 키에 `ABC`를 넣어 [저장]을 누른다 (E2) → "저장했습니다."와 `마지막 저장: QA 만든이 · <시각>`이 보인다. `abc 1`을 넣으면 이유가 보이고 입력이 남는다   [ ]
4. `other`를 연다 (E2) → 키가 읽기 전용이고 [저장]이 없다   [ ]
5. `maker`에서 저장한 키 옆을 본다 (E11) → `아직 확인하지 않았습니다.` (이 시험 허브에는 Office가 없어 여기까지만 보임)   [ ]
6. Claude Code에 같은 Jira가 있는 Mac에서 설치 한 줄을 실행한다 (E3) → 끝에 질문이 하나 나오고, Enter를 누르면 `작업 기록 연결됨: <내 아이디>`가 나온다. 한 번 더 실행하면 묻지 않는다(E8)   [ ]
7. Jira가 없는 Mac에서 설치 한 줄을 실행한다 (E4) → `Jira에 내 작업 기록을 남길까요? [Y/n]`, Enter를 누르면 토큰 만드는 화면이 열리고 붙여 넣은 토큰은 보이지 않는다(E9)   [ ]
8. Mac의 Claude Code에 "작업 기록 켜 줘", "이 프로젝트 Jira는 ABC로 해 줘"라고 한다 (E5, E10) → Claude가 되묻고 "응" 뒤에만 켜거나 저장한다   [ ]
9. 기획 하나를 시작해 머지한다 (E6) → Jira에 Story와 Task가 이어져 있고 날짜, 시간, 상태가 채워진다   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D6. 시작일은 Target start, Start date, Actual start, 시작일 가운데 먼저 있는 칸에, 끝난 날은 Target end, End date, Actual end, 종료일, 완료일 가운데 먼저 있는 칸에 넣고 기한(Due date)에는 넣지 않음 (팀마다 칸 번호를 묻는 것 대신). 틀렸다면 날짜가 팀이 보지 않는 칸에 들어가거나 비어 있음. 이미 적힌 날짜는 되돌아가지 않음. 확인: 해 보기 9번.   유지 / 바꾸기
- D15. Claude Code의 연결은 `~/.claude.json`의 사용자 설정에 토큰이 그대로 적힌 것만 치고, 토큰은 한 번만 복사함 (기록할 때마다 Claude Code 파일을 다시 읽는 것 대신). 틀렸다면 Claude Code에서 Jira가 되는데도 E4처럼 토큰을 물음. 확인: 해 보기 6번.   유지 / 바꾸기
- D9. 기록은 키로 정한 프로젝트를 벗어나지 못함. 서버 설정으로 막고, 그래도 밖의 이슈를 답하면 실패로 침 (안내 글의 말로만 막는 것 대신). 틀렸다면 다른 프로젝트로 옮긴 이슈에 붙인 기획이 옛 번호로 실패함. 확인: 해 보기 9번.   유지 / 바꾸기
- D13. 물을 것이 있으면 설치 한 줄과 `tracker on`이 매번 물음. `n`을 기억하지 않음 (한 번 `n`이면 다시 묻지 않는 것 대신). 틀렸다면 `n`이라고 한 사람이 다시 설치할 때마다 질문을 귀찮아함. 확인: 해 보기 6번, 7번.   유지 / 바꾸기
- D18. Claude는 요청에 프로젝트와 키가 다 들어 있어도 한 번 되물음 (요청을 승낙으로 치는 것 대신). 틀렸다면 두 번째 질문이 귀찮음. 확인: 해 보기 8번.   유지 / 바꾸기
- D17. Mac의 대화로는 Jira 주소가 아직 없을 때 키를 저장하지 않고, 키를 비우지도 못함 (화면처럼 받는 것 대신). 틀렸다면 화면에서는 되는 저장이 대화에서는 거절됨. 확인: 해 보기 8번을 주소 넣기 전에.   유지 / 바꾸기
- D21. 덧붙일 규칙은 이슈 유형, 칸, 상태의 이름과 값에 대한 말만 따르고, 이슈 내용은 답에 옮기지 않게 함 (관리자의 말처럼 모두 따르는 것 대신). 틀렸다면 팀에 필요한 규칙(예: Story에 댓글 남기기)이 지켜지지 않음. 확인: 해 보기 9번에 규칙을 하나 넣어서.   유지 / 바꾸기
- 나머지(D1~D5, D7, D8, D10~D12, D14, D16, D19, D20): docs/stories/easy-tracker-setup.decisions.md

## 4 근거
- 예시:
  - E1 → `src/hub/tracker-presets.ts`, `src/hub/tracker-pages.ts`(`teamForm`), tests/hub-tracker.test.mjs "T1 E1, H3", "T1 E1, E9"
  - E2 → `src/hub/tracker-store.ts`(`saveProjectKey`, `maySetProjectKey`), tests/hub-tracker.test.mjs "T1 E2, H2", "T1 E2"
  - E3, E4, E8 → `src/hub/installer.ts`(`tracker_ask`, `claude_jira`, `tracker_connect`), `src/team/tracker-token.ts`(`trackerConnect`), tests/hub-installer.test.mjs "T4 …", tests/tracker-token.test.mjs
  - E5 → `src/hub/installer.ts`(`tracker on --check`, `--from-claude`), `skills/pazmo-hub-upload/SKILL.md`, tests/hub-installer.test.mjs "T4 E5, E9", "T4 E5, E8"
  - E6 → `src/hub/tracker-presets.ts`(`jiraGuide`), `src/hub/kit-tracker-records.ts`, tests/hub-kit-records.test.mjs, tests/fake-tracker-mcp.test.mjs
  - E7 → `src/hub/tracker-store.ts`, tests/hub-tracker.test.mjs "T1 E7"
  - E9 → `src/hub/tracker-store.ts`(`scope`, `outsideLimit`), `src/hub/kit-tracker-records.ts`(`result`), tests/hub-kit-records.test.mjs, tests/hub-installer.test.mjs "T4 E3, E9"
  - E10 → `src/team/tracker-switch.ts`(`trackerKeys`), `src/hub/mac-api.ts`, tests/tracker-switch.test.mjs "T5 E10", tests/hub-mac-api.test.mjs "T5 E10"
  - E11 → `src/team/tracker-token.ts`(`lookUp`), `src/team/tracker-record.ts`(`projectNameIn`, `saysNoProject`), tests/hub-mac-api.test.mjs "T3 E11"
- QA (local): 표의 근거는 고치기 전(a0d55a5)의 qa-runner 결과. 고친 코드(b9dd341)로 스크립트를 모두 다시 돌림: 기본 165/165, `--model` 51/51, `--vm` 17/17, `--talk` 33/33 PASS. 남은 프로세스와 VM 없음.

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | Quick run: `[저장] with https://jira.example.com shows "저장했습니다."`, and none of the four 직접 입력 fields is on the page. Checked on a new Hub and on a Hub that had used 직접 입력. Real: Hub and Chrome |
| E2 | script | PASS | Quick run: `"마지막 저장: QA 만든이 · <시각>"` by a non-admin. A project the member does not hold is read only, and a hand-sent form gets 403. `abc 1` is refused with the reason and stays typed. Real: Hub and Chrome |
| E3 | script | PASS | Quick run and `--vm`: the exact question, then Enter gives `작업 기록을 켰습니다.` and `작업 기록 연결됨: qa-yes`, with no token asked for. `--vm` real: Colima VM, this commit's Office image, docker exec, claude and the running team Office. Stand-ins: the Jira, `open`, launchctl, hostname |
| E4 | script | PASS | Quick run: the question, the token page address handed to `open`, one hidden paste, `작업 기록 연결됨: qa-type`. `n` prints only the `나중에 켜려면 …` line. Real: sh, stty, pty, osascript, Office CLI, Hub. Stand-ins: VM/docker, the Office's claude, Jira, `open` (no browser window opened) |
| E5 | script | PASS | `--talk`: Claude asks E3's question and does nothing before "응". It then says `작업 기록 연결됨: qa-ask`. Without a Jira it names the one terminal command. Real: claude, guide, plugin, Mac command, Hub. Stand-ins as E4 |
| E6 | script | PASS | `--model` on two fake Jiras. With Issue split and date fields: Story and Tasks, assignee, dates, estimate, work log, 진행 중 → 완료. Without them: `Relates`, only the dates empty. Real: claude and this branch's record lane. Stand-ins: docker, Jira, and the kit's turns and merges played through the API. No real Jira |
| E7 | script | PASS | Quick run: the data of a real Hub at 6be5e62 opened by this branch. `직접 입력` is picked, every value is unchanged and records go on. A tracker that is not Jira can be saved. The Office's answers were played through the API |
| E8 | script | PASS | Quick run: no tracker, already connected and no terminal all end without a question. Another Jira address gives E4's question. A refused token gives `Jira가 Claude Code에 저장된 토큰을 받지 않습니다…` and then the token prompt. "Already connected" also passed in `--vm`. Otherwise stand-ins as E4 |
| E9 | script | PASS | Quick run, `--talk` and `--vm`: no token before the yes. None in the Hub's DB, log or pages, terminals, install record, Office log, conversations or process arguments. Tokens went only to `https://jira.example.com`. All 7 tries on another project were refused. The Office log and container search was on the real VM. Stand-in: the Jira |
| E10 | script | PASS | `--talk`: Claude asks back, and "응" gives `저장했습니다: QA 쿠폰 → ABC`. A member not in charge is told who can change it and nothing is saved. Real and stand-ins as E5 |
| E11 | script | PASS | `--model`: `확인됨: 쿠폰 개발` and `이 Jira에 NOPE 프로젝트가 없거나 볼 권한이 없습니다.` 24 s after the save. Quick run: `아직 확인하지 않았습니다.` when the saver is not connected. Real: claude and Hub. Stand-ins: docker and Jira |
| Unchanged | script | PASS | 기본값 꺼짐과 스위치 문구, tracker login·off·status·guide, 연결 해제 때 토큰 삭제(대역 docker), 3일 재시도(시험 DB에서 시간을 옮김), 관리자만 팀 설정 변경(403), 설치 확인 네 칸 |

- 품질: 접근성 위반 0 (기준 0, E1·E2·E7 상태) · 키보드 PASS(고르기, 칸, [저장] 모두 Tab으로 가고 3px 테두리) · 좁은 화면 PASS(320px, 200%는 화면 확대로) · 상태 PASS(프로젝트 없음, 빈 키, 거절과 입력 유지) · 이벤트 PASS(settings_saved, project_saved, records_on, records_off, token_ok, token_not_ok) · 성능 해당 없음 · 코드 건강 바뀐 줄 경고 0 (저장소의 정적 검사는 `npm run typecheck`뿐: 오류 0, 린트 없음)
- 테스트: 전체 2707/2708, 새로 깨짐 0 (기준 0), 건너뜀 1 (b9dd341의 코드, Node 24). 고치기 전 a0d55a5에서는 2700/2702, 실패 1, 건너뜀 1: 실패는 QA와 함께 돌 때의 `claude-plugin-installs-office T2`(101초 걸림)이고 파일만 따로 돌려 24/24 통과
- 보안: 고친 것 4 / 사람이 정할 것 2(5절 2번, 3번) / 남긴 것 0; 스캐너 ran(새 항목 0, complete, 고친 커밋도 다시 돌려 0), security-review ran
  - 고친 것(b9dd341):
    - 덧붙일 규칙이 다른 팀원의 기록에 끼어들 수 있던 것. 실제 모델과 가짜 Jira로 시험: 고치기 전에는 다른 이슈의 제목이 `skipped`(허브에 저장, 화면에는 안 나옴)에 2/2번 옮겨졌고, 화면에 나오는 `reason`에는 0/2번. 고친 뒤 0/4번. 말로 막은 것이라 5절 3번이 남음.
    - 줄바꿈처럼 보이는 문자로 규칙의 인용 표시를 벗어날 수 있던 것.
    - 기획을 붙인 기존 이슈를 레포 몫의 Task로 답하면 그 프로젝트까지 기록할 수 있던 것.
    - 셸이 `TOKEN`을 export해 두었으면 입력한 토큰이 docker 프로세스의 환경에 남던 것.
- 리뷰: 지적 5건, 모두 고침(b9dd341) / 사람이 정할 것 0 / 남긴 것 0
  - 기록하는 중에 키를 바꾸면 맞게 남긴 기록이 실패로 처리되고 Story와 Task가 두 번 만들어질 수 있던 것(D10).
  - Jira가 응답하지 않을 때 새 토큰을 넣으면 "켰습니다"라고 하면서 그동안의 기록을 건너뛰던 것(D20).
  - 같은 상태에서 `tracker on`이 다시 묻던 것.
  - 다른 주소에서만 통하던 옛 토큰을 두고 새 토큰을 버리던 것(D14).
  - 규칙의 인용 표시(위 보안과 같은 건).
  - 리뷰 뒤에 고친 b9dd341은 리뷰 에이전트가 보지 않았고, 마무리하면서 직접 읽음.
- QA 스크립트: qa/easy-tracker-setup.sh, qa/easy-tracker-setup.run.sh

## 5 사람이 정할 것
모두 막는 것은 없습니다.
- 1. (F1) Jira를 골랐지만 주소가 비어 있을 때의 문구.
  - 무엇: Mac의 `tracker status`와 `tracker on`은 "트래커 MCP 서버가 비어 있어…", 허브 화면은 "Jira 주소가 비어 있어…"라고 함.
  - 선택지: (a) 그대로 둔다. 계획이 `tracker status`를 Unchanged로 둠. (b) 문구와 설치 프롬프트, 시험을 함께 바꾼다.
- 2. (F2, 보안) 관리자가 허브의 Jira 주소를 바꿀 때의 토큰.
  - 무엇: 연결된 팀원의 Office가 이미 가진 토큰을 새 주소로 보내 확인함. 묻지 않음. 이 브랜치 전부터 그랬지만, 이제는 예전 주소에 "예"라고 하고 Claude Code에서 복사한 토큰도 해당됨(H1). 주소는 관리자만 바꿀 수 있음.
  - 선택지: (a) 그대로 둔다. (b) 승낙한 주소를 토큰과 함께 두고, 바뀌면 다시 묻는다. 답할 때까지 그 사람의 기록은 멈춤.
- 3. (F3, 보안) 프로젝트를 맡은 사람의 덧붙일 규칙이 다른 팀원의 토큰으로 도는 것(H2).
  - 무엇: 규칙으로 다른 이슈의 내용을 읽어 내게 할 수 있음. 지금은 안내 글의 말로만 막음(고친 뒤 시험 0/4).
  - 선택지: (a) 그대로 둔다. (b) Jira 기록의 실패 이유를 정해진 문장으로만 보인다. 왜 실패했는지 덜 알려 줌. (c) 키와 규칙을 관리자가 승인하게 한다. H2가 바뀜.
- 4. `tracker login`만 따로 쓸 때 Jira가 응답하지 않는 경우 (코드 리뷰를 고치며 확인).
  - 무엇: 허브가 "토큰 없음"이나 "거절됨"으로 알던 사람이면, Office가 다시 확인할 때까지(한 시간쯤) 시작한 일의 기록을 건너뜀. 이 브랜치 전부터 그랬고 계획의 Unchanged라 고치지 않음. `tracker on`의 질문으로 넣은 토큰은 고쳤음.
  - 선택지: (a) 그대로 둔다. (b) `tracker login`도 같게 고친다.

## 6 확인하지 못한 것
- 실제 Jira와 실제 mcp-atlassian 이미지 (E3, E4, E6, E11). 이미지의 도구와 프로젝트 제한은 0.24.10의 공개 소스로만 읽음. 사람이 할 일은 새 버전 허브에서 다음과 같음. 시험용 Jira 프로젝트를 하나 정해 두고 합니다.
  1. 관리자가 `작업 기록 연동`에서 `Jira`와 실제 Jira 주소를 저장한다.
  2. Mac 터미널에서 `~/.pazmo/bin/pazmo-office tracker on`을 실행해 질문에 답한다 → `작업 기록 연결됨: <내 Jira 아이디>`.
  3. 시험 프로젝트의 키를 저장하고 5~10분 기다린다 → `확인됨: <Jira 프로젝트 이름>`. 없는 키로 한 번 더 저장한다 → `이 Jira에 … 프로젝트가 없거나 볼 권한이 없습니다.`
  4. 맞는 키로 되돌리고 레포 몫 하나짜리 기획을 시작한다 → Jira에 Story와 Task가 생기고 `Issue split`(없으면 `Relates`)으로 이어진다.
  5. 레포 몫을 맡고 머지한다 → Task의 담당, 시작일, 끝난 날, 예상 시간, 작업 시간이 채워지고 Task와 Story가 완료가 된다. 기획 화면에 `기록됨`이 보인다.
  6. 다른 Jira 프로젝트에 새 이슈나 변경이 없는지 보고, 시험 이슈는 Jira에서 직접 지운다.
- 실제 Mac에서 설치 한 줄로 E3, E4의 질문까지. QA의 `open`, 로그인 자동 시작은 대역이었고 토큰 화면이 브라우저에 실제로 열리는지는 보지 못함. 사람이 할 일: 해 보기 6번과 7번.
- 화면 낭독기로 트래커를 고르고 키를 저장하는 것. 사람이 할 일: `--serve`의 `admin`과 `maker` 주소에서 VoiceOver(Cmd+F5)로 해 보기 2번과 3번을 한다.
- 새 허브와 아직 갱신되지 않은 Office가 함께 도는 동안의 실제 동작. 허브가 예전 모양 그대로 주는지는 시험과 E7로 보았지만, 예전 버전의 Office를 실제로 붙여 돌려 보지는 않음.
- 악의적인 덧붙일 규칙은 두 가지 문장으로만 시험함(모델 sonnet, 고친 뒤 4번). 다른 문장이나 다른 모델에서도 막히는지는 모름.
- 첫 `--model` 실행은 확인이 모두 통과한 뒤 마지막 화면 사진 단계에서 기획 화면이 15초 안에 뜨지 않아 끝남. 원인을 찾지 못했고, 그 뒤의 전체 실행 2번에서는 나오지 않음.
- 앞 Story의 QA 스크립트 `qa/tracker-records-kit-plans.sh`(59행)는 예전 화면의 폼 모양을 그대로 찾아, 코드를 읽어 보면 다음 실행에서 "admin sees [저장]"이 실패할 것임. 단추는 화면에 있음. 돌려 보거나 고치지 않음.
- 출시 뒤에만 알 수 있는 것: `작업 기록 연결됨`인 팀원의 비율, `기록하지 못했습니다`로 남는 기록의 수.

## 7 판단
수락 / 고쳐서 수락: <…> / 방향이 다름: <E# 또는 범위 항목>

---
Status: Draft
