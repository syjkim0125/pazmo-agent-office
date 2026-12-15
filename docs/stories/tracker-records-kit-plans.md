# Epic: 켜 둔 사람의 Office가 kit 기획과 레포 몫을 팀이 쓰는 트래커(Jira, Notion 등)에 알아서 기록한다

## Why
- Today:
  - 허브 kit 기획은 레포 몫마다 kit 세션으로 돌지만, 팀이 쓰는 트래커(회사는 Jira)에는 아무것도 남지 않는다.
    - 팀원이 Story·Task를 손으로 만들고, 예상 시간·시작일·끝난 날·작업 시간을 손으로 채운다.
    - 어느 팀원의 Office가 어느 레포 몫을 했는지도 트래커에는 보이지 않는다.
  - 허브에는 트래커 설정이 없다. 사람별 설정은 "자동으로 일하기" 하나뿐이다(`src/hub/pages.ts:361`, 저장은 `src/hub/story-store.ts:2172`).
- Outcome:
  - "작업 기록"을 켜 둔 사람의 Office가 정해진 때에 트래커를 채운다.
    - 기획 하나는 트래커의 Story 하나가 된다.
    - 레포 몫 하나는 그 Story에 달린 Task 하나가 되고, 몫을 맡은 사람에게 배정된다.
    - 예상 시간, 시작일, 끝난 날, 작업 시간, 상태가 채워진다.
  - 제품은 특정 트래커를 모른다.
    - 관리자가 허브에 트래커 MCP 서버와 "기록 안내 글"을 넣는다.
    - 기록은 그 MCP를 쓰는 기록용 claude가 한다.
    - 그래서 같은 제품으로 Jira, Notion, Linear 등을 설정만 바꿔 쓴다(2026-12-14 사용자 결정: 제품이 Jira와 강하게 묶이지 않게).

## Users
- PL: 기획을 허브 웹의 새 Story나 Mac claude의 "허브에 올려줘"로 시작하고, 레포 나누기 확인 화면에서 예상 시간을 고친다.
- 레포 담당자: 자기 Office가 맡은 몫을 자기 이름으로 기록한다. 화면에서 따로 답하지 않는다.
- 허브 관리자: 트래커 MCP 서버와 프로젝트마다 기록 안내 글을 넣는다.
- 모든 팀원은 각자 토큰을 넣는다.
  - Mac 터미널을 쓰는 사람은 명령으로 넣는다.
  - Mac claude를 쓰는 사람은 말로 시킨다.
- 화면은 한국어다. 화면 낭독기·키보드 사용자를 빼지 않는다.

## What the person will see
- E1. 허브 `작업 기록 연동` 페이지 (새 페이지) · 관리자와 일반 팀원
  - 관리자는 팀 설정 칸을 채우고 [저장]을 누른다.
    - **트래커 MCP 서버**
    - **서버 설정**: 비밀이 아닌 값, 한 줄에 하나
    - **토큰을 넘길 이름**
    - **이슈 주소**: 이슈 키를 넣으면 그 이슈가 열리는 주소 모양 (F2, JongKun Kim 2026-12-15 최종 리뷰)
    - 프로젝트마다 **기록 안내 글**
  - 빈 칸에는 회색 예시가 보인다.
    - MCP 서버 칸: `예: ghcr.io/어느-팀/tracker-mcp@sha256:… 또는 https://mcp.도구.com/…`
    - 서버 설정 칸: `예: JIRA_URL=https://jira.example.com`
    - 토큰을 넘길 이름 칸: `예: JIRA_PERSONAL_TOKEN (주소로 붙는 서버는 비워 두면 Authorization 헤더로 넘깁니다)`
    - 이슈 주소 칸: `예: https://jira.example.com/browse/{key}`
  - MCP 서버 칸이나 서버 설정 칸에 `${`가 들어 있으면 [저장]이 거절되고, 그 이유가 보이며 입력한 값은 남는다 (JongKun Kim 2026-12-15 최종 리뷰).
    - 안내 글 칸: `예) 기획은 프로젝트 ABC의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 시작일은 Target start, 끝난 날은 Target end 칸에 적고, 작업 시간은 log work로 남겨 주세요. 상태 이름: 할 일 → 진행 중 → 완료`
  - 저장하면 "저장했습니다."와 넣은 값이 보인다.
  - 같은 페이지의 "내 설정"에 **작업 기록 켜짐/꺼짐** 스위치가 있다.
  - 관리자가 아닌 팀원에게는 팀 설정이 읽기 전용으로 보이고 [저장]이 없다.
