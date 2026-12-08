# 최종 리뷰: Epic: kit 기획의 남은 여섯 곳 다듬기

Plan: docs/stories/kit-flow-followups.md
열어 보기: QA 허브 `https://<QA 허브>`(주소는 이 Mac의 `~/.pazmo-probe/qa-hub-url`)가 이 브랜치의 7de2e98(앱 코드는 39091d3과 같음)로 돌고 있습니다(OpenShift 앱 `pazmo-hub-qa`, 비밀번호는 `~/.pazmo-probe/qa-secrets/`). 모델 없이 E2, E4만 보려면 `bash qa/kit-flow-followups.run.sh --serve`(로컬 허브, 시험 PL 세션 경로를 출력)

## 1 의도
- 왜: Epic 1(허브 Story가 레포마다 kit 세션으로 돈다, [최종 리뷰](hub-story-runs-on-kit.review.md))을 수락하며 여섯 곳을 열어 두었다. 작은 작업의 "작은 작업(바로 진행)" 줄이 화면에 안 나온다(Office가 차례의 마지막 말만 넘김, `src/team/kit-session.ts:16`). `team upload`의 거절 문구가 kit 0.5에 없는 `/story-qa`를 가리킨다(`src/team/upload.ts:95`). kit 세션의 시크릿 스캔이 허용 목록 때문에 엔진(gitleaks)을 받지 못해 Story마다 "확인하지 못한 것"으로 남는다(`src/team/kit-proxy.cjs:9`). 한국어 요청에 영어 레포 줄이 하나라도 있으면 레포 나누기 제안 전체가 거절된다(`src/runners/repo-split.ts:21`). 한 담당자에게 두 기획의 몫이 겹치면 뒤 몫이 이유 없이 "시작 대기"에 머문다(`src/hub/kit-plan-store.ts:826`). 실행 담당자가 몫 도중에 그 레포 담당에서 빠지면 그 몫이 멈춘다(`src/hub/kit-plan-store.ts:365`, D14).
- 결과: 여섯 곳 모두 PL이 막히지 않고, 화면에 이유가 보이며, kit가 하려던 확인을 그대로 한다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨 · E7 됨 · E8 됨
- 더한 것:
  - 담당이 바뀌는 동안 그 칸에서 PL의 보내기·계획 승인·최종 리뷰 폼이 사라지고, 칸의 상태 표시가 "PL 차례" 색이 아니다(D8).
  - 다시 시작한 몫이 올리는 브랜치 이름 끝에 `-r<횟수>`가 붙는다(GitHub에 보임, D10).
  - 이미 시작했던 몫이 기다릴 때는 "…레포 몫이 끝나면 이어서 합니다."로 끝난다(D7).
  - 대화에 허브의 줄이 "허브 · 담당 변경"으로 보이고, 앞 세션의 계획·최종 리뷰 글은 칸에서 사라진다(앞서 한 말은 남음, D8).
  - 아직 시작하지 않은 몫은 줄 없이 실행 담당만 바뀐다(D8).
- 뺀 것: 없음

