# 최종 리뷰: Epic: 켜 둔 사람의 Office가 kit 기획과 레포 몫을 팀이 쓰는 트래커(Jira, Notion 등)에 알아서 기록한다

Plan: docs/stories/tracker-records-kit-plans.md
열어 보기: `bash qa/tracker-records-kit-plans.run.sh --serve` (Colima 프로필 `pazmo-probe`를 켜고, 시험 데이터와 기록 레인을 띄운 허브를 관리자로 로그인된 프록시 뒤에 둡니다. 출력된 주소를 브라우저에서 엽니다. 멈추면 정리됩니다.)

## 1 의도
- 왜:
  - 허브 kit 기획은 레포 몫마다 kit 세션으로 돌지만, 팀이 쓰는 트래커(회사는 Jira)에는 아무것도 남지 않는다.
    - 팀원이 Story·Task를 손으로 만들고, 예상 시간·시작일·끝난 날·작업 시간을 손으로 채운다.
    - 어느 팀원의 Office가 어느 레포 몫을 했는지도 트래커에는 보이지 않는다.
  - 허브에는 트래커 설정이 없다. 사람별 설정은 "자동으로 일하기" 하나뿐이다(`src/hub/pages.ts:361`, 저장은 `src/hub/story-store.ts:2172`).
- 결과:
  - "작업 기록"을 켜 둔 사람의 Office가 정해진 때에 트래커를 채운다.
    - 기획 하나는 트래커의 Story 하나가 된다.
    - 레포 몫 하나는 그 Story에 달린 Task 하나가 되고, 몫을 맡은 사람에게 배정된다.
    - 예상 시간, 시작일, 끝난 날, 작업 시간, 상태가 채워진다.
  - 제품은 특정 트래커를 모른다.
    - 관리자가 허브에 트래커 MCP 서버와 "기록 안내 글"을 넣는다.
    - 기록은 그 MCP를 쓰는 기록용 claude가 한다.
    - 그래서 같은 제품으로 Jira, Notion, Linear 등을 설정만 바꿔 쓴다(2026-12-14 사용자 결정: 제품이 Jira와 강하게 묶이지 않게).
- 만든 것: E1 됨(2차: 이슈 주소 칸, `${` 거절) · E2 됨 · E3 됨(2차: 키가 이슈 주소 링크) · E4 됨 · E5 됨 · E6 됨(2차: `트래커: EEVEE-77`이 링크) · E7 됨 · E8 일부: "접속 안 됨"만 해 봄(권한 없음·칸 오류는 실행 안 함) · E9 일부: kit 세션 컨테이너 쪽 두 줄은 실행 안 함
- 더한 것:
  - 실패한 기록을 2, 4, 8, 15분, 그다음 30분마다 3일 동안 다시 시도하고, 그 뒤에는 `더 시도하지 않습니다.`로 바뀜(D13).
  - 기획 화면의 `기록 전: …` 줄과 `기록됨: 완료 · <시각>` 줄(D16).
  - `~/.pazmo/bin/pazmo-office tracker on|off|status|guide` Mac 명령(말로 켜기 S7의 바탕, D29).
  - 작업 기록 연동 페이지의 스위치 마지막 변경·마지막 저장 표시(D5).
  - 몫의 기록이 그 몫의 Task가 아닌 이슈를 받으면 바꾸지 않고 `트래커의 <키>가 이 레포 몫의 Task가 아니어서(설명 끝에 몫 표식이 없음) 바꾸지 않았습니다.`(D33, 1차 리뷰에서 더함)
  - 트래커 MCP 컨테이너에 Office의 회사 인증서 묶음을 읽기 전용으로 넣고 SSL_CERT_FILE·REQUESTS_CA_BUNDLE·NODE_EXTRA_CA_CERTS·CURL_CA_BUNDLE을 설정(관리자가 적은 값은 그대로)(D37, H10, 2차)
- 뺀 것: 없음

