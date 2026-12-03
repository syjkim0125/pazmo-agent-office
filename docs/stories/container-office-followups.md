# Story: 컨테이너 Office로 옮긴 뒤 남은 안내·상태 글자와 멈춤을 바로잡는다

## Why
- Today: office-in-container Epic(2026-12-03 수락)은 팀원 Office를 이미지 안에서 돌리게 했지만, 최종 리뷰에서 다섯 가지를 뒤로 미뤘다([리뷰 5·6절](office-in-container.review.md), [결정 F5·F6·D9](office-in-container.decisions.md)).
  - Task가 실행기 로그인·준비 문제로 멈추면 Task 화면이 아직 "Mac 터미널에서 claude를 실행해 로그인…"이라고 한다. 컨테이너 Mac에는 그 claude가 없다.
  - 결과 승인 뒤 머지 동안 Story 보드 카드는 `머지 중`인데 Story 화면 머리와 `/tasks`의 Story 줄은 `승인 대기`다.
  - 네트워크·회사 인증서·한도·결제 문제일 때 Office가 일을 가져가려 할 때마다(30초마다) claude 확인(최대 90초)을 다시 돌린다.
  - 컨테이너 Office 기록이 "repo 연결 없음"일 때 Mac에서 실행할 수 없는 `pazmo-office hub-link --project …`를 하라고 한다.
  - Task의 엔지니어 실행이 한도를 넘기면 허브는 계속 `진행 중(구현)`이고, 그 Task가 PL의 머지를 막아 누군가 취소할 때까지 풀리지 않는다.
- Outcome: 사람이 고르는 항목마다, 컨테이너 Mac의 팀원과 PL이 보는 글자가 실제 상태와 실제로 할 수 있는 일을 말하고, 멈춘 Task가 멈췄다고 보인다.

## What the person will see
- 예시는 아래 Scope의 고른 항목 밑에 있다: E1(S1), E2(S2), E3(S3), E4(S4), E5(S5a), E6(S5b).
- E0. (must not happen) 고르지 않은 항목의 화면 글자·동작이 지금과 달라지는 일.
- QA reaches these states by: 허브는 `docs/qa.md`의 router-mode 사본(또는 로컬 허브)에서 시험 Mac을 짝짓고, Task의 멈춘 이유·Story의 승인 기록은 그 사본의 시험 Story에 만든다(실패 보고·결과 승인 기록을 시험 Mac 토큰으로 보냄). E5·E6의 긴 엔지니어 실행은 시험 repo의 Task가 검증 명령 대신 구현 중에 `sleep`을 돌리게 해서 만들고, E5는 QA에서만 켜는 환경 변수(`PAZMO_QA_ENGINEER_MS`, 운영 사용자는 볼 수 없음)로 엔지니어 한도를 짧게 줄여 30분을 기다리지 않는다. 컨테이너 Office의 기록과 실행기 확인은 `docs/qa.md`의 시험 홈·시험 Colima VM의 컨테이너 Office로 보고, 네트워크 문제는 그 컨테이너의 API 연결을 막아서 만든다.

