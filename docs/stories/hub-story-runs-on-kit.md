# Epic: 허브 Story가 레포마다 kit 세션으로 돈다

## Why
- Today: 허브와 Office는 자체 엔진(PM·Lead·개발·리뷰어 역할 프롬프트, 그 출력 형식, 형식 검사 코드)으로 돈다. kit(pazmo-story-to-dev)는 사람이 직접 쓰는 claude에서만 쓰이고, Office는 kit 형식을 코드에 옮겨 적어 흉내 낸다(`src/runners/planning.ts:869`, `src/core/contract-shape.ts:8`). 그래서 kit가 바뀔 때마다 Office 코드를 고쳐야 하고(Office는 story-qa 0.2 형식, kit는 0.5.3), 그 사이 팀은 두 형식을 읽으며, kit의 보안·QA·최종 리뷰 단계가 Office에는 없다.
- Outcome: 허브+Office가 kit 위에서 도는 협업 도구가 된다. 허브 Story는 레포마다 kit 세션 하나로 나뉘어 차례로 돌고, 각 세션은 그 레포 담당자의 Office(또는 "직접 수행"이면 PL Office)가 허브가 정한 kit로 실행한다. Office는 kit 글을 해석하지 않고 허브 웹의 사람과 이어 주기만 한다. kit 새 버전은 Office 재배포 없이 다음 세션부터 쓰인다.

## Users
- PL: 허브 웹에서 Story를 시작하고, 레포 나누기를 확인하고, 모든 레포 몫의 kit 질문에 답하고, 계획을 승인하고, 최종 리뷰에 답한다.
- 팀원(레포 담당자): 자기 Office가 자기 레포 몫의 kit 세션을 자기 claude 구독으로 실행한다. 이 Epic에서는 답하지 않는다(H5).
- 화면 읽기 프로그램과 키보드로 허브를 쓰는 사람, 한국어 화면.