## 2 해 보기
`--serve`로 띄운 허브에서, 관리자로 로그인된 상태입니다.
1. (E1) 팀 페이지 더 보기 → `작업 기록 연동`을 열고 칸을 채워 [저장] → "저장했습니다."와 넣은 값이 보임. `이슈 주소` 칸(빈 칸이면 `예: https://jira.example.com/browse/{key}`)이 `토큰을 넘길 이름` 다음에 있음. 서버 설정 값에 `${`를 넣고 [저장] → `서버 설정 1번째 줄(…)의 값에는 ${ 를 넣을 수 없습니다(…)`와 넣은 값이 그대로. 다른 팀원으로는 [저장]이 없고 `이슈 주소`가 읽기 전용으로 보임.   [ ]
2. (E2) 허브 `/mac` → 맨 아래 `작업 기록 연결됨` 칸이 `작업 기록 연결됨: <트래커 아이디>`로 통과. (실제 Mac에서 `~/.pazmo/bin/pazmo-office tracker login`을 하면 입력이 화면에 보이지 않음)   [ ]
3. (E3) 작업 기록이 켜진 PL로 새 Story → 레포 나누기 확인 화면 → 레포 줄마다 `예상 시간` 칸(예: `4시간`)이 차 있고 고칠 수 있음. [이대로 시작] 뒤 몇 분 안에 기획 머리에 `트래커: <Story 키>`, 레포 칸마다 `트래커: <Task 키>`가 링크로 보이고, 링크 주소는 `https://jira.example.test/browse/<키>`(시험 주소라 열리지는 않음)   [ ]
4. (E4) 시험 데이터의 기획에서 담당 A가 맡은 몫 → 그 레포 칸에 `기록됨: 맡음 · <시각>`   [ ]
5. (E5) 머지된 몫 → 레포 칸에 `기록됨: 머지 · 작업 시간 <h시간 m분>`, 모든 몫이 머지된 기획 머리에 `기록됨: 완료 · <시각>`   [ ]
6. (E6) 새 Story 폼의 `기존 트래커 이슈` 칸에 `EEVEE-77`을 넣고 시작 → 기획 머리에 `트래커: EEVEE-77`이 `https://jira.example.test/browse/EEVEE-77` 링크로 보임   [ ]
7. (E7) 담당 B(작업 기록 꺼짐)의 몫 → 그 레포 칸에 `담당 QA 담당 B는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.`   [ ]
8. (E8) 트래커가 멈췄던 몫 → 지금은 `기록됨`(멈춘 동안 `기록하지 못했습니다: <이유>. Office가 다시 시도합니다.`였음)   [ ]
9. (E9) 관리자가 아닌 팀원으로 `작업 기록 연동`을 열면 팀 설정이 읽기 전용이고 트래커 MCP 서버를 바꿀 수 없음   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
2차(고쳐서 수락)에서 새로 생긴 결정 셋을 먼저 둡니다. D12(키를 굵은 글자로)는 F2 (a)로 바뀌어 `changed`이고, 이슈 주소가 빈 동안만 그대로입니다.
- D35. 이슈 주소를 허브에 하나, `{key}`가 호스트 뒤(경로나 ? 뒤)에 한 번 든 https:// 주소로만 받고, 키를 URL 인코딩해 같은 탭에서 여는 링크로 정함 (프로젝트마다 주소, http:// 허용, 새 탭 대신). 틀렸다면 팀 트래커의 이슈 주소가 그 모양이 아니어서 저장이 거절되거나, `/`가 든 키의 링크가 엉뚱한 페이지를 엶. 확인: 해 보기 1번과 3번.   유지 / 바꾸기
- D37. 이미지로 띄우는 트래커 MCP 컨테이너에 Office의 회사 인증서 묶음 사본을 실행마다 읽기 전용(`/pazmo-tracker-ca/ca-bundle.pem`)으로 넣고 네 변수를 설정하되, 관리자가 서버 설정에 적은 같은 이름은 관리자 값을 둠 (Office 비밀 폴더째 넣기, NODE_EXTRA_CA_CERTS 하나만, Office 값으로 덮기 대신). 틀렸다면 회사 인증서를 쓰는 트래커에서 여전히 `기록하지 못했습니다: …` 인증서 이유가 보임(Java처럼 이 변수들을 읽지 않는 MCP 서버). 확인: 시험용 Jira 프로젝트로 실제 기록 한 번(6절).   유지 / 바꾸기
- D36. `${`를 트래커 MCP 서버·서버 설정 값·이슈 주소 모두에서(이미지 서버도) 저장 때 거절함 (주소 서버만 거절, 기록 때 거절만 두기 대신). 틀렸다면 서버 설정 값에 `${`가 꼭 필요한 이미지 트래커 서버를 넣을 수 없음. 확인: 해 보기 1번.   유지 / 바꾸기
- D2. 관리자가 고른 트래커 MCP 서버 이미지(sha256 고정) 또는 https 주소를 Office 옆에서 기록 때만 띄우기로 정함 (Office 이미지에 트래커 MCP를 넣는 것 대신). 틀렸다면 회사 Jira용 MCP 이미지가 Office VM에서 뜨지 않음. 확인: 시험용 Jira 프로젝트로 실제 기록 한 번.   유지 / 바꾸기
- D11. 기록을 허브의 `hub_kit_records`(기획·몫·종류마다 한 줄)에 두고, 기획 기록은 PL의 Office가, 몫 기록은 그 몫을 맡은 사람의 Office가 하기로 정함. 틀렸다면 Task가 몫을 맡지 않은 사람 이름으로 바뀜. 확인: 해 보기 4번(담당이 A2로 바뀐 뒤 같은 Task의 담당이 A2).   유지 / 바꾸기
- D6·D30. 만든 이슈마다 설명 끝에 `pazmo:<기획>[/<몫>]` 표식 줄을 남기고, 다시 돌 때 표식으로 찾아 다시 쓰기로 정함 (허브가 키를 알 때만 피하는 것 대신). 틀렸다면 트래커 이슈 설명 끝에 낯선 줄이 보이거나, 검색 도구가 없는 트래커 MCP에서 Story가 안 생기고 `트래커 MCP 서버에 이슈를 찾는 도구가 없어 …`가 보임. 확인: 해 보기 3번 뒤 트래커 이슈 설명.   유지 / 바꾸기
- D33. 몫 기록(맡음·머지)은 그 Task를 먼저 읽고 자기 몫 표식이 있을 때만 바꾸기로 정함 (PL의 Office가 알린 키를 그대로 믿는 것 대신). 틀렸다면 설명을 돌려주지 않는 트래커 MCP에서 몫 칸마다 `트래커의 <키>가 이 레포 몫의 Task가 아니어서 …`가 보임. 확인: 해 보기 4번.   유지 / 바꾸기
- 나머지(D13 다시 시도 3일, D23 예상 시간 칸이 보이는 조건 등): docs/stories/tracker-records-kit-plans.decisions.md

