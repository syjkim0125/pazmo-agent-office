# Story: Office가 회사 GitHub 레포에는 그 Mac 사람의 회사 계정으로 커밋한다

## Why
- Today: 설치 명령은 이 Mac의 **전역** git 이름과 이메일 한 쌍만 Office에 넣는다. Mac 하나로 회사 일과 개인 일을 같이 하면서 "회사 GitHub 레포에서는 회사 계정"이라고 git에 따로 정해 둔 사람도, Office의 커밋은 개인 계정으로 찍힌다. 브랜치는 PL이 수락한 뒤에야 push되고 곧바로 머지되므로, 머지 전에 GitHub에서 알아챌 수 없다. 2026-12-28 실제 기획에서 확인했다.
- Outcome: Office의 커밋 작성자가, 그 사람이 같은 GitHub 레포에서 직접 커밋할 때와 같아진다. 사람이 새로 정할 것은 없다.

## What the person will see
- E1. 전역은 개인 계정, 회사 GitHub 레포에서는 회사 계정이 되도록 git을 설정해 둔 Mac · 설치 명령을 실행하고, 회사 GitHub 레포의 일을 Office에 맡긴다 → 그 레포에 생긴 커밋의 작성자와 커미터가 모두 회사 계정의 이름과 이메일이다. kit 기획의 커밋과, Office가 직접 만드는 커밋(Task 넘기기, 브랜치 합치기, 되돌리기) 모두 같다.
- E2. (edge) 담당 레포가 회사 GitHub와 `github.com`에 하나씩 있는 같은 Mac · 두 레포의 일을 맡긴다 → 회사 레포의 커밋은 회사 계정, `github.com` 레포의 커밋은 개인 계정이다.
- E3. (edge) GitHub별로 따로 정한 것이 없고 전역 이름과 이메일만 있는 Mac · 설치 명령을 실행한다 → 지금과 같이 모든 레포에서 전역 이름과 이메일로 커밋한다.
- E4. (edge) 설치한 뒤에 Mac의 git에서 회사 이메일을 바꾼 사람 · 설치 명령을 다시 실행한다 → 그다음 커밋부터 바뀐 이메일이다. 전에 사람이 Office 안에 직접 넣어 둔 값이 있어도 Mac의 git 값이 이긴다.
- E5. (must not happen) 설치가 이 Mac의 git 설정이나 레포를 바꾸지 않는다. 설치에 쓴 임시 폴더도 남지 않는다.
- QA reaches these states by: 시험 홈의 `~/.gitconfig`에 전역 값과 GitHub 주소별 값(시험용 이름, `@example.com` 이메일)을 넣는다. 실제 커밋은 `docs/qa.md`의 시험 레포(`github.com`)를 "따로 정한 GitHub"로 삼아 본다. 머지하지 않고 시험용 Office 안의 작업 브랜치에서 `git log`로 작성자를 읽는다. GitHub 두 곳(E2)은 실제 회사 GitHub 대신 가짜 주소로, 설치 스크립트와 git을 실제로 돌려 본다. 이 Mac의 실제 Office와 실제 `~/.gitconfig`는 쓰지 않는다.

## Scope
- Smallest reading: 설치 명령이 GitHub마다 이 Mac의 git이 답하는 이름과 이메일을 Office에 넣고, Office가 레포의 GitHub에 맞는 것으로 커밋한다(E1~E5). 이미 설치한 사람은 설치 명령을 한 번 다시 실행해야 한다.
- Chosen by JongKun Kim on 2026-12-28: 가장 작은 범위만. S1~S4는 넣지 않는다(O5~O8).
- Out of scope:
  - O1. 이미 개인 계정으로 머지된 커밋 고치기: 공유된 `main`의 기록을 다시 써야 해서 다른 사람의 작업이 깨질 수 있다.
  - O2. 폴더로만 계정을 나눈 git 설정(`includeIf "gitdir:~/work/"`)이나 레포마다 따로 넣은 설정 따르기: Office의 레포는 Mac의 폴더에 없어서 어느 폴더에 해당하는지 알 수 없다. 이런 Mac은 E3처럼 전역 값을 쓴다.
  - O3. 허브 화면에서 작성자를 직접 입력하기: 요청에 없고, 다른 사람 이름으로 커밋할 길이 생긴다.
  - O4. PR을 만들고 머지하는 GitHub 계정: 이미 GitHub별 로그인을 쓴다.
  - O5. (S1) 이미 설치한 Mac이 저절로 고쳐지기: declined by JongKun Kim (2026-12-28). 설치 명령을 한 번 다시 실행한다. 지금 작성자는 설치 명령을 실행할 때만 들어간다(`src/hub/installer.ts:1874`).
  - O6. (S2) 기획 화면의 최종 리뷰에 커밋 작성자 보여 주기: declined by JongKun Kim (2026-12-28).
  - O7. (S3) 허브 관리자가 정한 회사 메일이 아니면 시작하지 않기: declined by JongKun Kim (2026-12-28).
  - O8. (S4) 설치 창에 GitHub별 이름과 이메일 보여 주기: declined by JongKun Kim (2026-12-28).
- Unchanged:
  - 설치 단계의 순서와 이름, 그리고 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`라는 문구. 이름과 이메일 값은 지금처럼 화면에 나오지 않는다.
  - Mac의 git에 이름이나 이메일이 아예 없으면 지금처럼 Office에 넣어 둔 값, 그다음 GitHub 계정의 이름과 noreply 주소를 쓴다. 안내 문구도 같다.
  - `~/.pazmo/bin/pazmo-office mac disconnect`와 `uninstall`은 Office에 넣은 커밋 작성자를 모두 지운다. GitHub별로 넣은 값도 남지 않는다. 문구 `Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다`도 같다.
  - 작성자가 없을 때 일이 멈추는 이유 문구 `커밋 작성자(git user.name·user.email)가 없어 …`.

## Human decides
- H1. 회사 레포의 작성자를 어디서 가져오나 → 이 Mac의 git이 그 GitHub 주소에 대해 답하는 값. 사람이 직접 커밋할 때와 같다. 따로 정해 두지 않은 사람은 전역 값이 된다. 로그인한 GitHub 계정의 noreply 주소는 쓰지 않는다 (JongKun Kim, 2026-12-28)

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Code health | 바꾼 줄에 저장소의 정적 검사(`npm run typecheck`) 경고 0건 | code-reading check | none |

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