## 2 해 보기
1. (E2) PL Mac에서 `pazmo-office team upload --story docs/stories/kit-flow-followups.md` → "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요"와 이 명령이 옛 story-qa 형식만 받는다는 설명이 보이고, `team upload --guide`에도 `/story-qa`가 없다.   [ ]
2. (E4) 한국어 요청으로 새 kit 기획을 만들어 나누기 제안에 영어 줄이 섞이게 함(`qa/kit-flow-followups.run.sh --serve`의 기획) → 그 줄이 그대로 보이고, 고쳐서 **이대로 시작**이 된다. 기획에 없는 레포 줄이나 빈 줄은 지금처럼 거절된다.   [ ]
3. (E1) QA 허브에서 작은 작업이 될 기획을 하나 시작 → kit 칸에 "작은 작업(바로 진행): …" 줄이 먼저, 이어서 kit의 보고가 kit가 쓴 그대로 순서대로 보인다.   [ ]
4. (E5) 같은 담당자에게 같은 레포 몫이 있는 기획 둘을 차례로 시작 → 뒤 기획 칸에 "같은 담당자의 다른 기획 「<앞 기획 제목>」 레포 몫이 끝나면 시작합니다."가 보이고, 제목을 누르면 앞 기획이 열린다.   [ ]
5. (E3, E8) 4번의 앞 기획을 최종 리뷰까지 → kit 리뷰의 근거에 스캐너가 `ran`(partial 아님)으로 있고, "확인하지 못한 것"에 시크릿 스캔·엔진 받기 줄이 없다.   [ ]
6. (E6) 진행 중인 몫의 실행 담당자를 관리자가 그 레포 담당에서 뺌 → 칸에 "실행 Office: <새 담당>"과 "담당이 바뀌어 <새 담당> Office에서 처음부터 다시 시작합니다."가 보이고 PL 폼이 없다. 새 담당 Office가 기준 브랜치에서 첫 요청부터 다시 돈다.   [ ]
7. (E7) 그 레포의 담당을 모두 빼거나 회수 → "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다."가 보이고, 담당을 다시 정하면 6번처럼 이어진다.   [ ]
8. 화면 읽기 프로그램으로 1, 4, 6번의 줄(E1, E5, E6)을 읽어 본다.   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D10. Hub의 401(링크 무효)을 몫을 잃은 것으로 보고 진행 중인 차례를 멈추고 push하지 않음으로 정함 (401을 재연결 대상으로 두고 다시 시도하는 것 대신). 틀렸다면 담당은 그대로인데 Mac만 다시 짝지은 뒤 진행 중이던 kit 차례가 끝나지 않고 멈춘 것이 보임. 확인: 해 보기 6번(앞 담당 Office 로그 `the Hub no longer gives it to this Office (401 …)`). 리뷰 지적 3이 이 결정과 걸린다(5절).   유지
- D4. kit 컨테이너의 `/tmp`에서 프로그램을 실행할 수 있게 함(`exec`) (TMPDIR을 세션 홈으로 돌리는 것 대신). 틀렸다면 엔진이 이미지에 있는데도 스캐너가 시크릿 스캔 실패를 말함. 확인: 해 보기 5번.   유지
- D6. 레포 나누기에서 줄의 언어 검사를 없앰(Epic 1 D24를 바꿈, 프롬프트는 여전히 요청의 언어를 요구) (요청 언어 단어가 하나도 없는 줄만 거절하는 것 대신). 틀렸다면 한국어 요청의 나누기 제안이 자주 영어로 나옴. 확인: 해 보기 2번.   유지
- D8. 담당이 바뀐 몫은 다음 리스 호출(새 담당 Office의 `kit-share-next`나 그 Office가 잡은 다른 몫의 heartbeat) 때 새 세션으로 처음부터 시작하고, 앞 세션의 계획·최종 리뷰·계획 승인은 지움 (관리자가 담당을 바꾸는 순간 옮기는 것; 앞 계획을 남기는 것 대신). 틀렸다면 담당 변경 뒤에도 칸이 앞 담당을 실행 Office로 말하거나 앞 계획에 계획 승인을 누를 수 있음. 확인: 해 보기 6번.   유지
- D3. Office 이미지에 gitleaks 8.30.1, opengrep 1.31.0(linux arm64)을 넣고 차례마다 세션 홈 `.pazmo/bin/linux-arm64`를 그 폴더로 링크 (허용 목록에 GitHub를 더하는 것(S3a, 거절됨) 대신). 틀렸다면 kit 최종 리뷰의 스캐너 줄이 `ran, partial`이거나 확인하지 못한 것에 엔진이 나옴. 확인: 해 보기 5번.   유지
- D5. 이미지의 엔진 고정 버전은 kit가 쓰는 스캐너 버전(@pazmo/cli 0.1.3)과 함께만 바뀜, 대체 경로 없음 (스캐너가 내려받게 두는 것 대신). 틀렸다면 kit 업데이트 뒤 리뷰에 시크릿 스캔이 다시 "확인하지 못한 것"으로 나옴. 확인: kit 버전을 올린 뒤 해 보기 5번.   유지
- D7. 기다리는 줄의 앞 기획 제목과 링크를 모든 멤버에게 보임 (그 기획 PL에게만 보이는 것 대신). 틀렸다면 앞 기획이 취소되었거나 그 Office가 꺼졌는데도 줄이 남음. 확인: 해 보기 4번.   유지
- 나머지: docs/stories/kit-flow-followups.decisions.md

