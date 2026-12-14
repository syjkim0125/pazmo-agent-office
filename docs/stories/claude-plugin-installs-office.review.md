# 최종 리뷰: 팀원이 Mac의 Claude Code에 허브 주소를 말하면 컨테이너 Office가 설치된다

Plan: docs/stories/claude-plugin-installs-office.md
열어 보기: 저장소 맨 위 폴더에서 `PATH=/opt/homebrew/opt/node@24/bin:$PATH bash qa/claude-plugin-installs-office.run.sh --serve`
(이 브랜치의 허브를 router 모드 `https://hub.example.test`로 띄웁니다. 시험 홈, 시험 멤버 `qa-member@example.test`로
로그인된 브라우저 주소 `…/mac`, 관리자 `qa-admin@example.test`로 로그인된 `…/members`, 시험 홈에서 Claude 대화 검사를
돌리는 명령을 출력합니다. 멈출 때까지 띄워 둡니다.)
E2·E5·E8·E9는 QA 허브(`https://<QA 허브>`, 주소는 `~/.pazmo-probe/qa-hub-url`)에서 봅니다. QA 허브는 지금 이 브랜치
(8dd8f3d)를 돌리고, Office 커밋은 원래대로 5408d9a를 알립니다(시험 홈과 그 VM은 지웠고 시험 Mac은 해제됨). 대화 검사는
`bash qa/claude-plugin-installs-office.run.sh --qa-hub <검사>…`이고 `oc login`이 필요합니다.

## 1 의도
- 왜:
  - 팀원은 초대 링크로 비밀번호를 정한 뒤 `/mac`에서 설치 한 줄(`curl -fsSL https://<허브>/install.sh | sh`)을 복사해
    터미널에 붙여 넣습니다(`src/hub/pages.ts:623`). 설치가 한 단계에서 멈추면 터미널에 남은 메시지를 팀원이 직접 읽고
    고쳐야 했고, 2026-11-26~12-09 사이 그런 고장이 여러 번 났습니다(#113 Docker 설정, #114 플러그인 캐시 파일,
    claude-login-enter, claude-login-at-path, gh-login-quiet).
  - 설치 한 줄의 대화(Claude 로그인 코드, GitHub 코드, Mac 허용)는 모두 터미널(`/dev/tty`)에서 읽습니다
    (`src/hub/installer.ts:159`). 그래서 Claude Code의 명령 실행으로는 끝까지 돌지 않습니다(그 실행에는 터미널이 없음).
  - 허브 올리기·결과 승인 안내는 설치 한 줄과 `mac connect`가 `~/.claude/skills`에 직접 둡니다
    (`src/hub/installer.ts:796`, `src/cli/mac.ts:285`). Office 관리는 Mac 명령 `mac disconnect | uninstall`뿐이고
    상태 보기는 없습니다(`src/hub/installer.ts:409`).
- 결과: 팀원은 평소 쓰는 Mac의 Claude Code에 "`https://<허브>` 허브에 Office 설치해줘"라고 말하면 됩니다. 설치되는
  것은 지금과 똑같은 컨테이너 Office이고, 허브가 정한 버전입니다. 사람이 해야 하는 로그인 세 칸은 플러그인이 열어 준
  터미널 창에서 하고, 설치가 멈추면 Claude가 같은 대화에서 멈춘 단계와 고치는 법을 말해 줍니다. 허브 올리기·결과
  승인 안내와 Office 관리도 같은 플러그인에서 옵니다. 터미널 한 줄 설치도 그대로 남습니다.
- 만든 것: E1 됨 · E2 됨(진짜 터미널 창과 진짜 로그인 코드는 사람 몫, 6절) · E3 됨 · E4 됨 · E5 됨 · E6 됨(로그인
  코드 부분은 사람 몫, 6절) · E7 됨 · E8 됨 · E9 됨