- E2. 팀원 Mac · 토큰 넣기와 말로 켜기(S7)
  - 터미널에서 `~/.pazmo/bin/pazmo-office tracker login`을 실행하면 토큰을 화면에 보이지 않게 입력받는다.
  - 몇 분 안에 허브 `/mac` 설치 확인에 **작업 기록 연결됨** 칸이 `작업 기록 연결됨: <트래커의 내 아이디>`로 통과한다.
  - 토큰이 통하지 않으면 그 칸에 다음이 보인다.
    - `아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.`
    - 위의 명령
  - Mac의 claude에게 말로도 할 수 있다.
    - "작업 기록 켜 줘": E1의 스위치가 켜지고 claude가 "작업 기록을 켰습니다."라고 답한다.
    - "작업 기록 안내 글 보여 줘": claude가 그 프로젝트의 안내 글을 보여 준다.
    - "토큰 넣어 줘": claude는 토큰을 채팅에 받지 않고, 터미널에서 실행할 위 명령을 안내한다.
- E3. 기획 시작 · 작업 기록을 켠 PL이 기획을 시작한다(허브 새 Story 또는 Mac claude의 "허브에 올려줘")
  - 레포 나누기 확인 화면의 레포 줄마다 **예상 시간** 칸이 AI가 제안한 값(예: `4시간`)으로 차 있고, PL이 고칠 수 있다.
    - 웹 새 Story로 시작한 기획에만 해당한다. Mac claude로 시작한 기획은 확인 화면 없이 시작하므로, AI가 제안한 값이 그대로 쓰인다 (F3, JongKun Kim 2026-12-15 최종 리뷰).
  - [이대로 시작] 뒤 몇 분 안에 트래커에 다음이 생긴다.
    - Story 하나: 제목과 내용은 기획의 제목과 하고 싶은 일
    - 레포 몫마다 그 Story에 달린 Task 하나: 각 Task의 예상 시간은 확인 화면의 값
  - 기획 화면 머리에 `트래커: <Story 키>`, 레포 칸마다 `트래커: <Task 키>`가 링크로 보인다(S1).
- E4. 레포 몫이 담당 A(작업 기록 켜짐)에게 배정되고 A의 Office가 그 몫을 맡음 → 몇 분 안에 그 Task가 바뀐다.
  - 담당이 A
  - 시작일이 맡은 날(실제 날짜, H3)
  - 상태가 진행 중(S2)
  - 기획 화면 그 레포 칸에 `기록됨: 맡음 · <시각>`
  - 담당이 바뀌어 다른 사람의 Office가 맡으면, 그 사람이 다시 같은 기록을 한다.
- E5. 그 레포 몫이 수락되고 머지됨 → 몇 분 안에 그 Task가 바뀐다.
  - 끝난 날이 머지된 날(H3)
  - 작업 시간이 그 몫에서 AI가 실제로 일한 시간의 합(kit 차례들의 실행 시간, H1)이고, A의 이름으로 남는다.
  - 상태가 완료(S2)
  - 레포 칸에 `기록됨: 머지 · 작업 시간 <h시간 m분>`
  - 기획의 몫이 모두 머지되면 Story도 완료가 된다.
  - 먼저 머지된 Story와 충돌해 kit가 맞추고 PL이 다시 수락한 몫도(`merge_conflict_fix`), 머지가 끝났을 때 한 번만 기록한다. 맞추는 데 쓴 차례 시간도 작업 시간에 들어간다.
