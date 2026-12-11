# Epic: 팀원이 Mac의 Claude Code에 허브 주소를 말하면 컨테이너 Office가 설치된다

## Why
- Today:
  - 팀원은 초대 링크로 비밀번호를 정한 뒤 `/mac`에서 설치 한 줄(`curl -fsSL https://<허브>/install.sh | sh`)을 복사해
    터미널에 붙여 넣습니다(`src/hub/pages.ts:623`). 설치가 한 단계에서 멈추면 터미널에 남은 메시지를 팀원이 직접 읽고
    고쳐야 했고, 2026-11-26~12-09 사이 그런 고장이 여러 번 났습니다(#113 Docker 설정, #114 플러그인 캐시 파일,
    claude-login-enter, claude-login-at-path, gh-login-quiet).
  - 설치 한 줄의 대화(Claude 로그인 코드, GitHub 코드, Mac 허용)는 모두 터미널(`/dev/tty`)에서 읽습니다
    (`src/hub/installer.ts:159`). 그래서 Claude Code의 명령 실행으로는 끝까지 돌지 않습니다(그 실행에는 터미널이 없음).
  - 허브 올리기·결과 승인 안내는 설치 한 줄과 `mac connect`가 `~/.claude/skills`에 직접 둡니다
    (`src/hub/installer.ts:796`, `src/cli/mac.ts:285`). Office 관리는 Mac 명령 `mac disconnect | uninstall`뿐이고
    상태 보기는 없습니다(`src/hub/installer.ts:409`).
- Outcome: 팀원은 평소 쓰는 Mac의 Claude Code에 "`https://<허브>` 허브에 Office 설치해줘"라고 말하면 됩니다. 설치되는
  것은 지금과 똑같은 컨테이너 Office이고, 허브가 정한 버전입니다. 사람이 해야 하는 로그인 세 칸은 플러그인이 열어 준
  터미널 창에서 하고, 설치가 멈추면 Claude가 같은 대화에서 멈춘 단계와 고치는 법을 말해 줍니다. 허브 올리기·결과
  승인 안내와 Office 관리도 같은 플러그인에서 옵니다. 터미널 한 줄 설치도 그대로 남습니다.

## Users
- 팀원(PL·개발자): Apple Silicon Mac에서 Claude Code를 평소 작업 도구로 씁니다. 한국어로 일합니다.
- 관리자: 팀원을 초대하고, 설치가 막힌 팀원을 돕습니다.
- 화면 낭독기 사용자를 빼지 않습니다(`/mac`의 새 칸, 초대 링크 화면의 새 줄).

## What the person will see
- E1. `/mac`(설치 한 줄을 주는 허브, 설치 확인 전 팀원) · 열기 → 지금의 한 줄과 [복사], "이 명령이 하는 일"은 그대로
  있고, 그 아래에 "Claude Code로 설치하기" 칸이 있습니다: 플러그인 설치 명령 두 줄
  `claude plugin marketplace add syjkim0125/pazmo-agent-office`, `claude plugin install pazmo-office@pazmo-agent-office`와
  [복사], Claude에 붙여 넣을 문장 `https://<허브> 허브에 Office 설치해줘`와 [복사].
- E2. (S1a) 플러그인을 설치한 Mac의 Claude Code(어느 폴더에서든) · E1의 문장을 붙여 넣음 → Claude가 "<허브>에 Office를
  설치합니다. 새 터미널 창의 안내를 따라 주세요. 끝나면 알려 주세요."라고 하고, 새 터미널 창이 열려 그 허브의 설치 한
  줄이 지금과 똑같이 돕니다(필요한 프로그램 설치 → Office 준비 → Claude 로그인 → GitHub 로그인 → 내 Mac 연결). 로그인
  코드와 Mac 허용 주소는 그 창에만 나옵니다. 사람이 "끝났어"라고 하면 Claude가 설치 확인 네 칸(Mac 연결됨, Office
  켜짐, 실행기 준비됨, 담당 레포 연결됨)을 칸마다 "통과" 또는 "아직: <이유>"로 보이고, 모두 통과면 "허브의 /mac에서
  [허브로 가기]를 누르세요."라고 합니다.