## 4 근거
- 예시:
  - E1 → `src/team/kit-session.ts:1266`(차례의 말 모으기), `src/team/kit-lane.ts:113`(`kitBefore`), `src/hub/kit-plan-store.ts:1043`(`before` 저장); tests/team-kit-session, team-kit-lane, hub-kit-plan-store, hub-kit-plan-pages "S1a, E1"
  - E2 → `src/team/upload.ts:95`(`KIT_STORY`), `skills/pazmo-hub-upload/SKILL.md`; tests/team-upload, hub-upload-office
  - E3, E8 → `deploy/office/Dockerfile:130`(scan-engines 단계), `src/team/kit-session.ts:1046`(`linkScanEngines`), `:846`(`/tmp` exec); tests/team-kit-session "S3b, S7, E3, E8", tests/office-image "S3b, S7, E3"
  - E4 → `src/runners/repo-split.ts:103`(`acceptRepoSplit`, 언어 검사 없음); tests/team-kit-splitter "S4, E4"
  - E5 → `src/hub/kit-plan-store.ts:716`(`#behind`), `src/hub/kit-plan-pages.ts:143`; tests "S5a, E5", tests/hub-kit-plan-store "S6c, E6, S5a"
  - E6, E7 → `src/hub/kit-plan-store.ts:411`(`#successor`), `:438`(`#restart`), `:980`(`#adopt`, `kit-share-next`와 heartbeat에서), `src/hub/kit-plan-pages.ts:299`; `src/team/kit-lane.ts`(401은 몫을 잃음, push 전 리스 확인); tests "S6c, E6", "S6c, E7", "S6c, E6, E7"
  - 엔진 고정값: `GITLEAKS_SHA256_ARM64`, `OPENGREP_SHA256_ARM64`가 GitHub 릴리스 자산의 sha256(API의 digest)과 같고, 이 Mac npx 캐시의 @pazmo/cli 0.1.3 안의 고정값과도 같음. 0.1.3은 `~/.pazmo/bin/<platform>-<arch>/`에서 `gitleaks`+`VERSION`, `opengrep`+`opengrep.VERSION`을 찾고 gitleaks를 `os.tmpdir()` 아래로 복사해 실행함(D4의 근거).
