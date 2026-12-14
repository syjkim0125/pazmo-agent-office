# 최종 리뷰: Epic: 같은 레포의 Story가 비어 있는 담당자에게 나뉘어 돈다

Plan: docs/stories/share-pool-distribution.md
열어 보기: `bash qa/share-pool-distribution.run.sh --serve` (Node 24 먼저; 출력된 프록시 주소로 열면 PL "QA PL"로 로그인되어 있음. 시험 비밀번호는 임시 폴더에만 있고 출력되지 않음)

## 1 의도
- 왜: 허브는 이대로 시작을 누르는 순간 레포 몫의 실행자를 "그 레포 담당자 중 PL을 뺀 이름순 첫 사람"으로 정한다(`src/hub/kit-plan-store.ts:426`). 같은 레포에 Story가 여러 개 올라오면 모두 그 한 사람에게 가서 줄을 서고, 다른 담당자는 놀고 있어도 받지 못한다. 2026-12-11 회사 허브에서 차단 API 기획이 같은 담당자의 다른 기획이 끝나기를 9.5분 기다렸다. 같은 레포의 Story 둘이 따로 머지될 때, 충돌하면 "머지 실패"로 멈추고 사람이 손으로 풀어야 한다.
- 결과: 레포 몫은 차례가 올 때, 그 레포 담당자 중 일을 가장 적게 맡은 사람에게 간다(같으면 돌아가며). 한 사람은 같은 레포에서 최대 3개까지 맡는다. 먼저 머지된 Story와 충돌하면 같은 kit 세션이 main을 합쳐 맞추고 다시 확인한 뒤, PL이 다시 수락하면 머지된다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 일부: 허브 쪽 통과, 실제 Office 컨테이너가 여러 몫을 실제 시간으로 차례로 돌리는 것은 실행 안 함 · E6 됨 · E7 일부: 허브 쪽 통과(Office의 충돌 보고는 link API로 흉내), 실제 GitHub 거절·시험 병합·작업 사본에 base 넣기·kit의 main 합치기는 실행 안 함 · E8 일부: 허브 쪽 통과, 실제 레포에서 세 번째 충돌은 실행 안 함 · E9 됨
- 더한 것:
  - 직접 수행 기획의 기다림 문장 둘: "PL이 이 레포 몫을 3개 맡고 있습니다. 하나가 끝나면 시작합니다.", "직접 수행 기획은 PL Office만 실행하는데 PL이 이 레포 담당이 아닙니다. 관리자가 PL을 이 레포 담당으로 정하면 이어집니다." (D9, D15)
  - 아무도 맡을 수 없을 때 "실행 Office: 담당자 중 먼저 비는 사람"("지금이면" 없이) (D15)
  - 이대로 시작 전 레포 나누기에 담당자 풀의 기다림 문장(E4·E6 문장, 담당자 없음)이 이름 붙은 실행자의 Mac 문장 대신 보임; 머지를 기다리는 수락된 몫도 E5 문장; PL Office면 "PL의 Office가 …" (D16)
  - 충돌한 파일을 바꾼 kit 기획을 찾지 못하면 "먼저 머지된 변경과 충돌해 kit가 <base>을(를) 합치고 다시 확인하고 있습니다."; base가 main이 아니면 그 브랜치 이름 (D19)
  - 완료된 기획이 충돌 맞추기로 다시 진행 중이 됨(이벤트 `reopened`) (D18)
  - Hub가 충돌 보고를 받지 않을 때(종류 거절이 아닌 400) "충돌(<파일들>) 보고를 Hub가 받지 않았습니다: <이유>"로 머지 실패 (D22)
- 뺀 것: 없음

