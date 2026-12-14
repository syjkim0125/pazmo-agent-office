# Epic: 같은 레포의 Story가 비어 있는 담당자에게 나뉘어 돈다

## Why
- Today: 허브는 이대로 시작을 누르는 순간 레포 몫의 실행자를 "그 레포 담당자 중 PL을 뺀 이름순 첫 사람"으로 정한다(`src/hub/kit-plan-store.ts:426`). 같은 레포에 Story가 여러 개 올라오면 모두 그 한 사람에게 가서 줄을 서고, 다른 담당자는 놀고 있어도 받지 못한다. 2026-12-11 회사 허브에서 차단 API 기획이 같은 담당자의 다른 기획이 끝나기를 9.5분 기다렸다. 같은 레포의 Story 둘이 따로 머지될 때, 충돌하면 "머지 실패"로 멈추고 사람이 손으로 풀어야 한다.
- Outcome: 레포 몫은 차례가 올 때, 그 레포 담당자 중 일을 가장 적게 맡은 사람에게 간다(같으면 돌아가며). 한 사람은 같은 레포에서 최대 3개까지 맡는다. 먼저 머지된 Story와 충돌하면 같은 kit 세션이 main을 합쳐 맞추고 다시 확인한 뒤, PL이 다시 수락하면 머지된다.

## Users
- PL: 허브 웹의 기획 화면(`/plans/<id>`)에서 누가 맡았는지, 왜 기다리는지 본다. 충돌을 맞춘 최종 리뷰에 다시 답한다.
- 레포 담당자: 자기 Office가 같은 레포 몫을 최대 3개까지 맡아 차례로 돌린다. 화면에서 답하지 않는다(H5 그대로).
- 키보드와 화면 읽기 프로그램 사용자: 기획 화면의 새 문장도 지금 문장과 같은 자리에서 읽힌다.

## What the person will see
- E1. 기획 화면(`/plans/<id>`) 레포 나누기 · 이대로 시작 전 → 직접 수행이 아닌 레포 줄이 "실행 Office: 담당자 중 먼저 비는 사람(지금이면 담당 <이름>)"으로 보인다. 몫이 시작되면 그 레포 칸이 "실행 Office: 담당 <이름>"으로 바뀐다.
- E2. 같은 레포(`pazmo-story-test-be`)만 건드리는 기획 둘 · 담당 A와 B(둘 다 Mac 켜짐, 이 레포 몫 없음)일 때 차례로 이대로 시작 → 두 기획의 레포 칸에 서로 다른 담당 이름이 보이고, 둘 다 몇 분 안에 kit의 첫 말이 나온다. 어느 쪽에도 "같은 담당자의 다른 기획 … 끝나면 시작합니다"가 보이지 않는다.
- E3. 이대로 시작 · 이 레포 몫을 A가 2개, B가 1개 맡고 있을 때 → 새 몫은 담당 B에게 간다. A와 B가 같은 수를 맡고 있으면, 이 레포 몫을 더 오래전에 받은 사람에게 간다.
- E4. (edge) 이대로 시작 · 담당자 모두 이 레포 몫을 3개씩 맡고 있을 때 → 그 레포 칸에 "담당자 모두 이 레포 몫을 3개씩 맡고 있습니다. 하나가 끝나면 시작합니다."가 보인다. 누군가의 몫 하나가 머지되거나 취소되면 몇 분 안에 그 사람(또는 그때 가장 적게 맡은 사람)의 이름이 붙고 kit의 첫 말이 나온다.
- E5. 한 담당자가 같은 레포 몫 둘을 맡았고 두 몫에 동시에 kit 차례가 생김 → 하나가 먼저 돌고, 다른 기획의 레포 칸에 "담당 <이름>의 Office가 다른 기획 「<제목>」의 차례를 마치면 이어서 합니다."가 보인다. 앞 차례가 끝나면 이 몫의 차례가 돈다(S1a: 맡기는 3개, 실행은 Office에서 한 번에 하나).
- E6. (edge) 이대로 시작 · 담당 B의 Mac이 꺼져 있고 A는 켜져 있을 때 → B가 더 적게 맡았어도 몫은 담당 A에게 간다. 담당자 Mac이 모두 꺼져 있으면 그 레포 칸에 "담당자 Mac이 모두 꺼져 있습니다. 먼저 켜지는 담당자가 맡습니다."가 보이고, 먼저 켜진 담당자가 맡는다(S2).
- E7. 같은 파일을 고치는 같은 레포 기획 둘 · 기획 1이 먼저 머지된 뒤 기획 2의 최종 리뷰를 수락 → 기획 2의 레포 칸에 "먼저 머지된 「<기획 1 제목>」과 충돌해 kit가 main을 합치고 다시 확인하고 있습니다."가 보인다. 그 뒤 kit의 새 최종 리뷰가 보이고 수락 / 고쳐서 수락 / 방향이 다름으로 다시 답한다. 수락하면 "머지됨: <PR 주소> · 머지 커밋 <12자>"가 보인다(S3b).
- E8. (edge) 충돌을 맞춘 뒤 수락했는데 그사이 또 다른 Story가 머지되어 다시 충돌, 이렇게 두 번 맞춰도 충돌이 남음 → "머지하지 못했습니다: 두 번 맞춰도 먼저 머지된 Story와 충돌이 남았습니다(<파일들>). 손으로 풀고 다시 하기를 누르세요."와 다시 하기가 보인다. 충돌이 아닌 이유(보호 규칙, 필수 검사)로 머지가 거절되면 지금처럼 머지 실패로 멈춘다.
- E9. (must not happen) 한 사람이 같은 레포 몫을 4개 이상 맡는 일, 맡은 몫이 끝나기 전에 다른 담당자에게 옮겨 가는 일(그 사람이 레포 담당에서 빠지거나 팀에서 나간 때는 지금처럼 옮겨 감), 충돌이 남은 채 main에 머지되는 일, 직접 수행 Story의 몫이 PL 아닌 사람에게 가는 일.
- QA reaches these states by: `docs/qa.md`의 확인용 허브 사본. E1~E6과 E9의 맡기·기다림 상태는 시험 팀원 셋(PL, 담당 A, 담당 B)과 시험용 Mac 짝지음의 보고(Mac 켜짐·꺼짐, 레포 연결, 몫 가져가기)로 만든다. 몫 수(2개, 3개)는 시험 기획을 그만큼 시작해 만든다. E5·E7·E8은 사본 Office(컨테이너, 시험용 claude 토큰)와 테스트 레포 `pazmo-story-test-be`로 실제 kit 차례와 머지를 돌린다. E8의 "두 번 충돌"은 기획 셋이 같은 파일을 고치게 해서 만든다.

