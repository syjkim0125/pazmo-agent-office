# 최종 리뷰: 팀원 Office는 설치가 끝난 이미지 안에서 돌고, 팀원 Mac 환경의 영향을 받지 않는다

Plan: docs/stories/office-in-container.md
열어 보기: `bash qa/office-in-container.run.sh --serve` (docs/qa.md의 QA 허브와 시험 홈; 설치 한 줄과 설치 확인 네 칸까지 하고 허브 주소와 시험 로그인을 찍음). QA 허브는 060e77e(최종 리뷰 수정 반영) 코드로 떠 있고, 알리는 Office 커밋은 HEAD다. `oc login --web`이 필요하다.

고쳐서 수락(2026-12-02) 뒤 다시 만든 것: H6(F1)·H7(F3)·H8(F4)·H9(E5 빈틈)·H10(샌드박스 확인)·H11(E10 보드 `머지 중`), 그 리뷰 지적 4건, QA 5차에서 나온 다시 연결 때 GitHub 로그인(D35). 아래 QA 표의 5차·6차 줄이 그 재실행 결과다.

## 1 의도
- 왜: 그래서 Office가 Mac마다 다르게 멈췄다(2026-11-26~27). 옛 Docker 설정 때문에 VM 준비가 실패했고(#113), 팀원 Mac의 claude가 남긴 플러그인 캐시 파일 때문에 claude 역할이 모두 막혔고(#114), 설치 한 줄을 다시 실행해도 켜진 Office가 옛 코드로 계속 돌았다.
- 결과: 팀원 Mac에는 Colima와 docker만 깔린다. Office와 claude·git·gh는 버전이 고정된 이미지 안에서 돌고, 팀원은 claude와 회사 GitHub에 한 번 로그인만 한다. 버전은 허브가 정한 이미지로 맞춰진다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 일부: 일하지 않는 옛 Office 옮기기와 일하는 중 거절은 시험 홈(가짜 launchctl)에서 됨, 실제 지금 방식 Mac에서는 사람이 확인(6절) · E5 됨 · E6 일부: 로그인 자동 시작 스크립트로 다시 켜지는 것은 봄, 실제 재부팅은 사람이 확인(6절) · E7 됨 · E8 됨 · E9 됨 · E10 됨
- 더한 것: PL의 Mac 쪽 명령 `~/.pazmo/bin/pazmo-office team upload|finish`와 claude 안내(H5, D19, D20) · 해제·되돌리기 명령 `mac disconnect|uninstall`(D18) · 실행기가 준비 안 된 Mac을 `쉬는 중(실행기 준비 안 됨)`으로 보임(D27) · 팀 기획의 AI 차례 한도 240초 → 600초(D26) · Office 기록을 `docker logs`에도 냄(D28) · Office 커밋 작성자를 Mac의 git 것으로 넣음(D29) · QA 전용 `PAZMO_QA_` 설정(D21) · 긴 단어가 줄바꿈되는 좁은 화면 표 규칙이 `/team`·`/account` 표에도 적용(D31) · 켜진 Office가 새 회사 인증서를 허브 호출 전에 다시 읽음(리뷰 지적, 6a1e415)
- 뺀 것: 없음

## 2 해 보기
1. QA 허브를 HEAD로 다시 배포한 뒤, 시험 홈에서 `/mac`의 설치 한 줄 실행 → 단계가 `필요한 프로그램 설치` → `Office 준비` → `Claude 로그인` → `GitHub 로그인` → `내 Mac 연결` 순으로 나오고, 끝에 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`; `/mac` 네 칸 통과 (E1, E9)   [ ]
2. 허브에서 새 Story 기획 시작 → 그 Office가 가져가 `AI 질문` 단계 (E2)   [ ]
3. 허브의 `PAZMO_OFFICE_COMMIT`을 다른 커밋으로 바꿔 재배포 → 몇 분 안에 `/mac`·`/team` Mac 줄이 `Office <새 커밋> · 허브와 같음` (E3)   [ ]
4. 시험 VM에서 claude 토큰 파일 삭제 → `실행기 준비됨`이 `아직: claude 토큰이 없거나 만료됐습니다…`와 설치 명령; 설치 한 줄 다시 실행 → 통과 (E5)   [ ]
5. 실제 지금 방식으로 설치된 팀원 Mac(일하지 않음)에서 새 설치 한 줄 → `이미 이 허브에 연결된 Mac입니다 … 다시 짝짓지 않습니다`, 옛 LaunchAgent `com.pazmo.office` 없어짐, 네 칸 통과 (E4)   [ ]
6. 그 Mac을 재부팅하고 로그인 → 몇 분 안에 `Office 켜짐` 통과 (E6)   [ ]
7. 팀원 Office의 Task 하나가 멈추게 함 → Task 화면 "자세한 이유" 끝 줄 `Office <짧은 커밋>` (E7)   [ ]
8. 시험 VM에서 토큰 파일 삭제 직후 새 기획 시작 → 가져가지 않고 `/mac`에 1분 안에 토큰 문구; `/me`의 쉬는 중 문구가 `내 Mac 화면`(링크)을 가리킴 (E5, H6)   [ ]
9. `/mac`을 320px로 → 내 Mac 표가 줄마다 쌓이고 `해제`가 잘리지 않음 (H7)   [ ]
10. `~/.pazmo/bin/pazmo-office mac disconnect` → 토큰·gh 로그인·작성자 삭제, 그 뒤 설치 한 줄 → GitHub 로그인까지 되고 Task를 가져감 (E9, H8, D35)   [ ]
11. PL Mac의 claude에서 "Story N 결과 승인해줘" → 보드 카드 `승인 대기` → `머지 중` → `완료` (E10)   [ ]
12. PL Mac의 claude에서 "허브에 올려줘" / "Story N 결과 승인해줘" → 보드에 Story가 열림 / Story 화면 `결과가 승인됐습니다` (Unchanged, H5)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 이미지는 main 머지 때 GitHub Actions가 `ghcr.io/syjkim0125/pazmo-office:<커밋>`(arm64)에 올림 (회사 레지스트리 대신). 틀렸다면 팀원 Mac이 이미지를 못 받음. 확인: 첫 머지 뒤 Actions 실행과 패키지 공개 설정.   유지
- D1. 회사 인증서는 이미지에 넣지 않고 Mac 시스템 키체인에서 읽어 넘김. 틀렸다면 회사 네트워크에서 `아직: 회사 인증서가 없어…`. 확인: QA Q7d.   유지
- D14. 옮기기는 Mac 쪽 옛 데이터(clone, `mac-link.json`, `~/.pazmo/office`, node@24)를 지우지 않음. 틀렸다면 디스크가 남음 / 되돌리기가 안 됨. 확인: 해 보기 5번.   유지
- D15. Office가 일 없을 때 스스로 컨테이너를 바꾸고, 150초 안에 안 뜨면 옛 것으로 되돌림. 틀렸다면 Mac 줄이 `새 버전으로 바꾸지 못해 다시 시도함`에 머묾. 확인: QA Q3·Q4.   유지
- D29. 커밋 작성자는 Mac의 git `user.name`·`user.email`, 없으면 gh 계정 이름과 noreply 주소. 틀렸다면 Task 커밋의 작성자가 사람마다 예전과 달라짐. 확인: 해 보기 1번, 시험 repo 커밋 작성자.   유지
- D26. 팀 기획 AI 차례 한도 600초. 틀렸다면 멈춘 기획이 늦게 실패로 보임. 확인: QA 1차 기록(컨테이너 212초, Mac 233초).   유지
- D18/D32/D34. `mac disconnect`·`uninstall`은 Office를 멈춘 뒤 토큰·gh 로그인·커밋 작성자를 먼저 지우고(그다음 허브 해제), VM·볼륨(clone)·이미지는 남김. 틀렸다면 해제 뒤 Mac에 Office 데이터가 남음. 확인: 해 보기 10번.   유지
- D33. 보드의 `머지 중`은 새 상태를 저장하지 않고 허브의 승인 기록에서 읽고, 카드는 머지가 끝날 때까지 승인 대기 칸에 남음. 틀렸다면 칸과 글자가 어긋나 보임. 확인: 해 보기 11번.   유지
- 나머지: docs/stories/office-in-container.decisions.md

## 4 근거
- 예시: E1 `src/hub/installer.ts` 설치 단계, `tests/hub-installer.test.mjs`; E2 `src/runners/claude-controller.ts`(토큰 환경 변수), `tests/container-runner.test.mjs`; E3 `src/team/office-update.ts`, `src/hub/pages.ts` 버전 줄, `tests/office-update.test.mjs`; E4 `src/hub/installer.ts` 옮기기, `tests/hub-installer.test.mjs` "the earlier Office is stopped…"; E5 `src/hub/setup.ts` `runnerReason`, `tests/hub-setup.test.mjs`; E6 `com.pazmo.office.container`·`~/.pazmo/office-start.sh`, `tests/team-launch-agent.test.mjs`; E7 멈춘 이유 끝 줄, `tests/planning-failure-detail.test.mjs`; E8 `deploy/office/Dockerfile`, `tests/office-image.test.mjs`; E9 `tests/container-setup.test.mjs`, QA Q11; Unchanged(Task 넘기기) `src/team/branch.ts` `NO_AUTHOR_REASON`, `tests/team-branch.test.mjs` "D29: …"
- 예시(최종 리뷰 수정): E5 빈틈 `src/team/office.ts` `runnersUsable`, `tests/team-office.test.mjs` H9 시험; E9/H8 `src/runtime/container.ts` `forgetContainerLogins`, `tests/container-setup.test.mjs` "H8: …"; D35 `src/cli/mac.ts` `logInOwnHosts`, `tests/team-mac-cli.test.mjs`; E10 `src/hub/board-pages.ts` `storyWord`, `tests/hub-board-page.test.mjs` "E10: …"; H6 `src/hub/story-pages.ts` `waitText`; H7 `src/hub/pages.ts` 내 Mac 표, `tests/hub-mac-pages.test.mjs`
- QA (local: 시험 홈과 Colima 시험 VM, OpenShift의 QA 허브; 3차는 커밋 12a33a7·85ae9e9 이미지, 4차는 b6eaf6b(D29 수정 뒤), 5차는 060e77e(최종 리뷰 수정, QA 허브도 그 코드), 6차는 de2110c(D35)):

| 시나리오 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 (Q1) | script | PASS | `PASS Q1 install: step "필요한 프로그램 설치" at line 2` … `"내 Mac 연결" at line 68`, `exit 0`, `PASS Q1 brew: nothing new besides colima, docker`, `/mac` 네 칸 `통과`. TLS 검사하는 이 Mac 네트워크에서 실행. (3차, 4차) |
| E1, 작성자 복사 (4차) | agent | PASS (HEAD 설치 한 줄) / 실행 안 함 (QA 허브의 줄) | HEAD의 설치 한 줄을 QA 허브에 대고: `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`, 컨테이너 `user.name`·`user.email`이 Mac의 git 작성자와 같음, 값은 터미널에 안 나옴. QA 허브의 `/install.sh`는 D29 앞 커밋이라 그 줄이 없음(`diff`는 D29 블록만). |
| E2 (Q2, Q16) | script | PASS | `PASS Q2 /plans/91e221f5-…: 2/5단계 · AI 질문 질문`, `PASS Q16 docker logs: no apiKeySource block`. 4차: 첫 시도 `AI의 답을 읽지 못했습니다 … terminal report missing (stdout 11619 bytes)`, 다시 시도 한 번에 `posted questions`. |
| E3 일 없음 (Q3) | script | PASS | 13:55:33 허브를 B로. 13:57:49까지 `PASS Q3 /mac: Office 85ae9e9 · 허브와 같음`, `/team` 같음, docker logs `Office를 12a33a7에서 85ae9e9로 바꿉니다` / `바꿨습니다`. |
| E3 일하는 중 (Q4) | script | PASS (두 번째 시도) | `PASS Q4 /mac: Office 12a33a7 · 일이 끝나면 새 버전으로 바뀜`, `/team` 같음, 그 뒤 `PASS Q4 /mac: Office 85ae9e9 · 허브와 같음`. 첫 시도는 일이 바꾸기와 같은 초에 끝나 창을 놓침. |
| E4 (Q5, Q6) | person | 실행 안 함 | 실제 지금 방식 Mac에서 최종 리뷰 때 (사람의 결정 2026-12-02). 시험 홈의 가짜 launchctl 옮기기는 QA 1차에서 봄. |
| E5 a 이미지 없음 (Q7a) | script | PASS | `아직: Office 이미지가 없습니다. Mac 터미널에서 아래 설치 명령을 다시 실행하세요.`와 설치 명령; 300초 동안 기획 안 가져감; 설치 한 줄 뒤 `통과`, `AI 질문`. |
| E5 b 토큰 삭제 (Q7b) | script | PASS (두 번째 시도) | `아직: claude 토큰이 없거나 만료됐습니다…`와 명령; 300초 안 가져감; 고친 뒤 `통과`. 첫 시도: 끊은 직후 시작한 기획을 가져가 `posted failed`. |
| E5 c 지어낸 토큰 (Q7c) | script | PASS | 같은 문구와 명령; 300초 안 가져감; 고친 뒤 `통과`. |
| E5 d 회사 인증서 없음 (Q7d) | script | PASS | 설치가 `CLAUDE_CA`로 끝남; `아직: 회사 인증서가 없어 Claude에 연결하지 못합니다…`; 300초 안 가져감; 고친 뒤 `통과`. |
| E6 (Q8) | person | 실행 안 함 | 실제 재부팅은 최종 리뷰 때. 세션이 다시 시작될 때 멈춘 시험 VM이 `~/.pazmo/office-start.sh`로 다시 켜져 `Office 켜짐` 통과(재부팅 확인은 아님). |
| E7 (Q9) | script | PASS | QA 1차·2차 (커밋 911eaf0 이후 변경 없음). |
| E8 (Q10) | script | PASS | QA 1차 (변경 없음). |
| E9 (Q11) | script + agent | PASS | 설치 출력, Q7 로그, Q20 claude 출력, `office-start.log`, `launchctl.log`, docker logs, `/mac`·`/team`·`/plans`, Mac/VM `ps`, 허브 데이터(`files with a token or its first 12 characters: 0`)에 토큰 없음. 4차 Q20 중에도 없음. 스크립트의 FAIL 두 줄(`q2.mac`, `q20.mac`)은 다른 OAuth 토큰을 쓰는 이 Mac의 curl 하나가 공통 접두어 `sk-ant-oat01`에 걸린 것으로, Office 프로세스가 아님. |
| Unchanged: Task 넘기기 (4차) | agent | PASS | Story #25 Task #26: `verified; pushed e7521615cf9c to feature/story-25/task-26`, PR #10 머지, 완료. #29·#32도 커밋·PR. 세 커밋 모두 작성자·커미터가 Mac의 git 작성자와 같음. docker logs에 `Author identity unknown` 없음. (3차에서는 Task #17이 `GIT_FAILED: Author identity unknown`으로 멈춤 → 2f82c07) |
| Unchanged Q12, Q13 | script | PASS | `PASS Q12 /mac: curl -fsSL https://<QA 허브>/install.sh \| sh`, `복사 button`; 칸 판정 아직→통과, Office 꺼짐 185초 뒤 `아직`. |
| Unchanged Q14 샌드박스 | agent | FAIL (base부터 같음) | `qa-sandbox.md`: `curl: not found` exit 127; `echo qa > /tmp/qa-sandbox-write` exit 0. 그 파일은 Mac·시험 VM·Office 컨테이너 어디에도 없음. 샌드박스 옵션(`--network none`, `--read-only`, `--tmpfs /tmp`, `src/runners/container-verifier.ts:435-457`)은 이 브랜치가 바꾸지 않음. |
| Unchanged Q15 | agent | PASS | 질문 답 → 3/5 `초안 확인` → 승인 → 4/5 → 5/5 `Story #28이 열렸습니다`. |
| Unchanged Q20a PL 올리기 | script | PASS | `Story #25 … 허브 프로젝트에 업로드했고, 보드에 오픈됐습니다`; 보드 `(open \| 진행 중 \| /stories/e1257f5c…)`. |
| Unchanged Q20b 결과 승인 | script + agent | PASS (승인) / FAIL (보드 문구, 보드 코드는 base 그대로) | `Story 22 승인 완료했습니다`, 기록 `story-22-g4.….approved.json`, Story 화면 `결과가 승인됐습니다. PL의 Mac이 레포마다 머지하고 있습니다.`; 보드 카드는 머지 중 `승인 대기`(`src/hub/board-pages.ts` 변경 없음). |
| Unchanged Q21 사용량 화면 | person | 실행 안 함 | 6절. |
| E1, QA 허브의 설치 한 줄 (5차) | script | PASS | 단계 2/4/62/67/68줄 순서, exit 0, colima·docker 말고 새 brew 없음. `PASS Q1 install: author copied in 내 Mac 연결 (line 85)`; Office의 git 작성자가 Mac의 git 작성자와 같고 터미널에 안 나옴; 네 칸 `통과`. |
| E5 빈틈 H9 (5차) | script | PASS | 실행기 확인 10초 뒤 토큰 삭제, 바로 기획과 Task #35 시작 → 다음 확인 전에 `team: not claiming: claude: login …`; `PASS E5h9 /mac: token text 58 s after the removal, before the next runner check (232 s left)`; 330초 동안 기획 안 가져감, Task #35는 계속 `할 일`; 설치 한 줄 뒤 통과, 기획 3/5, Task #35 머지. |
| E5 a·c·d (5차) | script | PASS | 이미지 없음·지어낸 토큰·회사 인증서 없음 문구와 명령, 300초 안 가져감, 고친 뒤 통과·`3/5단계 · 초안 확인`. |
| E9 H8 disconnect·uninstall (5차) | script | PASS | 출력 순서 `Office 데이터에서 claude와 GitHub 로그인, 커밋 작성자를 지웠습니다` → `허브에서 이 Mac 연결을 해제했습니다`(D34); `token=no gh=no name=no email=no helper=yes`; uninstall은 같은 삭제, `Mac 연결됨: 통과` 유지. |
| E9 Q11 (5차, 6차) | script | PASS | 설치·고침·재설치·해제·되돌리기 출력, launchctl.log, Mac/VM `ps`(1초 간격), Q20 claude 로그, docker logs, `/mac`·`/team`·`/plans`·`/tasks/<id>`, QA 허브 데이터(`files=1 files_with_token=0`)에 토큰 전체·앞 12자 0건. |
| E9 다시 연결 (5차 FAIL → D35 → 6차) | script | PASS | 5차: 해제 뒤 설치 한 줄을 다시 돌리면 볼륨에 gh 로그인이 없고 Office가 `gh auth login`을 말함. 6차: `GitHub(github.com) 로그인을 마쳤습니다`, `"problems":[]`, `token=yes gh=yes name=yes email=yes helper=yes`, 네 칸 통과, Task #47 → PR #17 머지(작성자 일치); gh를 지우면 `허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요`. |
| E10 (5차) | script | PASS | Story #28 카드 `승인 대기`(09:25:44) → PL 승인 직후 `머지 중`(09:26:15) → `done \| 완료`(09:38:16); 확인할 것의 승인 대기에서 빠짐; 시험 repo main에 `Merge pull request #15`. |
| Unchanged H6 쉬는 중 (5차) | script | PASS | `/me`: `Mac의 실행기가 준비되지 않아 쉬는 중입니다. claude 토큰이 없거나 만료됐습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`(링크 `/mac`); 옛 문구 없음. Task 화면 자체는 실행 안 함(6절). |
| Unchanged H7 /mac 표 (5차) | agent | PASS | 320px과 1280px·200%, 글자 200%에서 scrollWidth = clientWidth, `해제` 다 보임(모두 통과·토큰 없음·a·d·바뀌는 중). |
| Unchanged 샌드박스 H10 (5차) | agent | PASS | Task #38: node fetch `fetch failed: EAI_AGAIN` exit 1, bash `/dev/tcp` 실패 exit 1, `/etc/qa-sandbox-write`·`/qa-sandbox-write` `Read-only file system` exit 2; 파일은 컨테이너·VM·Mac 어디에도 없음. |
| Unchanged Task 넘기기, Q12, Q13, Q20a, Q20b (5차) | script | PASS | Task #35 작성자 일치·PR #13 머지; Q12·Q13 모두 PASS; Story #43 올림; 결과 승인 → `완료`, main 머지. (Q20b의 claude 답 문구 검사 한 줄은 `승인이 접수되었습니다`를 몰라 FAIL로 찍힘.) |

- 품질: 접근성 위반 0 (기준 0; `/mac`·`/team`, 5차 세 상태 포함) · 키보드 해당 없음 · 좁은 화면: `/mac`(내 Mac 표 포함)·`/team`·`/me` 320px·200%에서 잘림·가로 스크롤 없음 · 상태: `확인 중`·`통과`·로그인 필요와 명령, `허브와 같음`·`일이 끝나면 새 버전으로 바뀜` 각각 보임 · 성능 해당 없음 · 코드 건강: `npm run typecheck` 통과, 전체 시험 2300/2300 통과 (Node 24, 9de6717)
- 보안: 지적 없음 (security-review 4회 확인된 지적 0, 마지막은 최종 리뷰 수정분 57b4682..); 스캐너 ran (fad7f66.., 57b4682.., 2c3732e.. 모두 `complete: true`, limitations 없음, new 0), security-review ran
- 리뷰: 첫 리뷰 6건 고침(6475855). 최종 리뷰 수정분 리뷰: 4건 고침(e7a754a 해제 순서 D34, 74597c6 claude 확인의 홈·PATH, 1614781 교체 기록 표시, 6a1e415 새 회사 인증서) / 사람에게 1(D9: 네트워크·한도 상태에서 실행기 확인을 매번 다시 함, 5절) / 남김 3(자체 인증서 허브의 쉬는 중 안내: 그런 허브는 Mac을 짝짓지 못함; Mac Office의 `stop --team --hold`; `container run --data-dir`의 교체 기록 위치: 실제 경로에서 쓰지 않음)
- QA 스크립트: `qa/office-in-container.sh`, `qa/office-in-container.run.sh`, `qa/office-in-container-proxy.mjs`

## 5 사람이 정할 것
- 답한 것(2026-12-02 고쳐서 수락): F1 (a) · F3 (a) · F4 (b) · E5 빈틈 (b) · 샌드박스 확인 고침 · 보드 `머지 중` → 계획 H6~H11, E10. 위 QA 5차에서 모두 통과.
- F5. Task가 실행기 문제로 6시간 넘게 멈춰 실패할 때의 이유(`src/hub/story-pages.ts` `FAILURES`의 `RUNNER_LOGIN`·`RUNNER_NOT_READY`)가 아직 "Mac 터미널에서 claude를 실행해 로그인…". (a) D30처럼 `내 Mac 화면`의 설치 명령을 다시 실행하라고 고침 / (b) 그대로. 막는 것 없음.
- F6. 결과 승인 뒤 머지 동안 Story 보드 카드는 `머지 중`이지만, Story 화면 머리 글자와 `/tasks` 보드의 Story 줄은 여전히 `승인 대기`. (a) 두 곳도 `머지 중` / (b) 그대로. 막는 것 없음.
- D9 (리뷰 지적): 네트워크·회사 인증서·한도·결제 문제일 때는 실행기 확인 결과를 담아 두지 않아, 그동안 일을 가져가려 할 때마다 claude 확인(최대 90초)이 다시 돌고 그동안 다른 확인이 멈춤. (a) 그대로(D9: 거절은 비용이 없어 매번 다시 봄) / (b) 잘 안 된 답도 1분쯤 담아 둠. 막는 것 없음.
- 컨테이너 Office의 "repo 연결 없음" 이유가 `pazmo-office hub-link --project …`(Mac에서 실행할 수 없는 명령)를 말함(`src/team/office.ts:454`, 설치 한 줄을 다시 돌린 직후 잠깐 보임). (a) 설치 한 줄을 다시 실행하라고 고침 / (b) 그대로. 막는 것 없음.

## 6 확인하지 못한 것
- E4(Q5, Q6): 실제 지금 방식으로 설치된 팀원 Mac에서 새 설치 한 줄 → 옮기기, 그리고 일하는 중 거절 문구. 이 Mac의 진짜 `com.pazmo.office`와 켜진 Office는 건드리지 않기로 해서 시험 홈에서만 봄.
- E6(Q8): 허브에 연결된 Mac을 실제로 재부팅하고 로그인 → 몇 분 안에 `Office 켜짐`.
- Q21: claude 사용량 화면에서 QA 시간대(2026-12-02 3차 오전~14:10, 4차 15:38~16:18)에 팀원 구독 사용이 잡히고 API 키 사용이 없는지.
- 화면 낭독기: `/mac` 설치 확인 네 칸을 VoiceOver로 읽기.
- H6의 Task 화면 자체: 쉬는 중 줄은 Office가 쥔 Task에만 보이는데, 실행기가 준비 안 된 동안 쥔 Task가 없어 `/me`에서만 봄.
- Q21 시간대 추가: 5차 2026-12-03 08:20~11:10 무렵, 6차 그 뒤 약 25분.
- ghcr.io 패키지 `pazmo-office`는 main에 처음 머지돼 Actions가 올린 뒤 GitHub 설정에서 공개로 바꿔야 팀원 Mac이 받음. 그 워크플로는 main에서만 돌아 아직 한 번도 돌지 않음.
- 새 VM에서 팀 Office 시작이 30초 한도(`src/cli/lifecycle.ts:313-316`)에 약 7번 걸려 켜지는 데 약 8분(3차). QA의 1초 간격 `colima ssh` 샘플러를 멈춘 18초 뒤 켜짐. 2 CPU VM에서 샘플러 없이도 그런지는 모름.
- 허브 재시작 뒤 약 76초 동안 일하는 Office 줄이 `일이 끝나면 새 버전으로 바뀜` 대신 `허브와 다름`(다음 heartbeat 전).
- Task의 엔지니어 실행이 4분 한도를 넘기면 lease가 `DEADLINE_EXCEEDED`로 사람 몫이 되는데 허브는 `진행 중(구현)`으로만 보이고, 그 claim이 PL의 머지를 막음(5차, 시험 Task가 `sleep 100` 세 번; 이 브랜치가 바꾸지 않은 엔진 `src/core/budgets.ts:671`).
- Office에서 gh 로그인이 없어 그 repo의 일을 가져가지 않는 동안에도 `/mac`의 `담당 레포 연결됨`은 `통과`(6차; 계획이 그 칸 판정을 그대로 두므로 실패 아님). 이유는 Office 기록에만 나옴.
- PL 올리기(Q20a)에서 Mac claude가 60분 걸림(5차): `team upload` 자체는 5초, 나머지는 claude 자신의 도구 호출 사이.
- 실패한 Task는 Office의 로컬 claim을 붙든 채 남아, 허브에서 그 Task를 취소할 때까지 새 기획을 가져가지 않음(3차 Task #17). base에서도 같은지는 보지 않음.
- 4차 첫 기획 단계의 `terminal report missing (stdout 11619 bytes)` 한 번(다시 시도로 통과): 원인 모름.
- 남은 시험 데이터: QA 허브의 시험 기획·Story(#22는 지어낸 커밋이라 머지 재시도가 끝나지 않고 그동안 `/team`에서 PL이 `일하는 중`, #25 승인 대기, #31·#48 검사 실패 등), 시험 repo의 `feature/story-*` 브랜치와 PR #10~#17(#13·#15·#17 등 일부는 시험 repo main에 머지됨, 사람의 허용 2026-12-02), 시험 토큰 파일(`~/.pazmo-probe`). QA 뒤 지울 것.

## 7 판단
- 2026-12-02: 고쳐서 수락 — F1 (a), F3 (a), F4 (b), E5 빈틈 (b), 샌드박스 확인 고침, 보드 `머지 중` (계획 H6~H11, E10).
- 2026-12-03: 수락 (JongKun Kim). 3절의 결정은 모두 유지. 5절의 새 항목 F5·F6·D9·연결 없음 이유는 답하지 않고 다음 Story로 넘김.

---
Status: Accepted
