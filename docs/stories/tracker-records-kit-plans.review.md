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
- 만든 것: E1 됨 · E2 됨 · E3 일부: 트래커 키가 링크가 아니라 굵은 글자(F2) · E4 됨 · E5 됨 · E6 일부: `트래커: EEVEE-77`이 링크가 아님(F2) · E7 됨 · E8 일부: "접속 안 됨"만 해 봄(권한 없음·칸 오류는 실행 안 함) · E9 일부: kit 세션 컨테이너 쪽 두 줄은 실행 안 함
- 더한 것:
  - 실패한 기록을 2, 4, 8, 15분, 그다음 30분마다 3일 동안 다시 시도하고, 그 뒤에는 `더 시도하지 않습니다.`로 바뀜(D13).
  - 기획 화면의 `기록 전: …` 줄과 `기록됨: 완료 · <시각>` 줄(D16).
  - `~/.pazmo/bin/pazmo-office tracker on|off|status|guide` Mac 명령(말로 켜기 S7의 바탕, D29).
  - 작업 기록 연동 페이지의 스위치 마지막 변경·마지막 저장 표시(D5).
  - 몫의 기록이 그 몫의 Task가 아닌 이슈를 받으면 바꾸지 않고 `트래커의 <키>가 이 레포 몫의 Task가 아니어서(설명 끝에 몫 표식이 없음) 바꾸지 않았습니다.`(D33, 이번 리뷰에서 더함)
- 뺀 것: 없음