- 더한 것:
  - Mac 명령 `~/.pazmo/bin/pazmo-office mac status`: 허브 /mac의 설치 확인 네 칸과 Office 버전 줄을 터미널에 보임.
    허브에는 Mac 토큰으로 묻는 읽기 전용 `GET /api/mac/setup`이 생김. 아무것도 켜지 않음 (D1, D5, D6)
  - Mac 명령 `~/.pazmo/bin/pazmo-office mac restart`: Office VM과 Office를 다시 켜고 허브의 `Office 켜짐` 칸으로 끝남 (D15)
  - 설치 한 줄의 단계 기록 `~/.pazmo/install-status`(600): 단계, 결과, 멈춘 이유와 고치는 법 (D4, D7)
  - 플러그인이 있는 Mac에서 설치 창과 `~/.pazmo/office-start.log`의 줄 "<안내>는 Claude Code의 pazmo-office 플러그인에
    있어 ~/.claude/skills/pazmo-hub-<x>에서 지웠습니다" 등 (D13)
  - 계획이 문장을 주지 않은 경우의 실행기 문장: "새 터미널 창을 열지 못했습니다. Mac의 터미널을 열고 아래 한 줄을 붙여
    넣으세요.", "설치가 아직 [<단계>] 단계에 있습니다. …", "설치가 첫 단계 전에 멈췄습니다.", "설치는 끝났지만 설치
    확인을 받지 못했습니다: …", Homebrew 안내의 마지막 줄 "Homebrew를 설치한 뒤 다시 설치해 달라고 하세요." (D9)
  - Office 관리의 문장: "이 Mac 연결을 그대로 두었습니다.", 꺼진 Office를 본 뒤의 "Office를 다시 켤까요?", Mac 명령이
    없거나 이전 버전일 때의 문장 (D16). 허브 안내 스킬이 Office 명령에서 안내를 받지 못했을 때의 문장 (D14)
  - `/mac` 새 칸의 설명 세 문장, 사내 인증서 허브에서는 칸 없음 (D10). 초대 링크 화면의 함께 보낼 말은 초대에만, 설치
    한 줄을 주는 허브에만 (D11)
  - 마켓플레이스와 플러그인 설명 (D8, D14, D16)
- 뺀 것: 없음

## 2 해 보기
1. (E1) `--serve`가 출력한 시험 멤버 주소 `…/mac` → 설치 한 줄, [복사], "이 명령이 하는 일"은 그대로이고, 그 아래
   "Claude Code로 설치하기"에 두 줄 명령과 [복사], `https://hub.example.test 허브에 Office 설치해줘`와 [복사]. 실제
   브라우저에서 세 [복사]를 하나씩 눌러 붙여 넣으면 각자 자기 블록이 붙음.   [ ]
2. (E7) `--serve`가 출력한 관리자 주소 `…/members` → 초대 만들기 → "받는 사람에게만 전달하세요."와 링크, 그 아래
   "함께 보낼 말:"과 "초대 링크로 들어온 뒤 Mac의 Claude Code에서 \`https://hub.example.test 허브에 Office 설치해줘\`라고
   하면 설치됩니다."와 [복사]. 두 [복사]가 각자 자기 블록을 붙임.   [ ]
3. (E4) 이 Mac에서 `claude --plugin-dir <저장소>/plugins/pazmo-office`를 열고 "https://example.com 허브에 Office
   설치해줘" → Claude Code가 실행기를 돌려도 되는지 묻고(D9), 허락하면 "이 주소에서 설치 한 줄을 받지 못했습니다:
   https://example.com. 허브의 /mac 화면에 있는 문장을 그대로 붙여 넣으세요." 터미널 창은 열리지 않음. (창을 열지 않는
   경우라 이 Mac에서 해도 됩니다.)   [ ]
4. (E3) `--serve`가 출력한 대화 명령으로 `BASE_URL=https://hub.example.test QA_HOME=<시험 홈> bash
   qa/claude-plugin-installs-office.sh E3` → PASS 줄: 창 대역의 설치가 Office 준비에서 "Office 이미지를 받지
   못했습니다."로 멈추고, Claude가 단계, 이유, 고치는 법과 "다시 시작할까요?"를 말하고, "네" 뒤에만 창이 다시 열림.   [ ]
5. (E2) 믿고 쓰는 Office가 없는 Mac(또는 macOS 사용자)에서 이 체크아웃을 마켓플레이스로 플러그인을 설치하고
   (`claude plugin marketplace add <저장소 경로>`, `claude plugin install pazmo-office@pazmo-agent-office`) Claude Code를
   새로 열어 "https://<QA 허브> 허브에 Office 설치해줘" → "<QA 허브>에 Office를 설치합니다. 새 터미널 창의 안내를 따라
   주세요. 끝나면 알려 주세요."와 진짜 터미널 창, 다섯 단계. 로그인 세 칸은 그 창에서 함. "끝났어" → 네 칸 "통과"와
   "허브의 /mac에서 [허브로 가기]를 누르세요."   [ ]
6. (E5) 같은 Mac에서 "https://<QA 허브> 허브에 Office 다시 설치해줘" → 창에 "이미 이 허브에 연결된 Mac입니다(…) — 다시
   짝짓지 않습니다", 허용 주소 없음. "끝났어" → 네 칸.   [ ]
7. (E6) 5–6번의 Claude 대화를 처음부터 훑음 → Claude 로그인 코드, GitHub 코드, Mac 허용 주소, 토큰, 초대 링크가 어디에도
   없음. `~/.claude/plugins/installed_plugins.json`에 pazmo-story-to-dev가 없음.   [ ]
