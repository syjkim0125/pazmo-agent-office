# Epic: 팀원 Office는 설치가 끝난 이미지 안에서 돌고, 팀원 Mac 환경의 영향을 받지 않는다

## Why
- Today:
  - 설치 한 줄은 팀원 Mac에 node@24·git·gh·colima·docker와 Claude Code를 Homebrew로 깔고(`src/hub/installer.ts:98`, `:110`), Office를 Mac에서 직접 돌린다. Office는 그 Mac의 claude를 그 Mac의 설정 그대로 부르고(`src/runners/claude-controller.ts:53`), git·gh도 그 Mac의 로그인으로 쓴다(`src/team/executor.ts:51`).
  - 그래서 Office가 Mac마다 다르게 멈췄다(2026-11-26~27). 옛 Docker 설정 때문에 VM 준비가 실패했고(#113), 팀원 Mac의 claude가 남긴 플러그인 캐시 파일 때문에 claude 역할이 모두 막혔고(#114), 설치 한 줄을 다시 실행해도 켜진 Office가 옛 코드로 계속 돌았다.
  - 2026-11-30 시험: 컨테이너 안의 Linux claude 2.1.280이 팀원 구독 토큰(`claude setup-token`)만으로, API 키 없이 Office 방식의 무인 실행을 끝냈다. Mac에 켜진 회사 플러그인은 따라오지 않았다. 회사 네트워크는 TLS를 검사해서, Mac의 회사 인증서를 넘겨야 API에 닿았다.
- Outcome: 팀원 Mac에는 Colima와 docker만 깔린다. Office와 claude·git·gh는 버전이 고정된 이미지 안에서 돌고, 팀원은 claude와 회사 GitHub에 한 번 로그인만 한다. 버전은 허브가 정한 이미지로 맞춰진다.

## Users
- 팀원(PL·개발자): Apple Silicon Mac에서 설치 한 줄로 팀 Office를 둔다. Office는 각자의 claude 구독 사용량으로 돈다.
- 관리자: 허브를 배포하고, `/mac`과 `/team`에서 Mac마다 Office 상태와 버전을 본다.
- 화면은 한국어다. 화면 낭독기 사용자도 설치 확인 칸과 Mac 줄을 읽을 수 있어야 한다.

## What the person will see
- E1. Office가 없는 팀원 Mac(Homebrew 있음) · 허브 `/mac`의 설치 한 줄(`curl -fsSL https://<허브>/install.sh | sh`) 실행 → 터미널 단계가 `필요한 프로그램 설치`(colima와 docker만), `Office 준비`(VM과 Office 이미지), `Claude 로그인`(브라우저에서 승인), `GitHub 로그인`(회사 GitHub, 브라우저 코드), `내 Mac 연결` 순으로 나온다. 끝나면 `/mac`의 설치 확인 네 칸(Mac 연결됨, Office 켜짐, 실행기 준비됨, 담당 레포 연결됨)이 통과한다. 회사 네트워크(TLS 검사)에서도 같다. Mac에 node·gh·Claude Code를 새로 깔지 않는다.
- E2. E1을 마친 팀원 · 허브에서 새 Story 기획을 시작 → 그 팀원의 Office가 기획을 가져가 `AI 질문` 단계로 넘어간다. 그 claude 실행은 그 팀원의 구독으로 돈다.
- E3. 관리자가 허브를 새 버전으로 배포 → 1시간 안에, 일하지 않는 팀원 Office가 그 버전의 이미지로 다시 켜지고 `/mac`과 `/team`의 Mac 줄에 `Office <짧은 커밋> · 허브와 같음`이 보인다. 일하는 중인 Office는 그 일이 끝난 뒤 바뀌고, 그 사이에는 `Office <옛 커밋> · 일이 끝나면 새 버전으로 바뀜`이 보인다.
- E4. (edge) 지금 방식으로 설치된 Mac · 새 설치 한 줄 실행 → 옛 Office가 일하지 않으면 그것을 멈추고 로그인 때 자동 실행을 지운 뒤, 같은 Mac 연결로 컨테이너 Office를 켠다(`이미 이 허브에 연결된 Mac입니다 … 다시 짝짓지 않습니다`). 담당 repo는 컨테이너 쪽에 새로 받는다. 옛 Office가 일하는 중이면 옮기지 않고 `옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요`를 보이며 끝난다.
- E5. (edge) 컨테이너 실행기가 준비되지 않음: Office 이미지가 없거나, 컨테이너 안 claude에 팀원 토큰이 없거나 만료·해지됐거나, 회사 인증서가 없어 API에 닿지 못함 → `/mac`의 `실행기 준비됨` 칸이 무엇이 안 됐는지(예: `아직: claude 토큰이 없거나 만료됐습니다`, `아직: 회사 인증서가 없어 Claude에 연결하지 못합니다`)와 그것을 고치는 명령을 보이고, 그 Office는 기획과 Task를 가져가지 않는다(토큰 파일이 없어진 직후, 다음 실행기 확인 전에도). 명령을 실행하면 몇 분 안에 통과한다. 이 칸은 이미지가 있고 컨테이너 안 claude가 팀원 토큰으로 로그인해 init까지 뜰 때만 통과한다.
- E6. (edge) 허브에 연결된 Mac을 재부팅하고 로그인 → 몇 분 안에 Office가 저절로 다시 켜지고 `Office 켜짐` 칸이 통과한다.
- E7. 팀원 Office에서 기획 단계나 Task가 멈춤 → 허브의 "자세한 이유" 마지막 줄에 `Office <짧은 커밋>`이 보인다.
- E8. (must not happen) Office 실행이 팀원 Mac의 claude 설정(`~/.claude`의 플러그인·hook), Docker 설정(`~/.docker`), Homebrew로 깐 다른 도구의 버전에 영향을 받는 일.
- E9. (must not happen) claude 토큰이나 GitHub 토큰이 터미널 출력, Office 기록, 허브(화면·DB), 명령줄 인자 어디에 나오는 일.
- E10. PL이 Story 결과를 승인 → PL의 Office가 레포마다 머지하는 동안 허브 Story 보드의 그 카드가 `승인 대기` 대신 `머지 중`을 보이고, 머지가 끝나면 지금처럼 끝난 상태가 된다 (JongKun Kim, 2026-12-02 최종 리뷰).
- QA reaches these states by: 허브는 `docs/qa.md`의 확인용 허브 사본에서 Mac을 짝지을 수 있는 방식으로 띄우고, 허브가 알리는 버전은 시험용 설정으로 바꾼다. "Office가 없는 Mac"과 "지금 방식으로 설치된 Mac"은 이 Mac의 진짜 Office와 자동 실행을 건드리지 않도록 별도 사용자 홈과 별도 Colima 프로필에서 만든다. claude 로그인은 시험용 팀 계정 토큰을 쓰고, 토큰 만료는 해지한 토큰으로 만든다. 실제 팀원 Mac에서의 설치와 옮기기는 최종 리뷰에서 사람이 확인한다.

## Scope
- Smallest reading: Office·claude·git·gh를 버전 고정 이미지로 묶어 팀원 Mac의 Office 전용 VM에서 돌리고, 설치 한 줄이 그 설치·로그인·옮기기를 하며, 허브가 정한 이미지 버전으로 맞춘다(E1~E9). 허브 설치 확인의 `실행기 준비됨` 칸은 Mac의 claude 로그인과 회사 플러그인 대신 컨테이너 실행기를 본다(E5; 지금은 `src/team/office.ts:560` `checkRunners`, `src/team/plugin-check.ts`, 문구는 `src/hub/setup.ts:45` `runnerReason`). Mac의 claude 플러그인 확인(설치 한 줄의 `회사 플러그인 확인` 단계, `runner plugins --review`)은 없어진다. 컨테이너 안 claude가 실행마다 내장 밖 플러그인이나 hook을 싣는지 보는 검사는 그대로 둔다.
- A fuller reading adds:
  - [x] S1. 지금 방식 설치를 설치 한 줄이 옮김 → E4
  - [x] S2. 허브 버전을 따르는 업데이트와 Mac 줄의 버전 표시, 멈춘 이유의 버전 줄(진행하던 Epic `office-follows-hub-version`을 합침) → E3, E7
  - [ ] S3. codex 실행기도 이미지에 넣음
  - [ ] S4. 옛 방식과 새 방식을 함께 지원
- Chosen by JongKun Kim on 2026-11-30: S1, S2. S3과 S4는 고르지 않음.
- Out of scope:
  - O1. codex 실행기(S3): declined by JongKun Kim (2026-11-30). codex를 쓰는 Mac은 이번에 지원하지 않는다.
  - O2. 옛 방식 유지(S4): declined by JongKun Kim (2026-11-30). 한 번에 전환한다(H4).
  - O3. Office를 회사 클러스터에서 돌리기: 요청에 없다. 팀원 토큰을 클러스터에 두는 회사 정책 문제가 따로 있다.
  - O4. Windows·Linux·Intel Mac: 요청에 없다.
  - O5. Homebrew가 없는 Mac에서 관리자 권한 없이 설치하기: 지금과 같다. Colima와 docker는 여전히 Homebrew로 깐다.
- Unchanged:
  - 설치 한 줄 명령 `curl -fsSL https://<허브>/install.sh | sh`와 `/mac`의 [복사] 버튼.
  - `/mac` 설치 확인 네 칸의 이름: `Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨`. `Mac 연결됨`, `Office 켜짐`, `담당 레포 연결됨`의 판정과 문구는 그대로다(컨테이너도 각자의 Mac 위에서 돈다).
  - AI가 내리는 명령은 Task 실행마다 새로 띄우는 샌드박스(네트워크 없음, 읽기 전용) 안에서만 돈다.
  - 허브의 기획·Story·Task 화면과 결정(질문·승인) 흐름. 다만 Task 화면의 "쉬는 중" 문구는 컨테이너에 맞게 고치고(H6), 결과 승인 뒤 머지 동안 보드 카드는 `머지 중`이다(E10).
  - 각 팀원 Office는 그 팀원 claude 계정의 구독 사용량으로 돈다.
  - PL이 Mac의 claude에서 "허브에 올려줘"·"결과 승인해줘"로 하던 허브 올리기와 결과 승인은 컨테이너 방식으로 설치한 Mac에서도 그대로 된다(H5).

## Human decides
- H1. claude 토큰 → 설치 한 줄이 컨테이너 안에서 `claude setup-token`을 띄워 팀원이 브라우저에서 승인하고, 토큰은 Office 전용 VM의 데이터 볼륨(파일 권한 600)에만 둔다. Mac에 claude가 없어도 된다 (JongKun Kim, 2026-11-30).
- H2. 회사 GitHub 로그인 → 컨테이너 안에서 gh 로그인(브라우저 코드)을 하고 https로 받고 올린다. Mac의 gh·ssh 설정은 쓰지 않는다 (JongKun Kim, 2026-11-30).
- H3. 지금 방식 설치 → 새 설치 한 줄이 옮긴다(E4) (JongKun Kim, 2026-11-30).
- H4. 내보내기 → 한 번에 전환한다. 새 허브 배포와 함께 설치 한 줄이 컨테이너 방식이 되고 옛 방식은 없앤다 (JongKun Kim, 2026-11-30).
- H5. PL이 Mac에서 하는 허브 올리기(`team upload`)와 결과 승인(`team finish`), 그리고 그것을 부르는 claude 안내(skills `pazmo-hub-upload`·`pazmo-hub-finish`) → Mac에 Office를 두지 않고, Mac에서 실행하는 작은 명령이 그 일을 Office 컨테이너 안의 명령으로 대신 부른다(F2의 (a)). 설치 한 줄이 그 명령과 안내를 둔다 (JongKun Kim, 2026-12-01: "F2는 (a)로 해 줘").
- H6. Task 화면의 "쉬는 중" 문구(F1) → `/mac`과 설치 한 줄을 가리키게 고치고, 새 이유(image·ca·network)도 한국어로 말한다(F1의 (a)) (JongKun Kim, 2026-12-02 최종 리뷰).
- H7. `/mac` 내 Mac 표의 좁은 화면(F3) → 320px에서 줄마다 쌓아 가로 스크롤과 잘림이 없게 한다(F3의 (a)) (JongKun Kim, 2026-12-02 최종 리뷰).
- H8. 데이터 볼륨의 커밋 작성자(F4) → `mac disconnect`·`uninstall`이 토큰과 함께 지운다(F4의 (b)) (JongKun Kim, 2026-12-02 최종 리뷰).
- H9. E5의 빈틈 → 기획·Task를 가져가기 전에 토큰 파일을 한 번 더 보고, 없으면 가져가지 않는다 (JongKun Kim, 2026-12-02 최종 리뷰).
- H10. 샌드박스 확인(Unchanged) → 샌드박스 동작은 그대로 두고, QA가 네트워크 막힘과 읽기 전용을 실제로 보이도록 시험 방법을 바꾼다 (JongKun Kim, 2026-12-02 최종 리뷰).
- H11. 결과 승인 뒤 머지 동안의 보드 카드 → `머지 중`을 보인다(E10) (JongKun Kim, 2026-12-02 최종 리뷰).

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `/mac`(설치 확인 칸)과 `/team`(Mac 줄): WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | not applicable: 새 컨트롤이 없음 | — | none |
| Narrow screen and large text | 320px 폭, 글자 200%에서 설치 확인 칸과 Mac 줄의 글자가 잘리거나 가로 스크롤을 만들지 않음 | agent | `[quality: narrow]` |
| Empty, loading and error states | `실행기 준비됨` 칸의 확인 중·통과·로그인 필요(E5) 세 상태와 Mac 줄의 버전 상태(같음·바뀌는 중)가 각각 보임 | agent | `[quality: states]` |
| Code health | 이 브랜치가 바꾼 줄에서 `npm run typecheck`와 전체 시험(`npm test`) 경고 없음 | code-reading check (a) | none |
| Screen reader on the core flow | 팀원이 `/mac`의 설치 확인 네 칸을 화면 낭독기로 읽을 수 있음 | person at the final review | none |

## Success after launch
- Primary metric: 새로 설치하거나 옮긴 팀원 Mac이 설치 한 줄 한 번으로 설치 확인 네 칸을 통과하고, 그 뒤 첫 기획이 Mac 환경 때문에 멈추는 일 0건.
- Must not get worse: 기획 단계·Task 한 번에 걸리는 시간이 지금보다 눈에 띄게 늘지 않음.
- Events to record: Office 기록의 `Office <커밋> 켜짐`, 이미지 교체, claude·GitHub 로그인 필요. 허브 Mac 기록의 버전과 업데이트 상태.
- Personal data: 팀원의 claude 토큰(1년 유효)과 GitHub 토큰, 그리고 커밋 작성자(git 이름·이메일, D29). 그 팀원 Mac의 Office 전용 VM 데이터 볼륨에만 있고, `mac disconnect`가 지운다. 허브에는 가지 않는다.

## Operability
- Release: all at once (H4). 새 허브를 배포하면 설치 한 줄이 컨테이너 방식이 되고, 팀원은 설치 한 줄을 한 번 다시 실행한다(E4).
- Roll back when: 설치나 첫 기획이 Mac 환경 때문에 멈추는 팀원이 나오면, 허브를 이전 버전으로 다시 배포한다. 팀원은 컨테이너 Office를 멈추고 지우는 명령을 실행한 뒤(이전 설치 한 줄은 컨테이너를 모르므로, 둘이 함께 돌면 같은 일을 두 번 가져갈 수 있다), 그 허브의 설치 한 줄을 다시 실행해 지금 방식으로 돌아간다. 이 되돌리기 경로는 출시 전에 한 번 시험한다.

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