## Scope
- Smallest reading: 레포 몫은 차례가 올 때 담당자 중 가장 적게 맡은 사람에게 가고(같으면 돌아가며), 한 사람은 같은 레포 몫을 3개까지 맡으며, 머지 충돌에는 규칙이 하나 있다.
- A fuller reading adds:
  - [x] S1a. "최대 3개" = 맡기 3개, 실행은 Office에서 한 번에 하나: `src/team/kit-lane.ts:166-167`(레포마다 몫 하나, Office에 kit 일 하나) → E5
  - [ ] S1b. "최대 3개" = 동시에 3개 실행(VM을 키움): `src/cli/launcher.ts:151-154`(VM CPU 2개, 4 GB), `src/team/kit-session.ts:844`(kit 컨테이너 4 GB)
  - [x] S2. 나눌 때 Mac이 꺼진 담당자는 건너뜀: 지금은 꺼져 있어도 그 사람에게 가고 켜질 때까지 기다린다(`src/hub/kit-plan-pages.ts:136`) → E6
  - [ ] S3a. 머지 충돌이면 멈추고 충돌 파일과 앞 Story 이름을 보임: 지금은 GitHub의 거절 이유만 보인다(`src/team/kit-lane.ts:66`)
  - [x] S3b. 머지 충돌이면 같은 kit 세션이 main을 합쳐 맞추고, PL이 다시 수락: 지금은 다시 맞추기가 없다 → E7, E8
  - [ ] S3c. 충돌이 없어도 main이 바뀌었으면 머지 전에 늘 맞춤
- Chosen by syjkim0125 on 2026-12-11: S1a, S2, S3b. Distribution "라운드로빈이나 지금 가장 일을 적게 가지고 있는 사람": 가장 적게 맡은 사람, 같으면 더 오래전에 받은 사람(돌아가며).
- Out of scope:
  - O1. S1b 동시에 3개 실행: declined by syjkim0125 (S1a를 고름).
  - O2. S3a, S3c: declined by syjkim0125 (S3b를 고름).
  - O3. Task 단위로 나눠 여러 사람이 한 몫을 만들기: kit는 Task를 한 브랜치에 차례로 쌓아서 나눠도 빨라지지 않는다(2026-12-11 대화).
  - O4. 한 사람이 여러 레포에 걸쳐 맡는 몫의 합계 한도: 요청은 같은 레포 3개. Office는 S1a로 어차피 한 번에 하나만 돌린다.
  - O5. 담당자가 kit 질문에 답하기: 그대로 PL만(hub-story-runs-on-kit H5).
  - O6. 회사 허브 배포: 머지 뒤 따로.
