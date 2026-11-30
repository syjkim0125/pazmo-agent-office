# 최종 리뷰: 처음 들어온 팀원은 Mac 설치가 확인될 때까지 설치 화면만 본다

Plan: docs/stories/hub-setup-first.md
열어 보기: router 모드 사본 허브 — `PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:<port> PAZMO_HUB_DATA_DIR=<copy> node bin/pazmo-hub.mjs`, 브라우저는 `node qa/hub-setup-first-proxy.mjs <proxy port> <port>` 뒤 `http://127.0.0.1:<proxy port>/mac` (관리자 링크: `node bin/pazmo-hub.mjs recover-admin`, `docs/qa.md` router 모드 항목)

## 1 의도
- 왜: 초대받은 팀원이 비밀번호를 정하고 들어오면 바로 Story 보드가 열립니다. 설치 한 줄은 머리글의 "내 Mac"이나 안내 문구로만 닿습니다. 그래서 Mac이 연결되지 않았거나 실행기가 막힌 채로 기획을 만들게 되고, 기획은 PL의 Mac을 기다리거나 바로 멈춥니다.
- 결과: 설치가 확인되지 않은 팀원은 허브에서 설치 화면만 보고, 다른 메뉴로 갈 수 없습니다. Mac이 연결되고 상태 확인을 통과한 뒤에야 보드로 들어갑니다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 · E6 됨 · E7 일부: 허브 화면은 됨(사본에서 확인), 실제 Mac에서 허용 명령 뒤 통과는 배포 뒤 사람이 확인 · E8 됨 · E9 됨 · E10 됨 · E11 일부: 초대·담당자·연결 칸은 됨, 실제 Mac의 clone은 배포 뒤 사람이 확인 · E12 됨
- 더한 것: 연결 문자열로 연결한 레포도 "담당 레포 연결됨"으로 침(D10, 리뷰에서 나옴) · 설치 한 줄을 내려 주지 않는 허브(자체 인증서)에서는 아무도 막지 않음(D1)
- 뺀 것: 없음

## 2 해 보기
1. 관리자 링크로 들어가 메일·비밀번호를 정함 → 관리자도 아직 Mac이 없어 `/mac`만 보임, 머리글에 보드·팀 없음 (E1, H1)   [ ]
2. `/mac`에서 [설치 확인 없이 허용] → 보드가 열림 (E9)   [ ]
3. 팀원·초대에서 이름·메일과 담당 레포(app-be 등)를 체크해 초대 → 초대 링크가 나옴 (E11)   [ ]
4. 시크릿 창에서 그 링크로 가입 → `/mac`만 보이고 네 칸이 "아직"; 주소창에 `/board` → `/mac`으로 돌아옴 (E1, E2, E3)   [ ]
5. 관리자 창에서 그 팀원 줄 "관리" → [설치 확인 없이 허용] → 팀원 창에서 `/board`가 열림; [면제 해제] → 다시 `/mac` (E8)   [ ]
6. 회사 허브 배포 뒤: 진짜 팀원 Mac에서 설치 한 줄 → 네 칸이 차례로 통과 → [허브로 가기] (E3, E7, E11 실제 Mac)   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D2. 확인 기록을 팀원 행에 둠(`setup_mac_id` 등). 틀렸다면 새 Mac을 연결한 팀원이 네 칸 없이 허브를 씀. 확인: QA Q18.   유지
- D1. 설치 한 줄을 내려 주는 허브에서만 막음(자체 인증서 허브는 안 막음). 틀렸다면 사내 LAN 허브에서도 막혀야 함. 확인: 회사 허브는 router 모드라 막힘.   유지
- D10. 연결 문자열 연결도 "담당 레포 연결됨"으로 침. 틀렸다면 Mac 밖에서 연결한 레포로 통과하는 사람이 생김. 확인: 테스트 "a repo linked with a connection string…".   유지
- D4. 막힌 동안 열린 화면: `/mac`, 허용·거절, `/account`, 로그아웃, 테마, 자기 Mac 해제, 관리자 자기 면제. 틀렸다면 막힌 사람이 해야 할 일을 못 함. 확인: 해 보기 4번.   유지
- D6. 칸 문구: 플러그인은 이름만(`team-plugin`), 허용 명령은 `pazmo-office runner plugins --review`. 틀렸다면 같은 이름 플러그인이 둘일 때 헷갈림. 확인: QA Q9.   유지
- D7. 면제 버튼은 팀원 줄 "관리" 접힘 안. 틀렸다면 관리자가 버튼을 못 찾음. 확인: 해 보기 5번.   유지
- D8. Office 플러그인 확인은 claude 실행 파일·허용 목록이 그대로면 결과를 계속 씀. 틀렸다면 허용한 뒤에도 칸이 안 바뀜(목록이 바뀌면 다음 확인 때 다시 봄). 확인: 해 보기 6번.   유지
- 나머지: docs/stories/hub-setup-first.decisions.md

