# Epic: 작업 기록을 팀원은 질문 하나로 켜고, 팀은 Jira 주소와 프로젝트 키만으로 연결한다

## Why
- Today:
  - 팀원은 작업 기록을 쓰려면 셋을 따로 한다: 스위치 켜기(`tracker on`이나 허브 화면), 트래커에서 토큰 만들기, 터미널에서 `tracker login`으로 넣기. 이 Mac의 Claude Code에 같은 Jira가 이미 연결돼 있어도 토큰을 다시 넣는다(`src/hub/installer.ts:702`의 `tracker_login`).
  - 관리자는 `작업 기록 연동` 화면에서 다섯 칸을 채운다: sha256으로 고정한 MCP 이미지, 서버 설정, 토큰을 넘길 이름, 이슈 주소, 프로젝트마다 긴 기록 안내 글(`src/hub/tracker-pages.ts`의 `teamForm`). 이슈 유형, 날짜 칸 번호, 상태 이름은 Jira에서 직접 찾아 적어야 한다.
  - 팀마다 다른 Jira 프로젝트를 쓰려면 관리자가 안내 글을 고쳐 줘야 한다(`src/hub/tracker-store.ts`의 `save`).
- Outcome:
  - 팀원은 설치 끝에 나오는 질문에 Enter만 누르면 작업 기록이 켜지고 자기 이름으로 연결된다. Claude에 Jira가 연결돼 있지 않은 사람만 토큰을 한 번 붙여 넣는다.
  - 관리자는 "Jira"를 고르고 주소만 넣는다. 팀은 프로젝트 키(예: `ABC`)만 넣는다.

## Users
- 팀원: Mac에 Office를 설치하는 사람. 터미널에 익숙하지 않아도 된다.
- 프로젝트를 맡은 사람: 그 프로젝트를 만든 사람이나 그 프로젝트에 든 레포의 담당자.
- 허브 관리자.
- 화면은 한국어다. 화면 낭독기·키보드 사용자를 빼지 않는다.

## What the person will see
- E1. 허브 `작업 기록 연동` · 관리자가 **트래커**에서 `Jira`를 고르고 **Jira 주소**에 `https://jira.example.com`을 넣어 [저장]을 누른다 → "저장했습니다."가 보인다. MCP 서버, 서버 설정, 토큰을 넘길 이름, 이슈 주소 칸은 보이지 않는다.
- E2. 허브 `작업 기록 연동` · 프로젝트를 맡은 사람(관리자가 아니어도)이 자기 프로젝트의 **Jira 프로젝트 키**에 `ABC`를 넣어 [저장]을 누른다 → "저장했습니다."와 `마지막 저장: <이름> · <시각>`이 그 프로젝트 아래에 보인다.
  - 키 아래에 **덧붙일 규칙 (선택)** 칸이 있고, 비워 둬도 된다.
  - 맡지 않은 프로젝트의 키는 읽기 전용이고 [저장]이 없다.
  - `abc 1`처럼 키가 아닌 값은 저장되지 않는다. 이유가 보이고 입력한 값은 남는다.
- E3. Mac 터미널, 이 Mac의 Claude Code에 같은 주소의 Jira가 연결돼 있다 · 설치 한 줄을 실행한다 → 설치 확인이 끝난 뒤 다음을 묻는다.
  - `이 Mac의 Claude Code에 Jira(jira.example.com)가 이미 연결돼 있습니다. 이 연결로 내 작업 기록을 켤까요? [Y/n]`
  - Enter나 `y`를 누르면 `작업 기록을 켰습니다.`와 `작업 기록 연결됨: <내 아이디>`가 나온다. 토큰을 묻지 않는다.
- E4. Mac 터미널, Claude Code에 그 Jira가 연결돼 있지 않다 · 설치 한 줄을 실행한다 → `Jira에 내 작업 기록을 남길까요? [Y/n]`를 묻는다.
  - Enter나 `y`를 누르면 브라우저에 Jira의 토큰 만드는 화면이 열리고, 토큰을 화면에 보이지 않게 한 번 받는다. 그 뒤는 E3과 같다.
  - `n`이면 아무것도 켜지 않고 설치를 마친다. `나중에 켜려면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.`가 나온다. E3의 질문에서도 같다.
