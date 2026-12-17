# Story: 허브에서 내 차례가 기다리면, Mac claude 새 대화 첫 답에서 무엇이 며칠째 기다리는지 알게 된다

## Why
- Today:
  - 사람 차례는 허브 보드(`/`) 맨 위 **확인할 것**에만 나온다(`src/hub/board-pages.ts:269`). 이대로 시작, kit이 기다리는 답, 계획 승인, 최종 리뷰, 멈춘 기획·몫, 머지 실패가 여기에 있다.
  - 허브를 열지 않으면 아무 데서도 알 수 없다. 허브는 메일·메신저·Mac 어디에도 알리지 않는다.
  - 확인할 것에도 그 차례가 언제부터 기다렸는지는 나오지 않는다.
  - 실제로 2026-12-14 16:14에 다시 올라온 차단 API 최종 리뷰는 2일 넘게 기다렸고, 그 전 기획은 이대로 시작을 하루 넘게 기다리다 취소됐다.
- Outcome:
  - Mac Claude Code에서 새 대화를 시작하면, Claude의 첫 답 맨 앞에서 허브가 그 사람에게 기다리는 것과 며칠째인지를 듣는다.
  - 확인할 것의 각 항목에도 기다린 시간이 붙는다.
  - 무엇을 누를지는 지금처럼 허브 화면(또는 이미 있는 대화 명령)에서 한다. 알림은 그곳으로 데려가기만 한다.

## What the person will see
- E1. 허브 보드 `/` · PL이 로그인해 연다 → **확인할 것**의 항목 링크마다 제목(과 레포) 뒤에 기다린 시간이 붙는다: 1시간이 안 되면 `방금`, 하루가 안 되면 `N시간째`, 그 뒤는 `N일째`. 예: `차단 API eevee-be · 2일째`.
- E2. Mac의 Claude Code (pazmo-office 플러그인 켜짐, 이 Mac의 Office 켜짐) · 새 대화를 시작하고 아무 메시지나 보낸다 → Claude의 첫 답이 이 줄들로 시작한다:
  - `허브에서 기다리는 것 N건:`
  - 항목마다 `· <확인할 것의 단어> — <제목> (<레포>), <기다린 시간> — <허브 주소>/plans/<id>` (레포가 없으면 괄호를 뺀다. 이전 방식 Task는 레포 자리에 `(Story #N)`를 넣는다: JongKun Kim 2026-12-17 최종 리뷰. 이전 방식 Story·Task는 그 화면 주소)
  - 항목과 순서는 그 사람의 허브 보드 확인할 것과 같다(멈춘 것 먼저).
- E3. (edge) E2와 같은데 그 사람에게 기다리는 것이 없다 → Claude는 허브 이야기를 하지 않는다.
- E4. (edge) E2와 같은데 Office VM이 꺼져 있거나, Office가 없거나, 허브에 닿지 않거나, Mac 명령(`~/.pazmo/bin/pazmo-office`)이 이 요청을 모르는 이전 버전이다 → Claude는 허브 이야기를 하지 않고, 오류 문구도 보이지 않으며, 대화는 평소처럼 시작한다(시작이 5초 넘게 늦어지지 않는다). 꺼진 Office VM은 꺼진 채로 남는다.
- E5. (edge) 이어 하는 대화(`claude --resume`·`--continue`), `/clear`, 대화 압축 뒤 → 다시 말하지 않는다. 새 대화를 시작할 때만 말한다.
- E6. (must not happen) 그 사람이 PL·담당이 아닌 기획·Story의 차례는 E1, E2 어디에도 나오지 않는다. Mac 토큰이나 트래커 토큰이 화면·대화·출력에 나오지 않는다.
- QA reaches these states by: router-mode 허브 사본(`docs/qa.md`)에 QA 스크립트가 허브의 저장소 코드로 시험 PL·시험 Mac·최종 리뷰를 기다리는 kit 기획(2일 전 시각)과 다른 사람의 기획을 만든다. E2–E5는 이 체크아웃의 플러그인을 `claude --plugin-dir plugins/pazmo-office`로 불러 Claude Code가 하듯 훅을 돌리고, Mac 쪽은 시험 Mac 토큰으로 그 허브에 묻는 대역 Mac 명령(`PAZMO_MAC_COMMAND`로 가리킴)을 쓴다. 실제 Office 컨테이너 안의 `mac waiting`은 QA Office VM(pazmo-probe)에서 돌린다.