- E3. (edge) 설치가 한 단계에서 멈춤(예: Office 준비에서 이미지 받기 실패) · 사람이 "끝났어" 또는 "멈췄어"라고 함 →
  Claude가 멈춘 단계 이름과 그 단계가 남긴 이유, 고치는 법을 말하고 "다시 시작할까요?"라고 묻습니다. 다시 시작은 사람이
  그렇다고 답할 때만 하고, 그때 새 터미널 창이 다시 열립니다.
- E4. (edge) 시작할 수 없는 Mac이나 주소 · 설치해 달라고 함 → 터미널 창을 열지 않고 아래 중 하나를 보입니다.
  - Homebrew가 없음: 지금 설치 한 줄과 같은 문장 "Homebrew가 아직 없습니다. 아래 명령을 터미널에 붙여넣어 Homebrew를
    먼저 설치하세요."와 그 명령
  - Apple Silicon Mac이 아님: "이 설치는 Apple Silicon Mac에서만 됩니다."
  - 허브 주소가 아니거나 설치 한 줄을 주지 않는 허브(사내 인증서 허브, `/install.sh` 없음): "이 주소에서 설치 한 줄을
    받지 못했습니다: <주소>. 허브의 /mac 화면에 있는 문장을 그대로 붙여 넣으세요."
- E5. (edge) 이미 이 허브에 연결된 Mac · 다시 설치해 달라고 함 → 터미널 창의 설치가 지금 설치 한 줄을 다시 실행할 때와
  같게 돕니다("이미 이 허브에 연결된 Mac입니다 … 다시 짝짓지 않습니다"). 끝나면 E2처럼 네 칸을 보입니다.
- E6. (must not happen) 다음 일은 일어나지 않습니다:
  - 초대 링크, 비밀번호, claude·GitHub 토큰, Claude 로그인 코드, GitHub 한 번용 코드가 Claude 대화(입력이나 출력)에
    나오는 일
  - 플러그인이 kit(pazmo-story-to-dev)를 설치하는 일, 컨테이너 Office가 Mac의 `~/.claude`나 그 플러그인을 읽는 일
  - 사람이 말하지 않았는데 Claude가 설치를 다시 시작하거나, Office를 다시 켜거나, Mac 연결을 해제하거나 Office를 지우는 일
  - 한 Mac에 같은 이름의 허브 올리기·결과 승인 안내가 둘(플러그인의 것과 `~/.claude/skills`의 것) 생기는 일. 사람이 고친
    안내는 예외로 그대로 둡니다(E8).
  - 플러그인 없이 `/mac`의 한 줄로 설치하는 길이 달라지는 일
- E7. (S2) 관리자 · 팀 화면에서 초대를 만듦 → 초대 링크 화면의 "받는 사람에게만 전달하세요."와 링크 아래에 "함께 보낼 말:
  초대 링크로 들어온 뒤 Mac의 Claude Code에서 `https://<허브> 허브에 Office 설치해줘`라고 하면 설치됩니다."와 [복사]가
  보입니다.
- E8. (S3) 플러그인을 설치한 Mac · E2의 설치를 마침 → 그 Mac의 Claude Code는 "허브에 올려줘"·"결과 승인해줘"에 플러그인의
  안내를 쓰고, `~/.claude/skills`에는 `pazmo-hub-upload`·`pazmo-hub-finish`가 없습니다. 전에 설치 한 줄이 둔 안내가
  있었으면 고치지 않은 것은 지워지고, 사람이 고친 것은 그대로 남으며 Claude가 "고친 안내가 ~/.claude/skills에 있어 두
  안내가 함께 보입니다: <경로>"라고 알립니다. 플러그인이 없는 Mac은 지금처럼 `~/.claude/skills`에 안내가 놓입니다.
- E9. (S4) 플러그인을 설치하고 연결된 Mac의 Claude Code ·
  - "Office 상태 봐줘" → 설치 확인 네 칸과 `Office <짧은 커밋> · 허브와 같음`(또는 바뀌는 중) 줄
  - "Office 다시 켜줘" → Office를 다시 켜고, 켜진 뒤 "Office 켜짐: 통과"
  - "이 Mac 연결 해제해줘" → "이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?"를 한 번 묻고, 그렇다고 하면 해제한 뒤
    `/mac`의 내 Mac 표에서 그 Mac이 빠졌다고 말합니다. 아니라고 하면 아무것도 하지 않습니다.
