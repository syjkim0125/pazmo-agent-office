# Story: 로그인한 채로 있는 Mac도 허브가 바뀌면 Mac 명령과 로그인 스크립트가 따라 바뀐다

## Why
- 오늘:
  - 허브를 재배포하면 각 Mac의 Office 컨테이너는 스스로 새 버전을 따라간다.
  - 하지만 Mac 쪽 파일 넷은 그대로다: Mac 명령 `~/.pazmo/bin/pazmo-office`, 로그인 스크립트 `~/.pazmo/office-start.sh`, claude 안내 둘.
  - 이 파일들은 로그인 뒤 30분 동안만 새로 놓인다(`src/hub/installer.ts:396` 루프, [결정 D15](mac-upload-starts-kit-plan.decisions.md)).
  - 그래서 며칠씩 로그인한 채로 쓰는 Mac은 다음 로그인까지 옛 명령을 쓴다.
  - 예: 2026-12-18 재배포 뒤 `mac waiting`이 없는 Mac에서는 새 대화 알림(my-turn-on-hub)이 나오지 않는다.
- 바뀐 뒤: 로그인한 채로 있는 Mac도 Office가 새 버전으로 바뀌면 10분 안에 그 파일들이 새 버전이 된다. 누구도 다시 로그인하거나 설치 한 줄을 다시 실행하지 않아도 된다.

## What the person will see
- E1. 로그인한 지 30분이 넘은 Mac에서 허브가 새 커밋으로 재배포되어 Office가 새 버전으로 바뀐다 · 다시 로그인하지 않고 기다린다
  - → Office가 새 버전으로 켜진 뒤 10분 안에 `~/.pazmo/office-start.log`에 `Office(<새 이미지>)가 이 Mac에 둘 것을 확인합니다`가 찍힌다.
  - → 이어서 `Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다`가 찍힌다.
  - → 그 뒤 `~/.pazmo/bin/pazmo-office mac waiting`처럼 새 버전에만 있는 명령이 사용법 줄 대신 동작한다.
- E2. 같은 Mac에서 Office 버전이 그대로다 · 로그인 뒤 30분이 지나 몇 시간 동안 둔다
  - → 스크립트는 10분마다 Office 컨테이너가 어느 이미지인지만 본다.
  - → 허브에 묻지 않는다(`/mac-files.sha256` 요청 없음).
  - → `~/.pazmo/office-start.log`와 `~/.pazmo/mac-files.log`에 줄이 늘지 않는다.
- E3. (edge) 30분이 지난 뒤 Office는 새 버전인데 허브에 닿지 않거나 Office에서 파일을 받지 못했다 · 기다린다
  - → 10분마다 다시 해 보고, 닿으면 E1처럼 바꾼다.
  - → 같은 "허브가 sha256을 알려 주지 않아 그대로 둡니다" 줄이 `~/.pazmo/mac-files.log`에 반복해서 쌓이지 않는다(지금과 같이 이미지마다 한 번).
- E4. (must not happen) 30분이 지난 뒤 Office VM이나 Office 컨테이너가 꺼져 있다 → 스크립트는 둘 다 켜지 않는다.
- E5. (must not happen) 로그아웃하거나 설치 한 줄을 다시 실행했다 → 이 스크립트가 둘 이상 남아 함께 돌지 않는다.
- QA reaches these states by: `tests/hub-installer.test.mjs`의 방식을 따른다. 시험 홈 안에서 로그인 스크립트를 가짜 docker·가짜 launchctl·대역 허브(`/mac-files.sha256`)로 돌리고, `sleep`을 대역으로 바꿔 몇 시간을 몇 초로 줄인다. 실제 Office VM(pazmo-office 프로필)과 회사 허브는 건드리지 않는다.

## Scope
- Smallest reading: 로그인 스크립트가 처음 30분 뒤에도 로그아웃까지 10분마다 Office 이미지를 보고, 바뀌었으면 지금과 같은 방법으로 파일을 놓는다.
- A fuller reading adds: 없음. 아래 둘은 지금 고를 수 없는 이유와 함께 범위 밖에 둔다.
- Chosen by JongKun Kim on 2026-12-18: 가장 작은 읽기(고를 항목 없음). E1–E5와 D15에서 벗어나는 것(30분 뒤 10분 간격으로 로그아웃까지) 승인.
- Out of scope:
  - O1. 2026-12-12 이전 설치 한 줄로 둔 Mac(이 개발 Mac 포함): 그 로그인 스크립트에는 파일을 놓는 코드가 없고(`3ec8fc1`부터 생김), 그 Mac에서 새 코드를 돌릴 방법이 없다. 설치 한 줄을 한 번 다시 실행해야 한다. 공지로 안내한다.
  - O2. 지금 로그인 스크립트를 가진 Mac이 이 변경을 받는 시점: 다음 로그인에 지금 스크립트가 자신을 새 버전으로 바꾸고, 그 다음 로그인부터 새 스크립트가 계속 본다. 설치 한 줄을 다시 실행하면 바로 받는다. 바꾼 스크립트로 곧바로 갈아타는 것(실행 중인 셸을 새 파일로 바꾸기)은 하지 않는다.
  - O3. 허브가 Mac 쪽 파일의 버전을 보이는 것: Mac 파일은 Mac 링크 없이 놓이므로 허브가 어느 Mac의 파일인지 알 수 없다.
- Unchanged:
  - 로그인 뒤 첫 30분은 지금처럼 1분마다 본다(D15).
  - 파일을 놓는 조건은 그대로다: 허브가 HTTPS로 알려 준 sha256과 맞을 때만, 사람이 고친 안내는 그대로(D14, D16).
  - 로그에 찍히는 문장은 그대로다. 예: `Mac 명령 ~/.pazmo/bin/pazmo-office는 이미 최신입니다`, `Office를 켜지 못했습니다. 설치 명령을 다시 실행하세요.`
  - LaunchAgent(`com.pazmo.office.container`)의 plist는 바뀌지 않는다.

## Human decides
- 없음

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Code health | 이 브랜치가 바꾼 줄에 저장소의 린트·정적 분석 경고 0 | code-reading check | none |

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
