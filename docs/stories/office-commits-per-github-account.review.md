# 최종 리뷰: Office가 회사 GitHub 레포에는 그 Mac 사람의 회사 계정으로 커밋한다

Plan: docs/stories/office-commits-per-github-account.md
열어 보기: 볼 화면은 없음. 시험용 Office에서 전부 돌려 보기: `bash qa/office-commits-per-github-account.run.sh` (약 15분, 디스크 15GB 필요, 끝나면 시험용 VM을 스스로 지움). 실제 Mac에서 보려면 머지하고 허브를 새 버전으로 배포한 뒤 설치 명령을 다시 실행

## 1 의도
- 왜: 설치 명령은 이 Mac의 **전역** git 이름과 이메일 한 쌍만 Office에 넣는다. Mac 하나로 회사 일과 개인 일을 같이 하면서 "회사 GitHub 레포에서는 회사 계정"이라고 git에 따로 정해 둔 사람도, Office의 커밋은 개인 계정으로 찍힌다. 브랜치는 PL이 수락한 뒤에야 push되고 곧바로 머지되므로, 머지 전에 GitHub에서 알아챌 수 없다. 2026-12-28 실제 기획에서 확인했다.
- 결과: Office의 커밋 작성자가, 그 사람이 같은 GitHub 레포에서 직접 커밋할 때와 같아진다. 사람이 새로 정할 것은 없다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨 (드문 git 설정 세 가지는 5절 1~3번)
- 더한 것: GitHub가 조직 이름을 답하지 않을 때 설치 창에 나오는 문구 `GitHub(<호스트>)에서 담당 레포의 조직 이름을 확인하지 못했습니다. 잠시 뒤 설치 명령을 다시 실행하세요.`(D6)
- 뺀 것: 없음