## 2 해 보기
`--serve`로 띄운 허브에서, 관리자로 로그인된 상태입니다.
1. (E1) 팀 페이지 더 보기 → `작업 기록 연동`을 열고 칸을 채워 [저장] → "저장했습니다."와 넣은 값이 보임. 다른 팀원으로는 [저장]이 없음.   [ ]
2. (E2) 허브 `/mac` → 맨 아래 `작업 기록 연결됨` 칸이 `작업 기록 연결됨: <트래커 아이디>`로 통과. (실제 Mac에서 `~/.pazmo/bin/pazmo-office tracker login`을 하면 입력이 화면에 보이지 않음)   [ ]
3. (E3) 작업 기록이 켜진 PL로 새 Story → 레포 나누기 확인 화면 → 레포 줄마다 `예상 시간` 칸(예: `4시간`)이 차 있고 고칠 수 있음. [이대로 시작] 뒤 몇 분 안에 기획 머리에 `트래커: <Story 키>`, 레포 칸마다 `트래커: <Task 키>`(링크 아님, F2)   [ ]
4. (E4) 시험 데이터의 기획에서 담당 A가 맡은 몫 → 그 레포 칸에 `기록됨: 맡음 · <시각>`   [ ]
5. (E5) 머지된 몫 → 레포 칸에 `기록됨: 머지 · 작업 시간 <h시간 m분>`, 모든 몫이 머지된 기획 머리에 `기록됨: 완료 · <시각>`   [ ]
6. (E6) 새 Story 폼의 `기존 트래커 이슈` 칸에 `EEVEE-77`을 넣고 시작 → 기획 머리에 `트래커: EEVEE-77`   [ ]
7. (E7) 담당 B(작업 기록 꺼짐)의 몫 → 그 레포 칸에 `담당 QA 담당 B는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.`   [ ]
8. (E8) 트래커가 멈췄던 몫 → 지금은 `기록됨`(멈춘 동안 `기록하지 못했습니다: <이유>. Office가 다시 시도합니다.`였음)   [ ]
9. (E9) 관리자가 아닌 팀원으로 `작업 기록 연동`을 열면 팀 설정이 읽기 전용이고 트래커 MCP 서버를 바꿀 수 없음   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 관리자가 고른 트래커 MCP 서버 이미지(sha256 고정) 또는 https 주소를 Office 옆에서 기록 때만 띄우기로 정함 (Office 이미지에 트래커 MCP를 넣는 것 대신). 틀렸다면 회사 Jira용 MCP 이미지가 Office VM에서 뜨지 않거나 사내 인증서 때문에 접속하지 못함(F1). 확인: 시험용 Jira 프로젝트로 실제 기록 한 번.   유지 / 바꾸기
- D11. 기록을 허브의 `hub_kit_records`(기획·몫·종류마다 한 줄)에 두고, 기획 기록은 PL의 Office가, 몫 기록은 그 몫을 맡은 사람의 Office가 하기로 정함. 틀렸다면 Task가 몫을 맡지 않은 사람 이름으로 바뀜. 확인: 해 보기 4번(담당이 A2로 바뀐 뒤 같은 Task의 담당이 A2).   유지 / 바꾸기
- D6·D30. 만든 이슈마다 설명 끝에 `pazmo:<기획>[/<몫>]` 표식 줄을 남기고, 다시 돌 때 표식으로 찾아 다시 쓰기로 정함 (허브가 키를 알 때만 피하는 것 대신). 틀렸다면 트래커 이슈 설명 끝에 낯선 줄이 보이거나, 검색 도구가 없는 트래커 MCP에서 Story가 안 생기고 `트래커 MCP 서버에 이슈를 찾는 도구가 없어 …`가 보임. 확인: 해 보기 3번 뒤 트래커 이슈 설명.   유지 / 바꾸기
- D33. 몫 기록(맡음·머지)은 그 Task를 먼저 읽고 자기 몫 표식이 있을 때만 바꾸기로 정함 (PL의 Office가 알린 키를 그대로 믿는 것 대신). 틀렸다면 설명을 돌려주지 않는 트래커 MCP에서 몫 칸마다 `트래커의 <키>가 이 레포 몫의 Task가 아니어서 …`가 보임. 확인: 해 보기 4번.   유지 / 바꾸기
- D12. 트래커 키를 링크가 아닌 굵은 글자로 보이기로 정함 (서버 설정에서 Jira 주소를 짐작하는 것 대신). 틀렸다면 `트래커: EEVEE-12`를 눌러 이슈를 열 수 없음(F2와 같은 일). 확인: 해 보기 3번.   유지 / 바꾸기
- D13. 실패한 기록을 3일 동안 점점 길게 다시 시도하고 그 뒤 멈추기로 정함 (끝없이 시도하는 것 대신). 틀렸다면 사흘 넘게 트래커가 멈췄을 때 칸이 `기록하지 못했습니다: … 더 시도하지 않습니다.`로 남음. 확인: 해 보기 8번.   유지 / 바꾸기
- D23. `예상 시간` 칸은 PL의 작업 기록이 켜져 있고 허브에 트래커 MCP 서버가 있을 때만 보이기로 정함 (언제나 보이는 것 대신). 틀렸다면 작업 기록을 끈 PL이 예상 시간을 넣을 곳을 찾음. 확인: 해 보기 3번을 작업 기록 꺼진 PL로.   유지 / 바꾸기
- 나머지: docs/stories/tracker-records-kit-plans.decisions.md

## 4 근거
- 예시:
  - E1 → `src/hub/tracker-pages.ts:76`, `src/hub/tracker-store.ts`; tests/hub-tracker.test.mjs "T1 E1: …"
  - E2 → `src/team/tracker-token.ts:284` (`trackerLogin`), `src/hub/installer.ts` (`tracker login`), `src/hub/setup.ts:129` (`trackerRow`), `src/team/tracker-switch.ts`, `skills/pazmo-hub-upload/SKILL.md:248`; tests/tracker-token, tracker-switch, hub-setup, hub-installer
  - E3 → `src/runners/repo-split.ts`, `assets/roles/split.md`, `src/hub/kit-plan-pages.ts:373` (예상 시간), `:326`·`:465` (트래커 줄), `src/hub/kit-tracker-records.ts:183`, `src/team/tracker-record.ts` (plan_started); tests/hub-kit-records "E3: …", tests/tracker-record
  - E4 → `src/hub/kit-tracker-records.ts:191`, `src/team/tracker-lane.ts`, `src/team/tracker-record.ts` (share_taken); tests/hub-kit-records "E4: …", tests/team-tracker-lane
  - E5 → `src/hub/kit-tracker-records.ts:203`, `src/team/kit-session.ts:652` (작업 시간), `src/team/kit-lane.ts`; tests/hub-kit-records "E5: …", tests/team-kit-session, tests/team-kit-lane
  - E6 → `src/hub/kit-plan-pages.ts:230`, `src/team/kit-plan.ts` (`--issue`), `src/hub/kit-plan-store.ts`; tests/hub-kit-plan-pages, tests/team-kit-plan
  - E7 → `src/hub/kit-tracker-records.ts:140` (`#skipWhy`), `src/hub/tracker-protocol.ts:136`; tests/hub-kit-records "H4, E7: …"
  - E8 → `src/hub/kit-tracker-records.ts` (다시 시도), `src/hub/tracker-protocol.ts:146`; tests/hub-kit-records "H5, E8: …"
  - E9 → `src/team/tracker-record.ts` (`checkAnswer`, 표식), `src/team/tracker-token.ts`, `src/hub/tracker-store.ts` (관리자만 저장); tests/tracker-record "E9: …", tests/hub-tracker "T1 H7, E9: …"
