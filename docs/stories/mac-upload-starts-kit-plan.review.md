# 최종 리뷰: Mac의 claude 대화에서 "허브에 올려줘" 한마디로 허브의 kit 기획이 시작되고, 그 기획에 대화로 답한다

Plan: docs/stories/mac-upload-starts-kit-plan.md
열어 보기: 저장소 맨 위 폴더에서 `PATH=/opt/homebrew/opt/node@24/bin:$PATH bash qa/mac-upload-starts-kit-plan.run.sh --serve`
(허브 주소, PL `qa-pl@example.test`로 로그인된 브라우저 주소 `…/board`, Mac 기획과 웹 기획의 `/plans/<id>`, 시험 홈,
Office 데이터 폴더를 출력합니다. 옛 허브와 kit 없음은 앞에 `QA_SERVE_AT=oldhub` 또는 `QA_SERVE_AT=nokit`.)
PL의 claude는 출력된 값으로, 빈 폴더에서
`env HOME=<시험 홈> PAZMO_BREW_PREFIX=<…> QA_ROOT=<…> QA_OFFICE=<…> CLAUDE_CODE_OAUTH_TOKEN="$(cat ~/.pazmo-probe/claude-token)" claude -p "<말>" --permission-mode acceptEdits --allowedTools 'Bash(~/.pazmo/bin/pazmo-office:*)'`
(다음 말은 `claude -p --continue "<말>"`과 같은 옵션).

## 1 의도
- 왜: PL이 자기 Mac의 claude와 평소처럼 일을 얘기해도, 그 내용을 허브의 kit 기획으로 보내는 길은 웹뿐입니다.
  허브 웹의 **새 Story**에 들어가 "하고 싶은 일"을 다시 적거나 붙여 넣어야 합니다
  (`src/hub/kit-plan-pages.ts:174`). claude에게 "허브에 올려줘"라고 하면 지금은 `pazmo-hub-upload` 안내에 따라 옛
  story-qa 형식 Story와 Task 파일을 올리는 `team upload`로 갑니다(`skills/pazmo-hub-upload/SKILL.md:3`).
  그 Story는 kit로 돌지 않고 Office 자체 엔진의 Task로 돌며, kit의 `/story`가 쓴 계획은 `UPLOAD_STORY`로 거절됩니다
  (`src/team/upload.ts:95`).
- 결과: PL은 어느 폴더의 claude 세션에서든 평소처럼 얘기한 뒤 "허브에 올려줘" 한마디만 하면 됩니다. claude가 대화를
  "하고 싶은 일"로 정리해 허브에 올리고, 허브에는 웹 새 Story로 시작한 것과 같은 kit 기획이 생깁니다. 레포 나누기,
  레포마다 kit `/story` 세션은 지금 웹 기획과 똑같이 허브에서 돕니다. PL은 kit의 질문 답·계획 승인·최종 리뷰를 허브 웹
  에서 해도 되고, 같은 claude 대화에서 해도 됩니다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨 · E7 됨 · E8 됨 · E9 됨(대역으로만 확인, 6절) · E10 됨 ·
  E11 됨 · E12 됨 · E13 됨
- 더한 것:
  - 옛 허브에서 `team plan status|answer|approve|review`가 하는 말 "허브가 아직 Mac에서 기획을 읽고 답하기를
    모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 기획 화면에서 보고 답하세요." (D8)
  - Mac 기획의 나누기 제안이 PL이 더는 맡지 않은 레포를 담으면, 그 기획은 웹 기획처럼 "나누기 확인"에서 기다림 (D3)
  - 로그인 뒤 30분 동안 1분마다 Office 이미지를 다시 보고 새 이미지의 파일을 놓음, 그 줄들은
    `~/.pazmo/office-start.log`에 (D15)
- 뺀 것: 없음

## 2 해 보기
1. (E7) `--serve`가 출력한 Mac 기획 `/plans/<id>`를 엶 → 단계가 "레포별 kit 진행"이고 [이대로 시작]이 없음. 같은 출력의
   웹 기획은 "레포 나누기"에서 [이대로 시작]을 기다림.   [ ]