## Scope
- Smallest reading: 다섯 항목을 하나씩 사람이 고친다/그대로 둔다로 고른다. 고른 것만 만든다(고른 것이 없으면 만들 것이 없다).
- A fuller reading adds:
  - [x] S1. (F5) → E1. 실행기 문제로 멈춘 Task의 이유: `src/hub/story-pages.ts:42-43` `FAILURES`의 `RUNNER_LOGIN`·`RUNNER_NOT_READY`가 지금 "Mac 터미널에서 claude를 실행해 로그인한 뒤 다시 시도하세요"·"Mac에서 claude 설치와 로그인을 확인한 뒤 다시 시도하세요" → would add:
    - E1. 허브 Task 화면(맡은 팀원) · 컨테이너 Office가 claude 로그인 문제로 Task를 멈춤(`RUNNER_LOGIN`) → 이유가 `Mac의 AI 로그인이 풀렸습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요.`이고 `내 Mac 화면`은 `/mac` 링크다. `RUNNER_NOT_READY`는 `Mac의 AI 실행기가 준비되지 않았습니다. 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행한 뒤 다시 시도하세요.` PL 등 다른 사람에게는 지금처럼 첫 문장과 `맡은 사람이 다시 시도할 수 있습니다…`만 보인다(D30처럼 그 사람의 `/mac`으로 가는 링크 없음).
  - [x] S2. (F6) → E2. 머지 중 Story의 상태 글자: `src/hub/story-pages.ts:435` Story 화면 머리와 `src/hub/board-pages.ts:159` `/tasks`의 Story 줄은 `storyStateLabel(s.state)`(`승인 대기`)만 본다; Story 보드 카드는 `src/hub/board-pages.ts:79-80`에서 `머지 중` → would add:
    - E2. PL이 Story 결과를 승인한 뒤 머지 동안 · 허브 Story 화면(`/stories/<id>`)과 `/tasks` → 머리의 상태 글자와 `/tasks`의 그 Story 줄이 `머지 중`(진행 색)이다. Story 화면의 단계 줄은 `승인 대기`에 그대로 있고, 머지가 끝나면 지금처럼 `완료`다. 사람이 머지할 PR이 남았을 때와 머지가 계속 실패할 때도 `머지 중`(D33과 같음).
  - [x] S3. (D9) → E3. 잘 안 된 실행기 확인 답을 잠시 담아 둠: `src/runtime/container-runner.ts:112-114`는 지난 답이 `ok`가 아니면 매번 다시 claude 확인(최대 90초, `src/runners/claude-login-probe.ts:15`)을 돌리고, Office는 일을 가져가려 할 때마다(30초, `src/team/office.ts:49`) 그 확인을 부른다 → would add:
    - E3. 시험 컨테이너 Office · 컨테이너에서 Claude API로 가는 연결을 막고 5분 둠 → 그동안 `/mac`의 `실행기 준비됨` 칸은 지금처럼 `아직: …네트워크…`이고, Office가 claude 확인을 시작하는 횟수는 1분에 한 번 이하다(지금은 30초 틱마다). 토큰을 바꾸거나 설치 한 줄을 다시 실행하면 1분을 기다리지 않고 바로 다시 확인해, 지금처럼 몇 분 안에 통과한다.
  - [x] S4. → E4. 컨테이너 Office의 "repo 연결 없음" 이유: `src/team/office.ts:452-454` `why`가 `no Hub link yet; connect it with pazmo-office hub-link --project <repo>` → would add:
    - E4. 시험 컨테이너 Office · 허브 연결이 없는 담당 repo가 있을 때 Office 기록(`docker logs`) → `team: <repo>: not claiming yet: no Hub link yet; 허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`(D35의 gh 이유와 같은 끝 문장). 컨테이너 밖 Office는 지금 문구 그대로다.
  - S5a, S5b는 함께 고를 수도 있다. 지금 상태: Story Task의 엔지니어 실행 한 번은 4분 한도다(`src/runtime/live.ts:667` `timeoutMs: 240000` → `src/core/budgets.ts:421-436` lease 마감; claude 프로세스도 그 마감에 잘림, `src/runners/engineer.ts:20-23`). 넘기면 lease가 `DEADLINE_EXCEEDED`로 `unknown`이 되는데(`src/core/budgets.ts:715-720`), `src/runtime/native-office.ts:1447`은 `pending`만 멈춤으로 보아 Office는 계속 `build`로 알린다. 90분(`src/team/executor.ts:26`) 뒤에야 다음 시도로 넘어가고, 세 번째 시도 뒤에야(약 4.5시간) `실패`를 보내 claim을 푼다. 그동안 그 claim이 PL의 머지를 막는다(`src/team/office.ts:936-937`). main(66a1cdc)에서도 같다.
  - [x] S5a. → E5. 한도를 넘긴 실행을 바로 멈춤으로 봄 → would add:
    - E5. 허브 Task 화면 · 엔지니어 실행이 한도(S5b로 10분)를 넘김 → 그 시도는 바로 끝나고 다음 시도가 시작된다(진행 중(구현) 그대로). 세 번 모두 넘기면(약 30분) Task가 `실패`가 되고, 맡은 팀원에게 이유 `AI 구현이 한 번에 쓸 수 있는 시간(10분)을 넘겨 멈췄습니다. 메모로 범위를 좁혀 다시 시도하세요.`가 보인다. Task는 `멈춤(실패)`로 보이고, 맡은 사람이 다시 시도하거나 PL이 풀면 다음 일로 넘어간다(F1 (a), syjkim0125 2026-12-03 최종 리뷰).
  - [x] S5b. → E6. 엔지니어 실행 한 번의 한도를 10분으로 올림(기획 단계 `PLAN_TURN_MS` 10분과 같음; Task 예산 60분과 실행 예약 상한 10분, `src/core/budgets.ts:44`, `:363`은 그대로) → would add:
    - E6. 허브 Task 화면 · 4분보다 오래(QA는 약 6분) 걸리는 엔지니어 실행 → 끝까지 돌고 Task가 `진행 중(리뷰)`로 넘어간다. 10분을 넘기는 실행은 지금처럼 잘린다.