- QA (local): 첫 실행은 qa-runner(575c2a4), 리뷰·보안 수정(eabd2dc) 뒤 (dc54e80은 웹의 Mac 끊기만 바꿈: tests/hub-setup으로 확인) `bash qa/tracker-records-kit-plans.run.sh` 전체를 다시 돌린 결과입니다. 아래 E1–E9, Unchanged, a11y-scan·states·events 줄은 다시 돈 결과(실제 claude 모델로 기록), keyboard·narrow는 qa-runner의 첫 실행 결과입니다(수정은 화면을 바꾸지 않음).

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | 32 PASS, 예: `PASS E1: admin GET /tracker 200, heading 작업 기록 연동`, `PASS E1: after [저장] the page says "저장했습니다."`, `PASS E1: member sees no team settings form, no field, no [저장]` |
| E2 | script | PASS | 16 PASS, 예: `PASS E2: tracker login asks at the terminal: "트래커 토큰을 붙여 넣고 Enter를 누르세요(화면에 보이지 않습니다)"`, `PASS E2: …and the token typed there is not shown (not on the terminal)`, `PASS E2: "작업 기록 켜 줘": claude answers "작업 기록을 켰습니다."` |
| E3 | script | FAIL | 링크 부분만 실패(F2): `FAIL E3: web: the head's 트래커: EEVEE-88 is a link — the head has "트래커: <b>EEVEE-88</b>…"` 등 6줄(웹·Mac, 머리와 각 몫). 나머지 25 PASS, 예: `PASS E3: web: rec-c's line has the field 예상 시간 filled with the AI's value "4시간"`, `PASS E3: web: 이대로 시작 with app-be's 예상 시간 changed by the PL to "2시간 15분" is taken` |
| E4 | script | PASS | 13 PASS (D33 뒤 실제 모델): `PASS E4: the Task's assignee is A (the tracker user of A's token)`, `PASS E4: the Task's start date is the day A's Office took it (2026-12-15)`, `PASS E4: the Task's status is 진행 중`, `PASS E4: the same Task now has assignee A2, the start date of A2's taking and 진행 중`, `PASS E4: one Task for the share in the tracker (not made again)` |
| E5 | script | PASS | 11 PASS: `PASS E5: the merge conflicted with the first plan's merge and went back to the kit (merge_conflict_fix)`, `PASS E5: within minutes the share's box says "기록됨: 머지 · 작업 시간 1시간 45분" (once)`, `PASS E5: one work log of 1h 45m (the kit turns' 6290 s, the fix turn in it) under A's name, started the merge day`, `PASS E5: once every share merged, the Story EEVEE-85 is 완료 and the head says 기록됨: 완료` |
| E6 | script | PASS | 16 PASS: `PASS E6: web: the plan head shows 트래커: EEVEE-77`, `PASS E6: web: EEVEE-77 is the issue that was already in the tracker (seeded), not one the records made`, Mac(`team plan start --issue EEVEE-77`)도 같음. 링크 부분은 F2 |
| E7 | script | PASS | 14 PASS: B의 칸에 E7 문장, B의 Task에 담당·시작일·끝난 날·작업 시간·상태 없음, `PASS E7: a plan its PL started with 작업 기록 off has no 트래커 line on its page`, `PASS E7: …and nothing of it in the tracker (no issue, no call)` |
| E8 | script | PASS | 5 PASS: `PASS E8: the share's box says 기록하지 못했습니다: <이유>. Office가 다시 시도합니다.`, `PASS E8: while the tracker is down, the kit went on: the share was accepted and merged`, `PASS E8: once the tracker answers, the box says 기록됨 for both (맡음 and 머지) and no 기록하지 못했습니다`. "접속 안 됨"만 만듦 |
| E9 | script | PASS | 17 PASS: `PASS E9: the Office (record lanes) was killed while the start record ran, after the tracker made 1 issue(s) of it, and started again`, `PASS E9: one Story for the plan in the tracker (EEVEE-98)`, `PASS E9: no plan or share has two issues in the tracker (25 plans and shares recorded this run)`, 허브 데이터 95개 파일·페이지 10개·로그·터미널·Mac claude 채팅에 토큰 없음, 관리자 아닌 사람의 서버 변경 거절, 작업 기록 꺼진 C 이름의 트래커 기록 0. kit 세션 컨테이너 두 줄은 실행 안 함(6절) |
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