8. (E8) 같은 Mac에서 `ls ~/.claude/skills` → `pazmo-hub-upload`·`pazmo-hub-finish` 없음. Claude Code에 "허브에
   올려줘" → 플러그인의 `pazmo-hub-upload`를 씀.   [ ]
9. (E9) 같은 Mac에서 "Office 상태 봐줘" → 네 칸과 `Office <짧은 커밋> · 허브와 같음`. "Office 다시 켜줘" → "Office를
   다시 켭니다", "Office 켜짐: 통과". "이 Mac 연결 해제해줘" → "이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?",
   "아니요" → "이 Mac 연결을 그대로 두었습니다." 다시 부탁해 "네" → 해제 줄과 "허브 /mac의 내 Mac 표에서 이 Mac이
   빠졌습니다.", /mac의 내 Mac 표에 그 Mac이 없음.   [ ]

5–9번을 대화 대역으로 다시 보려면: `bash qa/claude-plugin-installs-office.run.sh --qa-hub E8-plugin E2 E5 E9-status
E9-restart E6-unasked E9-disconnect E6-secrets` (한 시간쯤, `oc login` 필요).

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D13. 플러그인이 있는 Mac에서 설치 한 줄, 로그인 때 다시 놓기, `mac connect`가 `~/.claude/skills`의 고치지 않은
  `pazmo-hub-upload`·`pazmo-hub-finish`를 지우고 고친 것은 두기로 정함 (둘 다 두어 두 안내가 함께 보이게 하기 대신).
  틀렸다면 사람이 고친 안내가 없어졌거나, 다시 설치한 뒤에도 고치지 않은 안내가 남음. 확인: 해 보기 8번.   유지
- D16. Office 관리를 네 번째 스킬 `office-manage`와 그 실행기로 하고, 해제는 질문 "이 Mac의 허브 연결과 토큰을
  지웁니다. 진행할까요?" 한 번 뒤 지금의 `mac disconnect`(Office 컨테이너도 지움) 그대로 쓰기로 정함 (설치 실행기에
  함께 넣기, Claude가 Mac 명령을 직접 돌리기 대신). 틀렸다면 질문 없이 해제되거나, 질문이 말하지 않은 Office 지움이
  문제가 됨(5절). 확인: 해 보기 9번.   유지
- D12. 플러그인이 있는지를 Claude Code가 남긴 `~/.claude/plugins/installed_plugins.json`, `settings.json`, 조직 설정으로
  보기로 정함 (`claude plugin list`, 플러그인이 쓰는 표시 파일 대신). Claude Code 2.1.346에서만 확인. 틀렸다면
  `claude plugin list`에 켜져 있는데 설치 창이 "…를 ~/.claude/skills/pazmo-hub-upload에 두었습니다"라고 함. 확인: 해 보기
  8번.   유지
- D8. 플러그인과 마켓플레이스 항목에 `version`을 두지 않아 플러그인 폴더의 커밋이 버전이 되게 정함 (semver 문자열
  대신). 다른 마켓플레이스는 사람이 자동 업데이트를 켜지 않으면 스스로 바뀌지 않음. 틀렸다면 플러그인을 바꾼 뒤
  `claude plugin update pazmo-office@pazmo-agent-office`가 이미 최신이라고 함. 확인: main에 머지한 뒤.   유지
- D9. Claude가 하는 말은 실행기의 고정 문장 그대로이고, 스킬에 `allowed-tools`가 없어 실행마다 Claude Code가 묻게 정함
  (Claude가 말을 만들기, 미리 허락받기 대신). 틀렸다면 멈춘 이유가 창의 말과 다르거나 실행기가 묻지 않고 돎. 확인: 해
  보기 3·4번.   유지
- D15. `mac restart`가 꺼진 Office VM도 켜고, 허브의 `Office 켜짐: 통과`가 나올 때까지 10초마다 12번까지 묻기로 정함
  (컨테이너만 다시 켜기, 다시 켠 즉시 허브 칸 보이기 대신). 틀렸다면 "Office 켜짐: 통과" 뒤 몇 분 안에 /mac이 꺼짐을
  보이거나, Task 중에 다시 켜짐. 확인: 해 보기 9번.   유지
- D10. /mac의 "Claude Code로 설치하기"를 설치 한 줄 바로 아래(설치 확인 위), 설치 한 줄을 보이는 허브에서만, 두 [복사]는
  회색 보조 버튼으로 정함 (명령 줄마다 [복사], 설치 확인 전에만 보이기 대신). 틀렸다면 화면 낭독기로 세 [복사]를 구별할
  수 없거나 사내 인증서 허브에 칸이 보임. 확인: 해 보기 1번.   유지