- E5. 이미 설치한 Mac의 Claude Code · "작업 기록 켜 줘"라고 한다 → Claude가 E3의 질문을 그대로 묻고, "응"이라고 하면 켜고 `작업 기록 연결됨: <내 아이디>`까지 말한다. Jira가 연결돼 있지 않으면 터미널에서 실행할 명령 하나(`~/.pazmo/bin/pazmo-office tracker on`)를 알려 주고, 그 명령이 E4처럼 묻는다.
- E6. 프로젝트 키만 넣은 프로젝트에서 작업 기록을 켠 사람이 기획을 시작하고, 레포 몫을 맡고, 머지한다 → 안내 글 없이도 그 Jira 프로젝트에 지금과 같은 기록이 남는다.
  - 기획은 Story, 레포 몫은 Task다. Story와 Task는 `Issue split` 링크로, 그 링크가 없는 Jira에서는 `Relates` 링크로 이어진다.
  - 담당, 시작일, 끝난 날, 예상 시간, 작업 시간이 채워지고 상태가 진행 중을 거쳐 완료가 된다. 칸과 상태의 이름은 그 Jira에서 찾아 쓴다.
  - 그 Jira에 시작일이나 끝난 날 칸이 없으면 그 값만 비고 나머지는 남는다.
- E7. (edge) 이미 다섯 칸을 채워 쓰던 허브 · 새 버전으로 바뀐다 → `작업 기록 연동`에 **트래커**가 `직접 입력`으로 골라져 있고 넣어 둔 값이 모두 그대로 보인다. 기록도 그대로 이어진다. Jira가 아닌 트래커도 `직접 입력`으로 지금처럼 연결한다.
- E8. (edge) 묻지 않는 때 · 허브에 트래커가 없거나, 이미 `작업 기록 연결됨`이거나, 물어볼 터미널이 없는 설치다 → 질문 없이 설치가 끝나고, 스위치는 있던 그대로다. Claude Code의 Jira가 다른 주소면 E3이 아니라 E4로 묻는다. Claude Code의 토큰을 Jira가 받지 않으면 그렇게 말하고 E4의 토큰 넣기로 이어진다.
- E9. (must not happen)
  - 사람이 E3이나 E5의 질문에 그렇다고 하기 전에 Claude Code의 토큰을 꺼내 쓰는 일.
  - 토큰이 허브(화면·DB), 터미널 출력, 설치 기록, Office 기록, claude 채팅에 나오는 일.
  - 허브에 넣은 Jira 주소가 아닌 곳으로 토큰을 보내는 일.
  - 키로 정한 프로젝트 밖의 이슈를 만들거나 바꾸는 일. 이미 있는 이슈에 붙인 기획의 그 이슈는 예외다.
- E10. (S1) Mac의 Claude Code · 프로젝트를 맡은 사람이 "이 프로젝트 Jira는 ABC로 해 줘"라고 한다 → Claude가 프로젝트와 키를 되묻고, "응"이라고 하면 저장한 뒤 `저장했습니다: <프로젝트> → ABC`라고 말한다. 맡지 않은 사람이면 저장하지 않고 누가 바꿀 수 있는지 말한다.
- E11. (S2) 허브 `작업 기록 연동` · 키를 저장한다 → 저장한 사람의 Office가 몇 분 안에 Jira에서 찾아보고, 키 옆에 `확인됨: <Jira 프로젝트 이름>`이나 `이 Jira에 ABC 프로젝트가 없거나 볼 권한이 없습니다.`가 보인다. 그 사람의 작업 기록이 연결돼 있지 않으면 `아직 확인하지 않았습니다.`로 남고, 저장은 그대로다.
- E12. (최종 리뷰 2번) 작업 기록이 연결된 팀원이 있다 · 관리자가 허브의 Jira 주소를 다른 Jira로 바꿔 저장한다 → 그 팀원의 토큰은 새 주소로 가지 않고, 그 팀원의 기록은 다시 답할 때까지 멈춘다.
  - 그 Mac의 `tracker status`와 허브의 설치 확인에 `허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.`가 보인다.
  - `tracker on`(설치 한 줄, Claude의 "작업 기록 켜 줘"도 같음)은 새 주소로 E3이나 E4의 질문을 한다. 그렇다고 하면 새 주소에 연결되고 기록이 이어진다.
  - 주소가 같은 채로 다시 저장하거나, 같은 주소로 `직접 입력`과 `Jira`를 오가거나, 새 버전이 연결 프로그램만 바꾸면 다시 묻지 않는다. 이 버전 전에 넣어 지금 주소에서 잘 쓰던 토큰도 묻지 않고 이어진다.
