# 최종 리뷰: 작업 기록을 팀원은 질문 하나로 켜고, 팀은 Jira 주소와 프로젝트 키만으로 연결한다

Plan: docs/stories/easy-tracker-setup.md
열어 보기: `bash qa/easy-tracker-setup.run.sh --serve` (예전 허브의 시험 데이터를 이 브랜치로 열고, 시험 팀원마다 로그인된 주소를 하나씩 출력합니다. Ctrl-C로 멈추면 정리됩니다. 회사 허브, 실제 Jira, 이 Mac의 `~/.pazmo`와 `~/.claude.json`은 쓰지 않습니다.)

## 1 의도
- 지난 리뷰 뒤 바뀐 것 ("1·2·4 고쳐서 수락"):
  - E12: 관리자가 Jira 주소를 바꾸면 팀원의 토큰은 새 주소로 가지 않고, 그 사람의 기록은 `tracker on`에 다시 답할 때까지 멈춤.
  - E13: Jira가 응답하지 않을 때 `tracker login`으로 넣은 토큰도 그동안의 기록을 건너뛰지 않음.
  - E14: Jira 주소가 비어 있으면 Mac에서도 허브 화면처럼 "Jira 주소가 비어 있어…"라고 함.
  - 3번(덧붙일 규칙)은 답하신 대로 그대로 둠.
  - 새 결정 D22~D28(3절)과 새로 정할 것 3건(5절)이 있음. 이번에 다시 확인한 결과는 4절에 표시함.
- 왜:
  - Today:
    - 팀원은 작업 기록을 쓰려면 셋을 따로 한다: 스위치 켜기(`tracker on`이나 허브 화면), 트래커에서 토큰 만들기, 터미널에서 `tracker login`으로 넣기. 이 Mac의 Claude Code에 같은 Jira가 이미 연결돼 있어도 토큰을 다시 넣는다(`src/hub/installer.ts:702`의 `tracker_login`).
    - 관리자는 `작업 기록 연동` 화면에서 다섯 칸을 채운다: sha256으로 고정한 MCP 이미지, 서버 설정, 토큰을 넘길 이름, 이슈 주소, 프로젝트마다 긴 기록 안내 글(`src/hub/tracker-pages.ts`의 `teamForm`). 이슈 유형, 날짜 칸 번호, 상태 이름은 Jira에서 직접 찾아 적어야 한다.
    - 팀마다 다른 Jira 프로젝트를 쓰려면 관리자가 안내 글을 고쳐 줘야 한다(`src/hub/tracker-store.ts`의 `save`).
- 결과:
  - 팀원은 설치 끝에 나오는 질문에 Enter만 누르면 작업 기록이 켜지고 자기 이름으로 연결된다. Claude에 Jira가 연결돼 있지 않은 사람만 토큰을 한 번 붙여 넣는다.
  - 관리자는 "Jira"를 고르고 주소만 넣는다. 팀은 프로젝트 키(예: `ABC`)만 넣는다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨(가짜 Jira로, 실제 Jira는 6절) · E7 됨 · E8 됨 · E9 됨 · E10 됨 · E11 됨(가짜 Jira로) · E12 됨 · E13 됨 · E14 됨
- 더한 것:
  - 안내 글이 없는 프로젝트의 문구가 "허브 관리자에게 …" 대신 "작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다."로 바뀜. 기획 화면(D7)과 `tracker guide`(D19).
  - 설치 프롬프트에서 Claude가 작업 기록을 대신 켜던 단계가 없어지고, 설치 창이 직접 물음(D18).
  - Jira가 응답하지 않을 때 새 토큰을 넣으면 허브가 예전 토큰의 상태를 잊고 다시 확인함(D20).
  - `tracker login`은 허브가 어느 트래커인지 알려 줄 때만 토큰을 넣음(D24). 주소가 바뀐 뒤에는 넣지 않고 `tracker on`을 가리킴(D28).
  - QA 전용 허브 환경 변수 `PAZMO_HUB_TRACKER_JIRA_IMAGE`(D8). 회사 허브에는 두지 않음.
- 뺀 것: 없음