## 2 해 보기
`bash qa/share-pool-distribution.run.sh --serve`로 띄운 허브(시험 데이터: PL, 담당 A·B는 `pazmo-story-test-be`, 담당 C·D는 `app-e6`, 시험 Mac과 레포 연결, Office는 link API로 흉내)에서:
1. (E1) 새 기획을 `pazmo-story-test-be`로 나누고 이대로 시작 전 레포 줄을 본다 → "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 …)". 시작 뒤 → "실행 Office: 담당 QA 담당 …"   [ ]
2. (E2, E3) 같은 레포 기획 둘을 차례로 시작한 기획 화면들을 본다 → 서로 다른 담당 이름, "같은 담당자의 다른 기획 … 끝나면 시작합니다" 없음   [ ]
3. (E4) 담당자 둘 다 3개씩 맡은 상태의 기획 화면 → "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다."   [ ]
4. (E5) 한 Office가 다른 기획 차례를 돌리는 동안의 기획 화면 → "담당 QA 담당 A의 Office가 다른 기획 「…」의 차례를 마치면 이어서 합니다."   [ ]
5. (E6) `app-e6` 기획 중 담당자 Mac이 모두 꺼진 상태의 화면 → "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다."   [ ]
6. (E7) 충돌을 맞추는 기획 화면 → "먼저 머지된 「…」과 충돌해 kit가 main을 합치고 다시 확인하고 있습니다.", 그 뒤 수락 / 고쳐서 수락 / 방향이 다름   [ ]
7. (E8) 세 번째 충돌로 멈춘 기획 화면 → "머지하지 못했습니다: 두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(src/pay.ts). 손으로 풀고 다시 하기를 누르세요."와 다시 하기   [ ]
8. (E9) 직접 수행 기획 화면 → 모든 레포 칸 "실행 Office: PL Office"   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D18. 충돌을 맞추는 동안 몫을 '만들고 확인'으로 되돌리고 완료된 기획도 다시 진행 중으로 엶(수락 상태 안의 머지 하위 상태 대신). 틀렸다면 맞추는 중인 기획이 완료 칸에 남거나, 다시 수락한 뒤 다음 레포가 처음부터 다시 시작함. 되돌리기 비쌈(열과 `reopened` 이벤트가 허브 데이터에 남음). 확인: 해 보기 6번.   유지 / 바꾸기
- D9. 직접 수행 몫은 PL에게만, PL이 레포 담당이 아니면 다른 담당자에게 넘기지 않고 기다림(예전 넘김 규칙 대신). 틀렸다면 직접 수행 기획 칸에 PL 아닌 이름이 보임. 확인: 해 보기 8번.   유지 / 바꾸기
- D3. 레포가 Office에 연결되지 않은 담당자도 Mac이 꺼진 담당자처럼 건너뜀(S2의 "Mac 꺼짐"만 대신). 틀렸다면 레포가 연결 안 됐다고 하는 Office에 몫이 감. 확인: 해 보기 5번.   유지 / 바꾸기
- D16. 이대로 시작 전 레포 나누기에서 이름 붙은 실행자의 Mac 문장 대신 담당자 풀의 기다림 문장을 보임(executor-mac-state E1 문장 대신). 틀렸다면 다른 담당자가 맡을 수 있는데 한 담당자의 Mac이 꺼졌다고 보임. 확인: 해 보기 3번, 5번.   유지 / 바꾸기
- D13. 한 Office에 몫이 여럿이면 가장 오래된 기획부터, 결과를 허브가 못 들은 몫은 맨 뒤(맡은 순서 대신). 틀렸다면 두 기획이 같은 Office를 기다릴 때 새 기획의 차례가 먼저 돎. 확인: 해 보기 4번(실제 Office로는 실행 안 함).   유지 / 바꾸기
- D21. 충돌 맞추기는 몫마다 모두 두 번, 다시 하기는 횟수를 되돌리지 않음(다시 하기마다 두 번 더 대신). 틀렸다면 E8 문장 뒤 다시 하기가 kit 맞추기를 또 시작함. 확인: 해 보기 7번. (손으로 푼 뒤 다시 하기는 5절 F1)   유지 / 바꾸기
- D22. Office가 충돌 보고를 허브가 받는 크기로 자르고, 이전 버전 허브로 보는 것은 종류 거절일 때만(모든 400 대신). 틀렸다면 파일이 많은 충돌이 E7 문장 대신 "머지하지 못했습니다"로 끝남. 확인: 테스트 "share-pool-distribution E7: a conflict of many files …"(실제 앱으로는 실행 안 함).   유지 / 바꾸기
- 나머지: docs/stories/share-pool-distribution.decisions.md