- E13. (최종 리뷰 4번) Jira가 응답하지 않는다 · `tracker login`으로 토큰을 넣는다 → 토큰은 남고, 허브는 그 사람의 토큰을 확인 중으로 본다. 그동안 시작한 일의 기록은 건너뛰지 않고, Jira가 돌아오면 남는다.
- E14. (최종 리뷰 1번) 관리자가 `Jira`를 골랐지만 주소는 아직 비어 있다 · Mac에서 `tracker status`나 `tracker on`을 실행한다 → 허브 화면과 같이 `Jira 주소가 비어 있어`로 시작하는 문구가 보인다. `직접 입력`에서 서버가 비어 있으면 지금 문구 그대로다.
- QA reaches these states by:
  - E1, E2, E7, E11의 화면: `docs/qa.md`의 router mode 허브 사본. E7은 새 버전 전의 허브로 다섯 칸을 저장한 데이터를 새 버전으로 연다.
  - E3~E5, E8, E10, E12~E14: 시험 홈(시험용 `~/.claude.json`에 가짜 Jira 연결과 시험 토큰)과 시험용 대역으로 설치 한 줄과 Mac 명령을 돌린다. 실제 Office VM과 이 Mac의 실제 Claude Code 설정은 쓰지 않는다.
  - E6, E11: 이미 있는 가짜 트래커 MCP 이미지에 Jira처럼 이슈 유형, 칸, 상태, 링크를 알려 주는 도구를 더해 실제 모델로 돌린다. 실제 Jira에 남는지는 최종 리뷰에서 사람이 확인한다.

## Scope
- Smallest reading: E1~E9. 미리 채워 둔 트래커는 개인 토큰을 쓰는 Jira(Data Center) 하나다.
- A fuller reading adds:
  - [x] S1. (E10) 대화로 프로젝트 키 넣기: 지금 Mac에서는 안내 글을 읽기만 하고 바꾸는 길이 없다(`src/hub/mac-api.ts:153`, `skills/pazmo-hub-upload/SKILL.md`의 "read only here") → would add: Mac의 Claude Code · 프로젝트를 맡은 사람이 "이 프로젝트 Jira는 ABC로 해 줘"라고 한다 → Claude가 프로젝트와 키를 되묻고, "응"이라고 하면 저장한 뒤 `저장했습니다: <프로젝트> → ABC`라고 말한다.
  - [x] S2. (E11) 넣은 키가 맞는지 알려 주기: 허브는 트래커에 직접 접속하지 않아, 지금은 키가 틀려도 첫 기획을 시작한 뒤에야 `기록하지 못했습니다`로 안다(`src/hub/tracker-store.ts`의 `save`는 모양만 본다) → would add: 허브 `작업 기록 연동` · 키를 저장한다 → 저장한 사람의 Office가 몇 분 안에 Jira에서 찾아보고, 키 옆에 `확인됨: <Jira 프로젝트 이름>`이나 `이 Jira에 ABC 프로젝트가 없거나 볼 권한이 없습니다.`가 보인다.
- Chosen by JongKun Kim on 2026-12-23: S1, S2
- Out of scope:
  - O1. Jira Cloud를 고르는 칸으로 넣기: 토큰과 메일 두 값이 사람마다 필요해 로그인 방식이 다르다. 요청한 회사 Jira는 개인 토큰 하나를 쓴다.
  - O2. Notion·Linear 등을 미리 채워 두기: `직접 입력`으로 연결한다. 고르는 칸은 나중에 하나씩 더할 수 있게 만든다.
  - O3. 한 허브에서 트래커를 둘 이상 쓰기: 요청에 없다. 지금처럼 허브에 하나다.
  - O4. Epic·스프린트에 넣기, 머지 때 댓글: JongKun Kim이 2026-12-14에 고르지 않음(`tracker-records-kit-plans` S4, S5).
  - O5. Claude Code 말고 다른 앱에 저장된 Jira 연결 찾기: 요청에 없다.
- Unchanged:
  - 작업 기록의 기본값은 꺼짐이다. 허브 화면의 "내 설정" 스위치와 `작업 기록 켜짐` / `작업 기록 꺼짐` 문구.
  - `~/.pazmo/bin/pazmo-office tracker login`으로 토큰을 따로 넣기, `tracker off`, `tracker status`, `tracker guide`. 최종 리뷰에서 고르신 E12~E14만 다르다.
  - 토큰은 그 사람 Mac의 Office 데이터에만 남고, 연결을 해제하면 지워진다.
  - 무엇을 언제 기록하는지(시작, 맡음, 머지), 실패하면 3일 동안 다시 시도하는 것, 기획 화면의 `기록됨` 줄.
  - 트래커 주소와 연결 방식은 관리자만 바꾼다. 다른 사람에게는 "팀 설정은 허브 관리자만 바꿀 수 있습니다."가 보인다.
  - 설치 확인 네 칸과, 네 칸이 모두 통과해야 허브로 들어가는 규칙. 작업 기록은 이 규칙에 들지 않는다.