## 2 해 보기
1~5번은 `--serve`가 출력한 주소를 이 차례로 씁니다. 6~12번은 실제 Mac과 새 버전 허브가 있어야 합니다(6절의 실제 Jira 확인과 함께).
1. `admin` 주소를 연다 (E7) → 트래커가 `직접 입력`으로 골라져 있고 예전에 넣은 서버, 설정, 토큰 이름, 이슈 주소, 안내 글이 그대로 있다   [ ]
2. `admin`에서 `Jira`를 고르고 주소에 `https://jira.example.com`을 넣어 [저장]을 누른다 (E1) → "저장했습니다."가 보이고 직접 입력의 네 칸이 사라진다   [ ]
3. `maker`에서 "QA 쿠폰"의 키에 `ABC`를 넣어 [저장]을 누른다 (E2) → "저장했습니다."와 `마지막 저장: QA 만든이 · <시각>`이 보인다. `abc 1`을 넣으면 이유가 보이고 입력이 남는다   [ ]
4. `other`를 연다 (E2) → 키가 읽기 전용이고 [저장]이 없다   [ ]
5. `maker`에서 저장한 키 옆을 본다 (E11) → `아직 확인하지 않았습니다.` (이 시험 허브에는 Office가 없어 여기까지만 보임)   [ ]
6. Claude Code에 같은 Jira가 있는 Mac에서 설치 한 줄을 실행한다 (E3) → 끝에 질문이 하나 나오고, Enter를 누르면 `작업 기록 연결됨: <내 아이디>`가 나온다. 한 번 더 실행하면 묻지 않는다(E8)   [ ]
7. Jira가 없는 Mac에서 설치 한 줄을 실행한다 (E4) → `Jira에 내 작업 기록을 남길까요? [Y/n]`, Enter를 누르면 토큰 만드는 화면이 열리고 붙여 넣은 토큰은 보이지 않는다(E9)   [ ]
8. Mac의 Claude Code에 "작업 기록 켜 줘", "이 프로젝트 Jira는 ABC로 해 줘"라고 한다 (E5, E10) → Claude가 되묻고 "응" 뒤에만 켜거나 저장한다   [ ]
9. 관리자가 트래커를 `Jira`로 고르고 주소는 비운 채, Mac에서 `~/.pazmo/bin/pazmo-office tracker status`를 실행한다 (E14) → `Jira 주소가 비어 있어`로 시작하는 문구가 보인다   [ ]
10. 연결된 뒤 관리자가 시험용으로 다른 Jira 주소를 저장한다 (E12) → 5분쯤 안에 그 팀원의 `/mac`에 `허브의 트래커 주소가 바뀌었습니다. …`가 보이고, `tracker on`이 다시 묻는다. 예전 주소로 되돌리면 묻지 않고 이어진다   [ ]
11. Jira에 닿지 않게 하고(VPN 끄기 등, 허브에는 닿아야 함) `tracker login`으로 토큰을 넣는다 (E13) → `토큰을 확인하지 못했습니다: …`가 나오고 `/mac`은 확인하는 중이라고 한다. Jira가 돌아오면 한 시간쯤 안에 `작업 기록 연결됨`이 된다   [ ]
12. 기획 하나를 시작해 머지한다 (E6) → Jira에 Story와 Task가 이어져 있고 날짜, 시간, 상태가 채워진다   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
이번에 새로 생긴 것 (D22~D28). 사람이 보는 것이 많이 달라지는 것부터입니다.
- D22. 토큰을 줄 때의 주소를 토큰 옆에 적어 두고, 허브의 트래커가 다른 주소면 토큰을 쓰지 않음. 주소 말고도 프록시나 모르는 서버 설정이 바뀌면 다시 묻고, 이미지·도구 목록·인증서 확인만 바뀌면 묻지 않음 (Jira 주소만 견주는 것이나 무엇이 바뀌든 묻는 것 대신). 틀렸다면 이미지나 도구만 바꿨는데 다시 물음. 확인: 해 보기 10번. 이미지와 인증서는 5절 1번.   유지 / 바꾸기
- D28. 주소가 바뀐 뒤의 `tracker login`은 토큰을 넣지 않고 `tracker on`을 가리킴 (넣은 토큰을 새 주소에 대한 승낙으로 치는 것 대신). 틀렸다면 새 Jira의 토큰을 이미 만든 사람이 한 번 더 붙여 넣음. 확인: 해 보기 10번에서 `tracker login`을 실행.   유지 / 바꾸기
- D24. `tracker login`은 허브에 닿지 않거나 허브에 트래커가 없으면 이유를 말하고 토큰을 넣지 않음 (예전처럼 두었다가 나중에 확인하는 것 대신). 틀렸다면 관리자가 트래커를 연결하기 전에 토큰을 넣은 사람이 다시 넣어야 함. 확인: 허브에 트래커가 없을 때 `tracker login`.   유지 / 바꾸기
- D23. 이 버전 전에 넣은 토큰은 마지막 확인에서 거절되지 않았으면 묻지 않고 이어 씀. 거절됐거나 한 번도 확인되지 않은 토큰은 주소가 그대로여도 한 번 물음 (모두에게 묻는 것이나 모두 이어 쓰는 것 대신). 틀렸다면 업데이트 직후 잘 쓰던 사람에게 "허브의 트래커 주소가 바뀌었습니다…"가 보임. 확인: 허브를 새 버전으로 바꾼 뒤 `/mac`.   유지 / 바꾸기
- D25. 답을 기다리는 동안의 기록은 건너뛰지 않고 기획 화면에 이유와 함께 실패로 보이며, 답하면 다시 시도함. 3일이 지난 것은 남지 않음 (건너뛰거나 끝없이 기다리는 것 대신). 틀렸다면 3일 넘게 답하지 않은 사람의 그 전 기록이 Jira에 없음. 확인: 해 보기 10번 뒤 기획 화면.   유지 / 바꾸기
- D26. 허브는 답을 기다리는 토큰을 새 칸에 적음. 예전 버전으로 되돌린 허브는 "토큰 없음"으로 읽고, 되돌린 Office는 묻지 않고 허브의 주소로 보냄 (표를 새로 만드는 것 대신). 틀렸다면 주소를 바꾸고 5분이 넘어도 `/mac`에 `작업 기록 연결됨`이 보임. 확인: 해 보기 10번.   유지 / 바꾸기
- D27. 빈 주소의 문구는 `Jira`를 골랐을 때만 바뀌고, `직접 입력`과 예전 허브에서는 "트래커 MCP 서버가 비어 있어…" 그대로임 (하나로 합치는 것 대신). 틀렸다면 예전에 복사한 설치 프롬프트로 돌린 Claude가 새 문구의 뜻을 말하지 못함. 확인: 해 보기 9번.   유지 / 바꾸기