## 4 근거
- 예시:
  - E1 → tests/hub-kit-plan-pages.test.mjs:395, tests/hub-kit-plan-store.test.mjs:1372
  - E2, E3 → tests/hub-kit-plan-store.test.mjs:1372 (`src/hub/kit-plan-store.ts` `#pick`)
  - E4 → tests/hub-kit-plan-store.test.mjs:1401, tests/hub-kit-plan-pages.test.mjs:395
  - E5 → tests/hub-kit-plan-store.test.mjs:1572, tests/hub-kit-plan-pages.test.mjs:466, tests/team-kit-lane.test.mjs:317, :379, :404
  - E6 → tests/hub-kit-plan-store.test.mjs:1441, :1544, tests/hub-kit-plan-pages.test.mjs:395
  - E7 → tests/hub-kit-plan-store.test.mjs:1700, tests/hub-kit-plan-pages.test.mjs:1085, tests/team-kit-lane.test.mjs:711, :788
  - E8 → tests/hub-kit-plan-store.test.mjs:1746, tests/team-kit-lane.test.mjs:756
  - E9 → tests/hub-kit-plan-store.test.mjs:1401, :1504, :1572, :1746
- QA (local, router-mode Hub, Office는 link API로 흉내):

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | Before 이대로 시작: `PASS E1: /plans/<id>: "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 QA 담당 A)"`. After: `"실행 Office: 담당 QA 담당 A"`. The pool line is gone once the share starts. |
| E2 | script | PASS (Hub side; the Offices are played through the link API) | P2 before start shows "(지금이면 담당 QA 담당 B)", after start "실행 Office: 담당 QA 담당 B". A's Office leased P1 and B's Office leased P2. Each kit first word shows on its own page. Neither page shows "같은 담당자의 다른 기획". |
| E3 | script | PASS | A 1, B 1 (tie, A got one longer ago) → A. A 2, B 1 → B. A 2, B 2 → A. A 3 → B. Each shows "지금이면 담당 QA 담당 X" before start and "실행 Office: 담당 QA 담당 X" after. |
| E4 | script | PASS (Hub side) | "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다." shows both before and after start. Cancelling one of B's plans gave the waiting share to B ("실행 Office: 담당 QA 담당 B"), and B's Office took it and its first word showed. An accepted but unmerged share still counted. After the merge, P8 went to A and its first word showed. |
| E5 | script | PASS (Hub side) | "담당 QA 담당 A의 Office가 다른 기획 「QA 결제 API 3」의 차례를 마치면 이어서 합니다." shows on P5 while P3 runs. When P3's turn ended, P5 switched to "kit 세션을 시작하고 있습니다." |
| E5 | person | not run | the real Office lane under real timing (6절) |
| E6 | script | PASS (Hub side) | With D off and holding 0, the share went to C, who was on and held 1 ("실행 Office: 담당 QA 담당 C"). With every owner off: "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다." shows before and after start. D's Mac report then gave the share to D ("실행 Office: 담당 QA 담당 D"), D's Office took it and its first word showed. |
| E7 | script | PASS (Hub side; the Office's conflict report is played) | `kit-share-merged` with kind conflict answered fixing: true. The page showed "먼저 머지된 「QA 결제 API 1 — …아주 긴 기획 제목」과 충돌해 kit가 main을 합치고 다시 확인하고 있습니다.", then the new final review with 수락 / 고쳐서 수락 / 방향이 다름, then "머지됨: https://example.test/team/pazmo-story-test-be/pull/2 · 머지 커밋 8822693c21bd". The 와 form was also seen: "「QA 결제 API 2」와". |
| E7 | person | not run | a real Office + GitHub (6절) |
| E8 | script | PASS (Hub side) | The 1st and 2nd conflicts went back to the kit. The 3rd answered fixing: false and showed "머지하지 못했습니다: 두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(src/pay.ts). 손으로 풀고 다시 하기를 누르세요." with a 다시 하기 button. A protection-rule refusal stays a plain failed merge (see Unchanged). |
| E8 | person | not run | a real Office + GitHub (6절) |
| E9 | script | PASS | An Office holding 3 shares got null when it asked for a 4th. The Hub data never had anyone above 3 (`QA 담당 A/pazmo-story-test-be 3, QA 담당 B/pazmo-story-test-be 3`). C's shares stayed with C while D was on and held fewer. A share that hit the conflict limit has no "머지됨:". The 직접 수행 share went to the PL's Office; A's and B's Offices never got it. |
| H1 (upgrade) | script | PASS | Data made on the base Hub 6382c15, then this branch's Hub started on it. The share an Office had taken stayed "실행 Office: 담당 QA 담당 A". The one no Office had taken was re-picked: "실행 Office: 담당 QA 담당 B" (the old rule would have kept A). |
| H2 (rollback) | script | PASS | The base Hub was started on the data this branch left. A share no one could take showed "실행 Office: 담당 QA 담당 A", and A's old-version Office leased it the old way. |
| Unchanged: 직접 수행 | script | PASS | Both repo boxes show "실행 Office: PL Office", before and after start. |
| Unchanged: shares run in order within a plan | script | PASS | The second repo box shows "앞 레포 몫이 수락되면 시작합니다." |
| Unchanged: a taken share moves only when its owner leaves | script | PASS | Removing C as an owner of app-e6 showed "담당이 바뀌어 QA 담당 D Office에서 처음부터 다시 시작합니다." and "실행 Office: 담당 QA 담당 D". |
| Unchanged: the owner's Mac goes off after taking a share | script | PASS | "담당 QA 담당 C의 Mac이 꺼져 있습니다(마지막 확인 …). 켜지면 이어서 합니다." |
| Unchanged: a non-conflict merge refusal | script | PASS | "머지하지 못했습니다: GitHub이 머지를 거절했습니다: 보호 규칙의 필수 검사가 통과하지 않았습니다." with 다시 하기, and the /board card says "머지 실패". |
| Unchanged: no owner | script | PASS | After the PL left the repo and D left the team: "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다." |
| Unchanged: the PL alone answers | script | PASS | The executor (QA 담당 A) sees no final review answer form on its own share; the PL does. |

  - 리뷰 수정(d9bb121) 뒤 다시 돌린 결과: `bash qa/share-pool-distribution.run.sh`: 92 PASS, `RESULT: OK`, Left running: none (Office 코드 수정이라 허브 쪽 결과는 그대로; quality 행은 Office 수정이 닿지 않아 다시 돌리지 않음)
- 품질: 접근성 위반 0 (기준 0; E1, E5, E4, E7 맞추는 중, E7 다시 리뷰, E8, E6 상태, axe-core/cli 4.14.0) · 키보드 통과(E7 다시 리뷰까지 모든 컨트롤 Tab, 3px 초점 테두리, Escape 해당 없음) · 좁은 화면 통과(320 px, 200% 확대, E5·E4·E7·E6 긴 제목) · 상태 통과(E4·E6 아무에게도 안 감, E5 맡았지만 기다림, E7 맞추는 중, E8 멈춤과 다시 하기) · 성능 해당 없음 · 코드 건강 `npm run typecheck` 경고 0
- 테스트: 전체 2492/2493 통과(1 건너뜀: docker 시험, PAZMO_KIT_DOCKER_TEST=1 필요), 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0 (리뷰 수정 뒤 HEAD 기준; 수정 전 79a005f에서는 2488/2489, 1 건너뜀)
- 보안: 0 / 0 / 0, "지적 없음"; 스캐너 ran (6382c15...79a005f 새 항목 0, complete; 리뷰 수정 뒤 79a005f...HEAD 새 항목 0, complete), security-review ran (HIGH/MEDIUM 0)
- 리뷰: 고침 4 / 사람 몫 1 / 남김 4
  - 고침(d9bb121, D22): ① 충돌 파일이 200개를 넘거나 경로가 허브 기준을 넘으면 허브가 400을 주고 Office가 이를 이전 버전 허브로 읽어 kit 맞추기 대신 머지 실패로 끝남(`src/team/kit-lane.ts` conflict 보고) → Office에서 잘라 보내고, 이전 버전 판단은 종류 거절일 때만 ② 보고 전송이 실패한 몫의 재전송이 다른 기획의 차례 뒤로 최대 2시간 밀림(`tick()`) → 작업 시작 전과 작업 중에도 재전송 ③ 먼저 계산된 heartbeat(running=false)가 작업 시작의 running=true 뒤에 도착해 E5 문장이 다음 beat까지 빠짐 → 몫마다 heartbeat를 차례로 보내고 running은 보낼 때 읽음 ④ fixing=true인데 lease를 잃었을 때 "still conflicts" 로그가 찍힘 → 로그 나눔
  - 사람 몫: 포기 뒤 손으로 풀고 다시 하기가 끝날 수 없음(`src/team/kit-lane.ts:364`) → 5절 F1
  - 남김: ⑤ `#connected`가 레포 연결 없는 새 Mac을 켜짐으로 본다는 지적 → 재현되지 않음: 새 Mac 짝지음이 예전 Mac과 그 링크를 함께 거두고(`src/hub/store.ts:1184`, `:1270`), 연결 문자열 링크(Mac 없음)를 Mac의 것으로 보는 것은 지금 setupCheck와 같은 규칙(`src/hub/store.ts:1379`) ⑥ 다시 열린 기획이 맞추기 턴 실패 뒤 진행 중으로 남음 → 다른 실패한 턴처럼 다시 하기가 있는 진행 중 기획, 결함 아님 ⑦ 영문으로 끝나는 제목·브랜치의 조사(「Login API」과, dev을) → 영문 읽기는 철자로 정할 수 없고 계획의 E7 문장이 "과"로 적혀 있어 D19대로 둠 ⑧ E8 문장의 "두 번" 고정 → 계획의 E8 문장 그대로, 횟수 상수 2와 같음
- QA 스크립트: qa/share-pool-distribution.sh, qa/share-pool-distribution.run.sh

## 5 사람이 정할 것
- F1. E8은 "손으로 풀고 다시 하기를 누르세요"라고 하지만, 다시 하기는 수락한 커밋으로만 머지하고(`--match-head-commit <accepted>`) 충돌 횟수도 되돌리지 않아(D21), 사람이 몫 브랜치에서 충돌을 풀거나 GitHub에서 손으로 머지해도 다음 다시 하기가 또 실패한다. 선택지: (a) 포기 뒤 다시 하기에서, 사람이 손으로 머지한 PR의 head가 수락 커밋을 포함하면 머지됨으로 기록 (b) PR의 지금 head가 수락 커밋의 후손이면 그 head로 머지(허브에서 PL 다시 리뷰 없이 사람의 수정이 들어감) (c) 다시 하기가 횟수를 되돌려 kit에게 두 번 더 (d) 지금대로. 막는 것: E8의 손 복구 경로 완료만(E8 문장과 다시 하기 버튼은 만들어짐).
- 기획 맨 위 요약: 몫이 아직 아무에게도 가지 않은(E4·E6) 기획에서 위 요약이 "1. <레포> 레포 몫을 진행하고 있습니다."로 보이는데 레포 칸은 "시작 대기"다(QA가 봄). 같은 요약 문장(`src/hub/kit-plan-pages.ts:271`)은 기준 커밋에도 있어(`:230`) 이 계획의 Unchanged 밖이라 고치지 않음. 바꿀지 정해 주세요.

## 6 확인하지 못한 것
- E5, E7, E8의 실제 Office 쪽: Office 컨테이너가 몫 여럿을 실제 시간으로 하나씩 돌리기(E5), 실제 GitHub 머지 거절·Office의 시험 병합·작업 사본에 base 넣기(`importBase`)·kit의 main 합치기(E7), 실제 레포에서 세 번째 충돌(E8). QA Hub 배포, 이 커밋 이미지의 시험 Office VM, 기획 2~3개의 실제 claude kit 세션, `syjkim0125/pazmo-story-test-be` main 머지가 필요한데 docs/qa.md상 이 머지는 매번 사람의 허락이 필요하고 이 Story에는 허락이 없었음. 사람이 할 일: 이 Story용으로 그 레포 main 머지를 허락한 뒤, QA Hub의 Office로 같은 파일을 고치는 기획 셋을 돌림.
- 리뷰 수정(d9bb121)은 Office 코드(`src/team/kit-lane.ts`)라 QA 스크립트(Office를 link API로 흉내)로는 닿지 않음: 단위 테스트(tests/team-kit-lane.test.mjs)로만 확인.
- 만들기 중 잠금 검사마다의 예시별 QA는 돌리지 않음(그때 QA Hub에 이 Mac에서 닿지 않았음). 예시 결과는 3단계의 전체 QA 한 번(과 리뷰 수정 뒤 재실행)에서 나옴.
- H1 올리기는 기준 커밋 허브로 만든 시험 데이터에서만 확인; 회사 허브의 실제 데이터에서는 배포 때(O6) 확인.
- 화면 읽기 프로그램으로 E1, E4, E7 문장 읽기: 사람이 최종 리뷰에서.
- 성공 지표(시작 가능부터 Office가 가져가기까지 시간), 실패율, 현장 성능: 출시 뒤에만.

## 7 판단
수락 (syjkim0125, 2026-12-14). 5절의 F1은 따로 고르지 않아 만든 대로(d) 둡니다. 기획 맨 위 요약 문장은 그대로 둡니다. E5·E7·E8의 실제 Office·GitHub 쪽은 테스트 레포 머지 없이 수락했고, 회사 허브 배포 뒤 첫 사용에서 봅니다. 결정 D1~D22는 모두 유지합니다.

---
Status: Accepted