## 4 근거
- 예시:
  - E1 → `src/hub/tracker-pages.ts:76`, `src/hub/tracker-store.ts` (2차: `issueUrlOf`, `serverKind`·`parseSettings`의 `${` 거절); tests/hub-tracker.test.mjs "T1 E1: …", "T10, H9, E1…", "T10, H12, E1…"
  - E2 → `src/team/tracker-token.ts:284` (`trackerLogin`), `src/hub/installer.ts` (`tracker login`), `src/hub/setup.ts:129` (`trackerRow`), `src/team/tracker-switch.ts`, `skills/pazmo-hub-upload/SKILL.md:248`; tests/tracker-token, tracker-switch, hub-setup, hub-installer
  - E3 → `src/runners/repo-split.ts`, `assets/roles/split.md`, `src/hub/kit-plan-pages.ts:373` (예상 시간), `:327` `keyOf`·`:470` (트래커 줄, 2차: `trackerIssueHref` 링크), `src/hub/server.ts:373` (이슈 주소 넘김), `src/hub/kit-tracker-records.ts:183`, `src/team/tracker-record.ts` (plan_started); tests/hub-kit-records "E3: …", tests/tracker-record
  - E4 → `src/hub/kit-tracker-records.ts:191`, `src/team/tracker-lane.ts`, `src/team/tracker-record.ts` (share_taken); tests/hub-kit-records "E4: …", tests/team-tracker-lane
  - E5 → `src/hub/kit-tracker-records.ts:203`, `src/team/kit-session.ts:652` (작업 시간), `src/team/kit-lane.ts`; tests/hub-kit-records "E5: …", tests/team-kit-session, tests/team-kit-lane
  - E6 → `src/hub/kit-plan-pages.ts:230`, `:327` `keyOf` (2차 링크), `src/team/kit-plan.ts` (`--issue`), `src/hub/kit-plan-store.ts`; tests/hub-kit-plan-pages ("T10, H9, S1, E3, E6…"), tests/team-kit-plan
  - H10(D37) → `src/team/tracker-record.ts` (`officeTrackerCa`, `placeTrackerCa`, `sweepTrackerCa`, `trackerMcpServer`); tests/tracker-record "T10, H10…" 3개
  - E7 → `src/hub/kit-tracker-records.ts:140` (`#skipWhy`), `src/hub/tracker-protocol.ts:136`; tests/hub-kit-records "H4, E7: …"
  - E8 → `src/hub/kit-tracker-records.ts` (다시 시도), `src/hub/tracker-protocol.ts:146`; tests/hub-kit-records "H5, E8: …"
  - E9 → `src/team/tracker-record.ts` (`checkAnswer`, 표식), `src/team/tracker-token.ts`, `src/hub/tracker-store.ts` (관리자만 저장); tests/tracker-record "E9: …", tests/hub-tracker "T1 H7, E9: …"
