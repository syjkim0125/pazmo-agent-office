# 최종 리뷰: 끝난 기획을 완료 칸에 두고, 7일 뒤 보관함으로

Plan: docs/stories/kit-plans-done-archive.md
열어 보기: `bash qa/kit-plans-done-archive.run.sh --serve` (시험 허브와 시험 데이터 K1~K8, S1·S2를 만들고 주소를 출력합니다. 로그인은 스크립트가 만든 시험 PL 세션으로 됩니다)

## 1 의도
- 왜: kit 기획은 수락·머지가 끝나면 보드와 `/me`에서 바로 사라진다(`src/hub/kit-plan-store.ts:219` ON_BOARD: done·cancelled는 머지 실패만 남김). 그래서 PL이 수락한 기획이 머지까지 됐는데도 "사라졌다"고 보인다(2026-12-11 실제 사례). 기획 화면(`/plans/<id>`)은 남아 있지만 찾아갈 길이 없다. 옛 방식 Story는 끝나도 보드의 완료 칸에 남는다(최근 5개, 나머지는 "이전 완료 보기", `src/hub/board-pages.ts:37`).
- 결과: 끝난 kit 기획이 보드의 완료 칸에서 머지 결과와 함께 보이고, 끝난 지 7일이 지나면 완료 칸에서 빠져 보관함 페이지에서 찾을 수 있다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨 · E7 됨 · E8 됨 · E9 됨 · E10 됨
- 더한 것: 보관된 kit 기획만 있는 프로젝트도 보드에 칸을 그려 "보관함 보기(<n>)"가 보이게 함, n이 0이어도 링크가 보임(D6); Story 보드의 프로젝트 칩 수가 보관된 Story를 빼고 7일 안에 끝난 kit 기획을 더함(D8); 머지 보고 전인 done 기획도 PR 링크 없이 완료 칸에 보임(D3)
- 뺀 것: 없음