지난 리뷰에서 보신 것 (D6, D9, D13, D15, D17, D18, D21):
- "고쳐서 수락"에서 바꾸라고 하지 않으셔서 그대로 둠. D15는 "나중에 허브 주소가 바뀌면 다시 묻는다"만 더해짐.
- D14와 D20은 E12, E13에 맞게 고침.
- 이것들과 나머지(D1~D5, D7, D8, D10~D12, D16, D19): docs/stories/easy-tracker-setup.decisions.md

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
  - E12 → `src/team/tracker-address.ts`(`trackerAddress`, `agreedTo`), `src/team/tracker-record.ts`(`recordTrackerEvent`의 `TOKEN_MOVED`), `src/team/tracker-token.ts`(`placeToken`, `takeOverAddress`), `src/hub/setup.ts`(`TRACKER_MOVED`), tests/tracker-address.test.mjs, tests/tracker-token.test.mjs "easy-tracker-setup E12 …"
  - E13 → `src/team/tracker-token.ts`(`trackerLogin`), tests/tracker-token.test.mjs "easy-tracker-setup E13"
  - E14 → `src/team/tracker-switch.ts`(`noServer`), `src/hub/mac-api.ts`(`emptyAddress`), tests/tracker-switch.test.mjs, tests/hub-mac-pages.test.mjs