- QA (local + QA 허브 `pazmo-hub-qa`): 전체 실행은 420ecc2, 리뷰 수정(39091d3) 뒤 E5–E7 재실행은 7de2e98
  | 예시 | 실행 | 결과 | 근거 |
  |---|---|---|---|
  | E1 | script | PASS | `PASS E1: 3 kit rows; the small-work line (row 1) before the report (row 3): 작은 작업(바로 진행): \`Bye, ${name}!\` → \`Goodbye, ${name}!\` (src/greet.js 한 …` (기획 B). kit 세션 기록의 말 3개가 화면에 그대로 같은 순서로 있음. 기획 C도 같음: `9 kit rows; the small-work line (row 1) before the report (row 8)`. C에서는 kit가 줄을 "작은 작업 (small, 대화 중 확인 요청 없음) … 오늘 → 이후"로 썼음(문구는 kit가 정하고 화면은 그대로 보임). |
  | E2 | script | PASS | `PASS E2: the refusal shows "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요"`, `PASS E2: the refusal has no "/story-qa"`, `PASS E2: team upload --guide has no "/story-qa"` (`bash qa/kit-flow-followups.run.sh` exit 0, PASS 24; 수정 뒤 재실행도 PASS 24, exit 0) |
  | E3 | script | PASS | 기획 A의 kit 최종 리뷰: `보안: 지적 없음; 스캐너 ran (complete: true, limitations 없음, new 항목 0건)`, `## 6 확인하지 못한 것 - 없음`. `PASS E3: the final review has no "ran, partial"`, `확인하지 못한 것 has no "시크릿"/"gitleaks"/"opengrep"/"엔진"`. 기획 C의 kit 스캐너 출력도 `{"complete": true, "limitations": [], "new": []}` |
  | E4 | script | PASS | `PASS E4: the plan page's app-be line shows "value="Add the order history API.""`, `PASS E4: 이대로 시작 with the changed line answered 303`, `PASS E4: the plan page of the unknown line shows "not a folder of packet.repos"`, `PASS E4: the plan page of the empty line shows "text: empty"` (수정 뒤 재실행도 PASS) |
  | E5 | script + agent | PASS | 재실행(7de2e98): `PASS E5: the waiting box shows "같은 담당자의 다른 기획 「 fe 이름 상수 옆에 버전 상수 더하기 (QA kit-flow-followups 재확인 기획 X, 같은 담당자의 앞선 기획 제목을 길게 적어 둠) 」 레포 몫이 끝나면 시작합니다."`, `PASS E5: the waiting box's link shows "<a href="/plans/929b4e6e-bee4-4864-802b-a9ab6fdb8908">"` (담당 변경 직후 Y, X는 최종 리뷰에서 PL을 기다림). 전체 실행: `<span class="ln">같은 담당자의 다른 기획 「<a href="/plans/fce65c85-…">결제 결과에 처리 시각을 넣고 … (QA kit-flow-followups 긴 제목 확인용 기획 A)</a>」 레포 몫이 끝나면 시작합니다.</span>`, qa-member2로 봐도 같음 |
  | E6 | script + agent | PASS | 재실행(7de2e98), 담당 변경 중(R1): 변경 전 `<span class="pill need">kit 대화</span>`와 보내기 폼 → qa-member2를 fe에서 뺀 직후 `<span class="pill run">kit 대화</span>`, PL 폼 없음; `PASS E6: the box shows "실행 Office: PL Office"`, `PASS E6: the box shows "담당이 바뀌어 QA 피엘 Office에서 처음부터 다시 시작합니다."`, `PASS E6: no PL form while the share moves`. heartbeat로 넘겨받기(R2): 17:09:36 변경, 17:09:47에 넘겨받음; Y 순서: 요청과 kit 질문, `허브 · 담당 변경 · 방금 담당이 바뀌어 QA 피엘 Office에서 처음부터 다시 시작합니다.`, 이어서 `같은 담당자의 다른 기획 「 fe 이름 … 기획 X … 」 레포 몫이 끝나면 시작합니다.`, `pill run 시작 대기`, 폼 없음. 기준 브랜치에서 다시: `prepared pazmo-story-test-fe on 39ba513`(`qa/hub-story-runs-on-kit` head), `PASS E6: the conversation shows "허브 · 담당 변경"`, `PASS E6: the conversation after the Hub's line shows "/pazmo-story-to-dev:story"`; 첫 차례 EAI_AGAIN 실패, 다시 하기 뒤 turn 3이 최종 리뷰까지. 전체 실행: qa-member2 Office 로그 `the Hub no longer gives it to this Office (401 UNAUTHORIZED)`, push 없음; 수락 뒤 PR fe#4 head `story/title-validate-and-titlewords-7942ef42-r1` |
  | E7 | script + agent | PASS | 재실행(7de2e98): `PASS E7: the box shows "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다."`, `PASS E7: no PL form while no one owns the repo`, 칸 `실행 Office: 담당 QA 담당4`, pill `run 시작하는 중`. qa-member2를 fe 담당에 더한 뒤 `실행 Office: 담당 QA 팀원 … 담당이 바뀌어 QA 팀원 Office에서 처음부터 다시 시작합니다.`, 대신 도는 Office의 `kit-share-next`가 `turn 2 restarts 1`. 전체 실행: 담당을 PL로 정하자 PL Office가 `leased (turn, turn 2)` → `prepared pazmo-story-test-fe on 39ba513` → `turn 2 starts (start)`; D11(같은 담당이 다시 담당이 되면 같은 세션을 이어 감)도 확인 |
  | E8 | script | PASS | `PASS E8: the kit proxy allows only ["api.anthropic.com","registry.npmjs.org","github.com"]`, `PASS E8: the kit session's engines shows "/usr/local/lib/pazmo-office/scan-engines/linux-arm64 8.30.1 1.31.0"`. 세션 홈 `.pazmo/bin`에는 이미지로 가는 링크만 있고 내려받은 엔진 없음. kit 컨테이너 `/tmp`는 `rw,exec,nosuid,nodev` |
  | Unchanged: 허용 목록 H2 | script | PASS | E8 줄과 같음. `src/team/kit-proxy.cjs`는 diff에 없음 |
  | Unchanged: PL이 답하고 승인, 나누기 → 레포별 세션 → 수락 → 머지 | agent | PASS | 기획 A: 계획 승인 → 최종 리뷰 → 수락 → `merged into qa/hub-story-runs-on-kit (…/pazmo-story-test-be/pull/21)`. 기획 C: fe#4 머지 |
  | Unchanged: 이미 진행 중인 kit 기획 | agent | PASS | 배포 뒤 보드에 Epic 1의 두 기획이 그대로 "최종 리뷰"(그 뒤 정리를 위해 취소) |
  | Unchanged: `team upload`가 옛 story-qa 형식 Story를 받음 | script | PASS | `PASS Unchanged: team upload took the story-qa Story past its Story checks ("code":"GIT_FAILED")` (Story 검사 통과 뒤 시험 원격 example.test에서 git 단계 실패) |