- E6. 새 Story 폼 · 이미 있는 이슈에 붙이기(S3)
  - 웹 새 Story 폼의 **기존 트래커 이슈** 칸에 키(예: `EEVEE-77`)를 넣거나, Mac claude에 "EEVEE-77에 붙여서 허브에 올려줘"라고 한 뒤 이대로 시작한다.
  - 새 Story를 만들지 않고 그 이슈 아래에 레포 몫 Task들이 달린다.
  - 기획 화면 머리에 `트래커: EEVEE-77`이 보인다.
- E7. (edge) PL은 켰는데 그 몫의 담당 B가 꺼 두었거나 토큰이 없음 (H4)
  - Task는 생긴다.
  - 담당, 시작일, 끝난 날, 작업 시간, 상태는 비어 있다.
  - 그 레포 칸에 `담당 B는 작업 기록이 꺼져 있거나 토큰이 없어 담당·날짜·시간을 남기지 않았습니다.`가 보인다.
  - PL이 꺼 둔 기획은 트래커에 아무것도 남기지 않고, 기획 화면에 트래커 줄이 없다.
- E8. (edge) 트래커 접속 안 됨·권한 없음·칸 오류 (H5)
  - kit 진행과 머지는 그대로 이어진다.
  - 그 칸에 `기록하지 못했습니다: <이유>. Office가 다시 시도합니다.`가 보인다.
  - 트래커가 다시 되면 몇 분 안에 빠진 기록이 채워지고, 그 줄이 `기록됨`으로 바뀐다.
- E9. (must not happen)
  - 토큰이 다음 어디에든 나오는 일
    - 허브(화면·DB)
    - 터미널 출력, Office 기록
    - claude 채팅
    - kit 세션 컨테이너
  - 같은 기획·몫의 Story나 Task가 두 번 생기는 일(차례를 다시 돌거나 Office가 다시 켜져도)
  - kit 세션 안에서 트래커에 기록하는 일
  - 관리자가 아닌 사람이 트래커 MCP 서버를 바꾸는 일
  - 작업 기록을 켜지 않은 사람의 이름으로 트래커에 무언가 남는 일
- QA reaches these states by:
  - `docs/qa.md`의 확인용 허브 사본과 사본 Office(컨테이너, 시험용 claude 토큰)를 쓴다.
  - 트래커는 시험용 가짜 트래커 MCP 서버 컨테이너를 쓴다.
    - 이슈 만들기·고치기·시간 남기기·상태 바꾸기 도구가 있다.
    - 받은 호출을 파일에 남기고, 시험용 토큰만 받는다.
    - "접속 안 됨"은 이 서버를 멈춰서 만든다.
  - 담당이 바뀌는 E4와 E7은 시험 팀원 셋(PL, 담당 A, 담당 B)으로 만든다.
  - 실제 회사 Jira에서의 기록은 최종 리뷰에서 사람이 확인한다.
    - 시험용 Jira 프로젝트에서, 실제 기획 하나로 한다.
    - 2026-12-14에는 이 Mac과 Office 컨테이너 모두 회사 Jira 주소에 연결 시간이 초과됐다. 사내망에서 다시 확인한다.

## Scope
- Smallest reading:
  - 사람별 작업 기록 스위치를 둔다.
  - 관리자가 트래커 MCP 서버와 기록 안내 글을 넣는다.
  - 각자 Mac 명령으로 토큰을 넣는다.
  - PL이 켠 기획은 다음처럼 기록된다.
    - 이대로 시작 때 Story와 레포 몫마다 Task
    - 몫을 맡을 때 담당·시작일·예상 시간
    - 머지 때 끝난 날·작업 시간
- A fuller reading adds:
  - [x] S1. 허브에 트래커 링크 → E3: 지금 기획 화면 머리(`src/hub/kit-plan-pages.ts:243`)에는 트래커 줄이 없다.
  - [x] S2. 트래커 상태 이동(진행 중 → 완료, Story도 완료) → E4, E5: 지금 없음.
  - [x] S3. 기존 이슈에 붙이기 → E6
    - 지금 새 Story 폼은 제목·하고 싶은 일·직접 수행뿐이다(`src/hub/kit-plan-pages.ts:176`).
    - Mac 쪽 `team plan`도 같다(`src/team/kit-plan.ts:13`).
  - [ ] S4. Epic·스프린트에 넣기
  - [ ] S5. 머지 때 PR·결과 댓글
  - [x] S6. `/mac`에 "작업 기록 연결됨" 칸 → E2: 지금 설치 확인은 네 칸(Mac 연결됨, Office 켜짐, 실행기 준비됨, 담당 레포 연결됨)이다(`src/hub/setup.ts:25`).
  - [x] S7. Mac claude에게 말로 켜고 끄기·안내 글 보기 → E2: 지금 Mac claude 안내는 허브 올리기·결과 승인뿐이다(`skills/pazmo-hub-upload`, `skills/pazmo-hub-finish`).