## 2 해 보기
머지하고 허브를 배포한 뒤, 회사 레포와 개인 레포를 함께 쓰는 실제 Mac에서 합니다. 작성자는 Office가 만든 브랜치에서 `git log --format='%an <%ae> / %cn <%ce>'`로 봅니다.
1. 설치 명령을 다시 실행한다 (E1) → `내 Mac 연결`에서 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`가 나온다   [ ]
2. 회사 GitHub 레포의 기획을 하나 시작해, 머지하기 전에 작업 브랜치의 커밋을 본다 (E1) → 작성자와 커미터가 모두 회사 계정이다   [ ]
3. 담당하는 `github.com` 레포가 있으면 그 레포의 일도 맡겨 본다 (E2) → 개인 계정이다   [ ]
4. 설치 앞뒤로 `git config --global --list`를 견준다 (E5) → 같다   [ ]
5. Mac의 git에서 회사 이메일을 바꾸고 설치 명령을 다시 실행한 뒤 일을 하나 맡긴다 (E4) → 새 커밋은 바뀐 이메일이다   [ ]
6. GitHub별로 따로 정한 것이 없는 Mac에서 설치 명령을 실행하고 일을 맡긴다 (E3) → 전역 이름과 이메일이다   [ ]

그다음: 사용자라면 처음 할 일을 직접 해 보세요.

## 3 결정
- D3. (기존 방식과 다름) GitHub별 이름과 이메일은 표준 입력으로 Office에 한 번에 넣음 (전역 값처럼 값마다 명령의 인자로 넣는 것 대신). 틀렸다면 설치 창에 이메일이 보임. 확인: 해 보기 1번.   유지
- D4. 주소 목록이나 GitHub별 작성자를 넣지 못하면 설치를 `내 Mac 연결`에서 멈춤 (전역 값으로 계속하는 것 대신). 틀렸다면 허브에 잠깐 닿지 않을 때 설치가 끝나지 않음. 확인: 해 보기 1번.   유지
- D6. (리뷰 뒤에 새로 정함) 조직 이름을 GitHub 표기와 소문자 표기 둘 다로 묻고, GitHub가 답하지 않으면 멈춤 (GitHub 표기만 묻거나, 답이 없어도 계속하는 것 대신). 틀렸다면 따로 정한 계정이 없는 사람도 GitHub가 잠깐 답하지 않을 때 설치가 멈춤. 확인: 해 보기 1번.   유지
- D1. Mac의 git에 GitHub 호스트마다, 담당 레포의 조직마다 물음 (호스트만 묻거나 `~/.gitconfig`를 복사하는 것 대신). 틀렸다면 설치를 다시 한 뒤에도 작성자가 직접 커밋할 때와 다름. 확인: 해 보기 2번.   유지
- D5. 전역 이름이나 이메일이 없어도 모든 주소에 GitHub별 값이 있으면 GitHub 계정의 noreply 주소로 채우지 않음 (지금처럼 noreply 안내를 보이는 것 대신). 틀렸다면 나중에 새 GitHub의 레포를 맡을 때 `커밋 작성자(…)가 없어 커밋하지 못했습니다`로 멈춤. 확인: 전역 값이 없는 Mac에서 해 보기 1번.   유지
- D2. GitHub별 작성자를 Office 데이터의 git 조건부 설정으로 둠 (커밋하는 곳마다 골라 넘기는 것 대신). 틀렸다면 kit 기획의 커밋과 Task의 커밋 작성자가 서로 다름. 확인: 해 보기 2번.   유지
- 나머지: docs/stories/office-commits-per-github-account.decisions.md

## 4 근거
- 예시:
  - E1, E2 → `src/hub/installer.ts`(`git_author`, `mac_git_config_at`), `src/cli/container-setup.ts`(`gitAddresses`), `src/runtime/git-authors.ts`(`writeGitAuthors`), `src/team/branch.ts`(`readGitAuthor`), tests/git-authors.test.mjs "E1, E2", tests/hub-installer.test.mjs "E1, E2, E5"
  - E3 → `src/hub/installer.ts`(`git_author`), tests/hub-installer.test.mjs
  - E4 → `src/runtime/git-authors.ts`(`dropIncludes`, `writeGitAuthors`), tests/git-authors.test.mjs "E4"
  - E5 → `src/hub/installer.ts`(`mac_git_config_at`: 레포를 만들지 않고 물음), tests/hub-installer.test.mjs "E1, E2, E5"
- QA (local): dc87860의 앱 코드로 만든 이미지에서, 새 VM부터 시작한 마지막 실행이 41/41 PASS. 그 실행에서 레포 나누기가 한 번 실패해 qa-runner가 `다시 시도`를 손으로 한 번 눌렀음(6절)

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | Image git: `git version 2.39.5` (needs 2.36). Real install, company account set for `github.com`: on `github.com/syjkim0125/pazmo-story-test-be`, handover, merge, revert and kit-style commits have author and committer `Qa Work "Q" O'Neil <work@example.com>`. Same on the stand-in company GitHub `github.example.test/team-x/be` (condition written as `Team-X`), with pushes. With `--claude`: a real Task pushed `feature/story-1/task-2` (1 commit), and a commit I made inside the kit container the Office started carries the same author and committer |
| E2 | script | PASS | Same Office, same moment. Company repo: `work@example.com` on handover, merge-into-task, merge-main, revert, kit. `github.com` repo: `Qa Home Person <home@example.net>` on handover, merge, revert, kit |
| E3 | script | PASS | Only the global value set: both repos commit as `Qa Home Person <home@example.net>` |
| E4 | script | PASS | Work email changed on the Mac (condition set for the ssh address), values set by hand inside the Office, install run again: company repo commits as `work-new@example.com`, `github.com` stays personal, nothing of the hand-set value is left |
| E5 | script | PASS | After each of the 6 installs: test home's git settings and a repo of the person's are byte for byte the same (28–30 files), and TMPDIR is empty |
| Unchanged: 단계 순서와 이름, 넣었다는 문구, 값이 안 보임 | script | PASS | 5 steps in order; `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`; no name or email in the install log |
| Unchanged: Mac의 git에 이름이나 이메일이 없음 | script | PASS | Kept value first (`…Office에 전에 넣은 커밋 작성자를 그대로 씁니다.`). After uninstall, the GitHub account's name and noreply address, with the `…GitHub noreply 주소를 씁니다. 바꾸려면…` message |
| Unchanged: `mac disconnect`와 `uninstall` | script | PASS | Both print `Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다`. Both ran with per-GitHub values present; no `user.*`, `includeIf` or author file is left in the volume |
| Unchanged: 작성자가 없을 때의 이유 | script | PASS | `커밋 작성자(git user.name·user.email)가 없어 커밋하지 못했습니다. Mac에서 …` from the Office's `commitAll` on the emptied volume. The kit session's own sentence was not triggered; only that it gets no author (`null`) |

