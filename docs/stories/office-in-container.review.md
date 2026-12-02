# 최종 리뷰: 팀원 Office는 설치가 끝난 이미지 안에서 돌고, 팀원 Mac 환경의 영향을 받지 않는다

Plan: docs/stories/office-in-container.md
열어 보기: `bash qa/office-in-container.run.sh --serve` (docs/qa.md의 QA 허브와 시험 홈; 설치 한 줄과 설치 확인 네 칸까지 하고 허브 주소와 시험 로그인을 찍음). QA 허브는 HEAD보다 앞선 커밋으로 떠 있어, 사람이 `oc login --web`을 한 뒤 HEAD로 다시 배포해야 D29(커밋 작성자) 줄까지 보인다.

## 1 의도
- 왜: 그래서 Office가 Mac마다 다르게 멈췄다(2026-11-26~27). 옛 Docker 설정 때문에 VM 준비가 실패했고(#113), 팀원 Mac의 claude가 남긴 플러그인 캐시 파일 때문에 claude 역할이 모두 막혔고(#114), 설치 한 줄을 다시 실행해도 켜진 Office가 옛 코드로 계속 돌았다.
- 결과: 팀원 Mac에는 Colima와 docker만 깔린다. Office와 claude·git·gh는 버전이 고정된 이미지 안에서 돌고, 팀원은 claude와 회사 GitHub에 한 번 로그인만 한다. 버전은 허브가 정한 이미지로 맞춰진다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 일부: 일하지 않는 옛 Office 옮기기와 일하는 중 거절은 시험 홈(가짜 launchctl)에서 됨, 실제 지금 방식 Mac에서는 사람이 확인(6절) · E5 됨 · E6 일부: 로그인 자동 시작 스크립트로 다시 켜지는 것은 봄, 실제 재부팅은 사람이 확인(6절) · E7 됨 · E8 됨 · E9 됨
- 더한 것: PL의 Mac 쪽 명령 `~/.pazmo/bin/pazmo-office team upload|finish`와 claude 안내(H5, D19, D20) · 해제·되돌리기 명령 `mac disconnect|uninstall`(D18) · 실행기가 준비 안 된 Mac을 `쉬는 중(실행기 준비 안 됨)`으로 보임(D27) · 팀 기획의 AI 차례 한도 240초 → 600초(D26) · Office 기록을 `docker logs`에도 냄(D28) · Office 커밋 작성자를 Mac의 git 것으로 넣음(D29) · QA 전용 `PAZMO_QA_` 설정(D21)
- 뺀 것: 없음

## 2 해 보기
1. QA 허브를 HEAD로 다시 배포한 뒤, 시험 홈에서 `/mac`의 설치 한 줄 실행 → 단계가 `필요한 프로그램 설치` → `Office 준비` → `Claude 로그인` → `GitHub 로그인` → `내 Mac 연결` 순으로 나오고, 끝에 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`; `/mac` 네 칸 통과 (E1, E9)   [ ]
2. 허브에서 새 Story 기획 시작 → 그 Office가 가져가 `AI 질문` 단계 (E2)   [ ]
3. 허브의 `PAZMO_OFFICE_COMMIT`을 다른 커밋으로 바꿔 재배포 → 몇 분 안에 `/mac`·`/team` Mac 줄이 `Office <새 커밋> · 허브와 같음` (E3)   [ ]
4. 시험 VM에서 claude 토큰 파일 삭제 → `실행기 준비됨`이 `아직: claude 토큰이 없거나 만료됐습니다…`와 설치 명령; 설치 한 줄 다시 실행 → 통과 (E5)   [ ]
5. 실제 지금 방식으로 설치된 팀원 Mac(일하지 않음)에서 새 설치 한 줄 → `이미 이 허브에 연결된 Mac입니다 … 다시 짝짓지 않습니다`, 옛 LaunchAgent `com.pazmo.office` 없어짐, 네 칸 통과 (E4)   [ ]
6. 그 Mac을 재부팅하고 로그인 → 몇 분 안에 `Office 켜짐` 통과 (E6)   [ ]
7. 팀원 Office의 Task 하나가 멈추게 함 → Task 화면 "자세한 이유" 끝 줄 `Office <짧은 커밋>` (E7)   [ ]
8. PL Mac의 claude에서 "허브에 올려줘" / "Story N 결과 승인해줘" → 보드에 Story가 열림 / Story 화면 `결과가 승인됐습니다` (Unchanged, H5)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 이미지는 main 머지 때 GitHub Actions가 `ghcr.io/syjkim0125/pazmo-office:<커밋>`(arm64)에 올림 (회사 레지스트리 대신). 틀렸다면 팀원 Mac이 이미지를 못 받음. 확인: 첫 머지 뒤 Actions 실행과 패키지 공개 설정.   유지 / 바꾸기
- D1. 회사 인증서는 이미지에 넣지 않고 Mac 시스템 키체인에서 읽어 넘김. 틀렸다면 회사 네트워크에서 `아직: 회사 인증서가 없어…`. 확인: QA Q7d.   유지 / 바꾸기
- D14. 옮기기는 Mac 쪽 옛 데이터(clone, `mac-link.json`, `~/.pazmo/office`, node@24)를 지우지 않음. 틀렸다면 디스크가 남음 / 되돌리기가 안 됨. 확인: 해 보기 5번.   유지 / 바꾸기
- D15. Office가 일 없을 때 스스로 컨테이너를 바꾸고, 150초 안에 안 뜨면 옛 것으로 되돌림. 틀렸다면 Mac 줄이 `새 버전으로 바꾸지 못해 다시 시도함`에 머묾. 확인: QA Q3·Q4.   유지 / 바꾸기
- D29. 커밋 작성자는 Mac의 git `user.name`·`user.email`, 없으면 gh 계정 이름과 noreply 주소. 틀렸다면 Task 커밋의 작성자가 사람마다 예전과 달라짐. 확인: 해 보기 1번, 시험 repo 커밋 작성자.   유지 / 바꾸기
- D26. 팀 기획 AI 차례 한도 600초. 틀렸다면 멈춘 기획이 늦게 실패로 보임. 확인: QA 1차 기록(컨테이너 212초, Mac 233초).   유지 / 바꾸기
- D18. `mac disconnect`·`uninstall`은 토큰과 gh 로그인을 지우고 VM·볼륨(clone)·이미지는 남김. 틀렸다면 해제 뒤 Mac에 Office 데이터가 남음. 확인: QA E9.   유지 / 바꾸기
- 나머지: docs/stories/office-in-container.decisions.md

## 4 근거
- 예시: E1 `src/hub/installer.ts` 설치 단계, `tests/hub-installer.test.mjs`; E2 `src/runners/claude-controller.ts`(토큰 환경 변수), `tests/container-runner.test.mjs`; E3 `src/team/office-update.ts`, `src/hub/pages.ts` 버전 줄, `tests/office-update.test.mjs`; E4 `src/hub/installer.ts` 옮기기, `tests/hub-installer.test.mjs` "the earlier Office is stopped…"; E5 `src/hub/setup.ts` `runnerReason`, `tests/hub-setup.test.mjs`; E6 `com.pazmo.office.container`·`~/.pazmo/office-start.sh`, `tests/team-launch-agent.test.mjs`; E7 멈춘 이유 끝 줄, `tests/planning-failure-detail.test.mjs`; E8 `deploy/office/Dockerfile`, `tests/office-image.test.mjs`; E9 `tests/container-setup.test.mjs`, QA Q11; Unchanged(Task 넘기기) `src/team/branch.ts` `NO_AUTHOR_REASON`, `tests/team-branch.test.mjs` "D29: …"
- QA (local: 시험 홈과 Colima 시험 VM, OpenShift의 QA 허브; 3차는 커밋 12a33a7·85ae9e9 이미지, 4차는 b6eaf6b, D29 수정 뒤):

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

- 품질: 접근성 위반 0 (기준 0; `/mac`·`/team` 네 상태) · 키보드 해당 없음 · 좁은 화면: 설치 확인 칸과 Mac 줄은 320px·200%에서 잘림·가로 스크롤 없음, `/mac` 내 Mac 표는 320px에서 가로 스크롤(base부터, F3) · 상태: `확인 중`·`통과`·로그인 필요와 명령, `허브와 같음`·`일이 끝나면 새 버전으로 바뀜` 각각 보임 · 성능 해당 없음 · 코드 건강: `npm run typecheck` 통과, 전체 시험 2284/2284 통과 (Node 24, HEAD 50600a6 기준 코드)
- 보안: 지적 없음 (security-review 3회 확인된 지적 0); 스캐너 ran (수정분 fad7f66..HEAD: `complete: true`, limitations 없음, new 0), security-review ran
- 리뷰: 6건 고침(6475855: QA 설정이 서비스 환경에서 빠짐, 교체기 경합, 이미지 상태, claude 마지막 줄, 홈 경로, 1MB 메시지) / 사람에게 0 / 남김 0
- QA 스크립트: `qa/office-in-container.sh`, `qa/office-in-container.run.sh`, `qa/office-in-container-proxy.mjs`

## 5 사람이 정할 것
- F1. Task 화면의 "쉬는 중" 문구(`src/hub/story-pages.ts` `waitText`, `src/hub/store.ts` `WAIT_DETAIL`)가 컨테이너에 맞지 않음: `login`·`not_ready`는 "Mac 터미널에서 claude를 실행해 로그인…", 새 `image`·`ca`·`network`는 `쉬는 중입니다(claude: ca)`처럼 날것. (a) `/mac`과 설치 한 줄을 가리키게 고침 / (b) 그대로 둠. 막는 것 없음.
- F3. `/mac`의 내 Mac 표가 320px에서 가로 스크롤되고 `해제` 칸이 잘림(base 66a1cdc부터 같음). (a) 좁은 화면에서 줄마다 쌓기 / (b) narrow 기준에서 이 표를 뺌. 막는 것: narrow 기준의 이 표.
- F4. 데이터 볼륨의 커밋 작성자(git 이름·이메일, D29)는 계획의 Personal data 줄에 없고, `mac disconnect`·`uninstall`이 지우지 않음. (a) 그대로 남김 / (b) 해제·되돌리기 때 지움. 막는 것 없음.
- Q14 샌드박스 시험(Unchanged, base부터): 샌드박스 이미지에 curl이 없어 "네트워크 막힘"을 이 시험으로 보이지 못하고, `/tmp`는 쓰기 되는 tmpfs라 "읽기 전용" 시험이 쓰기에 성공함(밖으로는 안 나감). (a) 그대로 두고 시험 방법을 바꿈 / (b) 다음 Story에서 샌드박스 확인을 따로 함.
- 결과 승인 뒤 보드 카드가 머지가 끝날 때까지 `승인 대기`(base부터, 보드 코드 변경 없음). (a) 그대로 / (b) 다음 Story에서 `머지 중` 같은 상태를 보임.
- E5의 빈틈: 토큰이 지워진 뒤 다음 실행기 확인까지(약 4분) Office가 기획을 가져가 `PL Mac의 AI 실행기(claude)를 쓸 수 없습니다: 준비 안 됨`으로 실패시킬 수 있음(3차 Q7b 첫 시도). (a) 그대로(실패 이유가 보이고 다시 시도로 이어짐) / (b) 일을 가져가기 전에 토큰 파일을 한 번 더 봄.

## 6 확인하지 못한 것
- E4(Q5, Q6): 실제 지금 방식으로 설치된 팀원 Mac에서 새 설치 한 줄 → 옮기기, 그리고 일하는 중 거절 문구. 이 Mac의 진짜 `com.pazmo.office`와 켜진 Office는 건드리지 않기로 해서 시험 홈에서만 봄.
- E6(Q8): 허브에 연결된 Mac을 실제로 재부팅하고 로그인 → 몇 분 안에 `Office 켜짐`.
- Q21: claude 사용량 화면에서 QA 시간대(2026-12-02 3차 오전~14:10, 4차 15:38~16:18)에 팀원 구독 사용이 잡히고 API 키 사용이 없는지.
- 화면 낭독기: `/mac` 설치 확인 네 칸을 VoiceOver로 읽기.
- QA 허브는 D29 앞 커밋으로 떠 있음: `oc` 세션이 만료(`Unauthorized`)돼 다시 배포하지 못함. 사람이 `oc login --web` 뒤 HEAD로 다시 배포하고 Q1을 다시 돌리면 QA 허브의 설치 한 줄로 작성자 줄까지 확인됨.
- ghcr.io 패키지 `pazmo-office`는 main에 처음 머지돼 Actions가 올린 뒤 GitHub 설정에서 공개로 바꿔야 팀원 Mac이 받음. 그 워크플로는 main에서만 돌아 아직 한 번도 돌지 않음.
- 새 VM에서 팀 Office 시작이 30초 한도(`src/cli/lifecycle.ts:313-316`)에 약 7번 걸려 켜지는 데 약 8분(3차). QA의 1초 간격 `colima ssh` 샘플러를 멈춘 18초 뒤 켜짐. 2 CPU VM에서 샘플러 없이도 그런지는 모름.
- 허브 재시작 뒤 약 76초 동안 일하는 Office 줄이 `일이 끝나면 새 버전으로 바뀜` 대신 `허브와 다름`(다음 heartbeat 전).
- 실패한 Task는 Office의 로컬 claim을 붙든 채 남아, 허브에서 그 Task를 취소할 때까지 새 기획을 가져가지 않음(3차 Task #17). base에서도 같은지는 보지 않음.
- 4차 첫 기획 단계의 `terminal report missing (stdout 11619 bytes)` 한 번(다시 시도로 통과): 원인 모름.
- 남은 시험 데이터: QA 허브의 시험 기획·Story(#10·#22 승인 뒤 머지 재시도가 끝나지 않음, #25·#28 승인 대기 등), 시험 repo의 `feature/story-16·19·25·28·31/*` 브랜치와 PR #10~#12(main에는 머지 없음), 시험 홈의 gh·claude 토큰 파일(`~/.pazmo-probe`). QA 뒤 지울 것.

## 7 판단
수락 / 고쳐서 수락: <…> / 방향이 다름: <E# 또는 범위 항목>

---
Status: Draft