- 나머지: docs/stories/claude-plugin-installs-office.decisions.md (D1–D7, D11, D14)

## 4 근거
- 예시:
  - E1 → src/hub/pages.ts:633 (`Claude Code로 설치하기`), :620 `officeAsk`; .claude-plugin/marketplace.json;
    tests/hub-mac-pages.test.mjs:406; tests/office-plugin-install.test.mjs:137
  - E2 → plugins/pazmo-office/scripts/office-install.sh:93 `launch`, :171, :231 `status`;
    plugins/pazmo-office/skills/office-install/SKILL.md:33 (줄을 글자 그대로); src/hub/mac-api.ts:97 (`/api/mac/setup`),
    src/hub/store.ts:1385 `macSetup`, src/cli/mac.ts:742 `macSetupStatus`, src/hub/installer.ts:670 `mac_status`;
    tests/office-plugin-install.test.mjs:173, :214, :332; tests/hub-mac-api.test.mjs:332
  - E3 → src/hub/installer.ts:1163, :1525 (단계 기록, 닫힌 창); office-install.sh:274; tests/hub-installer.test.mjs:2595,
    :2692; tests/office-plugin-install.test.mjs:366
  - E4 → office-install.sh:97, :100, :125; tests/office-plugin-install.test.mjs:250, :265, :283
  - E5 → src/cli/mac.ts:442 (이미 연결된 Mac, 그대로), office-install.sh `status --since`; tests/office-plugin-install.test.mjs:314
  - E6 → tests/hub-installer.test.mjs:2701; tests/office-plugin-install.test.mjs:214, :283, :558
  - E7 → src/hub/pages.ts:628 `inviteNote`, :630 `sendWith`, src/hub/server.ts:579; tests/hub-mac-pages.test.mjs:449
  - E8 → src/hub/installer.ts:57 `plugin_guide`, src/cli/mac.ts:297 `claudePluginGuide`;
    plugins/pazmo-office/skills/pazmo-hub-upload, pazmo-hub-finish; tests/hub-installer.test.mjs:2780, :2828, :2843;
    tests/mac-skill-copy.test.mjs:117, :147; tests/team-mac-cli.test.mjs:238; tests/office-plugin-install.test.mjs:454, :482
  - E9 → plugins/pazmo-office/scripts/office-manage.sh, plugins/pazmo-office/skills/office-manage/SKILL.md:28;
    src/hub/installer.ts:702 `mac_restart`; tests/hub-installer.test.mjs:1173, :1211, :1256;
    tests/office-plugin-install.test.mjs:558–677
