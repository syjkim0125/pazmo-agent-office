# Epic: kit 기획의 남은 여섯 곳 다듬기

## Why
- Today: Epic 1(허브 Story가 레포마다 kit 세션으로 돈다, [최종 리뷰](hub-story-runs-on-kit.review.md))을 수락하며 여섯 곳을 열어 두었다. 작은 작업의 "작은 작업(바로 진행)" 줄이 화면에 안 나온다(Office가 차례의 마지막 말만 넘김, `src/team/kit-session.ts:16`). `team upload`의 거절 문구가 kit 0.5에 없는 `/story-qa`를 가리킨다(`src/team/upload.ts:95`). kit 세션의 시크릿 스캔이 허용 목록 때문에 엔진(gitleaks)을 받지 못해 Story마다 "확인하지 못한 것"으로 남는다(`src/team/kit-proxy.cjs:9`). 한국어 요청에 영어 레포 줄이 하나라도 있으면 레포 나누기 제안 전체가 거절된다(`src/runners/repo-split.ts:21`). 한 담당자에게 두 기획의 몫이 겹치면 뒤 몫이 이유 없이 "시작 대기"에 머문다(`src/hub/kit-plan-store.ts:826`). 실행 담당자가 몫 도중에 그 레포 담당에서 빠지면 그 몫이 멈춘다(`src/hub/kit-plan-store.ts:365`, D14).
- Outcome: 여섯 곳 모두 PL이 막히지 않고, 화면에 이유가 보이며, kit가 하려던 확인을 그대로 한다.

## Users
- PL: 허브 기획 화면에서 kit 대화와 레포 칸을 보고 답한다. Mac에서 `team upload`를 쓴다.
- 팀원(레포 담당자): 자기 Office가 레포 몫을 실행한다. 담당이 바뀌면 새 담당자의 Office가 이어받는다.
- 관리자: 레포 담당을 정한다.
- 화면 읽기 프로그램과 키보드로 허브를 쓰는 사람, 한국어 화면.

## What the person will see
- E1. 기획 화면 · 작은 작업 레포 몫이 돔 → kit 칸에 그 차례의 kit 말이 순서대로 보인다: "작은 작업(바로 진행): 지금 → 바뀐 뒤" 줄, 이어서 kit의 보고(모두 kit가 쓴 그대로). (S1a)
- E2. PL Mac · `pazmo-office team upload --story <kit 0.5 형식 Story>` → 거절 문구가 "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요"와 이 명령이 옛 story-qa 형식만 받는다는 설명을 보인다. 거절 문구와 `team upload --guide` 어디에도 `/story-qa`가 없다. (S2)
- E3. 실제 kit 레포 몫이 최종 리뷰까지 감 → kit 리뷰의 근거에 시크릿 스캔과 코드 약점 검사가 돈 결과가 있고, "확인하지 못한 것"에 시크릿 스캔이나 스캐너 엔진을 받지 못했다는 줄이 없다. (S3b, S7)
- E4. 한국어 요청에서 AI가 레포 줄 하나를 영어로 씀 → 레포 나누기 제안이 그 줄 그대로 화면에 나오고, PL이 그 줄을 고쳐 **이대로 시작**할 수 있다. 기획에 없는 레포나 빈 줄은 지금처럼 거절한다. (S4)
- E5. 같은 담당자의 다른 기획 레포 몫이 먼저 돌고 있음 → 기다리는 칸에 "같은 담당자의 다른 기획 「<제목>」 레포 몫이 끝나면 시작합니다"가 보인다. (S5a)
- E6. 진행 중인 레포 몫의 실행 담당자가 그 레포 담당에서 빠짐 → 그 칸의 실행 Office가 지금 담당자(D14 규칙)로 바뀌고, 그 Office가 몫을 기준 브랜치에서 처음부터 다시 시작하며, 칸에 "담당이 바뀌어 <새 담당> Office에서 처음부터 다시 시작합니다"가 보인다. (S6c)
- E7. (edge) 담당자가 빠졌는데 그 레포를 맡은 사람이 아무도 없음 → 칸에 "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다"가 보이고, 담당이 생기면 E6처럼 이어진다.
- E8. (must not happen) kit 세션의 허용 목록에 새 주소가 더해지는 일, kit 세션이 스캔 엔진을 네트워크에서 내려받는 일.
- QA reaches these states by: E1, E3, E5~E7은 `docs/qa.md`의 QA 허브와 시험 컨테이너 Office 두 대(PL, 담당자)로 실제 kit 차례를 돌린다. 담당 변경은 QA 허브 관리자가 레포 담당을 바꿔 만든다. E2는 이 Mac에서 시험용 Story 파일로, E4는 시험용 AI 출력(고정본)으로 만든다.