- 품질: 접근성, 키보드, 좁은 화면, 상태, 성능 해당 없음(화면이 없음) · 코드 건강 `npm run typecheck` 0건 (기준 0)
- 테스트: 전체 2732/2735, 새로 깨짐 0 (기준 0), 실패 2, 건너뜀 1 (최종 코드 1abe868, Node 24), 타입 검사 오류 0
  - 실패 2건은 이 Mac에서 다른 작업이 CPU를 많이 쓰는 동안 난 것으로, 바꾼 코드와 관계없는 시험임: `handoffs`는 따로 돌려 17/17. `native-story-task`(3초 제한이 있는 시험)는 따로 돌린 첫 번에 21/22, 그 뒤 세 번 모두 22/22이고 기준 커밋도 세 번 모두 22/22.
  - 앞선 두 번의 전체 실행도 깨끗하지 않았음: 고치기 전 655a5c6은 2696/2733(Mac이 잠들어 시험이 시간을 넘김), dc87860은 2724/2736(QA가 VM과 이미지를 만드는 동안. 실패한 파일 다섯을 따로 돌려 125/125).
  - 8b97de2(앱 코드 같음)에서 Mac을 깨워 둔 채 한 번 더: 2732/2735, 실패 2, 건너뜀 1. 이번에도 `handoffs`의 두 시험뿐임. 시험이 스스로 정한 0.2초 기한을, 다른 프로그램이 CPU를 많이 쓰는 동안 준비 단계가 넘겨서 `STALE_EXECUTION`이 남. 이 브랜치가 바꾼 코드를 지나지 않음. 그 파일을 여섯 개씩 동시에 돌려 기준 커밋 6/6번, 이 브랜치 6/6번 모두 17/17.
  - 실패 0건인 전체 실행은 아직 없음(6절).
- 보안: 지적 없음; 스캐너 ran(새 항목 0, complete; 고친 커밋 dc87860도 다시 돌려 0), security-review ran(655a5c6까지. 따로 확인하는 에이전트 없이 한 번 읽음)
- 리뷰: 지적 5건. 고친 것 2(dc87860) / 사람이 정할 것 3(5절 1~3번) / 남긴 것 0
  - 고친 것: GitHub에 조직 이름을 묻지 못하면 말없이 개인 계정으로 돌아가고 설치는 성공이라고 하던 것(D6).
  - 고친 것: 소문자 주소(`https://github.com/team/**`)로 회사 계정을 정한 사람은 개인 계정으로 찍히던 것(D6).
  - 고친 dc87860은 리뷰 에이전트가 보지 않았고, 만든 세션이 차이를 한 번 읽음(지적 없음). 그 밖에는 시험과 스캐너, QA로 확인함.
- QA 스크립트: qa/office-commits-per-github-account.sh, qa/office-commits-per-github-account.run.sh (`--claude`를 붙이면 실제 Task와 kit 컨테이너까지). `docs/qa.md`에 QA 허브 없이 설치 명령을 돌리는 방법을 적어 둠