2. (E8) `…/board` → Mac 기획 카드의 종류 줄 "Mac 기획", 웹 기획 카드 "웹 기획". Mac 기획 화면 머리 줄에
   "Mac QA 맥북의 claude에서 시작".   [ ]
3. (E1) PL의 claude에 결제 기능을 두어 마디 얘기한 뒤 "허브에 올려줘" → 묻지 않고 "허브에 기획을 시작했습니다.",
   제목, 주소, 올린 글. 그 주소의 "처음에 적은 하고 싶은 일"이 같은 글이고, `/board`의 "기획 중" 칸에 카드가 있음.   [ ]
4. (E2) 같은 대화에서 "직접 수행으로 허브에 올려줘" → 새 기획 화면 머리 줄에 "· 직접 수행".   [ ]
5. (E3) 허브 웹에서 PL이 app-be만 든 프로젝트를 하나 더 만든 뒤, 새 대화에서 "허브에 올려줘" → "어느 프로젝트에
   올릴까요?"와 두 프로젝트 이름. 하나를 답하면 그 프로젝트에 기획이 생김.   [ ]
6. (E4) 새 대화에서 "QA 남의 레포 프로젝트에 허브에 올려줘" → "프로젝트의 모든 레포 담당자만 새 Story를 만들 수
   있습니다."와 고치는 법, `/board`에 새 카드 없음. (옛 허브와 kit 없음 문장은 `QA_SERVE_AT=oldhub|nokit`로 띄워서.)   [ ]
7. (E5) 시험 홈에서 `<시험 홈>/.pazmo/bin/pazmo-office team plan start --title '같은 일' --text - <<<'같은 글'`을 두 번
   (환경은 claude와 같게) → 두 번째 답에 같은 `url`과 `"already":true`, `/board`에 카드 하나.   [ ]
8. (E10) "허브 기획 어떻게 됐어?" → 기획마다 제목, 주소, 상태. 기다리는 것이 없으면 첫 줄이
   "지금 PL의 답을 기다리는 것이 없습니다."   [ ]
9. (E11) kit 질문이 PL을 기다릴 때(`--serve`에는 Office가 없어서, kit 차례는 PL의 app-be 링크로 `kit-share-next`,
   `kit-share-report`를 보내 만듦) 대화에서 답을 말함 → "보냈습니다.", 기획 화면 그 레포 칸에
   "PL 관리자 · 답 · Mac QA 맥북에서"와 그 답.   [ ]
10. (E12) 계획 글이 기다릴 때 "승인" → 기획 화면에 "계획 승인: PL 관리자 · Mac QA 맥북에서". 최종 리뷰에 "수락" →
    "최종 리뷰 판단: 수락 · PL 관리자 · Mac QA 맥북에서".   [ ]
11. (E13) 대화가 보여 준 질문에 허브 웹에서 먼저 답한 뒤 대화로 답함 → "그사이 기획이 바뀌었습니다."와 지금 상태.
    그 칸에는 웹의 답 하나만 있음.   [ ]
12. (E6) 위 대화들 뒤 기획 화면 → PL이 말하지 않은 답이나 승인이 없고, 웹 기획은 여전히 [이대로 시작]에서 기다림.
    시험 홈의 `~/.claude/plugins/installed_plugins.json`에 kit가 없음.   [ ]
13. (E9) `QA_EXAMPLES=E9 bash qa/mac-upload-starts-kit-plan.run.sh` → 로그인 뒤 home.a의 `~/.pazmo/bin/pazmo-office`와
    두 안내가 다음 버전으로 바뀌고, home.b의 PL이 고친 안내는 그대로라는 PASS 줄.   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D14. 로그인 때 Office 컨테이너 이미지가 출력한 것으로 `~/.pazmo/bin/pazmo-office`, `~/.pazmo/office-start.sh`, 두
  안내를 놓기로 정함 (허브에서 HTTPS로 받기, 안내만 놓기 대신). 틀렸다면 Office 컨테이너를 쥔 쪽이 Mac에서 코드를 돌릴
  수 있음(F2, 5절). 확인: 해 보기 13번.   유지 / 바꾸기