## Scope
- Smallest reading: 여섯 곳 모두, 원인은 그대로 두고 그 사실이 화면이나 안내에 정확히 보이게 한다.
- A fuller reading adds:
  - [x] S1a. Office가 한 차례의 kit 말을 모두 순서대로 넘김: `src/team/kit-session.ts:16`(마지막 말만) → E1
  - [x] S2. `team upload` 거절 문구와 안내를 고침: `src/team/upload.ts:95` 외 3곳 → E2
  - [x] S3b. Office 이미지에 시크릿 스캔 엔진(gitleaks)을 고정 버전으로 넣음: 엔진은 `~/.pazmo/bin/<플랫폼>`에서 찾고 없으면 내려받는다(@pazmo/cli 0.1.3), 허용 목록 `src/team/kit-proxy.cjs:9` → E3
  - [x] S4. 영어 줄이 있어도 제안을 받음: `src/runners/repo-split.ts:21`(한글 검사) → E4
  - [x] S5a. 기다리는 이유를 보임: `src/hub/kit-plan-store.ts:826` → E5
  - [x] S6c. 다음 리스 때 D14 규칙으로 지금 담당자가 맡음: `src/hub/kit-plan-store.ts:365` → E6, E7
  - [x] S7. 코드 약점 검사 엔진(opengrep)도 S3b처럼 이미지에 넣음: 같은 스캐너가 opengrep도 내려받다가 막혀 kit 스캔이 일부만 돈다(Epic 1 QA) → would add: E3의 근거에 코드 약점 검사도 돈 결과가 있음
- Chosen by the owner on 2026-12-08: S1a, S2, S3b, S4, S5a, S6c ("추천대로"), S7 ("S7 넣고 승인").
- Out of scope:
  - O1. 팀원 Mac에서 앱을 띄우는 QA(Epic 2), Mac claude에서 올리기와 `team upload`가 0.5 Story를 받기(Epic 3), 혼자 쓰는 Office(Epic 4).
  - O2. S1b(예시 문장 고치기), S3a(허용 목록에 주소 더하기), S5b(기다리는 동안 자리 놓기), S6a(이유만 보이기), S6b(PL이 담당 고르기): declined by the owner.
  - O3. 담당이 바뀔 때 앞 담당자 Mac에 남은 kit 대화를 넘겨받기: 새 담당자는 처음부터 다시 시작한다.
  - O4. kit 저장소 수정, 옛 엔진 코드 정리, 회사 허브 배포(머지 뒤 따로).
- Unchanged:
  - kit 세션의 허용 목록(H2): Claude API, npm 레지스트리, 그 레포의 Git 호스트(443).
  - 답하고 승인하는 사람은 PL이다. 레포 나누기 → 레포별 kit 세션 → 수락 → 머지 흐름.
  - 이미 진행 중인 kit 기획, `team upload`가 옛 story-qa 형식 Story를 받는 동작.

## Human decides
- 새로 정할 것 없음. S3b의 엔진은 Office 이미지가 gh·codex를 넣는 방식(버전과 sha256 고정, `deploy/office/Dockerfile`)을 따른다. S6c는 이미 있는 D14 규칙을 쓴다.

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | 0 violations at WCAG 2.2 A and AA on `/plans/<id>` with the states E1, E5, E6, E7 | script | `[quality: a11y-scan]` |
| Keyboard and focus | the plan page's share boxes in those states: every control reachable by Tab; focus visible; Escape: not applicable, no overlay | agent | `[quality: keyboard]` |
| Narrow screen and large text | at 320 px width and 200% text: no horizontal scroll, no clipped text, with several kit messages in one turn and a long plan title in the E5 line | agent | `[quality: narrow]` |
| Code health | no warning from `npm run typecheck` on the lines this branch changed | code-reading check | none |
| Screen reader on the core flow | the person can read E1, E5, E6 lines | person at the final review | none |
| The success metric | measured on real Stories | after launch only | none |

## Success after launch
- Primary metric: kit 최종 리뷰의 "확인하지 못한 것"에 시크릿 스캔이 나오는 Story 수가 0이 되고, 이유 없이 하루 넘게 "시작 대기"인 레포 몫이 0이다.
- Must not get worse: 레포 나누기가 거절되는 비율; Office 이미지 크기와 받는 시간.
- Events to record: 담당 변경으로 레포 몫을 다시 시작함(레포, 앞·새 담당), 한 차례에 넘긴 kit 말의 수.
- Personal data: none.

## Operability
- Release: all at once(허브 배포와 함께, 팀원 Office는 허브 버전의 이미지를 받음).
- Roll back when: 레포 나누기 거절이 늘거나, 담당 변경 뒤 다시 시작한 몫이 멈추면, 허브를 이전 버전으로 되돌린다(팀원 Office도 따라 내려감).

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large
Status: Approved (owner, 2026-12-08, "S7 넣고 승인")
Owner: syjkim0125