- 품질: 접근성 위반 0 (기준 0; axe 4.14.0, `/plans/<id>`의 E1, E5, E6 두 상태, E7, 420ecc2) · 키보드 PASS (E5 링크와 E1 폼까지 Tab, outline 3px solid; E7은 폼 없음) · 좁은 화면 PASS (320 px, page zoom 2, `hscroll:false`, 잘린 글 없음; E5 긴 제목, E7, E1 여러 말) · 상태 해당 없음 · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0 (이 저장소에는 따로 린터가 없음). 접근성·키보드·좁은 화면은 R1 수정 전(420ecc2)에 쟀고, R1은 pill 색 class만 바꿈
- 테스트: 전체 2419/2420 통과, 1 건너뜀, 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0 (수정 뒤 7de2e98, Node 24; 수정 전 420ecc2는 2418/2419)
- 보안: 지적 없음; 스캐너 ran (7035ca5 기준 complete: true, limitations 없음, new 0건; 수정 커밋만 6fa7011 기준으로 다시 돌려 new 0건), security-review ran (후보 0건)
- 리뷰 (code-review medium, 5건): 고침 2 / 사람 판단 1 / 남김 2
  - 고침 R1 `src/hub/kit-plan-store.ts:693`: 넘겨지는 몫의 view가 `waitingOn: "pl"`을 그대로 내보내 PL에게 "PL 차례" 색 pill이 보이는데 폼은 없고 POST는 거절됨 → 담당 변경 중에는 `"office"` (39091d3)
  - 고침 R2 `src/hub/kit-plan-store.ts:946,970`: 넘겨받기가 `shareNext`에서만 돌아, 새 담당 Office가 같은 레포의 다른 기획 몫을 잡고 PL을 기다리는 동안(며칠일 수 있음) 넘겨받지 못하고 S5a 줄도 안 보임 → heartbeat도 `#adopt` 호출, D8 글 고침 (39091d3)
  - 사람 판단 R3 `src/team/kit-lane.ts:86-88`: 모든 401을 몫을 잃은 것으로 봄 → 5절
  - 남김 R4 `src/team/kit-session.ts:1284`: 마지막 말이 스트림 이벤트 두 개로 오고 claude의 result가 둘을 합친 글이면 앞 조각이 두 번 보일 수 있다는 지적. 확인하지 못함: 실제 kit 차례(E1의 기획 B, C)에서 세션 기록과 화면이 같은 순서·같은 글이었고 중복이 없었음
  - 남김 R5 `src/team/kit-lane.ts:310`: push 전 heartbeat가 OK를 받은 직후에 넘겨받기가 일어나면 앞 세션 브랜치가 origin에 올라갈 수 있음. 보고는 거절되고 `-r<n>` 덕분에 새 담당의 push와 부딪치지 않음(D10이 받아들인 남은 틈)