- 품질: 접근성 위반 0 (기준 0) · 키보드 통과 · 좁은 화면 통과 · 상태 통과 · 성능 해당 없음 · 코드 건강: 린터 없음, `npm run typecheck` 경고 0 (수정 뒤에도 0)
- 테스트: 전체 2627/2628 통과(1개 건너뜀), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0. 마지막 커밋 dc54e80에서 실행. 그 앞 회차(eabd2dc)에서 깨졌던 3개 중 2개는 이 회차 수정이 `revokeMac`의 답 모양을 바꾼 탓이라 dc54e80에서 되돌렸고, `a registered repo cannot be started as a single Office; after remove it can`은 단독 실행에서 통과(부하로 5초 시간 초과)
- 보안: 고침 1 (D33: PL의 Office가 다른 이슈를 몫의 Task로 알리면 담당자 토큰으로 그 이슈가 바뀌던 것; 보안 리뷰 신뢰도 6/10이라 스킬 기준에선 빠졌지만 코드로 따라가 확인함) / 사람에게 0 / 남김 1 (설명은 고칠 수 있지만 담당·상태는 못 바꾸는 PL이 남의 이슈 설명에 표식을 직접 심으면 여전히 통과: 트래커 권한 모델 문제라 코드로 막지 못함); 스캐너 ran, partial: 1차 실행에서 엔진 오류로 파일 하나를 끝까지 못 봄(파일 이름 안 알려 줌), 새 지적 0; 수정 커밋(575c2a4..eabd2dc) 재검사는 complete, 새 지적 0; security-review ran
- 리뷰: 고침 3 (D32: 기획 시작 기록이 3일 뒤 멈추면 몫 기록이 영영 `기록 전`으로 남던 것; D34: 웹에서 Mac·팀원을 끊어도 `/mac`이 `작업 기록 연결됨`으로 남던 것과, 다시 연결해도 최대 6시간 토큰을 다시 확인하지 않던 것) / 사람에게 1 (5절의 `${`) / 남김 2: ① plan_started 확인이 claude가 `reused`에 적지 않은 키는 표식 없이도 받음(src/team/tracker-record.ts:578), ② 한 결과에 두 Task가 함께 있으면 키와 표식을 바꿔 짝지어도 통과(같은 파일 `carries`) — 둘 다 claude가 지시와 다르게 답할 때만 생기고, 막으려면 트래커마다 다른 결과 모양(만든 이슈의 응답에 설명이 있는지, 필드 순서)에 기대야 해서 트래커 중립을 깨므로 고치지 않음
- QA 스크립트: qa/tracker-records-kit-plans.sh, qa/tracker-records-kit-plans.run.sh