- QA (local): **2차(고쳐서 수락) 재실행 결과는 E1, E3, E6, D37 줄**입니다: qa-runner가 2차 변경(3369622)에 맞춰 스크립트를 고치고(6426f7a) `QA_EXAMPLES="E1 E3 E6" QA_A11Y=0 QA_D37=0`(129 PASS, 0 FAIL)과 `QA_EXAMPLES=none QA_A11Y=0`(D37·Unchanged·states, 통과)로 돌린 결과이고, 리뷰 수정(2e0e4fe) 뒤 D37·Unchanged·states를 한 번 더 돌렸습니다(39 PASS, 0 FAIL). 나머지 E2, E4, E5, E7, E8, E9, Unchanged, a11y-scan·states·events 줄은 1차의 `bash qa/tracker-records-kit-plans.run.sh` 전체 재실행(dc54e80 기준, 실제 claude 모델) 결과, keyboard·narrow는 1차 qa-runner 첫 실행 결과입니다. 2차는 a11y-scan을 다시 돌리지 않았습니다(6절).

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS (2차) | 53 PASS: `PASS E1: empty "이슈 주소" shows example "예: https://jira.example.com/browse/{key}"`, `PASS E1: after [저장] field issueUrl shows "https://jira.example.com/browse/{key}"`, `PASS E1: ${ in 트래커 MCP 서버: the reason is shown: "트래커 MCP 서버에는 ${ 를 넣을 수 없습니다(기록용 claude가 ${…}를 다른 값으로 바꿔 읽습니다)."`(모든 칸 그대로, 저장 안 됨), `PASS E1: ${ in 서버 설정: the reason is shown: "서버 설정 1번째 줄(JIRA_URL)의 값에는 ${ 를 넣을 수 없습니다(...)"`, `PASS E1: member reads "이슈 주소": https://jira.example.com/browse/{key}`(폼·[저장] 없음). 1차의 칸·예시·저장했습니다.·스위치도 통과 |
| E2 | script | PASS | 16 PASS, 예: `PASS E2: tracker login asks at the terminal: "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다)"`, `PASS E2: …and the token typed there is not shown (not on the terminal)`, `PASS E2: "작업 기록 켜 줘": claude answers "작업 기록을 켰습니다."` |
| E3 | script | PASS (2차) | 웹: 예상 시간 칸 AI 값 "4시간"/"1시간 30분", PL이 app-be를 "2시간 15분"으로 고침, 시작 15초 뒤 Story EEVEE-78과 Task EEVEE-79(240분)·EEVEE-80(135분); `PASS E3: web: the head's 트래커: EEVEE-78 is a link to https://jira.example.test/browse/EEVEE-78`, 각 칸의 Task 키도 같은 식의 링크. Mac(`team plan start`): 확인 화면 없이 AI 값(240분, 90분) 그대로(H11), Story EEVEE-81·Task EEVEE-82·83 셋 다 이슈 주소 링크 |
| E4 | script | PASS | 13 PASS (D33 뒤 실제 모델): `PASS E4: the Task's assignee is A (the tracker user of A's token)`, `PASS E4: the Task's start date is the day A's Office took it (2026-12-15)`, `PASS E4: the Task's status is 진행 중`, `PASS E4: the same Task now has assignee A2, the start date of A2's taking and 진행 중`, `PASS E4: one Task for the share in the tracker (not made again)` |
| E5 | script | PASS | 11 PASS: `PASS E5: the merge conflicted with the first plan's merge and went back to the kit (merge_conflict_fix)`, `PASS E5: within minutes the share's box says "기록됨: 머지 · 작업 시간 1시간 45분" (once)`, `PASS E5: one work log of 1h 45m (the kit turns' 6290 s, the fix turn in it) under A's name, started the merge day`, `PASS E5: once every share merged, the Story EEVEE-85 is 완료 and the head says 기록됨: 완료` |
| E6 | script | PASS (2차) | 웹과 Mac(`team plan start --issue EEVEE-77`): `PASS E6: web: the head's 트래커: EEVEE-77 is a link to https://jira.example.test/browse/EEVEE-77`(Mac도 같음), EEVEE-77은 미리 넣은 이슈이고 새 Story 없음, Task EEVEE-84·85(웹)·EEVEE-86·87(Mac)이 그 아래에 링크로, 예: `PASS E6: Mac: rec-c's 트래커: EEVEE-87 is a link to https://jira.example.test/browse/EEVEE-87` |
| E7 | script | PASS | 14 PASS: B의 칸에 E7 문장, B의 Task에 담당·시작일·끝난 날·작업 시간·상태 없음, `PASS E7: a plan its PL started with 작업 기록 off has no 트래커 line on its page`, `PASS E7: …and nothing of it in the tracker (no issue, no call)` |
| E8 | script | PASS | 5 PASS: `PASS E8: the share's box says 기록하지 못했습니다: <이유>. Office가 다시 시도합니다.`, `PASS E8: while the tracker is down, the kit went on: the share was accepted and merged`, `PASS E8: once the tracker answers, the box says 기록됨 for both (맡음 and 머지) and no 기록하지 못했습니다`. "접속 안 됨"만 만듦 |
| E9 | script | PASS | 17 PASS: `PASS E9: the Office (record lanes) was killed while the start record ran, after the tracker made 1 issue(s) of it, and started again`, `PASS E9: one Story for the plan in the tracker (EEVEE-98)`, `PASS E9: no plan or share has two issues in the tracker (25 plans and shares recorded this run)`, 허브 데이터 95개 파일·페이지 10개·로그·터미널·Mac claude 채팅에 토큰 없음, 관리자 아닌 사람의 서버 변경 거절, 작업 기록 꺼진 C 이름의 트래커 기록 0. kit 세션 컨테이너 두 줄은 실행 안 함(6절) |
| D37 회사 인증서 (H10) | script | PASS (2차) | QA VM `pazmo-probe`의 실제 docker(29.5.2)에서 15/15: `PASS D37: pazmo-tracker-<run> mounts pazmo-qa-trk…-data at /pazmo-tracker-ca read only, only its run's folder (.pazmo-tracker-ca/<run>)`, 컨테이너(uid 1000) 안에서 `/pazmo-tracker-ca/ca-bundle.pem`만 있고 sha256이 Office 묶음과 같음, 쓰기는 EROFS; REQUESTS_CA_BUNDLE·NODE_EXTRA_CA_CERTS·CURL_CA_BUNDLE = 그 파일, `PASS D37: SSL_CERT_FILE keeps the admin's 서버 설정 value /etc/ssl/certs/qa-admin-ca.pem`; 시간 초과로 끊긴 실행 뒤에도 사본·컨테이너 없음. 리뷰 수정(2e0e4fe) 뒤 `QA_EXAMPLES=none QA_A11Y=0`으로 다시 돌려 D37 15/15·Unchanged·states 통과(39 PASS, 0 FAIL, `RESULT: OK`) |
| Unchanged: 작업 기록 꺼짐 / 서버 없음 | script | PASS | `PASS Unchanged:/mac: (no tracker MCP server) the PL's /mac has no 작업 기록 연결됨 row`, `PASS Unchanged:new-story: (no tracker MCP server) the PL's form has no 기존 트래커 이슈 field` |
| Unchanged: kit 세션 컨테이너 | — | 실행 안 함 | kit 세션이 돌지 않음(kit 차례는 링크 API로 흉내) |
| Unchanged: 자동으로 일하기 | script | PASS | `자동으로 일하기 켜짐` → 누름 → `자동으로 일하기 꺼짐` → 다시 → `켜짐` |
| Unchanged: 새 Story 기존 칸·`기획 시작` | script | PASS | `PASS Unchanged:new-story: (no tracker MCP server) the PL's 새 Story form has 제목, 하고 싶은 일, 직접 수행 and the button 기획 시작` (서버 있음·작업 기록 꺼짐도 같음) |
| Unchanged: `/mac` 네 칸 | script | PASS | 서버 없음·있음 모두 PL과 담당 C의 네 칸이 평소 문구로 통과 |
| Unchanged: 몫 실행자 규칙 | — | 실행 안 함 | 가장 적게 맡은 담당자를 증명하는 부하를 만드는 검사 없음. 이 브랜치는 `#pick`(src/hub/kit-plan-store.ts:692)을 바꾸지 않음 |
| quality: a11y-scan | script | PASS | `/tracker`, `/mac`, 새 Story, `/plans/<id>` 11개(예상 시간 칸 있는 확인 화면 포함): 위반 0 (axe-core 4.14). 관리자로만 검사 |
| quality: keyboard | agent | PASS | /tracker 14개 Tab 정지(스위치 → 칸들 → `저장`), 모두 초점 보임, 키보드로 저장해 "저장했습니다."; 새 Story 15개 정지, Enter로 기획 시작 |
| quality: narrow | agent | PASS | 320px, 1280px·페이지 확대 200%에서 /tracker, /mac, 새 Story, 확인 화면, 트래커 줄 있는 기획: scrollWidth = clientWidth |
| quality: states | script + agent | PASS | 저장 실패 이유 `트래커 MCP 서버에는 띄어쓰기나 줄바꿈 없이 하나만 적어주세요.`와 입력 유지; 빈 칸 회색 예시; `기록 전`·`기록됨`·`기록하지 못했습니다` 각각 보임. 로딩: 해당 없음(서버 렌더) |
| quality: events | script | PASS | 허브 DB(읽기만): 기록됨 plan_started·share_taken·share_merged, 기록하지 못함 3(… ECONNREFUSED), records_on/off, token_ok 1·token_not_ok 1 |