## What the person will see
- E1. 새 Story 화면(`/projects/<id>/new-story`) · 열기 → "kit 0.5.3으로 진행합니다" 줄과 **직접 수행** 스위치(기본 꺼짐)가 보인다. (승인 뒤 고침, 2026-12-03, 사람: "0.5.3으로 업뎃해". 승인 때는 "kit 0.5.1로".)
- E2. 새 Story · 하고 싶은 일을 적어 시작 → 몇 분 안에 기획 화면(`/plans/<id>`)에 **레포 나누기** 제안이 보인다: 레포마다 그 레포에서 할 몫 한 줄, 순서(예: 1. be → 2. fe), 실행할 Office(담당자 이름, 직접 수행이면 "PL Office"). PL은 레포를 빼거나 더하고 순서를 바꾼 뒤 **이대로 시작**을 누른다.
- E3. 이대로 시작 → 기획 화면에 레포별 칸(be: kit 대화 · 담당자 Office / fe: 대기)이 보이고, 몇 분 안에 첫 레포 kit 세션의 첫 말(크기와 이유 한 줄, 질문)이 kit 글 그대로 나타나며 아래에 답 칸과 **보내기**가 있다.
- E4. 답을 적고 보내기 → kit의 다음 말이 이어서 보이고, kit가 계획을 쓰면 그 계획 글이 그대로 보인다. 중간·큰 작업은 **계획 승인**을 눌러야 "만들고 확인"으로 바뀌고 승인 전에는 그 레포에 커밋이 생기지 않는다. 작은 작업은 "작은 작업(바로 진행): 지금 → 바뀐 뒤" 줄 뒤 바로 "만들고 확인"으로 간다.
- E5. 최종 리뷰 · 레포 몫의 kit 최종 리뷰 글(의도 · 해 보기 · 결정 · 근거 · 사람이 정할 것 · 확인하지 못한 것)이 그대로 보이고 **수락 / 고쳐서 수락 / 방향이 다름**으로 답한다. 수락하면 그 레포 몫은 지금 결과 승인 뒤와 같은 머지 흐름으로 가고, 다음 레포 몫이 시작된다. 다음 세션의 첫 요청에는 앞 레포의 수락된 커밋과 그 계획·최종 리뷰 글이 들어 있다.
- E6. 직접 수행을 켜고 시작한 Story → 레포 나누기와 레포 칸의 실행 Office가 모두 "PL Office"다.
- E7. kit 저장소에 새 버전(태그)이 생김(H1) → 호환 시험을 통과하면, 그다음 시작하는 kit 세션부터 새 버전 줄("kit 0.6.0으로 진행합니다")이 보인다. Office 재배포는 없고, 진행 중인 세션은 시작한 버전으로 끝까지 간다.
- E8. (edge) 호환 시험을 통과하지 못한 kit 버전이 나옴 → 허브는 그 버전을 쓰지 않고 "kit 0.6.0은 이 허브와 맞지 않습니다: <이유>"를 보이며, 지금 버전으로 계속 돈다.
- E9. (edge) 레포 몫을 실행할 담당자의 Mac이 꺼져 있음 → 그 레포 칸에 "담당 <이름>의 Mac이 꺼져 있습니다(마지막 확인 <시각>). 켜지면 이어서 합니다."가 보이고, 켜지면 이어서 돈다.
- E10. (edge) 업그레이드 때 옛 방식으로 진행 중인 기획 → "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요"로 멈춘다. 데이터는 지우지 않는다(H3).
- E11. (must not happen) 팀원 Mac의 claude에 kit가 설치되는 일, claude·GitHub 토큰이 허브(화면·DB)에 나타나는 일, kit 세션이 허용 목록(H2) 밖에 닿거나 GitHub에 쓰는(push) 일.
- QA reaches these states by: `docs/qa.md`의 확인용 허브 사본 + 사본 Office 둘(PL과 담당자 역할, 컨테이너, 시험용 팀 claude 토큰) + 테스트 레포(`pazmo-story-test-be`·`-fe`). 새 kit 버전과 맞지 않는 버전은 시험용 kit 사본(로컬 git 태그)을 허브의 kit 출처로 두어 만들고, 옛 방식 기획은 업그레이드 전 사본 데이터로 만든다.