- QA 스크립트: qa/kit-flow-followups.sh (`QA_PART=live` 단계 e1, e3, e5, e6-status, e6, e7, e8), qa/kit-flow-followups.run.sh

## 5 사람이 정할 것
- F1 (T3) 이미지가 opengrep(LGPL-2.1), gitleaks(MIT) 바이너리를 그대로 싣는데, 이미지의 THIRD_PARTY_NOTICES.md는 이미 싣는 gh, codex exec-server, docker client, Claude Code도 적지 않음. 선택: (a) 지금처럼 둠; (b) 싣는 프로그램마다 버전·라이선스·소스 링크를 적는 절을 더함(opengrep은 v1.31.0 소스); (c) (b)에 더해 라이선스 파일을 엔진 옆에 복사. 막는 것: 없음. 머지 뒤 허브 이미지 배포에 고지가 따라가는지를 정함.
- F2 (T6) 수락된 몫의 머지가 남았거나 실패해 다시 하기를 기다리는 중에 실행 담당이 레포나 팀에서 빠지면 머지되지 않음(그 Office만 머지하는데 링크가 무효). 칸은 "실행 Office가 머지하고 있습니다"에 머묾. 이번 작업 전부터 그랬음(머지 흐름은 Unchanged). 선택: (a) 둠, 관리자가 다시 담당으로 정하거나 PR을 손으로 머지; (b) 지금 담당 Office가 이미 올라간 브랜치의 PR을 찾아 머지, 브랜치가 없으면 머지 실패로 표시; (c) 허브가 그런 머지를 실패로 표시하고 PL에게 손 머지를 안내. 막는 것: E6, E7은 막지 않음.
- 리뷰 R3 [결정과 충돌: D10] `src/team/kit-lane.ts:86-88`의 `lost()`가 모든 401을 "몫을 잃음"으로 봄. 401은 링크 토큰이 무효일 때 나므로(`link-api.ts:287`), 담당은 그대로인 팀원이 Mac만 다시 짝지어도 앞 링크가 401을 받고 진행 중인 kit 차례(몇 시간일 수 있음)가 멈추며 끝난 차례의 보고도 버려짐. 이전에는 relink로 보고 다시 시도했음. D10은 401을 lease-lost로 정했고 세션 폴더는 남기지만, 진행 중인 차례를 멈추는 비용은 적지 않았음. 선택: (a) D10대로 두고 이 비용을 D10에 적음; (b) 허브가 담당 변경으로 끊었을 때만 따로 코드를 보내고 그때만 몫을 잃은 것으로 봄(링크 API에 새 응답이 생기므로 롤아웃 양방향 호환을 따져야 함); (c) 401이면 링크를 다시 읽어 한 번 더 시도한 뒤에만 놓음.
- QA가 본 기존 문제(이 브랜치가 바꾸지 않은 곳, Unchanged 밖): 팀에서 회수된 팀원이 `/repos`에 여전히 담당자로 보임(`src/hub/store.ts:633`), 마지막 담당 검사(LAST_OWNER)가 회수된 팀원도 셈(`src/hub/store.ts:684`). 회수된 팀원이 유일한 담당이면 화면은 담당이 있는 것처럼 보이고 칸은 E7 줄을 보임. 따로 고칠지 정할 것.
- `team upload`가 Story 형식보다 Mac 링크를 먼저 검사해, 연결되지 않은 PL에게는 kit 0.5 거절 문구 대신 UPLOAD_LINK가 먼저 보임(이번 작업 전부터 그랬음). 순서를 바꿀지 정할 것.