## Scope
- Smallest reading: 허브 보드 확인할 것의 각 항목에 기다린 시간을 붙인다(E1).
- A fuller reading adds:
  - [x] S1. Mac claude 새 대화 첫 답에서 알림: 플러그인에는 스킬만 있고 훅이 없으며(`plugins/pazmo-office/.claude-plugin/plugin.json`), Mac 토큰으로 "나에게 기다리는 것"을 묻는 허브 길이 없다(`src/hub/mac-api.ts:35`, 비슷한 `team plan status`는 그 사람의 kit 기획 목록만 준다 `src/team/kit-plan.ts:373`) → became E2–E6
  - S2. macOS 알림 센터 배너: 로그인 때 Office를 켜는 스크립트(`src/hub/installer.ts:180`)는 알림을 띄우지 않는다 → would add: 새 차례가 생기면 Mac 오른쪽 위 배너
  - S3. 메일: 허브는 로그인 메일만 갖고 보내지 않는다 → would add: 로그인 메일로 "[Pazmo] … 기다립니다"
  - S4. 메신저 웹훅: 없음 → would add: 팀 채널에 "<이름>님, … 기다립니다"
  - S5. 트래커(Jira)로: 작업 기록은 기다림을 남기지 않는다(`src/hub/kit-tracker-records.ts`) → would add: 기다리는 동안 Story 상태·담당이 PL로
  - S6. 다시 알림: 없음 → would add: 하루가 지나도 그대로면 하루 한 번 다시
  - S7. 담당자 차례도 알림: 멈춘 Task는 담당자의 확인할 것에 이미 나온다(`src/hub/board-pages.ts:276`) → would add: 담당자에게도 같은 채널로
- Chosen by JongKun Kim on 2026-12-17: S1
- Out of scope:
  - O1. S2 macOS 배너: declined by JongKun Kim
  - O2. S3 메일: declined by JongKun Kim
  - O3. S4 메신저 웹훅: declined by JongKun Kim
  - O4. S5 트래커로 알림: declined by JongKun Kim
  - O5. S6 다시 알림: declined by JongKun Kim
  - O6. S7 담당자에게 따로 알림: declined by JongKun Kim. (멈춘 Task가 담당자의 확인할 것에 이미 나오므로, E2는 확인할 것과 같은 항목이라 그 담당자의 새 대화에도 나온다. 따로 보내는 채널은 없다.)
  - O7. 대화에서 바로 답하기를 새로 만드는 것: kit 기획의 답·계획 승인·최종 리뷰는 이미 `team plan answer|approve|review`(pazmo-hub-upload 안내)로 할 수 있다. 이 작업은 그 길을 바꾸지 않는다.
- Unchanged:
  - 확인할 것의 제목 `확인할 것`, 묶음 단어와 이유 문장. 예: `kit의 최종 리뷰가 나왔습니다. 기획 화면에서 읽고 수락, 고쳐서 수락, 방향이 다름 중에서 답하세요.`
  - 플러그인의 기존 스킬(office-install, office-manage, pazmo-hub-upload, pazmo-hub-finish)과 `sh office-manage.sh status|restart|disconnect`의 출력.
  - `~/.pazmo/bin/pazmo-office mac status`와 `team plan status`의 출력.
  - 기다린 시간은 보이기만 한다. 아무 버튼도, 아무 상태도 바꾸지 않는다.

## Human decides
- 없음 (위험 렌즈 중 인증은 이미 있는 Mac 토큰을 그대로 쓰고, 그 Mac의 사람 몫만 읽는다)
- H1. (최종 리뷰에서 나옴) 훅이 대화형이 아닌 실행(`claude -p`, Agent SDK)에서도 말하는가 → (a) 그대로 둔다: JongKun Kim 2026-12-17
- H2. (최종 리뷰에서 나옴) Task 줄의 `(Story #N)` 괄호 → (a) 지금대로 둔다(보드와 같은 정보): JongKun Kim 2026-12-17

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `/`에서 WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | not applicable: 새 컨트롤이 없다(확인할 것 링크는 그대로) | — | none |
| Narrow screen and large text | `/` 확인할 것: 320px 폭과 글자 200%에서 가로 스크롤 없음, 잘린 글자 없음 | agent | `[quality: narrow]` |
| Empty, loading and error states | not applicable: 확인할 것은 비면 보이지 않고(지금과 같다), 서버가 한 번에 그린다 | — | none |
| Code health | 이 브랜치가 바꾼 줄에서 저장소의 lint·정적 분석 경고 0 | code-reading check | none |
| Screen reader on the core flow | 화면 낭독기로 확인할 것에서 기다린 시간을 들을 수 있다 | person at the final review | none |

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: medium
Status: Approved
Owner: JongKun Kim