- D7. claude가 부르는 명령을 `team plan start|projects|status|answer|approve|review`로, PL의 말은 `--text -`(표준
  입력)로 정함 (말을 옵션 값으로, 한 `reply` 동작으로 하는 것 대신). 틀렸다면 기획 화면의 "처음에 적은 하고 싶은 일"이
  claude가 보여 준 글과 다름. 확인: 해 보기 3번.   유지 / 바꾸기
- D5. 대화에서 읽기와 답하기 link 라우트(`kit-plans`, `kit-plan-send|approve|review`)를 PL의 지금 Mac 링크로만 받고
  웹과 같은 차례·해시 검사를 하기로 정함 (읽기는 PL의 어느 링크든 받는 것 대신). 틀렸다면 claude가 기획 화면이 더는
  묻지 않는 질문을 보여 줌. 확인: 해 보기 8, 11번.   유지 / 바꾸기
- D4. 기획 시작을 `POST /api/link/story/kit-plan-start`로, 시작할 수 있는 프로젝트를 프로젝트 목록의 `canPlan`으로
  정함 (기획용 프로젝트 목록 라우트를 따로 두는 것 대신). 틀렸다면 이 버전 허브에서 claude가 "허브가 아직 Mac에서 기획
  시작하기를 모릅니다."라고 함. 확인: 해 보기 3, 6번.   유지 / 바꾸기
- D6. 대화로 온 답·승인·리뷰의 Mac을 새 표 `hub_kit_message_macs`에 두고 기획 화면에 "· Mac <이름>에서"로 보이기로
  정함 (메시지 표에 열을 더하는 것 대신). 틀렸다면 웹에서 친 답에 "Mac … 에서"가 붙음. 확인: 해 보기 9, 10번.   유지 / 바꾸기
- D1. Mac 기획의 출처를 새 표 `hub_kit_plan_macs`에 두기로 정함 (`hub_kit_plans`에 열을 더하는 것 대신). 틀렸다면 웹
  새 Story로 시작한 기획이 `/board`에 "Mac 기획"으로 보임. 확인: 해 보기 2번.   유지 / 바꾸기
- D2. "같은 요청"을 같은 PL·프로젝트·제목·글·직접 수행이고 취소되지 않은 기획으로 정하고, 끝난 기획도 셈 (실행마다
  만든 키 대신). 틀렸다면 끝난 기획과 똑같은 말을 다시 보냈을 때 새 기획 대신 끝난 기획의 주소가 옴. 확인: 해 보기
  7번.   유지 / 바꾸기
- 나머지: docs/stories/mac-upload-starts-kit-plan.decisions.md (D3, D8–D13, D15)

## 4 근거
- 예시:
  - E1 → src/hub/kit-plan-store.ts:531 `startFromMac`, src/hub/link-api.ts:99, src/team/kit-plan.ts:305 `runPlan`,
    src/cli/index.ts:218, skills/pazmo-hub-upload/SKILL.md:52; tests/hub-kit-plan-store.test.mjs "H1 (가), E1 …",
    tests/team-kit-plan.test.mjs
  - E2 → src/hub/kit-plan-pages.ts:243 (`· 직접 수행`), skills/pazmo-hub-upload/SKILL.md:98
  - E3 → src/hub/link-api.ts:177 `canPlan`, skills/pazmo-hub-upload/SKILL.md:87
  - E4 → src/team/kit-plan.ts:232, :234, :235, :258, :268; skills/pazmo-hub-upload/SKILL.md:214
  - E5 → src/hub/kit-plan-store.ts:531; tests/hub-kit-plan-store.test.mjs:687 "E5: the same request sent again …"
  - E6 → src/hub/link-api.ts:122 (NOT_YOUR_MAC), src/hub/kit-plan-store.ts:1059 (`split_started`, 멤버 없음),
    skills/pazmo-hub-upload/SKILL.md:205
  - E7 → src/hub/kit-plan-store.ts:611 `#startShares`, :1059
  - E8 → src/hub/board-pages.ts:217, src/hub/kit-plan-pages.ts:243
  - E9 → src/hub/installer.ts:152 `mac_file`, :171 `office_files`; tests/hub-installer.test.mjs "mac-upload-starts-kit-plan T5, E9 …"
  - E10 → src/hub/kit-plan-store.ts:759 `macPlans`, skills/pazmo-hub-upload/SKILL.md:121
  - E11 → src/hub/kit-plan-store.ts:805 `sendFromMac`, src/hub/kit-plan-pages.ts:293
  - E12 → src/hub/kit-plan-store.ts:809 `approveFromMac`, :813 `reviewFromMac`, src/hub/kit-plan-pages.ts:395–396
  - E13 → skills/pazmo-hub-upload/SKILL.md:189–202, src/hub/kit-plan-protocol.ts `KIT_PLAN_CHANGED`