- Chosen by syjkim0125 on 2026-12-03: S1, S2, S3, S4, S5a, S5b(10분).
- Out of scope:
  - O1. 리뷰 6절의 나머지(실제 팀원 Mac에서의 옮기기·재부팅, 사용량 화면, VoiceOver, ghcr 공개 설정, 새 VM 시작 8분, 허브 재시작 뒤 76초, gh 로그인 없는 Mac의 `/mac` 칸, PL 올리기 60분, 실패한 Task의 claim이 새 기획을 막음, `terminal report missing` 한 번, 시험 데이터 지우기): 요청이 고른 다섯 항목이 아니다. 각자 따로.
  - O3. 팀원 한 사람이 여러 Task를 동시에 쥐기(지금은 사람마다 하나, `src/team/store.ts:178`, 계약 M16): 요청에 없다. 허브 규칙·Office 기록·VM 자원·구독 사용량을 함께 바꾸는 별도 일이다(2026-12-03 대화에서 나옴).
  - O2. kit 0.5.0 Story 형식으로 옮기는 기획 흐름(`src/runners/planning.ts`, `src/runners/team-planning.ts`, `src/team/planner.ts`, `src/team/plan-gates.ts`): 다른 Story(`hub-story-runs-on-kit`)가 바꾼다. 이 Story는 건드리지 않는다.
- Unchanged:
  - Task 화면과 `/me`의 "쉬는 중" 문구(D30): `Mac의 실행기가 준비되지 않아 쉬는 중입니다. …`, `AI 사용 한도라 쉬는 중입니다. …`.
  - 다른 멈춘 이유: `AI 사용 한도가 6시간 안에 풀리지 않았습니다. 한도가 풀린 뒤 다시 시도하세요.`, `AI 결제·크레딧 문제입니다. 결제를 확인한 뒤 다시 시도하세요.`, `90분 안에 끝나지 않았습니다. 메모로 범위를 좁혀 다시 시도하세요.`
  - Story 보드 카드의 `머지 중`과 `승인 대기` 칸 개수, PL의 확인할 것과 프로젝트 칩(D33). 승인 전 Story의 `승인 대기`.
  - `/mac`의 설치 확인 네 칸과 그 문구. 처음 실행기 확인(Office가 켜질 때)과 6시간 다시 확인(D9의 `ok` 담아 두기).
  - 컨테이너 밖 Office의 기록 `no Hub link yet; connect it with pazmo-office hub-link --project <repo>`.

## Human decides
- 없음(`references/risks.md`의 결제·재고·인증·외부 연동·이관·민감 정보 결정에 해당하는 것이 없다).
- F1. 실패를 보고한 Task가 그 팀원의 열린 Task로 남아 PL의 머지와 다음 일을 막는 지금 구조 → (a) 그대로 두고 E5를 고침(syjkim0125, 2026-12-03 최종 리뷰 "F1 (a)로 수락").

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | WCAG 2.2 A·AA 위반 0, E1·E2가 닿는 Task 화면·Story 화면·`/tasks` | script | `[quality: a11y-scan]` |
| Keyboard and focus | E1의 `내 Mac 화면` 링크가 Tab으로 닿고 초점이 보임. overlay 없음: not applicable | agent | `[quality: keyboard]` |
| Narrow screen and large text | 320px·200% 글자에서 E1 이유와 E2 머리 글자가 가로 스크롤·잘림 없음 | agent | `[quality: narrow]` |
| Code health | 이 브랜치가 바꾼 줄에 `npm run typecheck`·lint 경고 없음 | code-reading check | none |
| Screen reader | E1 이유와 링크를 VoiceOver로 읽음 | person at the final review | none |

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: medium
Status: Approved
Owner: syjkim0125