- 품질: 접근성 위반 0 (기준 0, 1차 결과; 2차의 이슈 주소 칸·키 링크는 실행 안 함, 6절) · 키보드 통과 (1차) · 좁은 화면 통과 (1차) · 상태 통과 (2차 재실행 포함) · 성능 해당 없음 · 코드 건강: 린터 없음, `npm run typecheck` 경고 0 (2차 2e0e4fe에서도 0)
- 테스트: 전체 2635/2636 통과(1개 건너뜀), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0. 2차 마지막 코드 커밋 2e0e4fe에서 실행(1차: dc54e80에서 2627/2628). `npm run typecheck` 오류 0
- 보안: 2차(74f511f 이후): 지적 없음 — 이슈 주소 링크의 XSS·`javascript:`·다른 호스트로 보내기, 인증서 사본과 마운트 주입, `${` 거절을 security-review가 코드로 따라가 모두 배제; 스캐너 ran (기준 74f511f: complete, 새 지적 0; 리뷰 수정 2e0e4fe 뒤 기준 6426f7a 재검사: complete, 새 지적 0), security-review ran. 1차: 고침 1 (D33) / 사람에게 0 / 남김 1 (설명만 고칠 수 있는 PL이 남의 이슈 설명에 표식을 심는 것: 트래커 권한 모델 문제); 1차 스캐너 ran, partial: 엔진 오류로 파일 하나를 끝까지 못 봄
- 리뷰: 2차(기준 74f511f): 고침 1 (2e0e4fe: 기록 도중 Office가 멈추면 그 실행의 회사 인증서 사본이 데이터 볼륨에 영영 남던 것 — 다음 이미지 기록이 가장 긴 실행 시간의 두 배보다 오래된 사본을 지움; tests/tracker-record 20/20) / 사람에게 0 / 남김 1 (T10 전에 저장된 `${`는 저장 화면에 거절로 보이지 않음: D36이 그 경우를 Office의 기록 때 거절에 맡겼고, 아직 main에 없는 표라 그런 허브가 QA 허브뿐). 같은 리뷰가 낸 나머지 7건은 74f511f 이후 바뀌지 않은 줄이라 범위 밖으로 두고 확인하지 않음(6절). 1차: 고침 3 (D32, D34) / 사람에게 1 (`${`, 2차에서 H12로 답함) / 남김 2 (`carries`의 키·표식 짝: 트래커 중립을 깨야 막힘)
- QA 스크립트: qa/tracker-records-kit-plans.sh, qa/tracker-records-kit-plans.run.sh