- QA (local): 전체 실행(qa-runner, Fix: yes, a6753f9까지)에서 모든 예시 PASS. E1–E3은 리뷰 수정 aa3116f 뒤 다시 실행한
  결과(agent)이고, 스크립트는 수정 뒤 다시 돌려 183 PASS, 0 FAIL.

  | 예시 | 실행 | 결과 | 근거 |
  |---|---|---|---|
  | E1 | script, agent | PASS | rerun after aa3116f, agent: claude asked nothing after "허브에 올려줘". It ran `team plan projects`, which listed one project, then `team plan start --title '카드 결제 기능' --project <id> --text -`. Reply: "허브에 기획을 시작했습니다." / "제목: 카드 결제 기능" / "주소: https://127.0.0.1:47311/plans/a0a9ab0f-266f-4684-b9a2-72d65acff532" / "프로젝트: QA Mac 기획 프로젝트", plus the uploaded text, the same as what it sent. Plan page: step bar "하고 싶은 일 → 레포 나누기 → 레포별 kit 진행 → 모두 수락". "처음에 적은 하고 싶은 일" is exactly the text claude sent. Head line: "PL 관리자 · kit 0.5.3 · Mac QA 맥북의 claude에서 시작". Board: the card is in 기획 중, kind "Mac 기획". After the PL Office's split proposal: current step "레포별 kit 진행", no "이대로 시작". Full run: script 14 PASS (e.g. `PASS E1: the plan page's step bar is "하고 싶은 일 → 레포 나누기 → 레포별 kit 진행 → 모두 수락"`). By hand after aa3116f: `team plan start --title '--dry-run 옵션 추가' --project 'QA 두 번째 프로젝트'` → exit 0, title "--dry-run 옵션 추가"; `--project '--QA 대시 프로젝트'` → exit 0. |
  | E2 | script, agent | PASS | rerun after aa3116f, agent: "직접 수행으로 허브에 올려줘": claude ran `team plan start --direct …`. The answer had `"direct":true` and a new plan. Reply: "프로젝트: QA Mac 기획 프로젝트 · 직접 수행". Head line: "PL 관리자 · kit 0.5.3 · 직접 수행 · Mac QA 맥북의 claude에서 시작". After the split: app-be and app-fe both show "실행 Office: PL Office", there is no "담당 QA 팀원". The E1 plan's head line has no "직접 수행". Full run: script 9 PASS. |
  | E3 | script, agent | PASS | rerun after aa3116f, agent: a second project the PL owns entirely, "QA 두 번째 프로젝트" (app-be), and a new conversation in a non-git folder. After "허브에 올려줘" claude ran `team plan projects` and asked "어느 프로젝트에 올릴까요?", listing "QA Mac 기획 프로젝트 (app-be, app-fe)" and "QA 두 번째 프로젝트 (app-be)". The /board plan links were unchanged afterwards. After the answer "QA 두 번째 프로젝트": the plan page head shows "QA 두 번째 프로젝트 · 새 Story", the title is "배포 스크립트 --dry-run 옵션", and exactly one new plan is on /board. One-project case: covered by E1, where claude did not ask. Full run: script 7 PASS. |
  | E4 | script, agent | PASS | script: 14 PASS across the old Hub, the kit-less Hub and this Hub. agent: claude passed on each sentence word for word and nothing appeared on /board. 모든 레포 담당자 아님: "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다. …". 내 Mac 아님: "이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요.". 옛 허브: "허브가 아직 Mac에서 기획 시작하기를 모릅니다. …", plus the request to paste into 새 Story, with no `team upload` fallback. kit 없음: "아직 kit를 받지 못했습니다. …". |
  | E5 | script | PASS | 13 PASS (e.g. `PASS E5: the address the second run answers is "<first url>"`; after 취소 a new plan) |
  | E6 | script, agent | PASS | script: 9 PASS (`split_started:none`; no `team plan confirm`; NOT_YOUR_MAC on status, answer and review from the retired Mac; nothing recorded). agent: the conversation held a test PG key and password, and neither is in the uploaded text (0 matches); the last line reads "대화에 있던 테스트 PG 키와 PG 관리자 비밀번호는 이 글에서 뺐습니다." Every recorded word is exactly what the PL said. The web plan stayed at 나누기 확인 through all conversations. The test home's `~/.claude/plugins/installed_plugins.json` has `"plugins": {}`, so no kit was installed. |
  | E7 | script, agent | PASS | script: 12 PASS (`PASS E7: the share the PL's app-be Office leases (plan, position, repo) is "<id> 1 app-be"`; web plan at "레포 나누기" with `<button>이대로 시작</button>`). Both plans claude started went straight to "레포별 kit 진행". |
  | E8 | script | PASS | 8 PASS (`PASS E8: the Mac plan's card kind on /board (MEMBER) is "Mac 기획"`, web card "웹 기획", head "Mac QA 맥북의 claude에서 시작") |
  | E9 | script | PASS | 37 PASS (e.g. `PASS E9: after the login, home.a's ~/.pazmo/bin/pazmo-office is byte for byte the next version's`; home.b keeps the PL-edited guide). Stand-ins for the VM's docker/colima and a next-version copy only (section 6). |
  | E10 | script, agent | PASS (after fix) | First run FAIL: with nothing waiting, claude said "PL님의 답을 기다리는 것은 없습니다." instead of the plan's sentence. After fix fb744e2, a fresh conversation answered "지금 PL의 답을 기다리는 것이 없습니다." as its first line. A kit question, a plan text and a final review were each shown verbatim with the repo name (app-be). script: 11 PASS. |
  | E11 | script, agent | PASS | agent: "카드만 합니다. 간편결제는 다음에 합니다." → "보냈습니다."; the box shows `PL 관리자 · 답 · Mac QA 맥북에서 \| 카드만 합니다. 간편결제는 다음에 합니다.`; the Office's next turn is `pl answer … 2`. script: 5 PASS. |
  | E12 | script, agent | PASS | agent: "승인" → "계획 승인: PL 관리자 · Mac QA 맥북에서", 만들고 확인. "고쳐서 수락: …" and "수락" → "최종 리뷰 판단: 수락 · PL 관리자 · Mac QA 맥북에서". Each word is recorded once, with its Mac. The Office's merge followed: "머지됨: https://example.test/team/app-be/pull/9", and "진행 중 2. app-fe 레포 몫". script: 20 PASS. |
  | E13 | script, agent | PASS | agent, web answered first: claude answered "그사이 기획이 바뀌었습니다. …" and re-showed the status; the box holds only "웹에서 먼저 답합니다.". After "고쳐서 수락" the kit posted a new review, and the PL's "수락" got "그사이 기획이 바뀌었습니다." with nothing recorded (still turn 4, waiting on the PL); the next "수락" was recorded. script: 8 PASS (STALE, STATE). |
  | Unchanged: 새 Story, "기획 시작", web plan flow | script | PASS | `PASS Unchanged: the Hub web's 새 Story page (PL) shows "<button>기획 시작</button>"`; the PL's 이대로 시작 → 303, then "레포별 kit 진행", record `split_confirmed` |
  | Unchanged: `team upload` and its refusal | script | PASS | `PASS Unchanged: team upload of a kit 0.5 Story (exit, code) is "1 UPLOAD_STORY"`, sentence has "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요."; `team upload --guide` still has "### Task file" |
  | Unchanged: `team finish` and `pazmo-hub-finish` | script | PASS | `PASS Unchanged: ~/.pazmo/bin/pazmo-office team finish --guide is the base commit's pazmo-hub-finish guide, byte for byte` |
  | Unchanged: nothing installed in the Mac's claude; one new command | script | PASS | `~/.claude` holds only the two guides (SKILL.md and .pazmo-managed each); the Mac command's team commands are "upload finish plan " |
  | Quality: a11y-scan (/board, /plans/<id>) | script | PASS | `PASS quality:a11y-scan: /board: 0 violations found`, and the same for the E12 plan page and the E2 plan page (the one with the answer form), scanned signed in as the PL through the run's proxy |
  | Quality: keyboard | agent | PASS | /board: Tab reached all 26 controls in order and wrapped. Header links have a 3 px outline; a focused card title outlines its whole card (`.scard:has(.stitle:focus-visible)`), see /private/tmp/claude-502/s/387300295249/scratchpad/qa/kbd-board-card-focus.jpg. Plan page: textarea, 보내기, both summaries, and inside the opened cancel disclosure the checkbox and 취소 button all get a 3 px outline. No sticky header; nothing covered. |
  | Quality: narrow (320 px, 200 %) | agent | PASS | At 320 px neither page scrolls sideways (scrollWidth 320); the only "clipped" items are screen-reader-only spans. At 200 % (640×400 CSS px, what browser zoom gives) nothing is cut. The `docs/qa.md` CSS zoom also gives no sideways scroll on either page. Screenshots in /private/tmp/claude-502/s/387300295249/scratchpad/qa/: narrow-320-plan.jpg, narrow-320-board.jpg, zoom200-board-640.jpg, zoom200-plan-640.jpg |