- QA reaches these states by:
  - `docs/qa.md`의 QA 허브(이 브랜치로 배포)와 시험 홈마다의 시험 Colima VM·시험 Office 이미지, 시험용 claude·GitHub
    토큰 파일을 씁니다.
  - "Mac의 Claude Code 대화"는 시험 홈에서 `claude -p --plugin-dir <이 브랜치의 플러그인>`으로 재현합니다.
  - 새 터미널 창(E2, E3)은 시험 때만 쓰는 대체 실행 파일(사용자는 볼 수 없는 환경 변수)로 재현하고, 진짜 터미널 창은 최종
    리뷰에서 사람이 이 Mac에서 봅니다.
  - Homebrew 없음은 시험 홈의 Homebrew 위치를 빈 폴더로, 설치 한 줄 없는 허브는 이 Mac의 사내 인증서 허브 사본
    (127.0.0.1)으로, 전에 둔 안내(E8)는 시험 홈에 지금 설치 한 줄을 먼저 돌려 만듭니다.

## Scope
- Smallest reading: Mac의 Claude Code 플러그인이 허브 주소를 받아 그 허브의 설치 한 줄을 시작하고, 끝나면 설치 확인 네
  칸을 보입니다. 설치되는 Office, 단계, 토큰 위치, 버전은 지금 설치 한 줄과 같습니다.
- A fuller reading adds:
  - [x] S1a / S1b. 설치가 도는 곳. 지금은 설치 한 줄의 대화가 모두 터미널에서 읽고(`src/hub/installer.ts:159`), Claude
    로그인은 브라우저가 준 코드를 붙여 넣게 합니다(`src/cli/container-setup.ts:209`). Mac 허용은 브라우저 승인
    페이지입니다(`src/team/mac.ts:185`). S1a(새 터미널 창) → E2, E3, E5. S1b(Claude 대화 안)는 고르지 않음(O6).
  - [x] S2. 초대 링크 화면의 함께 보낼 말: 지금은 "받는 사람에게만 전달하세요."와 링크만 보입니다
    (`src/hub/server.ts:561`) → E7
  - [x] S3. 허브 올리기·결과 승인 안내를 플러그인이 담음: 지금은 설치 한 줄과 `mac connect`가 `~/.claude/skills`에 직접
    둡니다(`src/hub/installer.ts:796`, `src/cli/mac.ts:285`). 진행 중인 `story/mac-upload-starts-kit-plan`(E9)은 Office가
    켜질 때 그 두 안내를 새로 놓게 합니다 → E8
  - [x] S4. Office 관리도 대화로: 지금 Mac 명령은 `mac disconnect | uninstall`과 `team upload`·`team finish`뿐입니다
    (`src/hub/installer.ts:409`) → E9
- Chosen by syjkim0125 on 2026-12-11: S1a, S2, S3, S4.
- Out of scope:
  - O1. 조직 관리 설정으로 팀원 Mac의 Claude Code에 플러그인을 미리 넣기: 요청에 없고, 회사 Claude 관리자가 할 일입니다.
    플러그인은 그렇게 넣어도 돌게 만듭니다.
  - O2. Claude Code가 없는 Mac: 지금 설치 한 줄을 그대로 씁니다.
  - O3. 허브 배포와 첫 관리자 만들기를 플러그인으로: 요청에 없습니다.
  - O4. Windows·Linux·Intel Mac: office-in-container O4와 같습니다.
  - O5. 팀원 Mac에 kit 설치: hub-story-runs-on-kit E11 그대로입니다.
  - O6. 설치의 로그인 세 칸을 Claude 대화 안에서 하기(S1b): declined by syjkim0125 (2026-12-11).