## 2 해 보기
1. 보드(`/`)를 열고 "QA 완료 프로젝트"의 완료 칸을 본다 → "QA 방금 끝난 기획: …" 카드에 "완료", app-be PR #11 · app-fe PR #12 · app-ops PR #13 링크, PL이 보이고, 이틀 전에 끝난 기획보다 위에 있다. (E1)   [ ]
2. 같은 완료 칸에서 8일 전에 끝난 "QA 오래 전에 끝난 기획"을 찾는다 → 없고, 칸 아래 "보관함 보기(3)"이 있다. (E2)   [ ]
3. "보관함 보기(3)"을 누른다 → `/archive`에서 그 프로젝트 아래 "QA 취소한 기획"(취소, 12월 11일), "QA 오래 전에 끝난 기획"(완료, 12월 3일, app-be PR #31), "QA 옛 Story: 지난달에 끝남"(Story #4, 12월 2일)이 이 순서로 보인다. (E3, E7, E8)   [ ]
4. 보드의 기획 중 칸을 본다 → 머지가 실패한 8일 된 기획이 "머지 실패"로 남아 있고, 보관함에는 없다. (E4)   [ ]
5. 보드에서 "내 Story만"을 켠다 → 완료 칸에 시험 PL이 PL인 기획만 있고 "QA 둘째가 끝낸 기획"은 없다. (E5)   [ ]
6. 보관함에서 "QA 오래 전에 끝난 기획"과 "QA 옛 Story: 지난달에 끝남"을 연다 → 기획 화면과 Story 화면이 전과 같이 열리고, kit 대화·최종 리뷰·머지 기록이 그대로 있다. (E6)   [ ]
7. 보드 완료 칸에서 "QA 옛 Story: 이번 주에 끝남"을 찾는다 → 완료 칸에 있고 보관함에는 없다. (E7)   [ ]
8. 보드에서 "취소한 것도 보기"를 켠다 → "QA 취소한 기획"은 보드에 나오지 않는다(보관함에만). (E8)   [ ]
9. `/me`를 연다 → "내가 쓰는 Story"에 방금 끝난 기획과 이틀 전에 끝난 기획이 "완료"로 보이고, 8일 전에 끝난 기획은 없다. (E9)   [ ]
10. app-fe 몫이 최종 리뷰를 기다리는 기획(K8)의 기획 화면을 연다 → 수락 버튼 위에 "수락하면 app-fe의 main에 바로 머지됩니다."가 있고 "다음 레포 몫을 시작합니다"는 없다. (E10)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D6. "보관함 보기(<n>)"는 0이어도 보이고, n은 그 프로젝트의 보관함 전체 수(내 Story만을 켜도 팀 전체 수)로 정함 (n을 내 Story만에 맞춰 세거나 0이면 숨기는 것 대신). 틀렸다면 "내 Story만"을 켠 보드에서 내 것이 없는데 "보관함 보기(12)"처럼 남의 것 수가 보임. 확인: 해 보기 2·5번.   유지
- D5. 완료 칸은 7일 안에 끝난 옛 Story와 kit 기획을 끝난 시각 최신순 한 줄로 두고, 지금의 "최근 5개 + 이전 완료 보기" 접기를 둘 다에 씀 (kit 기획은 접지 않는 것 대신). 틀렸다면 7일 안에 끝난 것이 6개 이상인 프로젝트에서 kit 기획이 "이전 완료 보기" 안에 접혀 바로 안 보임. 확인: 해 보기 1번.   유지
- D3. 머지 보고가 아직 오지 않은 done 기획도 PR 링크 없이 완료 칸에 넣음 (머지 보고까지 아무 데도 안 두는 것 대신). 틀렸다면 수락 직후 완료 칸 카드에 마지막 레포 PR 링크가 잠깐 없고, 그 머지가 실패하면 카드가 완료 칸에서 기획 중 칸의 "머지 실패"로 옮겨 감. 확인: 기획 화면에서 마지막 레포 몫을 수락한 직후의 보드.   유지
- D1. 끝난 시각은 `done` 이벤트와 마지막 머지 중 늦은 쪽으로 정함 (`done` 이벤트만 쓰는 것 대신). 틀렸다면 머지 실패를 일주일 뒤 다시 해서 머지된 기획이 완료 칸을 건너뛰고 바로 보관함에 있음. 확인: 해 보기 4번의 기획을 "다시 하기"로 머지한 뒤의 보드.   유지
- D2. 취소된 kit 기획은 취소 즉시 보관함에 둠 (7일 뒤에 두는 것 대신). 틀렸다면 방금 취소한 기획이 보관함에 없음. 확인: 해 보기 3번.   유지
- D8. Story 보드 프로젝트 칩 수는 보관된 Story를 빼고 7일 안에 끝난 kit 기획을 더함; `/tasks`는 그대로 (칩이 모든 Story를 세는 것 대신). 틀렸다면 칩의 수가 그 프로젝트 칸들의 카드 수와 다름. 보관된 것만 있는 프로젝트는 칩이 0인데 칸이 펼쳐져 "보관함 보기(<n>)"가 보임(D6과 함께). 확인: 보드 위 프로젝트 칩.   유지
- D9. `/me`에서 끝난 kit 기획은 진행 중 기획과 한 목록에 끝난 시각으로 섞어 두고, 둘째 줄은 프로젝트 이름만 (맨 아래 따로 두거나 PR 링크를 넣는 것 대신). 틀렸다면 방금 끝난 기획이 며칠 전 바뀐 진행 중 기획보다 아래에 있음. 확인: 해 보기 9번.   유지
- 나머지: docs/stories/kit-plans-done-archive.decisions.md (D4 이벤트 표 인덱스, D7 PR 링크 글자 "<레포> PR #<번호>"와 https만 링크)

## 4 근거
- 예시: E1 → `src/hub/board-pages.ts:249` kitDoneCard, `:418` 완료 칸, `src/hub/kit-plan-store.ts:876` recentPlans, tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E1, E2, E5" · E2 → `src/hub/board-pages.ts:444` archiveLink, `src/hub/server.ts:393` · E3 → `src/hub/board-pages.ts:497` archivePage, `src/hub/kit-plan-store.ts:887` archivedPlans, tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E3, E8" · E4 → `src/hub/kit-plan-store.ts:243` ON_BOARD, tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, …" · E5 → `src/hub/board-pages.ts:315` recentKitOf · E6 → 읽기만 하는 조회(저장 변경 없음), 같은 store 테스트의 행 수 비교 · E7 → `src/hub/story-store.ts:853` archivedStories, tests/hub-board-store.test.mjs·tests/hub-board-page.test.mjs "kit-plans-done-archive E7" · E8 → `src/hub/kit-plan-store.ts:887`, `src/hub/board-pages.ts:486` · E9 → `src/hub/story-pages.ts:202`, `:249`, `src/hub/server.ts:420`, tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E9" · E10 → `src/hub/kit-plan-pages.ts:356`, tests/hub-kit-plan-pages.test.mjs:298
- QA (local):

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | `PASS E1 / (card:<K1>): <ul class="prs"><li><a href=".../app-be/pull/11">app-be PR #11</a></li>…app-fe PR #12…app-ops PR #13</ul>`. 제목 링크, `완료`, `PL 관리자`, 최신순(K1이 K2 위)도 통과 |
| E2 | script | PASS | `PASS E2 / (stage:QA 완료 프로젝트:done): <p class="tostore"><a href="/archive#archive-<project>">보관함 보기(3)</a></p>`. `PASS E2 /: no "/plans/<K3>"` |
| E3 | script | PASS | 빈 상태: `PASS E3 /archive: <p class="empty"><span class="ln">보관된 기획이 없습니다.</span></p>`. 목록: K3의 제목 링크, `완료`, `>12월 3일</time>`, `PL 관리자`, `app-be PR #31`. 순서 K5 > K3 > Story #4 |
| E4 | script | PASS | `PASS E4 / (stage:…:planning): 머지 실패`. `PASS E4 /archive: no "/plans/<K4>"` (8일 지남) |
| E5 | script | PASS | `/?mine=1`에서 PL은 K1을 보고 K6을 보지 않음, QA 둘째는 K6을 보고 K1을 보지 않음 |
| E6 | script | PASS | `PASS E6 stored rows: hub_kit_plans=8 hub_kit_shares=11 hub_kit_messages=56 hub_kit_plan_events=141 hub_stories=2 hub_story_tasks=4 hub_task_events=24 reviews=9 merged=7` 보관 전후 같음. `/plans/<K3>`와 `/stories/<S2>`가 보관 전과 같은 페이지(39374, 39290 bytes) |
| E7 | script | PASS | `PASS E7 /archive (story:4): <p class="kind">Story #4</p><p class="atitle"><a href="/stories/<S2>">QA 옛 Story: 지난달에 끝남</a></p>`, `12월 2일`, `PL 관리자`. S1(이번 주에 끝남)은 완료 칸에 있고 보관함에 없음 |
| E8 | script | PASS | `PASS E8 /archive (item:<K5>): <span class="pill">취소</span>`, `>12월 11일</time>`, 제목 링크, `PL 관리자`. `/`와 `/?cancelled=1`에 없음 |
| E9 | script | PASS | `PASS E9 /me (me:<K1>): <a href="/plans/<K1>">QA 방금 끝난 기획: …</a> <span class="pill done">완료</span>`. K2(2일)도 완료로 K1 아래. K3(8일)와 QA 둘째의 K6은 PL의 내가 쓰는 Story에 없음. QA 둘째의 /me는 K6을 완료로 보이고 K1은 없음 |
| E10 | script | PASS | `PASS E10 /plans/<K8>: 수락하면 app-fe의 main에 바로 머지됩니다.`, `<button>수락</button>`, `no "다음 레포 몫을 시작합니다"` |
| Unchanged: 진행 중 기획, 머지 실패, 기획 화면 | script | PASS | `PASS U1 / (stage:…:planning): href="/plans/<K7>"`. `PASS U1 /plans/<K4>: <button>다시 하기</button>`. `PASS U2 /plans/<K1>: <K1 title>` |

  고쳐서 수락 뒤 다시 돌림(3bfe720, 보관함 수 세기 변경): `bash qa/kit-plans-done-archive.run.sh` PASS 69, FAIL 0, exit 0, `Left running: none`. 바뀐 파일의 테스트 tests/hub-kit-plan-store.test.mjs 22/22, tests/hub-board-store.test.mjs 12/12, tests/hub-kit-plan-pages.test.mjs 19/19, tests/hub-board-page.test.mjs 98/98, `npm run typecheck` 오류 0. 전체 `npm test`는 다시 돌리지 않음.

  위 표는 3907c0a에서 qa-runner가 돌린 결과다. 같은 커밋에서 `bash qa/kit-plans-done-archive.run.sh` 전체를 한 번 더 돌렸고 PASS 69, FAIL 0, exit 0, `Left running: none`이었다(E1 8 · E2 3 · E3 11 · E4 3 · E5 5 · E6 8 · E7 6 · E8 7 · E9 7 · E10 3 · U 3).
- 품질: 접근성 위반 0 (기준 0; `PASS a11y:board /: 0 violations found`, `PASS a11y:archive-empty /archive: 0 violations found`, `PASS a11y:archive /archive: 0 violations found`) · 키보드 PASS (`/board` 완료 칸의 카드 제목·PR 링크·"보관함 보기(3)"과 `/archive`의 링크 5개 모두 Tab으로 닿고 3px 외곽선이 보임; Enter로 `/archive#archive-<project>`; Escape는 덮개가 없어 해당 없음) · 좁은 화면 PASS (320 px에서 `/`, `/archive`, `/me` 모두 scrollWidth 320 = clientWidth, 잘린 글자 없음; 200%는 docs/qa.md대로 page zoom으로 maxScrollLeft 0, 512 px 뷰포트로도 칸이 세로로 쌓이고 가로 스크롤 없음) · 상태 PASS (보관함 빈 상태와 목록; 로딩·오류는 계획대로 해당 없음) · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0 (exit 0; 저장소에 lint 명령은 없음)
- 테스트: 전체 2430/2435 (건너뜀 1), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 (e8c50f7에서 같은 세 파일을 돌려 같은 4개 실패 확인)
- 보안: 0 / 0 / 0, "지적 없음"; 스캐너 ran (exit 0, complete true, limitations 없음, new 0), security-review ran (HIGH/MEDIUM 후보 없음; PR 링크는 저장 때 `^https://` 검사와 그릴 때 `https:` 확인, `/archive`는 `/board`와 같은 로그인·설치 관문, SQL은 모두 바인딩, 새 HTML 값은 모두 `esc`)
- 리뷰: 0 / 1 / 5 (그 뒤 1건 고침: 아래 남김 첫째, 3bfe720)
  - 사람에게: `src/hub/kit-plan-pages.ts:356` E10 문장 "바로 머지됩니다"는 실제 머지를 실행자 Office가 나중에 하고 실패할 수도 있어 약속이 틀릴 수 있다는 지적. E10의 문장은 계획에 적힌 그대로라 고치지 않음 → 5절
  - 고침(3bfe720, 사람이 고쳐서 수락으로 고름): 보드는 이제 `archivedCounts()`(`src/hub/kit-plan-store.ts:897`)와 `archivedStoryCounts()`(`src/hub/story-store.ts:874`)로 프로젝트별 수만 센다(`src/hub/server.ts:394`); 목록과 같은 규칙 상수(FINISHED_PLANS, IN_ARCHIVE, ARCHIVED_STORIES)를 함께 씀; 테스트 tests/hub-kit-plan-store.test.mjs "the board's per-project archive counts equal the archive lists' lengths". 원래 지적: `src/hub/server.ts:393` 보드가 뜰 때마다(live.js로 탭마다 10초에 한 번) `archivedPlans()`·`archivedStories()` 전체를 계산해 프로젝트별 수만 씀. 확인되지 않은 문제(사용자에게 보이는 실패 없음): 메모리 DB에 끝난 kit 기획 2000개(절반 7일 넘음)를 넣고 재 보니 `recentPlans` 30.6 ms, `archivedPlans` 31.7 ms(전체 테스트가 함께 돌던 때). 수만 세는 쿼리로 바꾸면 화면은 그대로 → 5절
  - 남김: `src/hub/board-pages.ts:447` "내 Story만"에서도 "보관함 보기(<n>)"의 n이 팀 전체 수. D6이 정한 그대로(3절 D6)
  - 남김: `src/hub/board-pages.ts:332`/`:364` 보관된 것만 있는 프로젝트는 칩이 0인데 칸이 펼쳐짐. D6·D8이 정한 그대로(3절 D8)
  - 남김: `src/hub/kit-plan-store.ts:243` 머지 보고 전 done 기획이 완료 칸에 떴다가 머지 실패가 오면 기획 중 칸으로 돌아감. D3이 정한 그대로(3절 D3)
  - 남김: `src/hub/board-pages.ts:497` `/archive`에 페이지 나눔이 없어 쌓이면 페이지가 커짐. 계획에 없는 범위
- QA 스크립트: qa/kit-plans-done-archive.run.sh, qa/kit-plans-done-archive.sh

## 5 사람이 정할 것
- (정함: 그대로 둠, 2026-12-11) E10 문장(PASS, 계획 그대로): 리뷰가 "수락하면 <레포>의 <기준 브랜치>에 바로 머지됩니다."는 머지를 Office가 나중에 하고 실패할 수도 있어 약속처럼 읽힌다고 지적함. 선택: 그대로 둠 / "수락하면 Office가 <레포>의 <기준 브랜치>에 바로 머지합니다."처럼 바꿈(예시 E10을 고치는 정정). 막는 것 없음.
- (정함: 수만 세는 쿼리로 바꿈, 3bfe720에서 고침) 보드가 뜰 때 보관함 전체를 계산하는 비용(위 리뷰의 고친 것): 선택: 그대로 둠(끝난 기획 2000개에서 조회 두 번 약 60 ms) / 보관함 수만 세는 쿼리로 바꿈(화면 변화 없음) / 끝난 시각을 열로 저장(저장 데이터 변경, 계획의 "저장 변경 없음"과 어긋남). 막는 것 없음.

## 6 확인하지 못한 것
- 화면 읽기 프로그램으로 보드와 보관함에서 끝난 기획까지 가기(품질 기준, 사람 몫): `bash qa/kit-plans-done-archive.run.sh --serve`로 연 허브에서 VoiceOver로 보드 완료 칸의 카드와 "보관함 보기(3)", 보관함의 기획 링크를 따라가 본다.
- 기준 커밋에서도 실패하는 테스트 4개(이 브랜치와 무관): "the refusal names each plugin once, in its full allow command, for the Office's own data folder"(tests/claude-plugins.test.mjs), "U45: /members is one row per member; what changes a member sits in a 관리 fold", "the Mac approval page dates its request in the team's zone", "the plan page dates its approvals in the team's zone".
- 실제 허브 데이터에서 보드가 뜨는 시간(Must not get worse): 메모리 DB 측정만 했고, 실제 허브의 끝난 기획 수와 D4 인덱스 효과는 배포 뒤에만 알 수 있음.
- 200% 글자: docs/qa.md의 page zoom 방식에서는 넓은 화면(1024–1280 px) 보드의 다섯 칸이 나란히 남아 카드 제목이 한 글자씩 줄바꿈됨(가로 스크롤·잘림 없음, 이 브랜치 전부터 그럼, `src/hub/board-pages.ts:409`–`433`). 실제 브라우저 200% 확대에서는 칸이 세로로 쌓임.
- 성공 지표("사라졌다"는 문의가 다시 나오지 않음): 배포 뒤에만.

## 7 판단
수락 (사용자, 2026-12-11). 앞서 "고쳐서 수락(수 세기)"을 골라 보관함 수를 세는 쿼리로 바꿨고(3bfe720), 다시 돌린 결과를 본 뒤 "수락". E10 문장은 그대로 둠. 결정 D1~D9 모두 유지.

---
Status: Accepted