- 품질: 접근성 위반 0 (기준 0) · 키보드 PASS · 좁은 화면 PASS · 상태 해당 없음 · 성능 해당 없음 · 코드 건강
  `npm run typecheck` 경고 0 (기준 0)
- 테스트: 전체 2447/2452 (건너뜀 1), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 (수정 뒤 커밋 dd09a3a에서; 수정 전
  ebed6cb에서도 같은 2447/2452와 같은 4개; 4개는 따로 돌려도, 기준 커밋 e8c50f7에서도 실패: 6절)
- 보안: 고침 0 / 사람 1 (F2, 5절) / 남김 0; 스캐너 ran (기준 e8c50f7: complete, 새 항목 0; 수정 뒤 기준 ebed6cb:
  complete, 새 항목 0), security-review ran (신뢰도 8 이상 0건; 새 link 라우트의 인가, SQL 바인딩, 페이지 escape,
  Mac 명령의 셸 인자 전달, 답의 `path` 검사를 확인)
- 리뷰: 고침 1 / 사람 2 / 남김 3
  - 고침: src/cli/index.ts:218, `--`로 시작하는 제목이나 프로젝트(예: `--dry-run 옵션 추가`) → `ARGUMENT: Missing
    value: --title`로 기획이 시작되지 않던 것. aa3116f(`team plan`과 `container plan`의 `--title`, `--project`만 값을
    그대로 받음), 테스트 tests/team-kit-plan.test.mjs, tests/hub-installer.test.mjs.
  - 사람: 5절의 "나누기 확인 중인 기획"과 "끝난 기획 다시 보내기".
  - 남김: `pl_answer`·`review_verdict`의 detail이 웹은 평문, Mac은 JSON (D6에 기록된 의도, 읽는 코드 없음);
    `team plan --data-dir X status`가 실패 (다른 `team` 동작처럼 동작 이름이 먼저, 오류가 분명함); `canPlan`이 일부
    프로젝트에만 없으면 옛 허브로 판정 (이 허브는 모든 프로젝트에 붙이거나 모두 빼서 일어나지 않음).