- Unchanged:
  - `/mac`의 "Apple Silicon Mac의 터미널에서 아래 한 줄을 실행하세요.", 한 줄 `curl -fsSL https://<허브>/install.sh | sh`와
    [복사], "이 명령이 하는 일" 목록, 다섯 단계 이름(필요한 프로그램 설치, Office 준비, Claude 로그인, GitHub 로그인,
    내 Mac 연결).
  - 초대 흐름: 초대 링크 → "<이름>님, Pazmo 팀 허브에 초대됐습니다" → 비밀번호 → `/mac`만 보임. Mac 허용 페이지의
    "로그인하면 이 Mac을 허용할 수 있습니다"와 "이 Mac 허용". 초대 링크 화면의 "받는 사람에게만 전달하세요."와
    "72시간 동안 한 번만 쓸 수 있습니다."
  - `/mac` 설치 확인 네 칸의 이름(Mac 연결됨, Office 켜짐, 실행기 준비됨, 담당 레포 연결됨)과 판정.
  - 컨테이너 Office는 Mac의 claude 설정(`~/.claude`)과 Docker 설정을 쓰지 않고, 토큰은 Office 전용 VM의 데이터
    볼륨에만 있습니다(office-in-container E8·E9).
  - 플러그인이 없는 Mac에서 허브 올리기·결과 승인 안내가 놓이는 곳과 방식(`~/.claude/skills`, 사람이 고친 안내는 그대로).

## Human decides
- H1. 로그인 코드가 지나는 곳(인증) → 새 터미널 창(S1a). 로그인 코드와 Mac 허용 주소는 Claude 대화에 나오지 않습니다
  (syjkim0125, 2026-12-11).
- H2. 플러그인 이름과 올리는 곳 → 이 공개 레포 `syjkim0125/pazmo-agent-office`를 마켓플레이스로, 플러그인 이름
  `pazmo-office` (syjkim0125, 2026-12-11). 마켓플레이스 이름 `pazmo-agent-office`(E1의 명령)는 이에 따라 이 Epic이 정합니다.
- H3. 앞 Story의 문장 → hub-story-runs-on-kit의 Unchanged "팀원 Mac에는 claude 플러그인을 설치하지 않는다"를 "팀원 Mac의
  claude에 kit를 설치하지 않는다"로 좁힙니다. 앞 Story 파일은 기록이라 그대로 두고, 이 Story가 그 문장의 기준입니다.
  office-in-container H1의 "Mac에 claude가 없어도 된다"는 한 줄 설치가 남으므로 그대로입니다 (syjkim0125, 2026-12-11).

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `/mac`(새 칸)과 초대 링크 화면: WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | `/mac`과 초대 링크 화면의 새 [복사] 버튼들이 Tab으로 닿고 초점이 보임; Escape: not applicable, 겹치는 창 없음 | agent | `[quality: keyboard]` |
| Narrow screen and large text | 320px 폭과 글자 200%에서 새 칸의 명령과 문장이 잘리거나 가로 스크롤을 만들지 않음 | agent | `[quality: narrow]` |
| Empty, loading and error states | not applicable: 새 칸과 줄은 고정 글이고 데이터 보기가 아님 | — | none |
| Code health | 이 브랜치가 바꾼 줄에서 `npm run typecheck`와 전체 시험 경고 없음 | code-reading check (a) | none |
| Screen reader on the core flow | 팀원이 `/mac`의 "Claude Code로 설치하기" 칸을 화면 낭독기로 읽고 문장을 복사할 수 있음 | person at the final review | none |
| Field performance, the success metric | 실제 팀원에게서 잼 | after launch only | none |

## Success after launch
- Primary metric: 플러그인으로 설치를 시작한 새 팀원이 관리자 도움(설치 확인 면제, 따로 묻기) 없이 설치 확인 네 칸을 통과함.
- Must not get worse: `/mac`의 한 줄 설치가 지금처럼 통과함.
- Events to record: none
- Personal data: none new. Claude 대화에는 허브 주소만 들어갑니다.

## Operability
- Release: all at once. 새 허브 버전이 `/mac`과 초대 링크 화면의 새 칸을 보이고, 같은 때 플러그인을 이 공개 레포의
  마켓플레이스에 올립니다. 이 Epic은 진행 중인 `story/mac-upload-starts-kit-plan`(설치 한 줄의 안내와 Mac 명령을 바꿈)이
  main에 들어간 뒤 그 위에서 만듭니다.
- Roll back when: 플러그인으로 시작한 설치가 한 줄 설치에서는 안 나던 이유로 멈추는 팀원이 나오면, 허브를 이전 버전으로
  되돌려 새 칸을 숨기고 한 줄 설치를 안내합니다. 이미 설치된 Office는 그대로 돕니다. 플러그인으로 안내를 받던 Mac(E8)은
  설치 한 줄을 다시 실행하면 `~/.claude/skills`에 안내가 다시 놓입니다.

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large
Status: Approved (2026-12-11, syjkim0125)
Owner: syjkim0125
