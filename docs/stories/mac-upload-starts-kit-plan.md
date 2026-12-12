# Epic: Mac의 claude 대화에서 "허브에 올려줘" 한마디로 허브의 kit 기획이 시작되고, 그 기획에 대화로 답한다

## Why
- Today: PL이 자기 Mac의 claude와 평소처럼 일을 얘기해도, 그 내용을 허브의 kit 기획으로 보내는 길은 웹뿐입니다.
  허브 웹의 **새 Story**에 들어가 "하고 싶은 일"을 다시 적거나 붙여 넣어야 합니다
  (`src/hub/kit-plan-pages.ts:174`). claude에게 "허브에 올려줘"라고 하면 지금은 `pazmo-hub-upload` 안내에 따라 옛
  story-qa 형식 Story와 Task 파일을 올리는 `team upload`로 갑니다(`skills/pazmo-hub-upload/SKILL.md:3`).
  그 Story는 kit로 돌지 않고 Office 자체 엔진의 Task로 돌며, kit의 `/story`가 쓴 계획은 `UPLOAD_STORY`로 거절됩니다
  (`src/team/upload.ts:95`).
- Outcome: PL은 어느 폴더의 claude 세션에서든 평소처럼 얘기한 뒤 "허브에 올려줘" 한마디만 하면 됩니다. claude가 대화를
  "하고 싶은 일"로 정리해 허브에 올리고, 허브에는 웹 새 Story로 시작한 것과 같은 kit 기획이 생깁니다. 레포 나누기,
  레포마다 kit `/story` 세션은 지금 웹 기획과 똑같이 허브에서 돕니다. PL은 kit의 질문 답·계획 승인·최종 리뷰를 허브 웹
  에서 해도 되고, 같은 claude 대화에서 해도 됩니다.

## Users
- PL: 허브 프로젝트의 모든 레포 담당자이고, 허브의 설치 한 줄로 자기 Mac에 컨테이너 Office를 둔 팀원. 한국어로 일하고,
  Mac의 claude(Claude Code)를 평소 작업 도구로 씁니다.
- 레포 담당자: 자기 Office가 레포 몫의 kit 세션을 돌립니다. 이 일로 담당자가 하는 일은 바뀌지 않습니다.
- 허브 웹을 보는 팀원: 보드와 기획 화면에서 Mac에서 시작한 기획을 봅니다(S3). 화면 낭독기 사용자를 빼지 않습니다.