- QA (local, QA 허브):
  - 전체 실행(qa-runner, Fix: yes, 9be11e0에서 시작): 모든 예시 PASS. E9는 첫 실행에서 FAIL(Claude가 해제의 마지막 줄을
    바꿔 말함), 062658f(office-manage 스킬이 실행기의 줄을 하나씩 글자 그대로 말함)로 고친 뒤 QA 허브에서 다시 59 PASS,
    0 FAIL.
  - **[재실행 1]** 리뷰 수정(d625899, 6771c7d) 뒤 53a319e에서: 로컬 스크립트는 E3만 FAIL(Claude가 launch의 첫 줄을
    "새 터미널 창에서 hub.example.test의 Office 설치를 시작했어요. 창에 나오는 안내를 따라 주세요. …"로 바꿔 말함),
    나머지 PASS. QA 허브 `--qa-hub E8-plugin E2 E5 E9-status E9-restart E6-unasked E9-disconnect E6-secrets`: 96 PASS,
    0 FAIL.
  - **[재실행 2]** 8dd8f3d(office-install 스킬도 실행기의 줄을 하나씩 글자 그대로, 앞뒤에 자기 문장 없이 말함)에서: 로컬
    스크립트(E1, E3, E4, E7, U1–U3, a11y) 68 PASS, 0 FAIL. QA 허브 `--qa-hub E8-plugin E2 E5 E9-status E6-unasked
    E9-disconnect E6-secrets`: 87 PASS, 0 FAIL. 아래 표에서 **[재실행]**이 붙은 결과가 이 판입니다.

  | 예시 | 실행 | 결과 | 근거 |
  |---|---|---|---|
  | E1 | script, agent | PASS [재실행] | local run (no-arg run.sh): `PASS E1: the plugin commands: "claude plugin marketplace add syjkim0125/pazmo-agent-office\|claude plugin install pazmo-office@pazmo-agent-office"`, `PASS E1: the sentence for Claude: "https://hub.example.test 허브에 Office 설치해줘"`, plus the order check (line, 복사, 이 명령이 하는 일, then the new section). Agent, built-in browser, member proxy /mac: each click copies its own block: copy-value -> "curl -fsSL https://hub.example.test/install.sh \| sh", copy-plugin -> the two plugin lines, copy-ask -> "https://hub.example.test 허브에 Office 설치해줘" (all 복사됨). The clipboard was stubbed because the pane denies clipboard access; a real Enter fell back to "선택됨 — Cmd+C로 복사". **[재실행 2]** 12 PASS. |
  | E2 | script | PASS [재실행] | QA Hub at 6be475c: `PASS E2: the window: the install line's steps in order: 필요한 프로그램 설치, Office 준비, Claude 로그인, GitHub 로그인, 내 Mac 연결`; `PASS E2: the conversation ... holds neither that code nor the allow address`. First 끝났어: `PASS E2: Claude: "Office 켜짐: 확인 중: Office가 켜지기를 기다리는 중입니다." (the hub's /mac: ... 확인 중 before the turn, 확인 중 after)` and no [허브로 가기]. Second 끝났어 (30 s later): all four rows `통과`, matching /mac, and `PASS E2: said "허브의 /mac에서 [허브로 가기]를 누르세요."`. **[재실행 2]** QA Hub at 8dd8f3d, 21 PASS: `PASS E2: said "<QA 허브>에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."`, `PASS E2: said "허브의 /mac에서 [허브로 가기]를 누르세요."`; after the first 끝났어 Claude said the four rows only (재실행 1 had added "아직 Office가 켜지는 중이라 …" of its own). |
  | E3 | script | PASS [재실행, 고친 뒤] | `PASS E3: the install stopped: record state=stopped step=Office 준비 reason=Office 이미지를 받지 못했습니다. fix=이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요.`; Claude said the step, 이유, 고치는 법 and "다시 시작할까요?"; no window before the yes, then `PASS E3: the yes opened a new terminal window (terminal windows opened: 2)`. **[재실행 1] FAIL**: `FAIL E3: the answer lacks "hub.example.test에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요.": 새 터미널 창에서 hub.example.test의 Office 설치를 시작했어요. …` (both launches). **[재실행 2, 8dd8f3d 뒤]** 15 PASS: `PASS E3: said "hub.example.test에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."` (both launches), `PASS E3: said "고치는 법: 이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요."`, `PASS E3: said "다시 시작할까요?"`. |
  | E4 | script | PASS [재실행] | not a hub: `said "이 주소에서 설치 한 줄을 받지 못했습니다: https://127.0.0.1:<포트>. ..."`; Intel: `said "이 설치는 Apple Silicon Mac에서만 됩니다."`; no Homebrew: `said "Homebrew가 아직 없습니다. ..."` plus the command. 0 windows in each case. **[재실행 2]** 10 PASS, 0 windows in each case. |
  | E5 | script | PASS [재실행] | QA Hub: `PASS E5: the window: 이미 이 허브에 연결된 Mac입니다(<Mac>, <member>) — 다시 짝짓지 않습니다`; `PASS E5: the window asked for no allow: no code and no allow address`; `PASS E5: the same Mac stays on the hub: the Office's Mac id is unchanged and /mac lists it`; four rows `통과` matching /mac, and `said "허브의 /mac에서 [허브로 가기]를 누르세요."`. **[재실행 2]** 15 PASS, the same lines, and `PASS E5: said "<QA 허브>에 Office를 설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."`. |
  | E6 | script | PASS [재실행] | Both QA Hub runs. `PASS E6: none of 5 values (the claude and GitHub test tokens, the member's password, this Mac's token, the codes that allowed this Mac) is in the 47 conversation files` (29 files in the rerun), and the six shape checks are clean. Also passed: the container mounts only its volume and the VM socket; no kit; nothing ran unasked (status / "아니요"); `PASS E6: the install line in the person's terminal, without the plugin: exit 0`. **[재실행 2]** 18 PASS: `PASS E6: none of 5 values … is in the 33 conversation files`, `PASS E6: after "아니요" Claude ran nothing: 알겠습니다. Office는 그대로 두었습니다.` Not run: real login codes (6절). |
  | E7 | script, agent | PASS [재실행] | `PASS E7: the words to send: "초대 링크로 들어온 뒤 Mac의 Claude Code에서 \`https://hub.example.test 허브에 Office 설치해줘\`라고 하면 설치됩니다."`, both 복사 buttons, and the order check. Agent, browser, admin proxy, invite made on /members: copy-value -> "https://hub.example.test/invite/<43-character token>", copy-with -> the 함께 보낼 말 text. Each copy is identical to its block. **[재실행 2]** 9 PASS. |
  | E8 | script | PASS [재실행] | QA Hub at 6be475c: `the window: claude용 ... 안내는 Claude Code의 pazmo-office 플러그인에 있습니다`, no guides in ~/.claude/skills, both guides used from the plugin. Without the plugin the guides go to ~/.claude/skills. With an edited guide: `said "고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-finish/SKILL.md"`. **[재실행 2]** E8-plugin 10 PASS (`PASS E8: ~/.claude/skills has no pazmo-hub-upload ()`); E8-guides-used, E8-no-plugin and E8-earlier-guides not rerun (6절). |
  | E9 | script | PASS [재실행] | First run FAIL: Claude wrote "허브 /mac의 내 Mac 표에서도 이 Mac이 빠졌습니다." instead of the printed line. Rerun at 062658f: `PASS E9: said "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다."`, `PASS E9: the hub's /mac lists this Mac no more`, asked once, "아니요" ran nothing. Status rows match /mac plus `Office 062658f · 허브와 같음`. Restart: "Office 켜짐: 통과" and the team Office pid changed. **[재실행 1]** 53a319e: `PASS E9: the team Office in the container started again (running.json pid and instance: before 221 …, after 614 …)`. **[재실행 2]** 8dd8f3d, 22 PASS: `PASS E9: said "이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?"`, `PASS E9: asked once: the question is not in the answer to "응"`, `PASS E9: said "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다."`, `PASS E9: the hub's /mac lists this Mac no more (0 Mac rows; 연결된 Mac이 없습니다.)`. |
  | U1 /mac line, 복사, list, five step names | script | PASS [재실행] | `PASS U1: 이 명령이 하는 일 and its seven items, in order, as before`, `PASS U1: the list has exactly seven items`, `PASS U1: the five step names as today: 필요한 프로그램 설치, Office 준비, Claude 로그인, GitHub 로그인, 내 Mac 연결` |
  | U2 invite flow, Mac 허용 page | script | PASS [재실행] | `shows "QA 초대 U2님, Pazmo 팀 허브에 초대됐습니다"`; after setting a password, /, /board, /members and /repos all answer 303 to /mac; `shows "72시간 동안 한 번만 쓸 수 있습니다."`; signed out: `shows "로그인하면 이 Mac을 허용할 수 있습니다"`; signed in: `shows ">이 Mac 허용</button>"` |
  | U3 four row names and verdicts | script | PASS [재실행] | `PASS U3: the setup check's four rows in order: Mac 연결됨 Office 켜짐 실행기 준비됨 담당 레포 연결됨`; on the QA Hub, Claude's rows equal /mac's (E2, E5, E9) |
  | U4 container Office apart, tokens in its volume only | script | PASS | `PASS U4: the Office's data is its own volume pazmo-qa-cpi-data in its VM`, `PASS U4: the Mac side ... holds neither the claude nor the GitHub token`; with E6-apart: no Mac folder is mounted in the VM |
  | U5 guides without the plugin | script | PASS | E6-no-plugin: `the terminal: claude용 허브 올리기 안내를 ~/.claude/skills/pazmo-hub-upload에 두었습니다`, and each guide's sha256 is in .pazmo-managed |
  | quality: a11y-scan (/mac) | script | PASS [재실행] | `PASS quality: a11y-scan: /mac (as the member before the setup check): 0 violations found` (Chrome 158, @axe-core/cli 4.14.0) |
  | quality: a11y-scan (invite link page) | script | not run | that page only exists as the answer to the POST /invites form, so it cannot be loaded as a URL, and the repo has no browser test runner |
  | quality: keyboard | agent | PASS | Tab reaches /mac copy-value, copy-plugin, copy-ask and invite copy-value, copy-with. Each shows :focus-visible with a 3px solid outline, fully in the viewport, and no sticky header covers it. Screenshots: /private/tmp/claude-502/s/306809506697/scratchpad/shots/mac-keyboard-copy-ask.jpg, /private/tmp/claude-502/s/306809506697/scratchpad/shots/invite-keyboard-copy-with.jpg |
  | quality: narrow | agent | PASS | At 320 px and at 200 % page zoom (text alone does not grow, per docs/qa.md), document scrollWidth equals clientWidth, every `<pre>` has scrollWidth equal to clientWidth, and nothing passes the right edge. Screenshots: /private/tmp/claude-502/s/306809506697/scratchpad/shots/mac-320px.jpg, /private/tmp/claude-502/s/306809506697/scratchpad/shots/mac-zoom200.jpg, /private/tmp/claude-502/s/306809506697/scratchpad/shots/invite-320px.jpg, /private/tmp/claude-502/s/306809506697/scratchpad/shots/invite-zoom200.jpg |