- Chosen by JongKun Kim on 2026-12-14: S1, S2, S3, S6, S7. S4와 S5는 고르지 않음.
- Out of scope:
  - O1. Epic·스프린트에 넣기(S4): declined by JongKun Kim (2026-12-14).
  - O2. 머지 때 PR·결과 댓글(S5): declined by JongKun Kim (2026-12-14).
  - O3. 브라우저 로그인(OAuth)만 받는 MCP 서버: 요청에 없다. 토큰을 받는 MCP 서버만 쓴다.
  - O4. 옛 story-qa 형식(`team upload`의 Story·Task 파일)으로 올린 Story의 기록: 지금 기본 흐름은 kit 기획이다.
  - O5. 기획 취소·실패 때 이미 만든 트래커 이슈 지우거나 닫기: 요청에 없다. 이슈는 그대로 두고 사람이 정리한다.
  - O6. 사람이 트래커에서 고친 값을 허브로 가져오기: 요청에 없다. 기록은 허브 → 트래커 한 방향이다.
- Unchanged:
  - 작업 기록이 꺼진 사람, 그리고 트래커 MCP 서버가 비어 있는 허브의 동작과 화면. 모두의 기본값은 꺼짐이다.
  - kit 세션 컨테이너
    - MCP 서버가 실리면 돌지 않는다(`src/team/kit-session.ts:337`).
    - 네트워크 허용 목록은 Claude API·npm·그 레포의 Git 호스트뿐이다(`src/team/kit-session.ts:82`).
    - 토큰이 없다.
  - "자동으로 일하기" 스위치와 그 문구 `자동으로 일하기 켜짐` / `자동으로 일하기 꺼짐`.
  - 새 Story 폼의 기존 칸(제목, 하고 싶은 일, 직접 수행)과 버튼 `기획 시작`.
  - `/mac` 설치 확인의 기존 네 칸 이름과 판정.
  - 레포 몫의 실행자를 정하는 규칙. `share-pool-distribution`(#128)의 규칙을 그대로 따른다: 몫이 시작할 수 있게 될 때 담당자 중 가장 적게 맡은 사람에게 배정된다(`share_assigned`).

## Human decides
- H1. 작업 시간 → 그 몫에서 AI가 실제로 일한 시간의 합(kit 차례 실행 시간)을 담당 이름으로 남긴다 (JongKun Kim, 2026-12-14).
- H2. 예상 시간 → 레포 나누기 때 AI가 몫마다 제안하고, PL이 확인 화면에서 고친다 (JongKun Kim, 2026-12-14).
- H3. 시작일·끝난 날 → 실제 날짜: 몫을 맡은 날, 머지된 날 (JongKun Kim, 2026-12-14).
- H4. 담당이 꺼 두었거나 토큰이 없음 → Task는 만들고 담당·날짜·시간·상태는 비우며, 기획 화면에 이유를 보인다 (JongKun Kim, 2026-12-14).
- H5. 트래커가 안 될 때 → 일은 계속하고, 기획 화면에 이유를 보이며 Office가 나중에 다시 시도한다 (JongKun Kim, 2026-12-14).
- H6. 팀 설정의 단위 → 트래커 MCP 서버는 허브에 하나, 기록 안내 글은 허브 프로젝트마다 둔다. 예: eevee 프로젝트의 일은 Jira EEVEE, 다른 프로젝트의 일은 CHKP (JongKun Kim, 2026-12-14).
- H7. 트래커 MCP 서버를 정하는 사람 → 허브 관리자만 (JongKun Kim, 2026-12-14).
- H8. 토큰 → 각자 Mac 명령으로 자기 Office 데이터 볼륨에만 둔다. 허브·채팅에는 보내지 않고, `mac disconnect`·`uninstall`이 지운다 (JongKun Kim, 2026-12-11).
- H9. 트래커 키 링크(F2) → 팀 설정에 "이슈 주소" 칸을 더하고, 키를 그 주소의 링크로 보인다 (JongKun Kim, 2026-12-15 최종 리뷰).
- H10. 회사 인증서(F1) → Office의 회사 인증서를 트래커 MCP 컨테이너에 읽기 전용으로 넘긴다 (JongKun Kim, 2026-12-15 최종 리뷰).
- H11. Mac으로 시작한 기획의 예상 시간(F3) → 받아들인다. AI가 제안한 값이 그대로 쓰인다 (JongKun Kim, 2026-12-15 최종 리뷰).
- H12. 설정에 `${`가 든 경우 → 저장할 때 거절한다 (JongKun Kim, 2026-12-15 최종 리뷰).

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `작업 기록 연동` 페이지, `/mac`(새 칸), 기획 화면(트래커 줄·예상 시간 칸), 새 Story 폼: WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | 작업 기록 연동 페이지와 새 Story 폼: 모든 칸·스위치·[저장]에 Tab으로 닿고 초점이 보임. 겹쳐 뜨는 창: not applicable(없음) | agent | `[quality: keyboard]` |
| Narrow screen and large text | 320px 폭, 글자 200%에서 위 화면들에 가로 스크롤·잘린 글자 없음 | agent | `[quality: narrow]` |
| Empty, loading and error states | 작업 기록 연동 페이지: 설정 없음(빈 칸과 예시), 저장 실패(이유와 입력 유지). 기획 화면의 기록 줄: 기록 전·기록됨·기록하지 못함이 각각 보임 | agent | `[quality: states]` |
| Planned events | 아래 Events to record가 각 예시에서 보임 | agent | `[quality: events]` |
| Code health | 이 브랜치가 바꾼 줄에서 `npm run typecheck`와 전체 시험(`npm test`) 경고 없음 | code-reading check (a) | none |
| Screen reader on the core flow | 관리자가 화면 낭독기로 작업 기록 연동 페이지를 채우고 저장할 수 있음 | person at the final review | none |

## Success after launch
- Primary metric: 작업 기록을 켠 사람의 머지된 레포 몫 중, 트래커에 Task·담당·시작일·끝난 날·작업 시간이 모두 남은 비율이 95% 이상(허브의 기록 결과로 셈).
- Must not get worse:
  - 레포 몫이 맡음에서 머지까지 걸리는 시간이 눈에 띄게 늘지 않음. 기록은 일을 기다리게 하지 않는다.
  - 같은 몫의 Task가 두 번 생기는 일 0건.
- Events to record:
  - `기록됨`과 `기록하지 못함`: 기획 시작, 맡음, 머지 때마다. 허브 기획 기록에 이유와 함께 남긴다.
  - `작업 기록 켜짐/꺼짐`
  - `토큰 통함/안 통함`
- Personal data:
  - 각자의 트래커 토큰: 그 사람 Mac의 Office 데이터 볼륨에만 있다. `mac disconnect`·`uninstall`이 지운다.
  - 트래커의 내 아이디와 이슈 키: 비밀이 아니며 허브에 남는다.
  - 작업 시간과 날짜: 트래커에 그 사람 이름으로 남는다.

## Operability
- Release: behind a switch.
  - 사람마다 작업 기록 스위치가 있고 기본은 꺼짐이다.
  - 허브에 트래커 MCP 서버가 비어 있으면 아무도 기록하지 않는다.
- Roll back when: 같은 이슈가 두 번 생기거나 엉뚱한 칸에 기록되는 것이 보이면, 관리자가 트래커 MCP 서버 칸을 비운다. 그러면 모든 기록이 멈추고 일은 그대로 돈다.

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large
Status: Approved
Owner: JongKun Kim