## Scope
- Smallest reading: 위 E1~E11. 레포 몫은 차례로 돌고, 레포 나누기는 PL Office의 AI가 제안하고 PL이 확인한다.
- Chosen by the owner on 2026-12-02~03: kit 위의 협업 도구 방향; 여러 레포 Story는 레포마다 kit 세션 하나(kit는 고치지 않음); 레포 나누기는 AI가 찾고 PL이 확인; 작업은 담당자 Office로 가는 것이 기본이고 "직접 수행"이면 PL Office; 레포 몫은 차례로(앞 레포 결과를 다음이 봄); Epic 나누기(아래 O1~O3).
- Out of scope:
  - O1. 팀원 Mac에서 앱을 띄우는 QA: Epic 2. 이 Epic에서 kit의 QA는 실행 Office의 컨테이너에서 돌고, 앱을 띄우지 못하면 kit 규칙대로 "확인하지 못한 것"에 남는다.
  - O2. Mac claude에서 "허브에 올려줘"로 올리기(웹 변화 없이): Epic 3. 지금의 `team upload`는 그대로 둔다.
  - O3. 혼자 쓰는 Office를 kit로: Epic 4.
  - O4. 레포 몫을 동시에 돌리기: 차례로 하기로 함(the owner's choice).
  - O5. 레포 담당자가 kit 질문에 답하기: 이번에는 PL만(H5).
  - O6. kit 저장소 수정: 필요 없음.
  - O7. 컨테이너 이미지·토큰·허브 버전을 따르는 자동 업데이트: `story/office-in-container`의 일. 이 Epic은 그 브랜치가 main에 들어간 뒤에 만든다.
  - O8. 회사 허브 배포: 머지 뒤 따로.
- Unchanged:
  - 이미 끝난 Story와 보드에 있는 Story는 지금처럼 보인다. Story 해시 계산법(`src/core/story-hash.ts`).
  - 기획의 질문에 답하고 승인하는 사람은 그 기획의 PL이다.
  - 팀원 Mac에는 claude 플러그인을 설치하지 않는다. 토큰은 각자의 claude 구독이다.
  - push와 머지는 Office가 kit 세션 밖에서 한다.

## Human decides
- H1. kit 새 버전이 허브에 들어오는 방식 → (ㄱ) 자동: 허브가 kit 저장소의 새 태그를 찾아 호환 시험을 통과하면 적용한다. 진행 중인 세션은 시작한 버전으로 끝까지 간다 (owner, 2026-12-02).
- H2. kit 세션의 네트워크 → (ㄱ') 허용 목록: Claude API, 회사 GitHub(그 Story 레포만 읽는 토큰), npm 레지스트리. kit는 그 레포 몫만 담은 컨테이너에서 커밋까지만 하고, push와 머지는 Office가 밖에서 한다 (owner, 2026-12-03; 2026-12-02의 "Claude API만"을 바꿈).
- H3. 업그레이드 때 옛 방식으로 진행 중인 기획·Story → 멈추고 새로 시작한다. 데이터는 지우지 않는다 (owner, 2026-12-03).
- H4. 허브에 저장된 옛 형식 Story → 읽기만 한다 (Unchanged).
- H5. 레포별 kit 세션의 질문 답·계획 승인·최종 리뷰 답 → 모두 PL이 한다. 담당자 Office는 실행만 한다. 나중에 담당자가 답하게 바꿀 수 있다 (owner, 2026-12-03).

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | 0 violations at WCAG 2.2 A and AA on `/projects/<id>/new-story`, `/plans/<id>`, `/stories/<id>` | script | `[quality: a11y-scan]` |
| Keyboard and focus | 새 Story(직접 수행 스위치) → 레포 나누기(빼기·더하기·순서·이대로 시작) → kit 대화(보내기) → 계획 승인 → 최종 리뷰 답: every control reachable by Tab; focus visible and not fully hidden; Escape: not applicable, no overlay | agent | `[quality: keyboard]` |
| Narrow screen and large text | at 320 px width and at 200% text: no horizontal scroll, no clipped text, including a long kit message, a long plan and three repo columns | agent | `[quality: narrow]` |
| Empty, loading and error states | 레포 나누기와 kit 대화: 아직 말 없음, 쓰는 중, 멈춤(이유와 다시 하는 법, 쓴 답은 남음) | agent | `[quality: states]` |
| Code health | no warning from `npm run typecheck` on the lines this branch changed | code-reading check | none |
| Screen reader on the core flow | the person can complete E2~E5 | person at the final review | none |
| Field performance, the success metric | measured on real users | after launch only | none |

## Success after launch
- Primary metric: 시작한 Story 중 모든 레포 몫이 최종 리뷰 "수락"까지 간 비율과, 시작부터 마지막 수락까지 걸린 시간.
- Must not get worse: 레포 몫 하나가 실패해 멈추는 비율; 담당자 Office가 레포 몫을 가져가기까지 걸리는 시간.
- Events to record: 레포 나누기 확인, kit 세션 시작(레포, 실행 Office, kit 버전), kit가 사람을 기다림, 사람의 답, 최종 리뷰 판단, kit 버전 적용·거절.
- Personal data: 새로 모으는 것 없음. kit 대화 글(요청과 답)은 지금 기획의 질문·답처럼 허브에 남는다.

## Operability
- Release: all at once(허브 배포와 함께, 팀원 Office는 허브 버전을 따름).
- Roll back when: 호환 시험을 통과한 kit 버전에서 kit 세션이 최종 리뷰 전에 멈춘 레포 몫이 둘 이상이면 허브 설정으로 kit 버전을 이전 태그에 고정한다. Office 쪽 결함이면 허브를 이전 버전으로 되돌리고, 팀원 Office도 따라 내려간다.

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large
Status: Approved (owner, 2026-12-03, "승인")
Owner: syjkim0125