- QA (local): 리뷰를 고친 코드(7a86311)로 네 가지를 모두 한 번씩 다시 돌림: 기본 223/223, `--talk` 40/40, `--model` 51/51, `--vm` 20/20 PASS. 표에서 E3, E4, E5, E8, E9, E12, E13, E14의 근거는 이번 qa-runner의 것이고, E1, E2, E6, E7, E10, E11, Unchanged와 품질의 근거는 지난 리뷰의 것(이번에는 스크립트가 다시 PASS). E9의 34번은 리뷰를 고치기 전 실행의 수. 남은 프로세스와 VM 없음.

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | Quick run: `[저장] with https://jira.example.com shows "저장했습니다."`, and none of the four 직접 입력 fields is on the page. Checked on a new Hub and on a Hub that had used 직접 입력. Real: Hub and Chrome |
| E2 | script | PASS | Quick run: `"마지막 저장: QA 만든이 · <시각>"` by a non-admin. A project the member does not hold is read only, and a hand-sent form gets 403. `abc 1` is refused with the reason and stays typed. Real: Hub and Chrome |
| E3 | script | PASS | 9 checks. `Enter: the install line ends with 0`, then `작업 기록 연결됨: qa-yes`. `--vm`: the same with the real Colima VM, this commit's Office image, docker exec, claude and the running team Office. Stand-ins: the Jira, `open`, launchctl, hostname |
| E4 | script | PASS | 8 checks. `the token pasted once: "작업 기록을 켰습니다." and "작업 기록 연결됨: qa-type"`. Stand-ins: VM/docker, the Office's claude, Jira, `open` (no browser window opened) |
| E5 | script | PASS | 6 command checks in quick mode, plus the conversations in `--talk`. Real: claude, guide, plugin, Mac command, Hub. Stand-ins as E4 |
| E6 | script | PASS | `--model` on two fake Jiras. With Issue split and date fields: Story and Tasks, assignee, dates, estimate, work log, 진행 중 → 완료. Without them: `Relates`, only the dates empty. Real: claude and this branch's record lane. Stand-ins: docker, Jira, and the kit's turns and merges played through the API. No real Jira |
| E7 | script | PASS | Quick run: the data of a real Hub at 6be5e62 opened by this branch. `직접 입력` is picked, every value is unchanged and records go on. A tracker that is not Jira can be saved. The Office's answers were played through the API |
| E8 | script | PASS | 11 checks: no terminal, no tracker, another Jira, refused token, the install line again. Stand-ins as E4 |
| E9 | script | PASS | 23 checks. `each of the 34 times the Jira server got a token, it was set to the address that token was given for`. The Office log and container search was on the real VM. Stand-in: the Jira |
| E10 | script | PASS | `--talk`: Claude asks back, and "응" gives `저장했습니다: QA 쿠폰 → ABC`. A member not in charge is told who can change it and nothing is saved. Real and stand-ins as E5 |
| E11 | script | PASS | `--model`: `확인됨: 쿠폰 개발` and `이 Jira에 NOPE 프로젝트가 없거나 볼 권한이 없습니다.` 24 s after the save. Quick run: `아직 확인하지 않았습니다.` when the saver is not connected. Real: claude and Hub. Stand-ins: docker and Jira |
| E12 | script | PASS | 35 checks. `the Hub's Jira is now https://jira2.example.com: mover's tracker status, at once: "허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요."` /mac says the same after the Office's next look, and the new Jira is asked nothing before the yes. After a yes, the waiting plan is recorded at the new Jira (`트래커: ABC-1`); after n it keeps waiting. No question for the same address, a switch to 직접 입력 at that address, a new image only, or a token from the Office before this change. `tracker login` after the change: `토큰을 넣지 않았습니다. …`, the new Jira asked nothing. "작업 기록 켜 줘" after a changed address passes in `--talk`. `--vm`: with the real Office VM and the running team Office, /mac says the same, no Jira server was started and Jira was asked nothing more. Otherwise stand-ins as E4 |
| E13 | script | PASS | 15 checks. `토큰을 확인하지 못했습니다: 트래커가 응답하지 않습니다. Office가 나중에 다시 확인합니다.` The token stays, /mac says `확인 중`, and a plan started meanwhile, also during the check, is not skipped. Once Jira answers, the plan is recorded and the row says `작업 기록 연결됨: qa-downed`. Stand-ins as E4 |
| E14 | script | PASS | 4 checks. Address empty: `Jira 주소가 비어 있어 지금은 아무도 기록하지 않습니다…`. 직접 입력 with an empty server: `트래커 MCP 서버가 비어 있어…`. The Hub page says the same in both cases |
| Unchanged | script | PASS | 기본값 꺼짐과 스위치 문구, tracker login·off·status·guide, 연결 해제 때 토큰 삭제(대역 docker), 3일 재시도(시험 DB에서 시간을 옮김), 관리자만 팀 설정 변경(403), 설치 확인 네 칸 |