## 5 사람이 정할 것
- 없음 (1차의 F1, F2, F3, `${`는 2026-12-15 최종 리뷰에서 답함: H9–H12, 2차에서 만듦)

## 6 확인하지 못한 것
- E9의 kit 세션 두 줄(토큰이 kit 세션 컨테이너에 없음, kit 세션 안에서 트래커에 기록하지 않음)과 Unchanged "kit 세션 컨테이너": QA에서 kit 세션이 돌지 않음(kit 차례를 링크 API로 흉내). 코드로는 kit 세션 MCP 거절(`src/team/kit-session.ts:337`)이 그대로이고 기록은 별도 claude 실행임(D1).
- Unchanged "몫 실행자 규칙": 가장 적게 맡은 담당자에게 가는지 증명하는 검사가 없음. 이 브랜치는 그 코드를 바꾸지 않음.
- E8: "접속 안 됨"만 만들어 봄. "권한 없음"과 "칸 오류"는 실행 안 함.
- 기록 레인은 이 Mac에서 호스트 드라이버로 돌렸고(실제 모델, 가짜 트래커 MCP 컨테이너), 실제 Office 컨테이너 안에서 돈 기록은 실행 안 함.
- 실제 회사 Jira 기록: 사람이 사내망에서 시험용 Jira 프로젝트와 실제 기획 하나로 확인(2026-12-14에는 이 Mac과 Office 컨테이너 모두 회사 Jira 주소에 연결 시간 초과). 회사 인증서(D37)는 가짜 트래커 컨테이너에서 파일·변수가 보이는 것까지만 확인했고, 실제 사내 CA 서버에 TLS로 붙는 것은 이때 처음 확인됨. 회사 Jira의 이슈 주소 모양(`…/browse/{key}`)이 D35 검사를 통과하는지도 이때 확인.
- D37의 2차 QA는 대역 Office 컨테이너로 함: Office의 docker 이름 확인(WRONG_DAEMON)은 거치지 않았고(QA VM 이름이 `colima-pazmo-probe`), 넣은 묶음은 `prepareContainerCa`가 만드는 공개 루트+회사 인증서가 아니라 회사 인증서 하나였음. 사본 정리 수정(2e0e4fe)은 실제 daemon에서 D37을 다시 돌려 기존 동작이 그대로임을 확인했지만, Office가 기록 도중 멈춰 남은 사본을 다음 실행이 지우는 경우 자체는 단위 시험으로만 확인.
- 키 링크의 URL 인코딩: 실행 중인 앱에서는 인코딩이 필요 없는 키(EEVEE-N)만 나옴(가짜 트래커와 `기존 트래커 이슈` 칸이 `[A-Za-z0-9_-]`만 받음). 인코딩은 단위 시험과 스크립트의 `encodeURIComponent` 비교로만 확인.
- 2차는 a11y-scan을 다시 돌리지 않음(`QA_A11Y=0`): 새 `이슈 주소` 칸과 링크가 된 키의 접근성 위반 0은 1차 결과가 아님. keyboard·narrow도 2차에 다시 보지 않음.
- 2차 code-review가 74f511f 이후 바뀌지 않은 줄에서 낸 7건(확인 안 함): `tracker-record.ts:615` `carries`가 키·표식이 같은 결과에 있는지만 봄, `kit-tracker-records.ts:244` 취소된 기획의 plan_started도 기록, `:195` 담당이 바뀐 뒤 이전 실행자의 늦은 변경이 남음, `:240` 이미 맡긴 기록을 다시 줄 때 H4 확인을 건너뜀, `:250` 포기한 기록을 요청마다 다시 훑음, `kit-session.ts:705` 담당이 바뀐 몫의 작업 시간에서 이전 실행자 차례가 빠짐, `tracker-protocol.ts:133` 영문 이름 뒤 조사("Bob는").
- 화면 낭독기로 작업 기록 연동 페이지를 채우고 저장하기: 사람이 확인.
- a11y-scan은 관리자 화면으로만 검사함(관리자 아닌 팀원의 읽기 전용 화면은 검사 안 함).
- 스캐너 1차 실행: 엔진 오류로 파일 하나를 끝까지 못 봄(어느 파일인지 알려 주지 않음).
- 출시 뒤에만 알 수 있음: 성공 지표(머지된 몫 중 Task·담당·날짜·작업 시간이 모두 남은 비율 95% 이상), 같은 몫 Task 중복 0건, 맡음에서 머지까지 시간이 늘지 않는지.

## 7 판단
- 1차 (JongKun Kim, 2026-12-15): 고쳐서 수락 — F1 (a) 회사 인증서를 트래커 컨테이너에 읽기 전용으로, F2 (a) 이슈 주소 칸과 키 링크, F3 (a) Mac으로 시작한 기획은 AI 예상 시간 그대로, `${`는 저장 때 거절 (계획 H9–H12, 74f511f). 2차에서 만듦(3369622, 2e0e4fe).
- 2차: 수락 / 고쳐서 수락: <…> / 방향이 다름: <E# 또는 범위 항목>

---
Status: Draft