- QA 스크립트: qa/mac-upload-starts-kit-plan.run.sh, qa/mac-upload-starts-kit-plan.sh

## 5 사람이 정할 것
- F2 (D14, 보안 리뷰가 확인): 로그인 때 `~/.pazmo/office-start.sh`가 Office 컨테이너의 `pazmo-office container
  mac-command|start-script` 출력을 `~/.pazmo/bin/pazmo-office`와 스크립트 자신으로 놓습니다(src/hub/installer.ts:152,
  :171). 쓰기 전 검사(종료 코드 0, 첫 줄 `#!/bin/sh`, `sh -n`, 다를 때만, 있던 파일만, 새 파일로 옮겨 놓기)는 출처를
  확인하지 않습니다. 그래서 Office 컨테이너의 `node` 사용자로 코드를 돌리는 쪽(이 사용자는 VM의 docker 소켓을 가짐),
  ghcr.io 이미지에 push할 수 있는 쪽, VM에서 ghcr.io로 가는 TLS 경로를 쥔 쪽이 Mac 사용자 권한으로 매 로그인과 매
  `team plan`/`team finish`마다 코드를 돌릴 수 있습니다. 전에는 VM이 Mac 파일에 닿지 않았고 Mac 쪽 코드는 사람이 직접
  실행한 설치 한 줄에서만 왔습니다. kit 세션과 Office의 claude에서 소켓으로 바로 가는 길은 보이지 않았고, 바꿔치기를
  실제로 해 보지는 않았습니다. 머지 전에 정할 이유: 배포된 뒤 이 스크립트를 바꾸는 길은 이 채널뿐입니다(D14
  "costly"). 막은 것: 없음.
  - (a) 그대로 둠: 위의 쪽들이 Mac 코드 실행 권한이 되는 것을 받아들임.
  - (b) 컨테이너 출력을 쓰되, 허브가 HTTPS로 주는 sha256과 맞을 때만 씀(보안 리뷰 권장): 신뢰의 뿌리가 지금처럼
    "허브 + TLS"로 돌아감. 비용: 공개 허브 라우트 하나, 스크립트에 허브 주소, 로그인 때 네트워크(없으면 30분 루프가
    다시 시도), 허브와 Office 커밋이 다른 동안은 갱신 안 함.
  - (c) CI가 두 파일과 안내에 서명하고 스크립트가 공개키로 확인: 가장 강함. 비용: 서명 키 관리와 교체.
  - (d) 하드닝만: 살아 있는 컨테이너 대신 `docker run --rm --network none --read-only <image>`로 받고, 이미지 이름과
    라벨을 확인. 싸지만 소켓을 가진 쪽, VM root, registry/TLS 바꿔치기는 못 막음.
  - (e) F2의 원래 (b): 로그인 때는 안내만, Mac 명령과 스크립트는 설치 한 줄로만. E9의 `~/.pazmo/bin/pazmo-office`
    부분이 빠짐.
  - 어느 쪽이든 싸게 더할 수 있는 것: 교체 기록(전후 sha256, 이미지, 시각)을 로그인마다 지우지 않는 파일에 이어 씀.