## 4 근거
- 예시: E1 `tests/hub-setup.test.mjs` "E1: a new invitee lands on /mac…"; E2·E6 "E2/H1/H3…", "E6…" (`src/hub/server.ts` `openWhileGated`); E3·E11 "E3/E11…" (`src/hub/setup.ts` `setupRows`, `src/hub/pages.ts` setupPanel); E4·E7 "E4/E7…", `tests/team-plugin-check.test.mjs`, `tests/team-office.test.mjs` "S1 (hub-setup-first)…"; E5 "E5…"; E8 "E8…"; E9 "E9…"; E10 "E10…"; E12 "E12/H2…"
- QA (local, router 모드 사본 허브, 커밋 47a109b; Q20은 d935a36 뒤 재실행):

| 시나리오 | 실행 | 결과 | 근거 |
|---|---|---|---|
| Q1 | script | PASS | 가입 뒤 `303 Location: /mac`, "이 Mac 연결", "설치가 확인되면 허브를 쓸 수 있습니다", 머리글에 /board·/tasks·/members·/repos 링크 없음 |
| Q2 | script | PASS | `/`, `/board`, `/tasks`, `/repos`, `/stories/1`, `/plans/<id>`, 없는 plan 모두 `303 /mac` |
| Q3 | script | PASS | 칸이 단계별로 통과 → "설치 확인 완료", [허브로 가기], `/board [200]` |
| Q4 | agent | PASS | 새로고침 없이 3~7초 간격으로 칸이 바뀜, [허브로 가기] → Story 보드 (`shots/q4-complete.png`) |
| Q5 | script | PASS | "아직: claude 로그인이 필요합니다…", /board·/tasks `303 /mac` |
| Q6 | script | PASS | "담당 레포 없음"으로 통과 → `/board [200]` |
| Q7 | script | PASS | POST 8종 모두 `303 /mac`, 아무것도 바뀌지 않음 |
| Q8 | script | PASS | `/account [200]`, 로그아웃 POST 3종이 /mac으로 가지 않음 |
| Q9 | script | PASS | "회사 플러그인 team-plugin이 허용되지 않았습니다" + `pazmo-office runner plugins --review`; refused 문구; idle 뒤 통과 |
| Q10 | person | 실행 안 함 | 배포 뒤 실제 Mac에서 허용 명령 → 통과 (6절) |
| Q11 | agent | PASS | 면제 → `/board`·`/tasks`·`/repos [200]`, "설치 확인 면제"; 해제 → 다시 /mac |
| Q12 | agent | PASS | 관리자 자기 면제 → Story 보드; 일반 팀원 /mac에 면제 버튼 0개 |
| Q13 | script | PASS | 기존 팀원 A는 로그인 → `/`(보드), PL은 `/mac`; A는 190초 무응답 뒤에도 보드 |
| Q14 | script | PASS | 초대로 담당자가 됨, "담당 레포 연결됨(app-be)", 담당자 목록에 포함 |
| Q15 | person | 실행 안 함 | 배포 뒤 실제 Mac의 clone 확인 (6절) |
| Q16 | script | PASS | Mac 190초 무응답 뒤에도 `/board [200]`(Office 칸은 "꺼져 있습니다") |
| Q17 | script | PASS | 자기 Mac 해제 → `/board 303 /mac`, 새 Mac으로 다시 통과 |
| Q18 | script | PASS | 새 Mac을 짝지은 직후 `303 /mac`, 통과 뒤 `/board [200]` |
| Q19 | script | PASS | `/install.sh`, `/api/mac/*`, `/api/link/*`가 /mac으로 돌지 않음 |
| Q20 | script | 일부 | `/login [401]`, 초대·재설정 페이지 `password`·`password2`("비밀번호 확인")·`label` PASS; `/account/setup`은 실행 안 함 (6절) |
| Q21 | script | PASS | 설치 한 줄, [복사], "이 명령이 하는 일" 그대로 |
| Q22 | script | 실행 안 함 | 고정된 axe CLI가 팀원 세션을 실을 수 없어 로그인 화면만 검사하게 됨 (6절) |
| Q23 | agent | PASS | 모든 컨트롤 Tab 도달, 3px 초점 링, Enter로 면제·허용·[허브로 가기] |
| Q24 | agent | FAIL | 320px에서 "내 Mac" 표의 [해제] 버튼이 표 스크롤 상자 오른쪽에서 잘림(실행기 미준비·플러그인 상태). 페이지 가로 스크롤 없음, 네 칸·설치 줄·명령은 안 잘림 (`shots/q24-notready-320.png`) |
| Q25 | agent | PASS | Mac 없음 / 확인 중 / 실패 이유가 각각 보임 |