- Unchanged:
  - 직접 수행을 켠 기획: 모든 레포 칸이 "실행 Office: PL Office"다.
  - 한 기획 안의 레포 몫은 차례로 돈다: 뒤 레포 칸은 "앞 레포 몫이 수락되면 시작합니다."
  - 맡은 몫은 끝날 때까지 그 사람에게 있다. 그 사람이 레포 담당에서 빠지거나 팀에서 나가면 지금처럼 "담당이 바뀌어 <이름> Office에서 처음부터 다시 시작합니다."로 옮겨 간다.
  - 맡은 뒤 그 사람 Mac이 꺼지면 지금처럼 "담당 <이름>의 Mac이 꺼져 있습니다(마지막 확인 <시각>). 켜지면 이어서 합니다."로 기다린다.
  - 충돌이 아닌 머지 거절은 지금처럼 "머지하지 못했습니다: <이유>"와 다시 하기, 보드 카드 "머지 실패".
  - 레포에 담당자가 없으면 "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다."
  - 질문 답, 계획 승인, 최종 리뷰 답은 PL이 한다.

## Human decides
- H1. 이 허브 버전이 뜨는 날 이미 실행자가 정해졌지만 아직 시작하지 않은 몫(Office가 한 번도 가져가지 않은 몫) → 새 규칙으로 다시 고른다. 이미 시작한 몫은 그 사람에게 둔다 (syjkim0125, 2026-12-11, 제안대로 승인).
- H2. 되돌리기: 허브를 이전 버전으로 내리면 "아직 아무에게도 가지 않은 몫"을 옛 코드가 읽을 수 없다 → 이 버전은 그런 몫에 옛 규칙의 실행자(이름순 첫 담당자)를 함께 적어 두어, 내려도 옛 동작으로 이어지게 한다 (syjkim0125, 2026-12-11, 제안대로 승인).

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | 0 violations at WCAG 2.2 A and AA on `/plans/<id>` in the states of E1, E4, E5, E6, E7 | script | `[quality: a11y-scan]` |
| Keyboard and focus | 이대로 시작 → 충돌을 맞춘 최종 리뷰에 다시 답하기(E7): every control reachable by Tab; focus visible and not fully hidden; Escape: not applicable, no overlay | agent | `[quality: keyboard]` |
| Narrow screen and large text | at 320 px width and at 200% text: no horizontal scroll, no clipped text, including the E4, E6 and E7 lines with a long plan title | agent | `[quality: narrow]` |
| Empty, loading and error states | 레포 칸: 아직 아무에게도 가지 않음(E4, E6), 맡았지만 기다림(E5), 맞추는 중(E7), 멈춤(E8: 이유와 다시 하기) | agent | `[quality: states]` |
| Code health | no warning from `npm run typecheck` on the lines this branch changed | code-reading check | none |
| Screen reader on the core flow | the person can read E1, E4, E7 lines on `/plans/<id>` | person at the final review | none |
| Field performance, the success metric | measured on real users | after launch only | none |

## Success after launch
- Primary metric: 레포 몫이 시작할 수 있게 된 때부터 Office가 가져가기까지 걸린 시간(중앙값과 90번째), 같은 레포에 몫이 둘 이상 있을 때.
- Must not get worse: kit 레포 몫이 최종 리뷰 전에 실패하는 비율; 머지 실패 비율.
- Events to record: share_assigned(레포, 실행자, 그때 실행자가 맡은 수, 이유: 가장 적음·돌아가며·켜진 사람만), share_unassigned_wait(이유: 모두 3개·모두 꺼짐), merge_conflict_fix(몇 번째, 앞 Story), merge_conflict_gave_up.
- Personal data: none(실행자는 이미 저장된 팀원 id).

## Operability
- Release: all at once (허브 배포 한 번. 팀원 Office는 허브 버전을 따라 바뀐다).
- Roll back when: 담당자 Mac이 켜져 있는데 아무에게도 가지 않은 몫이 30분 넘게 남거나, 충돌 맞추기 뒤 머지된 결과에서 테스트가 깨지면 허브를 이전 버전으로 내린다(H2).

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review
- 만들기는 `story/mac-upload-starts-kit-plan`이 main에 들어간 뒤 시작한다(같은 `src/hub/kit-plan-store.ts`를 크게 고친다).

---
Size: large
Status: Approved
Owner: syjkim0125