## Human decides
- H1. (민감 정보) Claude Code에 저장된 Jira 토큰을 Office가 써도 되는가 → 된다. 질문에 그렇다고 한 사람만, 허브에 넣은 주소와 같을 때만, 그 Mac의 Office 데이터로 복사한다 (JongKun Kim, 2026-12-23)
- H2. (권한) 프로젝트 키를 누가 바꾸는가 → 관리자, 그 프로젝트를 만든 사람, 그 프로젝트에 든 레포의 담당자. 누가 바꿨는지 화면에 남긴다 (JongKun Kim, 2026-12-23)
- H3. (외부 연동) Jira의 MCP 이미지와 켜 둘 도구를 제품이 정해 싣는가 → 싣는다. 고정한 버전이고, 이슈를 지우는 도구는 켜지 않는다. 2026-12-14의 "제품이 Jira와 강하게 묶이지 않게"는 Jira를 고를 수 있는 값 하나로만 두고 `직접 입력`을 남겨 지킨다 (JongKun Kim, 2026-12-23)
- H4. (최종 리뷰 1번, F1) Jira 주소가 비었을 때 Mac의 문구 → 허브 화면과 같게 고친다 (JongKun Kim, 2026-12-23, E14)
- H5. (민감 정보, 최종 리뷰 2번, F2) 관리자가 Jira 주소를 바꾸면 팀원의 토큰을 새 주소에도 쓰는가 → 쓰지 않는다. 각자에게 다시 묻고, 답할 때까지 그 사람의 기록은 멈춘다 (JongKun Kim, 2026-12-23, E12)
- H6. (권한, 최종 리뷰 3번, F3) 덧붙일 규칙을 더 막는가 → 그대로 둔다 (JongKun Kim, 2026-12-23)
- H7. (최종 리뷰 4번) Jira가 멈춘 동안 `tracker login`으로 넣은 토큰 → `tracker on`과 같게 고친다 (JongKun Kim, 2026-12-23, E13)
- H8. (민감 정보, 최종 리뷰 두 번째 1번, F5) 주소는 그대로인데 `직접 입력`의 이미지나 인증서 확인이 바뀌면 다시 묻는가 → 묻지 않고 그대로 둔다 (JongKun Kim, 2026-12-24)
- H9. (민감 정보, 최종 리뷰 두 번째 2번, F6) `직접 입력`의 `tracker on`과 `tracker login`이 토큰이 갈 주소를 보여 주는가 → 그대로 둔다 (JongKun Kim, 2026-12-24)
- H10. (민감 정보, 최종 리뷰 두 번째 3번, F7) 예전 버전의 Office가 남아 있을 때의 주소 변경을 허브가 막는가 → 그대로 두고, 모든 Mac이 새 버전이 된 뒤에만 주소를 바꾼다 (JongKun Kim, 2026-12-24)

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `작업 기록 연동`의 E1, E2, E7 상태에서 WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | `작업 기록 연동`에서 트래커 고르기, 칸, [저장]에 Tab으로 가고 키보드로 고른다. 포커스가 보인다. 닫을 오버레이는 없다 | agent | `[quality: keyboard]` |
| Narrow screen and large text | `작업 기록 연동`에서 320px 폭과 글자 200%에 가로 스크롤 없음, 잘린 글자 없음 | agent | `[quality: narrow]` |
| Empty, loading and error states | 프로젝트 없음, 키 비어 있음, 저장 거절(이유와 고치는 법, 입력 유지). not applicable: 불러오는 상태는 서버가 한 번에 그려 없다 | agent | `[quality: states]` |
| Planned events | 아래 이벤트가 해당 예시에서 남는다 | agent | `[quality: events]` |
| Code health | 이 브랜치가 바꾼 줄에서 저장소의 정적 분석 경고 0 | code-reading check | none |
| Screen reader on the core flow | 화면 낭독기로 트래커를 고르고 키를 저장할 수 있다 | person at the final review | none |

## Success after launch
- Primary metric: 트래커가 연결된 허브에서 Office를 쓰는 팀원 가운데 `작업 기록 연결됨`이 통과인 사람의 비율
- Must not get worse: 설치 한 줄이 끝까지 가는 비율, `기록하지 못했습니다`로 남는 기록의 수
- Events to record:
  - 팀 설정 저장: 누가, 어떤 트래커로 바꿨는지
  - 프로젝트 키 저장: 누가, 어느 프로젝트를 어떤 키로 바꿨는지
  - 작업 기록 켜짐/꺼짐, 토큰 통함/안 통함: 지금 그대로
- Personal data: 새로 모으는 것 없음. 토큰은 지금처럼 그 사람 Mac의 Office에만 있고 연결 해제 때 지워진다.

## Operability
- Release: all at once. 이미 넣은 값은 `직접 입력`으로 그대로 이어지고, 질문은 트래커가 연결된 허브에서만 나온다.
- Roll back when: 설치 한 줄이 새 질문 때문에 멈추거나, 정한 프로젝트가 아닌 곳에 이슈가 생긴다. 관리자는 재배포 없이 `직접 입력`으로 바꾸거나 트래커를 비워 멈출 수 있다.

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