- 품질: 접근성 위반 실행 안 함(Q22) · 키보드 PASS · 좁은 화면 FAIL(Q24, 5절) · 상태 PASS · 성능 해당 없음 · 코드 건강 바뀐 줄 경고 0(타입 검사)
- 보안: 지적 없음; 스캐너 ran(새 항목 0, 기존 의존성 ws 8.19.0 경고는 이번 변경 전부터), security-review ran(확인된 발견 0)
- 리뷰: 고침 4건(연결 문자열 연결 갇힘, 종료 중 플러그인 확인 정리, 허용 목록 위치, 5분마다 claude 재실행) / 남김 2건: 시작할 때 첫 플러그인 확인을 최대 30초 기다림, 상태 설명 해석 규칙이 두 곳(동작 영향 없음)
- 테스트: 전체 `npm test` 2166/2166(Node 24), 타입 검사 exit 0
- QA 스크립트: qa/hub-setup-first.sh, qa/hub-setup-first-proxy.mjs

## 5 사람이 정할 것
- Q24 좁은 화면 (수락 때 답 없음, 이번 범위에서는 (가) 그대로 둠으로 남김): "내 Mac" 표(이번 변경 전부터 있던 표)는 320px에서 [해제] 버튼이 표 안 스크롤 상자에서 잘립니다. 표는 WCAG reflow 예외라 그대로 둘 수도 있습니다. (가) 그대로 둠 (나) 좁은 화면에서 표를 카드 모양으로 바꿈(별도 작은 변경). 막는 것 없음.

## 6 확인하지 못한 것
- Q10·Q15(실제 Mac): 머지와 회사 허브 배포 뒤 진짜 팀원 Mac에서 설치 한 줄 → 플러그인 허용 명령 뒤 "실행기 준비됨" 통과(E7), 체크한 레포의 clone·연결과 담당자 목록(E11)을 사람이 확인.
- Q20 `/account/setup`: 세션은 있고 비밀번호가 없는 팀원을 앱 밖에서 만들 수 없어 실행 안 함. 사본에서 `createPasswordReset`+`acceptInvite`로 그런 세션을 만들어 `/account/setup`이 /mac으로 가지 않고 "메일과 비밀번호를 정해주세요"를 보이는지 사람이 확인.
- Q22 접근성 검사: 고정된 axe CLI가 세션을 싣지 못해 실행 안 함(저장소에 브라우저 시험 도구 없음).
- 화면 낭독기로 초대 → 설치 화면 → 허브로 가기: 사람이 최종 리뷰 때 확인(품질 기준).
- 담당 레포가 없는 팀원의 Mac은 Office에 일할 레포가 없어 claude 로그인·플러그인에 문제가 있어도 "실행기 준비됨"을 통과함(기존 동작, 범위 밖).
- 시작할 때 첫 플러그인 확인을 최대 30초 기다림(리뷰에서 남김).

## 7 판단
수락 — JongKun Kim, 2026-11-30 ("수락")

---
Status: Accepted