## 5 사람이 정할 것
세 가지 모두 git으로 다시 해 보고 확인했습니다. 막은 일은 없고, 지금은 셋 다 "알려진 한계"로 결정 파일에만 적혀 있습니다. 설치 창은 이때도 성공이라고 합니다.
- 1번. SSH 별칭으로만 회사 계정을 정한 Mac(E1): `~/.ssh/config`에 `github.com-work` 같은 별칭을 두고 git 조건도 그 별칭으로 적었으면, Office는 개인 계정으로 커밋한다. 고르기: (a) 한계로 둔다, (b) 설치가 `~/.ssh/config`도 읽어 별칭까지 묻는다(Mac에서 읽는 파일이 하나 늘어남).
- 2번. 레포 하나의 주소로만 회사 계정을 정한 Mac(E1): 조건이 `https://github.com/me/tool.git`처럼 레포 하나면, Office는 전역 값으로 커밋한다. O2의 "레포마다 따로 넣은 설정"에 이것도 들어가는지가 분명하지 않다. 고르기: (a) O2에 넣어 한계로 둔다, (b) 레포 주소마다도 묻는다.
- 3번. https와 ssh에 서로 다른 계정을 정한 Mac(E2): 설치가 두 주소를 함께 물어(D1), 예를 들어 ssh에만 회사 계정을 정하고 개인 레포는 https로 쓰는 사람은 같은 GitHub의 개인 레포에도 회사 계정이 찍힌다. 허브는 그 사람이 어느 주소로 받는지 모른다. 고르기: (a) 한계로 둔다, (b) 두 답이 다르면 설치 창에서 알린다, (c) 두 답이 다르면 멈춘다(ssh만 쓰는 사람도 막힘).

## 6 확인하지 못한 것
- 실패가 하나도 없는 전체 시험 실행: 네 번 모두 Mac이 잠들거나 바빠서 일부가 시간을 넘김. 마지막 실행에서 실패한 두 시험은 원인을 확인했고(4절), 그 파일만 돌리면 모두 통과함.
- 실제 회사 GitHub와 실제 Mac: 회사 GitHub는 이 Mac 안의 가짜 서버(`github.example.test`)로 봄. 머지와 배포 뒤 사람이 해 보기 1, 2번을 함.
- QA 허브(OpenShift): 실행 안 함. `oc login`이 만료돼 사람이 `oc login --web`을 해야 함. 대신 이 브랜치의 허브를 이 Mac에서 켜고 설치 명령을 실제로 돌림.
- kit의 claude가 직접 만든 커밋: 실행 안 함(계획을 승인한 뒤에야 생김). Office가 띄운 kit 컨테이너 안에서 시험 커밋을 만들어 작성자를 봄. 해 보기 2번으로 확인.
- `github.com` 시험 레포의 합치기와 되돌리기: push하지 않으려고 Office의 함수 대신 같은 git 명령으로 봄. Office의 함수는 가짜 회사 GitHub에서 push까지 돌림.
- GitHub가 조직 이름을 답하지 않아 설치가 멈추는 것(D6): 단위 시험으로만 봄. 설치 창에서는 보지 않음.
- 작성자가 없을 때 kit 기획에 나오는 문구: 띄워 보지 않음. 이 브랜치에서 문구는 바뀌지 않음.
- QA 스크립트의 `--claude`에 마지막으로 더한 자동 `다시 시도`: 문법만 확인하고 돌리지 않음.
- QA 중에 본, 이번 변경 밖으로 보이는 것 둘. 원인도, 기준 커밋에서 같은지도 확인하지 않음: 기획의 레포 나누기가 `AI의 답을 읽지 못했습니다. 다시 시도하세요.`로 한 번 멈췄다가 다시 시도로 풀림 / `mac restart` 뒤 Office 기록에 `팀 Office를 켜지 못했습니다 — RUNNING: …`이 나왔다가 저절로 켜짐.

## 7 판단
수락 (2026-12-29, JongKun Kim: "수락 (셋 다 a)"). D1~D6 유지. 5절의 1~3번은 모두 (a): 알려진 한계로 둔다. 2번은 O2에 든 것으로 본다.

---
Status: Accepted