## 5 사람이 정할 것
- E3 [예시가 틀린 듯]: E3·E6의 "링크로"는 지금 설정으로는 맞출 수 없음(F2). 기록용 claude는 키만 돌려주고 E1의 칸 어디에도 이슈 주소가 없어 키를 굵은 글자로 보임(D12). 고르기: (a) E1 팀 설정에 "이슈 주소" 칸(예: `https://jira.example.com/browse/{key}`)을 더함(E1 변경), (b) 기록용 claude가 트래커 결과에 나온 https 이슈 주소를 함께 알림(각 트래커 MCP가 주소를 줄 때만), (c) 글자로 둠. 막은 것: E3·E6의 링크 부분만.
- F1 사내 인증서: 트래커 MCP 컨테이너는 Office의 사내 루트 인증서 없이 뜸. 사내 CA 인증서를 쓰는 트래커(회사 Jira일 가능성 큼)는 인증서 오류로 기록하지 못함. 고르기: (a) Office의 CA 묶음을 읽기 전용으로 넣고 SSL_CERT_FILE·REQUESTS_CA_BUNDLE·NODE_EXTRA_CA_CERTS를 설정, (b) 작업 기록 연동 페이지에 "관리자 이미지가 CA를 스스로 지녀야 함"을 적음, (c) 그대로 둠. 막은 것: 회사 Jira에서의 실제 기록 확인.
- F3 Mac 입구의 예상 시간: Mac claude "허브에 올려줘"로 시작한 기획은 확인 화면 없이 제안대로 시작하므로(mac-upload-starts-kit-plan S1) PL이 예상 시간을 보거나 고칠 수 없고 AI 값이 들어감. 고르기: (a) 받아들임(E3 첫 줄은 웹 입구로 읽음), (b) Mac 대화에서 예상 시간을 주고 고치게 함(E3과 Mac 안내에 더함), (c) 작업 기록이 켜진 Mac 기획은 웹 확인 화면에서 기다림(Mac 흐름 변경). 막은 것: 없음(E3의 Mac 쪽 해석).
- 리뷰 지적 `${`: 관리자가 트래커 MCP 서버 주소나 서버 설정 값에 `${`를 넣으면 허브는 저장하지만(src/hub/tracker-store.ts:80), Office가 모든 기록을 거절해 3일 동안 실패를 되풀이함. 고치면 작업 기록 연동 페이지가 저장 때 거절 문구를 새로 보이므로(E1 화면 변경) 사람 몫. 고르기: (a) 저장 때 `${`를 거절하는 문구 추가, (b) 그대로(기획 화면에 이유가 보임).

## 6 확인하지 못한 것
- E9의 kit 세션 두 줄(토큰이 kit 세션 컨테이너에 없음, kit 세션 안에서 트래커에 기록하지 않음)과 Unchanged "kit 세션 컨테이너": QA에서 kit 세션이 돌지 않음(kit 차례를 링크 API로 흉내). 코드로는 kit 세션 MCP 거절(`src/team/kit-session.ts:337`)이 그대로이고 기록은 별도 claude 실행임(D1).
- Unchanged "몫 실행자 규칙": 가장 적게 맡은 담당자에게 가는지 증명하는 검사가 없음. 이 브랜치는 그 코드를 바꾸지 않음.
- E8: "접속 안 됨"만 만들어 봄. "권한 없음"과 "칸 오류"는 실행 안 함.
- 기록 레인은 이 Mac에서 호스트 드라이버로 돌렸고(실제 모델, 가짜 트래커 MCP 컨테이너), 실제 Office 컨테이너 안에서 돈 기록은 실행 안 함.
- 실제 회사 Jira 기록: 사람이 사내망에서 시험용 Jira 프로젝트와 실제 기획 하나로 확인(2026-12-14에는 이 Mac과 Office 컨테이너 모두 회사 Jira 주소에 연결 시간 초과). F1 때문에 실패할 수 있음.
- 화면 낭독기로 작업 기록 연동 페이지를 채우고 저장하기: 사람이 확인.
- a11y-scan은 관리자 화면으로만 검사함(관리자 아닌 팀원의 읽기 전용 화면은 검사 안 함).
- 스캐너 1차 실행: 엔진 오류로 파일 하나를 끝까지 못 봄(어느 파일인지 알려 주지 않음).
- 출시 뒤에만 알 수 있음: 성공 지표(머지된 몫 중 Task·담당·날짜·작업 시간이 모두 남은 비율 95% 이상), 같은 몫 Task 중복 0건, 맡음에서 머지까지 시간이 늘지 않는지.

## 7 판단
수락 / 고쳐서 수락: <…> / 방향이 다름: <E# 또는 범위 항목>

---
Status: Draft