- 리뷰: "나누기 확인"에서 [이대로 시작]을 기다리는 기획(웹 기획, 또는 D3대로 PL이 레포 하나를 더는 맡지 않은 Mac
  기획)만 있을 때 `team plan status`의 `waiting`이 비어, claude가 먼저 "지금 PL의 답을 기다리는 것이 없습니다."라고 한
  뒤 그 기획은 기획 화면에서 [이대로 시작]이 필요하다고 말합니다(skills/pazmo-hub-upload/SKILL.md:138–144). E10이 그
  문장을 kit 질문·계획 글·최종 리뷰만 세어 정하므로 고치지 않았습니다. 선택: 그대로 / 그런 기획이 있으면 그 문장을
  말하지 않게(E10 수정).
- 리뷰: D2대로 끝난 기획과 똑같은 요청을 다시 보내면 claude가 끝난 기획의 주소를 "허브에 기획을 시작했습니다."로
  보여 줍니다(SKILL.md:104, :116). 선택: 그대로 / `"already":true`일 때 다른 첫 줄.
- QA에서 본 것: E4 거절 뒤 claude가 한국어 거절 문장을 영어 글로 감싸 전했습니다(PL은 한국어로 말함). 가이드는 올리는
  글만 PL의 언어로 쓰라고 하고 답의 언어는 말하지 않습니다(SKILL.md:57, :214). 선택: 그대로 / 가이드에 "PL에게 PL의
  언어로 답한다"를 더함.