## 6 확인하지 못한 것
- 화면 읽기 프로그램으로 E1, E5, E6 줄 읽기: 사람이 해 보기 8번으로 함.
- 품질 기준 세 개(접근성, 키보드, 좁은 화면)는 R1 수정 전 420ecc2에서 쟀음. 수정 뒤 재실행은 E5–E7 동작만 봤고 품질 검사는 다시 돌지 않았음(R1은 pill의 class `need` → `run`만 바꿈).
- E7의 "담당이 생기면 이어진다"는 재실행에서 대신 도는 Office(링크 API만 부르는 시험 도구)가 넘겨받았고 실제 kit 차례는 돌지 않았음. 실제 Office로 이어진 것은 전체 실행(420ecc2)에서 PL Office로 확인함.
- 다시 시작한 몫의 첫 kit 차례가 두 번(전체 실행 기획 D, 재실행 Y) `CLAUDE_SERVER_ERROR`(`EAI_AGAIN`, DNS)로 실패했고 다시 하기로 이어졌음. 이 Mac의 네트워크인지, 다시 시작할 때 kit 프록시가 뜨는 순서 문제인지 가리지 못함(차례마다 kit 컨테이너가 지워져 로그 없음). 실제 팀 환경에서 다시 시작한 몫의 첫 차례가 자주 실패하는지는 출시 뒤에만 알 수 있음.
- 담당을 다시 받은 PL Office가 fe를 다시 연결하는 데 약 8분 걸렸고, 그동안 칸은 "…Office에 pazmo-story-test-fe가 연결되지 않았습니다…"를 보였음(이 브랜치 범위 밖, 원인 추적 안 함).
- `qa/kit-flow-followups.sh:41`의 `e6-status` 단계는 "실행 Office: PL Office"로 고정되어 있어 PL이 아닌 담당으로 넘어가는 경우는 스크립트가 FAIL을 냄. 그 경우는 에이전트가 화면으로 확인함.
- 회사 허브 배포와 팀원 Office의 새 이미지 받기는 머지 뒤 따로(O4): 실제 팀에서 이미지 크기·받는 시간이 늘어난 정도(Must not get worse)는 출시 뒤에만 알 수 있음.
- QA 허브는 7de2e98로 계속 돌고, 회수된 시험 팀원 qa-member3, QA 담당4가 남아 있음. 시험 VM과 시험 홈은 지웠음.
- 성공 지표(시크릿 스캔이 "확인하지 못한 것"에 나오는 Story 수, 하루 넘게 이유 없이 "시작 대기"인 몫)는 출시 뒤에만 잴 수 있음.

## 7 판단
수락 (2026-12-09, 사람: "수락"). 3절의 결정은 모두 유지. 5절의 항목(F1, F2, R3, 팀에서 빠진 팀원의 담당 표시, `team upload`의 검사 순서)은 이 수락에서 고르지 않았으므로 열린 채 남는다.

---
Status: Accepted