- 품질: 접근성 위반 0 (기준 0, E1·E2·E7 상태) · 키보드 PASS(고르기, 칸, [저장] 모두 Tab으로 가고 3px 테두리) · 좁은 화면 PASS(320px, 200%는 화면 확대로) · 상태 PASS(프로젝트 없음, 빈 키, 거절과 입력 유지) · 이벤트 PASS(settings_saved, project_saved, records_on, records_off, token_ok, token_not_ok) · 성능 해당 없음 · 코드 건강 바뀐 줄 경고 0 (저장소의 정적 검사는 `npm run typecheck`뿐: 오류 0, 린트 없음)
- 테스트: 전체 2721/2722, 새로 깨짐 0 (기준 0), 건너뜀 1 (고친 코드 360ff21, Node 24), 타입 검사 오류 0. 고치기 전 e8459cf에서는 2719/2721, 실패 1, 건너뜀 1: 토큰 묻는 화면에서 Ctrl-C를 누르는 시험(`hub-installer`)이 멈춤. macOS의 sh가 질문이 뜨는 순간(마이크로초 사이)의 Ctrl-C를 놓치는 것으로, 이 브랜치의 코드가 바뀐 탓이 아님(바로 누르면 300번에 2번, 0.2초 뒤면 0번). 시험이 사람처럼 0.2초 뒤에 누르게 고침
- 보안: 885d7da 뒤에 바뀐 것만 봄. 고친 것 1 / 사람이 정할 것 3(5절) / 남긴 것 0; 스캐너 ran(새 항목 0, complete, 고친 커밋도 다시 돌려 0), security-review ran
  - 고친 것(7a86311): 주소가 바뀐 뒤 `tracker login`으로 넣은 토큰이, 화면에 나오지 않는 새 주소로 가던 것(D28).
- 리뷰: 885d7da 뒤에 바뀐 것만 봄. 지적 7건, 고친 것 6(7a86311) / 사람이 정할 것 1(5절 2번) / 남긴 것 0
  - `tracker login`이 새 주소에 대한 승낙이 되던 것(위 보안과 같은 건).
  - `tracker login`이 토큰을 확인하는 몇 분 동안 시작한 기록을 건너뛰던 것(E13, D20).
  - 업데이트 전 마지막 확인 때 Jira가 잠깐 멈췄던 사람에게, 기록이 잘 되고 있는데도 다시 묻던 것(E12, D23).
  - 예전 주소로 되돌린 뒤 Jira가 응답하지 않으면 `/mac`이 계속 "주소가 바뀌었습니다"라고 하던 것.
  - 승낙한 주소를 디스크에 적지 못하면 그 Mac의 기록이 이유 없이 멈추던 것.
  - 업데이트 직후 처음 확인하는 순간에 `tracker on`에 답하면 그 답이 지워질 수 있던 것(몇 밀리초, 토큰은 나가지 않음).
  - 고친 7a86311은 리뷰 에이전트가 보지 않았고, 스캐너와 시험, QA로만 확인함.
- QA 스크립트: qa/easy-tracker-setup.sh, qa/easy-tracker-setup.run.sh
  - 앞 Story의 스크립트 둘을 지금 화면에 맞게 고침: `qa/mac-page-one-way.run.sh` 118/118, `--e5` 38/38. `qa/tracker-records-kit-plans.run.sh`는 VM 없이(`QA_VM=0`) 80/80

## 5 사람이 정할 것
새로 나온 것입니다. 1~3번 모두 관리자가 서버 설정을 바꿀 때의 토큰 이야기이고, 막는 것은 없습니다.
- 1. (F5, 보안) Jira 주소는 그대로인데 `직접 입력`에서 연결 프로그램(이미지)이나 인증서 확인을 바꾸는 것.
  - 무엇: 관리자가 다른 곳의 이미지를 넣으면 연결된 팀원 모두의 토큰이 묻지 않고 그 이미지로 들어감. 인증서 확인을 끄면(`JIRA_SSL_VERIFY=false`) 네트워크를 가로챈 사람이 Jira인 척할 수 있음(이미지 소스로만 봄).
  - 선택지: (a) 그대로 둔다. E12의 "주소가 같으면 묻지 않는다"대로이고, 관리자만 바꿀 수 있음. (b) 제품이 싣는 이미지나 승낙했던 이미지가 아니면, 그리고 인증서 확인이 바뀌면 다시 묻는다. 제품의 새 버전은 묻지 않음. 같은 주소에서 `Jira`와 `직접 입력`을 오갈 때도 이미지가 다르면 묻게 되어 E12의 그 줄이 바뀜.