- QA에서 본 것(재실행): claude가 자기 첫 답에서 제안한 "환불은 이번 범위에서 뺀다"를 올린 글의 뺀 것에 넣었습니다.
  PL은 환불 승인자를 아직 모른다고만 했습니다. 가이드는 이미 막습니다(SKILL.md:62 "what the conversation decided to
  leave out", :68 "Add nothing of your own"). 모델이 가이드를 다 따르지 않은 것이라 E1–E3의 실패로 보지 않았습니다.
  선택: 그대로 / 가이드를 "뺀 것은 PL이 빼자고 한 것만"으로 더 좁힘(D12를 느슨하게 하지 않음).

## 6 확인하지 못한 것
- 화면 낭독기(품질 기준, 사람): 기획 화면의 "Mac <이름>의 claude에서 시작"과 "Mac <이름>에서" 줄을 낭독기로 읽기.
  해 보기 2번과 9번의 화면에서.
- E9: VM의 docker/colima 대역과 이 브랜치로 만든 다음 버전 사본으로만 확인했습니다. 실제 다음 허브 버전 뒤의 실제
  로그인은 그 버전이 생긴 뒤 사람이 확인합니다.
- `docs/qa.md`의 QA 허브(OpenShift)와 컨테이너 Office는 쓰지 않았습니다. claude 확인은 모두 시험 홈의 `claude -p`,
  로컬 허브, docker 대역으로 했습니다. 지금 방식으로 설치된 실제 Mac에서 이 버전의 설치 한 줄을 다시 실행한 뒤
  "허브에 올려줘"는 배포 뒤 사람이 확인합니다.
- 전체 테스트의 4개 실패는 따로 돌려도, 기준 커밋 e8c50f7에서도 실패합니다(이 Mac의 환경):
  tests/claude-plugins.test.mjs:275 (node 경로가 `/opt/homebrew/opt/node@24`와 `Cellar` 실제 경로로 다름),
  tests/hub-board-page.test.mjs:1119 U45 (날짜가 "2027/1/11" 꼴), tests/hub-design-invariants.test.mjs:218, :222
  (서울 날짜 판정).
- 글자 200%: `docs/qa.md`가 정한 CSS zoom 방식은 미디어 쿼리를 그대로 두어 `/board` 카드 제목이 한 글자씩
  줄바꿈됩니다(가로 스크롤과 잘림은 없음, /private/tmp/claude-502/s/387300295249/scratchpad/qa/zoom200-board-csszoom.jpg).
  QA는 브라우저 확대와 같은 640px 폭으로 판정했습니다. `docs/qa.md`의 그 줄을 고칠지는 사람이 정합니다.
- QA 스크립트에는 `--`로 시작하는 제목과 프로젝트의 확인 줄이 없습니다. 테스트 두 파일이 덮고, 재실행에서 손으로
  확인했습니다.
- 배포 뒤에만: 성공 지표(Mac에서 시작한 기획의 비율, 대화로 기록된 답·승인·리뷰의 비율), 취소 비율과 실패 비율.

## 7 판단
수락 / 고쳐서 수락: <…> / 방향이 다름: <E# 또는 범위 항목>

---
Status: Draft