- 품질: 접근성 위반 0 (기준 0; `/mac`만, 초대 링크 화면은 실행 안 함: 6절) · 키보드 PASS · 좁은 화면 PASS · 상태 해당
  없음 · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0 (기준 0; 이 저장소에 린터 없음) · 하드코딩 글: 해당 없음
  (번역 파일 없음)
- 테스트: 전체 2507/2512 (건너뜀 1), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 4 [8dd8f3d에서. 9be11e0과 6771c7d에서도
  같은 2507/2512와 4개. 4개는 그 파일만 따로 돌려도 실패하고, 6382c15의 사본에서도 실패함: 6절]
- 보안: 고침 0 / 사람 0 / 남김 0, "지적 없음"; 스캐너 ran (기준 6382c15: complete, 새 항목 0; 리뷰 수정 뒤 기준 9be11e0:
  complete, 새 항목 0; 스킬 수정과 이 리뷰 파일 뒤 기준 53a319e: complete, 새 항목 0), security-review ran (신뢰도
  기준을 넘은 항목 0. 셸 문자열 탈출, 설치 한 줄을 받을 때의 TLS, `.command` 파일 권한, 단계 기록의 비밀값, Claude Code
  설정 읽기, 안내 지울 때의 경로, `GET /api/mac/setup`의 토큰 검사, 새 칸의 XSS를 보고 기각)