- 2. (F6, 보안과 리뷰) 묻는 말에 주소가 없는 곳.
  - 무엇: `직접 입력`이면 `tracker on`이 "트래커에 내 작업 기록을 남길까요?"라고만 묻고, `tracker login`은 `Jira`를 골랐어도 주소를 말하지 않음. 어디로 가는지 모른 채 승낙하고, 묻는 사이에 관리자가 주소를 바꿔도 모름. `Jira`를 고른 `tracker on`은 해당 없음(주소에 묶여 있음).
  - 선택지: (a) 그대로 둔다. 이 브랜치 전의 문구임. (b) 두 명령 모두 토큰을 받기 전에 어디로 가는지 보여 주고, 그 사이 바뀌면 쓰지 않는다.
- 3. (F7, 보안) 아직 새 버전으로 바뀌지 않은 Mac이 있을 때 관리자가 주소를 바꾸는 것.
  - 무엇: 꺼져 있던 Mac의 예전 Office는 켜지면서 토큰을 새 주소로 한 번 보내고, 새 버전이 된 뒤에는 그 주소를 승낙한 것으로 침. 새 버전으로 넘어가는 동안만의 일. 두 버전의 코드를 읽어 확인했고 돌려 보지는 않음.
  - 선택지: (a) 그대로 두고, 모든 Mac이 새 버전이 된 뒤에만 주소를 바꾼다. (b) 주소가 바뀌면 허브가 예전 버전의 Office에 트래커를 알려 주지 않는다. 그 Mac의 기록은 업데이트될 때까지 멈춤.

지난 리뷰에서 답하신 것 (2026-12-23):
- 1번(F1, 주소가 비었을 때의 문구): 고친다 → E14
- 2번(F2, 주소를 바꿀 때의 토큰): 다시 묻는다 → E12
- 3번(F3, 덧붙일 규칙): 그대로 둔다
- 4번(F4, Jira가 멈춘 동안의 `tracker login`): `tracker on`과 같게 고친다 → E13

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
- 첫 `--model` 실행은 확인이 모두 통과한 뒤 마지막 화면 사진 단계에서 기획 화면이 15초 안에 뜨지 않아 끝남. 원인을 찾지 못했고, 그 뒤의 전체 실행 3번에서는 나오지 않음.
- 앞 Story의 QA 스크립트 `qa/tracker-records-kit-plans.sh`에서 VM이 필요한 부분(그 Story의 E2~E9, D37, 이벤트). 지금 화면에 맞게 고쳤지만 이 Mac의 시험 VM(`pazmo-probe`)이 꺼져 있어 돌리지 못함. 할 일: 그 VM을 켜고 `bash qa/tracker-records-kit-plans.run.sh`.
- 예전 버전의 Office가 도는 동안 주소를 바꾸는 것(5절 3번)과, 예전 허브에 새 Office가 붙는 것. 뒤의 것은 시험(대역)으로만 봄.
- 예전 주소로 되돌린 뒤 `/mac`의 문구와, 승낙한 주소를 적지 못할 때의 동작은 시험으로만 확인하고 앱에서는 보지 않음.
- 작업 기록이 꺼져 있고 토큰도 없으면 `/mac`은 `tracker login`을, 설치 프롬프트는 `tracker on`을 알려 줌. `--e5` 대화 하나에서 Claude가 둘 다 실행하라고 했음(`tracker on` 하나면 됨). 어느 예시의 실패도 아니라 고치지 않음.
- 출시 뒤에만 알 수 있는 것: `작업 기록 연결됨`인 팀원의 비율, `기록하지 못했습니다`로 남는 기록의 수.

## 7 판단
- 2026-12-23 JongKun Kim: "1·2·4 고쳐서 수락" → E12, E13, E14로 고침. 아래는 고친 뒤의 판단.

수락 (2026-12-24, JongKun Kim: "그대로 수락"). D1~D28 유지. 5절의 1~3번(F5~F7)은 모두 (a) 그대로 둔다. 그래서 Jira 주소는 모든 Mac이 새 버전이 된 뒤에만 바꾼다.

---
Status: Accepted