## What the person will see
- E1. PL Mac의 claude 대화(어느 폴더에서든) · 결제 기능을 평소처럼 얘기한 뒤 "허브에 올려줘" → claude가 더 묻지
  않고 올립니다. 그리고 "허브에 기획을 시작했습니다." 줄, 기획 제목, 기획 주소 `https://<허브>/plans/<id>`, 올린
  "하고 싶은 일" 글을 보여 줍니다. 그 주소의 기획 화면은 웹 새 Story로 시작한 기획과 같습니다:
  - 단계 막대 "하고 싶은 일 → 레포 나누기 → 레포별 kit 진행 → 모두 수락"
  - PL의 Office가 레포 나누기를 제안하면 [이대로 시작] 없이 바로 "레포별 kit 진행"(E7, F1에서 syjkim0125가 "E7대로
    바꾸기"를 고름, 2026-12-11)
  - "처음에 적은 하고 싶은 일"에 claude가 올린 글
  - 보드의 "기획 중" 칸에도 같은 기획이 보입니다.
- E2. 같은 대화 · "직접 수행으로 허브에 올려줘" → 기획 화면 머리 줄에 "· 직접 수행"이 붙고, 나누기 제안의 레포마다
  실행 Office가 PL입니다.
- E3. (edge) PL이 모든 레포 담당자인 허브 프로젝트가 여럿이고, 대화와 지금 폴더로 하나를 정할 수 없을 때 ·
  "허브에 올려줘" → claude가 "어느 프로젝트에 올릴까요?"와 그 프로젝트 이름들을 한 번 묻고, 답한 프로젝트에
  올립니다. 그런 프로젝트가 하나뿐이면 묻지 않습니다.
- E4. (edge) 올릴 수 없는 때 · "허브에 올려줘" → claude가 아래 문장 중 하나와 고치는 법을 전합니다. 허브에 기획이
  생기지 않습니다.
  - 모든 레포 담당자가 아닌 프로젝트: "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다."
  - 허브에 받아 둔 kit가 없음: "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다."
  - 이 기능이 없는 옛 허브: "허브가 아직 Mac에서 기획 시작하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브
    웹의 새 Story에 붙여 넣으세요."
  - 지금 연결된 내 Mac이 아님: "이 Mac은 지금 연결된 내 Mac이 아닙니다. 지금 연결된 Mac에서 다시 실행하세요."
  - claude는 허브의 문장은 그대로 두고, 그 앞뒤 자기 말은 PL이 대화에서 쓰는 언어로 합니다(최종 리뷰에서 syjkim0125가 "추천대로 고쳐서 수락", 2026-12-12).
- E5. (edge) 같은 올리기가 두 번 실행됨(허브의 답을 잃어 claude가 다시 실행) → 처음 기획의 주소를 그대로 돌려주고,
  두 번째 기획이 생기지 않습니다. 이때 claude의 첫 줄은 "허브에 기획을 시작했습니다." 대신 "허브에 이미 같은 기획이
  있습니다."이고, 그 기획이 끝났어도 같습니다(최종 리뷰에서 syjkim0125가 "추천대로 고쳐서 수락", 2026-12-12). 처음 기획이 취소됐으면 새 기획이 생깁니다.
- E7. (S1) Mac에서 시작한 기획 · PL의 Office가 레포 나누기를 제안 → [이대로 시작] 없이 레포 몫 1이 시작하고, 기획
  화면은 "레포별 kit 진행"에 있습니다. 허브 웹의 새 Story로 시작한 기획은 지금처럼 "나누기 확인"에서 PL을 기다립니다.
- E8. (S3) 보드 · Mac에서 시작한 기획의 카드 종류 줄이 "Mac 기획"이고, 그 기획 화면 머리 줄에 "Mac <Mac 이름>의
  claude에서 시작"이 보입니다. 웹으로 시작한 기획의 카드는 "웹 기획" 그대로입니다.
- E9. (S5) 이 버전의 설치 한 줄을 한 번 실행한 Mac · 허브가 다음 버전으로 올라가 claude 안내나 Mac 명령이 바뀐 뒤
  로그인 → Office가 켜지며 `~/.claude/skills/pazmo-hub-upload`, `~/.claude/skills/pazmo-hub-finish`,
  `~/.pazmo/bin/pazmo-office`가 새 버전으로 바뀝니다. PL이 고쳐 둔 안내는 지금 설치 한 줄처럼 그대로 둡니다.
  이 버전 자체는 Mac마다 설치 한 줄을 한 번 다시 실행해야 닿습니다(지금 Mac에는 로그인 때 새로 놓는 장치가 없음).
  - 로그인 때 놓는 파일(두 안내, Mac 명령, 로그인 스크립트)은 허브가 HTTPS로 알려 준 sha256과 맞을 때만 씁니다. 맞지
    않거나 허브가 알려 주지 못하면(옛 허브, 허브에 닿지 않음) 그 파일을 그대로 둡니다(F2 (b)(최종 리뷰에서 syjkim0125가 "추천대로 고쳐서 수락", 2026-12-12)).
  - 파일을 바꾸거나 맞지 않아 두었을 때마다 `~/.pazmo/` 아래 기록 파일에 한 줄을 이어 쓰고, 그 파일은 지우지 않습니다.
- E10. (S2) PL Mac의 claude 대화 · "허브 기획 어떻게 됐어?" → claude가 PL이 쓰는 진행 중 기획마다 제목, 기획 주소,
  지금 상태를 보여 주고, PL을 기다리는 것이 있으면 레포 이름과 함께 그대로 보여 줍니다: kit의 질문 원문, 승인을
  기다리는 계획 글, 최종 리뷰 글. 기다리는 것이 없으면 "지금 PL의 답을 기다리는 것이 없습니다."라고 합니다. 허브
  기획 화면의 "나누기 확인"([이대로 시작])만 기다리는 기획이 있으면 그 문장 대신, 그 기획은 기획 화면에서 나누기를
  확인해야 한다고 주소와 함께 알려 줍니다(최종 리뷰에서 syjkim0125가 "추천대로 고쳐서 수락", 2026-12-12).
- E11. (S2) 같은 대화 · kit의 질문에 PL이 답을 말함 → claude가 PL의 답을 보내고 "보냈습니다."라고 합니다. 허브 기획
  화면의 그 레포 칸에 PL의 답이 보이고, kit 세션이 이어집니다.
- E12. (S2) 같은 대화 · 계획 글을 보고 PL이 "승인"이라고 함 → 허브 기획 화면에 계획 승인이 기록되고 그 레포 몫이
  만들기로 넘어갑니다. 최종 리뷰에서 PL이 "수락", "고쳐서 수락: <고칠 점>", "방향이 다름: <이유>" 중 하나를 말함 →
  허브에 그 답이 기록되고, 수락이면 지금처럼 PR과 머지로 넘어갑니다. 대화로 한 답·승인·리뷰는 기획 화면에
  "Mac <Mac 이름>에서"와 함께 보입니다.
- E13. (edge) 그사이 허브 웹에서 먼저 답했거나 kit 차례가 바뀌었는데 대화에서 답함 → claude가 "그사이 기획이
  바뀌었습니다."를 전하고 지금 상태를 다시 보여 줍니다. 같은 차례에 답이 두 번 기록되지 않습니다.
- E6. (must not happen) 다음 일은 일어나지 않습니다:
  - claude가 PL이 말하지 않은 답·승인·리뷰를 보내는 일, PL의 말을 바꿔 보내는 일
  - PL의 지금 연결된 Mac이 아닌 곳에서 보낸 답·승인·리뷰가 기록되는 일(H3에 따라)
  - claude가 PL 대신 [이대로 시작]을 누르는 일(S1의 바로 시작은 허브가 합니다)
  - 올린 글에 대화 속 토큰·비밀번호·접속 정보가 들어가는 일
  - claude가 스스로 제안한 것을 올린 글의 "정한 것"이나 "뺀 것"에 넣는 일: "뺀 것"은 PL이 빼자고 한 것만(최종 리뷰에서 syjkim0125가 "추천대로 고쳐서 수락", 2026-12-12)
  - Office 이미지가 허브가 알려 준 것과 다른 Mac 명령·로그인 스크립트·안내를 내놓았는데 Mac이 그것을 쓰는 일(F2 (b))
  - PL Mac의 claude에 kit가 설치되거나, kit가 Mac(컨테이너 밖)에서 도는 일
- QA reaches these states by:
  - QA 허브(`docs/qa.md`의 office-in-container QA 허브, 이 브랜치로 배포)와 시험 홈의 컨테이너 Office(PL 역할,
    시험용 팀 claude 토큰), 테스트 레포 `pazmo-story-test-be`·`-fe`를 씁니다.
  - "Mac의 claude 대화"는 그 시험 홈의 claude를 `claude -p`로 돌려 재현합니다(짧은 대화 뒤 "허브에 올려줘").
  - 프로젝트 여럿, 담당자가 아닌 프로젝트는 QA 허브에 시험 팀원·프로젝트를 더해 만듭니다.
  - kit 없음은 router 모드 허브 사본을 `PAZMO_HUB_KIT_SOURCE`가 닿지 않는 곳으로 띄워 만듭니다.
  - 옛 허브는 `origin/main`(e8c50f7) 허브 사본으로 만듭니다.
  - "지금 연결된 내 Mac이 아님"은 같은 팀원으로 두 번째 시험 홈을 연결해 첫 홈의 링크를 물러나게 해서 만듭니다.

## Scope
- Smallest reading: Mac의 "허브에 올려줘"가 PL 이름으로 kit 기획 하나를 만들고 기획 주소를 돌려줍니다. 그 뒤는 지금
  웹 기획과 똑같이 허브 웹에서 합니다(나누기 확인, kit 질문 답, 계획 승인, 최종 리뷰).
- A fuller reading adds:
  - [x] S1 → E7. 나누기 확인 없이 바로 시작: 지금은 PL이 허브에서 [이대로 시작]을 눌러야 레포 몫이 시작합니다
    (`src/hub/kit-plan-store.ts:509` `confirmSplit`). → would add: "허브에 올려줘" 뒤 PL의 Office가 나누기를
    제안하면 확인 없이 레포 몫 1이 시작합니다. 기획 화면은 "나누기 확인"을 건너뛰고 "레포별 kit 진행"에 있습니다.
  - [x] S2 → E10–E13. 로컬 claude 대화에서 답하기: 지금 kit 질문 답·계획 승인·최종 리뷰는 허브 웹에만 있습니다
    (`src/hub/server.ts:723`). → would add: claude 대화에서 "허브 기획 어떻게 됐어?" → claude가 기다리는 kit 질문과
    계획을 보여 주고, PL이 대화로 한 답·승인을 허브에 보냅니다.
  - [x] S3 → E8. 어디서 시작했는지 보이기: 지금 보드 카드는 모든 기획에 "웹 기획"이라고 쓰고(`src/hub/board-pages.ts:214`),
    기획 화면 머리에는 시작한 곳이 없습니다(`src/hub/kit-plan-pages.ts:241`). → would add: Mac에서 시작한 기획의 보드
    카드에 "Mac 기획", 기획 화면 머리 줄에 "Mac <이름>의 claude에서 시작"이 보입니다.
  - [x] S4b → E1 (S4a는 고르지 않음). 옛 story-qa 올리기와의 관계(둘 중 하나):
    - S4a. 대화에 승인된 story-qa 형식 Story 파일이 있으면 "허브에 올려줘"가 지금처럼 `team upload`로 그 Story를
      올리고, 없으면 kit 기획을 시작합니다.
    - S4b. "허브에 올려줘"는 언제나 kit 기획을 시작합니다. `team upload` 명령은 손으로 실행하면 지금처럼 돕니다.
  - [x] S5 → E9. 안내가 저절로 새로워짐: 지금 Mac의 claude 안내(`~/.claude/skills/pazmo-hub-upload`)와 Mac 명령은 설치
    한 줄(`mac connect`)을 실행할 때만 새로 놓입니다(`src/hub/installer.ts:751`). → would add: 허브가 이 버전으로
    올라간 뒤 PL이 설치 한 줄을 다시 실행하지 않아도, 다음 로그인 때 Office가 켜지면 안내와 명령이 새로워져
    "허브에 올려줘"가 kit 기획으로 갑니다. 이것을 고르지 않으면 PL은 허브 `/mac`의 설치 한 줄을 한 번 다시
    실행해야 합니다.
- Chosen by syjkim0125 on 2026-12-11: S1 → E7, S2 → E10–E13, S3 → E8, S4b → E1, S5 → E9
  - S2로 예시가 아홉 개를 넘고 사용자 흐름이 둘(기획 시작, 대화에서 답하기)이 되어 다음 Epic으로 나누기를 제안했고,
    syjkim0125가 이번에 함께 하기로 했습니다(2026-12-11).
  - S5는 이번 배포에는 닿지 않습니다: 이번 버전은 Mac마다 설치 한 줄을 한 번 다시 실행해야 하고, 그다음 배포부터
    로그인 때 새로워집니다. syjkim0125가 그대로 넣기로 했습니다(2026-12-11).
- Out of scope:
  - O1. 보내기 전에 올릴 글을 보여 주고 확인받기: 요청이 "한 마디만 하면 되도록"이라서 넣지 않습니다. 잘못 올린
    기획은 허브 기획 화면의 [취소]로 멈춥니다.
  - O2. 웹 새 Story 화면과 그 흐름 바꾸기: 요청에 없습니다.
  - O3. 혼자 쓰는 Office(`./office`)를 kit로: Epic 4로 이미 나눠 둔 일입니다.
  - O4. Mac에서 앱을 띄우는 QA: Epic 2로 이미 나눠 둔 일입니다.
  - O5. S4a(대화에 story-qa Story 파일이 있으면 옛 올리기): declined by syjkim0125(S4b를 고름).
- Unchanged:
  - 허브 웹의 새 Story 화면과 그 버튼 "기획 시작", 웹으로 시작한 기획의 흐름.
  - `team upload` 명령의 동작과 거절 문장 "kit 0.5 Story는 허브 웹의 새 Story에서 시작하세요."
  - `team finish`(결과 승인)와 그 안내 `pazmo-hub-finish`.
  - 팀원 Mac의 claude에는 아무것도 설치되지 않습니다. 이 일로 생기는 것은 지금 있는 `pazmo-hub-upload` 안내의 내용과
    `~/.pazmo/bin/pazmo-office`의 명령 하나입니다.

## Human decides
- H1. (인증) Mac 연결(Office가 컨테이너에 든 링크 토큰)으로 PL 이름의 kit 기획을 시작할 수 있게 하는 규칙. 지금 같은
  링크로 할 수 있는 가장 가까운 일은 story-qa Story 올리기이고, 그 규칙은 "지금 연결된 내 Mac이 만든 링크만"
  (`src/hub/story-store.ts:1034`)과 "프로젝트의 모든 레포 담당자만"입니다. 웹 새 Story의 규칙은 뒤의 것 하나입니다
  (`src/hub/kit-plan-store.ts:482`). → (가), syjkim0125, 2026-12-11
  - (가) 올리기와 같이: 지금 연결된 내 Mac의 링크 + 모든 레포 담당자
  - (나) 웹과 같이: 모든 레포 담당자만(연결 문자열로 만든 링크나 물러난 Mac의 링크도 받음)
- H3. (인증) 대화로 보낸 kit 질문 답·계획 승인·최종 리뷰를 허브가 받는 규칙. 지금 이 셋은 허브 웹에 로그인한 PL의
  클릭으로만 기록됩니다(`src/hub/server.ts:723`, `src/hub/kit-plan-store.ts:601`). → (가), syjkim0125, 2026-12-11
  - (가) 셋 다 대화에서: H1과 같이 지금 연결된 PL 자신의 Mac 연결로만 받고, 기획 화면에 "Mac <이름>에서"를 남깁니다.
  - (나) kit 질문 답만 대화에서: 계획 승인과 최종 리뷰는 허브 웹에서만 합니다. 대화에서 "승인"이라고 하면 claude가
    그 기획 주소를 알려 줍니다(E12가 이 문장으로 바뀝니다).
- H2. (민감 정보) 허브에 올라가는 글. 올린 글은 허브 DB에 남고, 그 기획을 여는 팀원과 레포 몫을 돌리는 담당자
  Office의 kit 세션이 읽습니다. → (가), syjkim0125, 2026-12-11
  - (가) claude가 대화를 정리한 글: 무엇을 왜 만드는지, 정한 것, 뺀 것, 남은 질문, 대화에서 쓴 kit 계획 파일이 있으면
    그 글. 토큰·비밀번호·접속 정보·개인 정보는 빼고, 뺐다고 적습니다.
  - (나) 대화 전문(64KB까지)

- F1. (E1과 E7이 Mac 기획의 나누기 확인을 다르게 말함) → E7대로 바꾸기, syjkim0125, 2026-12-11
- F2. (로그인 갱신의 신뢰 경계: Office 이미지가 낸 것이 Mac 명령과 로그인 스크립트가 됨) → (b) 허브가 HTTPS로 알려 준
  sha256과 맞을 때만 씀, 바꿀 때마다 지우지 않는 기록 파일에 한 줄, syjkim0125, 2026-12-12 ("추천대로 고쳐서 수락")
- 최종 리뷰의 작은 결정 넷(② 나누기 확인만 기다릴 때 E10 문장, ③ 같은 기획 다시 보낼 때 첫 줄, ④ claude 말의 언어,
  ⑤ 뺀 것은 PL이 빼자고 한 것만) → 모두 고치기, syjkim0125, 2026-12-12 ("추천대로 고쳐서 수락")

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Code health | 이 브랜치가 바꾼 줄에 `npm run typecheck` 경고 0 | code-reading check | none |
| Accessibility rule scan | E8·E12가 닿는 보드(`/board`)와 기획 화면(`/plans/<id>`)에서 WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | 같은 두 화면에서 모든 컨트롤에 Tab으로 닿고 포커스가 보임. Escape: not applicable(바뀌는 겹침 창 없음) | agent | `[quality: keyboard]` |
| Narrow screen and large text | 같은 두 화면을 320px 폭과 글자 200%로: 가로 스크롤·잘린 글 없음 | agent | `[quality: narrow]` |
| Screen reader on the core flow | 기획 화면의 "Mac <이름>의 claude에서 시작"과 "Mac <이름>에서" 줄을 낭독기로 읽을 수 있음 | person at the final review | none |
| Field performance, translation quality, the success metric | 실제 사용자로만 잼 | after launch only | none |
| Text for other languages | not applicable: 이 저장소에는 번역 파일이 없고 계획에 로케일이 없음 | code-reading check | none |

## Success after launch
- Primary metric: 배포 뒤 4주 동안 새로 시작한 kit 기획 중 Mac에서 시작한 비율, 그리고 대화로 기록된 답·승인·리뷰의 비율.
- Must not get worse: 기획이 끝나기 전에 취소되는 비율(Mac 기획이 웹 기획보다 뚜렷이 높지 않음); 레포 몫이 실패로
  멈추는 비율.
- Events to record: 허브의 기획 기록(`hub_kit_plan_events`)에 `created`의 출처(mac | web)와 Mac 이름; 답·계획 승인·
  최종 리뷰 기록의 출처(mac | web)와 Mac 이름.
- Personal data: 새로 모으는 것은 Mac 이름뿐입니다(지금 Story 올리기도 남김). 올린 글은 웹 기획의 글처럼 기획과 함께
  남고 따로 지우지 않습니다.

## Operability
- Release: all at once. 허브 재배포 하나로 허브·Office 이미지가 함께 바뀌고, PL은 허브 `/mac`의 설치 한 줄을 한 번 다시
  실행합니다. 그 전의 Mac은 지금처럼 "허브에 올려줘"가 옛 story-qa 올리기로 갑니다.
- Roll back when: 대화로 보낸 답·승인이 엉뚱한 레포 몫이나 차례에 기록되거나, Mac 기획의 취소 비율이 웹 기획의 두
  배를 넘으면 허브를 이전 Office 커밋으로 되돌립니다. 되돌린 허브에서 Mac의 새 안내는 E4의 "옛 허브" 문장으로
  웹 새 Story를 가리킵니다.

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large
Status: Approved
Owner: syjkim0125