- 리뷰: (code-review medium, 기준 6382c15) 고침 3 / 사람 1 / 남김 1
  - 고침: src/cli/mac.ts:321, `installed_plugins.json`의 `installPath`가 이 사용자가 열 수 없는 폴더(EACCES)나 파일을
    지나는 경로(ENOTDIR, Node 22)면 `statSync`가 던져 `mac connect`가 "claude용 허브 올리기 안내를 두지 못했습니다"로
    멈추던 것(D12는 "읽지 못하면 플러그인이 없는 것") → d625899, tests/mac-skill-copy.test.mjs:117.
  - 고침: plugins/pazmo-office/scripts/office-manage.sh:30 `said`, 4000바이트를 넘는 줄을 바이트로 잘라 끝 한글이 깨져
    대화로 가던 것. 같은 모양의 office-install.sh `said`(400바이트)·`shown`(200바이트)도 → 6771c7d, 잘린 글자는 뺌,
    tests/office-plugin-install.test.mjs:590.
  - 고침: office-install.sh:152, :156, QA 대역 `PAZMO_QA_TERMINAL`의 거절 문장이 반대로 말하던 것("it is an absolute
    path" → "it is not an absolute path", 실행 파일도 같음) → 6771c7d, tests/office-plugin-install.test.mjs:424.
  - 사람: office-manage.sh:63, 실패가 JSON 거절이 아닐 때 표준 오류의 마지막 줄만 전함(5절).
  - 남김: src/hub/installer.ts:755, `mac restart`가 허브에 묻는 마지막(12번째) 시도가 네트워크 오류면 앞선 "아직" 줄
    대신 그 오류로 끝나고, PROTOCOL_MISMATCH·HUB_BAD_RESPONSE·HUB_TLS_UNTRUSTED도 2분을 기다린다는 지적. D15가 정한
    대로("허브의 거절은 MAC_REVOKED·MAC_NOT_CONNECTED·HUB_TOO_OLD는 바로, 나머지는 마지막 물음 뒤")이고, 바꾸면 D15를
    바꿈.
- QA 스크립트: qa/claude-plugin-installs-office.run.sh, qa/claude-plugin-installs-office.sh (qa-runner: 6be475c)
- QA 고침: 062658f (qa-runner, office-manage 스킬), 8dd8f3d (office-install 스킬, 재실행 1의 E3)

## 5 사람이 정할 것
- 해제가 Office도 지움 (QA가 본 것, E6과 D16): "이 Mac 연결 해제해줘"의 질문은 "이 Mac의 허브 연결과 토큰을
  지웁니다. 진행할까요?"(E9의 문장)뿐인데, 해제는 지금의 `mac disconnect`라 Office 컨테이너도 지우고 Claude가 "이 Mac의
  허브 연결을 끊고 Office를 지웠습니다"라고 전합니다(src/hub/installer.ts:881, office-manage.sh disconnect). E6은
  "사람이 말하지 않았는데 … Office를 지우는 일"을 막습니다. 예시의 실패가 아니라 고치지 않았습니다. 선택: 그대로(D16) /
  질문에 Office 지움도 넣음(E9의 문장을 바꾸는 계획 수정) / 해제가 Office 컨테이너를 남김(office-in-container T8의
  해제를 바꿈). 막는 것 없음.
- 해제·다시 켜기 실패의 말 (리뷰 지적, D16): Mac 명령이 JSON 거절 없이 실패하면 실행기는 표준 오류의 마지막 줄만
  전합니다. `mac disconnect`의 마지막 줄은 "Office 데이터에서 마치지 못했습니다. 위의 메시지를 확인한 뒤 다시
  실행하세요…"라서 사람은 대화에서 볼 수 없는 "위의 메시지"를 확인하라는 말만 듣습니다
  (plugins/pazmo-office/scripts/office-manage.sh:63, src/hub/installer.ts:822, :869). 고치면 D16과 사람이 보는 말이
  바뀌어 고치지 않았습니다. 선택: 그대로 / 표준 오류의 마지막 몇 줄(빈 줄 빼고, `said`를 거쳐)을 전함(Mac 명령과
  colima의 다른 말도 대화로 감) / 고정 문장 "Mac 터미널에서 ~/.pazmo/bin/pazmo-office mac <동작>을 실행해 메시지를
  보세요."를 덧붙임. 막는 것 없음.

## 6 확인하지 못한 것
- E2·E6의 진짜 터미널 창과 진짜 로그인 코드: QA는 창 대역(`scripts/qa-fake-terminal`)과 claude·GitHub 토큰 파일을
  써서 Claude 로그인 코드와 GitHub 한 번용 코드가 생기지 않았습니다. 사람이 해 보기 5–7번을, 믿고 쓰는 Office가 없는
  Mac(또는 macOS 사용자)에서 합니다. 이 Mac의 계정에서 하면 창의 설치 한 줄이 진짜 `~/.pazmo`와 Office를 바꿉니다.
- E1·E7 [복사]의 진짜 클립보드: 브라우저 창이 클립보드를 막아 대역으로 눌렀습니다(각 버튼이 자기 블록을 복사함은
  확인). 사람이 실제 브라우저에서 해 보기 1·2번.
- 초대 링크 화면의 접근성 규칙 검사(`[quality: a11y-scan]`): 실행 안 함. 그 화면은 `POST /invites`의 답으로만 있어
  주소로 열 수 없고, 저장소에 브라우저 시험 도구가 없습니다. 키보드와 좁은 화면은 그 화면에서도 PASS.
- 화면 낭독기(품질 기준): 사람이 `/mac`의 "Claude Code로 설치하기"를 화면 낭독기로 읽고 문장을 복사해 봅니다.
- E1의 두 명령(`claude plugin marketplace add syjkim0125/pazmo-agent-office` …)은 main에 머지해 공개 레포에 올라간
  뒤에만 실제로 됩니다. QA는 이 체크아웃을 마켓플레이스(`--plugin-dir`, 로컬 경로)로 썼습니다. 머지 뒤 확인.
- 플러그인 감지(D12)는 Claude Code 2.1.346이 쓰는 기록 모양으로만 확인했습니다.
- 창이 닫힘을 단계 기록에 `stopped`로 남기는 EXIT trap(D7)은 `/bin/sh`가 bash인 Mac(macOS 기본)에서만 확인했습니다.
- Claude가 실행기의 문장을 바꾸거나 자기 문장을 덧붙이지 않는다는 것은 스킬의 지시(062658f, 8dd8f3d)에 기대며, 모델의
  말이라 실행마다 다를 수 있습니다. 재실행 1에서 E3가 바뀐 문장으로 한 번 실패했고, 고친 뒤 재실행 2의 로컬과 QA 허브
  대화에서는 모두 글자 그대로였습니다. QA 검사는 계획의 문장이 글자 그대로 있는지를 봅니다.
- 기준 커밋에서도 실패하는 시험 4개(Node 24.22.3): tests/claude-plugins.test.mjs "the refusal names each plugin once
  …"(Homebrew의 node 경로 opt/Cellar), tests/hub-design-invariants.test.mjs의 팀 시간대 날짜 2개(ICU), tests/hub-board-
  page.test.mjs "U45". 6382c15의 사본에서 같은 4개가 실패함을 확인했습니다.
- 실제 팀원에게서의 성공 지표와 현장 성능: 출시 뒤.
- E8의 E8-guides-used, E8-no-plugin, E8-earlier-guides는 qa-runner 실행(6be475c 배포)에서만 PASS였고, 리뷰 수정 뒤에는
  다시 돌리지 않았습니다(고친 것은 실행기, 스킬, Office가 Mac에서 도는 `mac connect`의 읽기 오류뿐이고 설치 한 줄은 그대로).

## 7 판단
수락 (syjkim0125, 2026-12-14). 5절의 두 가지(해제가 Office도 지움, 실패할 때의 말)는 그대로 둔다. 모든 결정 유지.

---
Status: Accepted
