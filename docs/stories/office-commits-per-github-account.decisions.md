# Decisions: Office가 회사 GitHub 레포에는 그 Mac 사람의 회사 계정으로 커밋한다

D1. Mac의 git에 GitHub 호스트마다, 그리고 담당 레포의 조직(`github.com/<조직>`)마다 묻는다.                               Status: accepted
- Chosen: Office가 주소 목록을 주고(`container git-addresses`: 담당 레포와 gh 로그인의 호스트, 그다음 레포의 조직), 설치 스크립트가 주소마다 `git -c remote.<이름>.url=<그 주소> config --get`으로 묻는다. https와 ssh 주소를 함께 알려 준다. 조직 이름의 대소문자는 GitHub에 물어 맞춘다
- Instead of: 호스트만 묻기(회사 레포를 `github.com`의 조직으로 나눈 사람은 개인 계정으로 찍힘); Mac의 `~/.gitconfig`를 Office로 복사하기(다른 설정과 비밀까지 넘어가고, 불러오는 파일의 경로가 Office에 없음); 임시 레포를 만들어 묻기(E5: Mac에 폴더가 생김)
- Because: E1, E5, H1
- You would notice it is wrong if: 설치를 다시 한 뒤에도 Office의 커밋 작성자가, 같은 레포에서 직접 커밋했을 때와 다르다
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs(E1·E2·E5 시험), tests/git-authors.test.mjs(git-addresses 시험)

D2. GitHub별 작성자를 Office 데이터의 git 조건부 설정(`includeIf "hasconfig:remote.*.url:…"`)으로 둔다. 전역 이름과 이메일은 지금처럼 함께 둔다.                               Status: accepted
- Chosen: `~/.gitconfig`에 주소마다 조건 하나, 이름과 이메일은 `~/.pazmo-git-authors`(사용자만 읽음)의 파일에. 파일 하나를 바꿔치기해 한 번에 바뀐다. `mac disconnect`와 `uninstall`이 모두 지운다
- Instead of: 커밋하는 곳마다 작성자를 골라 넘기기(Task 커밋, 합치기, 되돌리기, kit 가운데 하나라도 빠지면 다시 개인 계정)
- Because: E1(모든 커밋이 같다), E2
- You would notice it is wrong if: kit 기획의 커밋과 Task의 커밋 작성자가 서로 다르거나, 연결을 해제한 뒤 다시 켠 Office에 이전 사람의 이름이 남아 있다
- To reverse: cheap
- Kept true by: tests/git-authors.test.mjs

D3. 기존 방식과 다른 점: GitHub별 이름과 이메일은 명령의 인자가 아니라 표준 입력으로 Office에 넣는다.                               Status: accepted
- Chosen: `container git-authors`의 표준 입력 한 번(주소마다 세 줄)
- Instead of: 지금 전역 값처럼 값마다 `docker exec … git config`(D29). 주소가 늘면 호출이 늘고, 중간에 끊기면 일부만 바뀐 채 남는다. 인자는 같은 Mac의 프로세스 목록에도 보인다
- Because: E4, Unchanged(값은 화면에 나오지 않는다)
- You would notice it is wrong if: 설치 창에 이메일이 보인다
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs

D4. 주소 목록이나 GitHub별 작성자를 넣지 못하면 설치를 `내 Mac 연결`에서 멈춘다.                               Status: accepted
- Chosen: 지금과 같은 문구 `Office의 커밋 작성자(git 이름과 이메일)를 넣지 못했습니다.`로 멈추고, 설치 명령을 다시 실행하게 한다
- Instead of: 전역 값으로 계속하기(회사 레포에 다시 개인 계정이 찍히는데 아무도 모른다)
- Because: Why
- You would notice it is wrong if: 허브에 잠깐 닿지 않을 때 설치가 끝나지 않는다
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs

D5. Mac의 git에 전역 이름이나 이메일이 없어도 모든 주소에 GitHub별 값이 다 있으면, GitHub 계정의 noreply 주소로 채우지 않는다.                               Status: accepted
- Chosen: 빠진 것이 없으므로 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`를 보인다
- Instead of: 지금처럼 noreply 안내를 보이기(실제로는 쓰이지 않는 작성자를 말하게 된다)
- Because: E1, H1
- You would notice it is wrong if: 전역 값이 없는 Mac에서, 설치 뒤에 새 GitHub의 레포를 맡으면 `커밋 작성자(…)가 없어 커밋하지 못했습니다`로 멈춘다(설치 명령을 다시 실행하면 풀린다)
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs

D6. 조직 이름은 GitHub가 쓰는 표기와 허브의 소문자 표기 둘 다로 Mac의 git에 묻고, GitHub가 답하지 않으면(없는 조직이라는 답 말고) 설치를 멈춘다.                               Status: accepted
- Chosen: 두 답 가운데 그 호스트의 답과 다른 것을 쓴다. 둘 다 다르면 GitHub 표기의 답을 쓴다. GitHub에 묻지 못하면 D4의 문구로 멈춘다
- Instead of: GitHub 표기만 묻기(소문자 주소로 정해 둔 사람은 개인 계정으로 찍힘); 묻지 못하면 소문자로 계속하기(지난 설치에서 맞았던 작성자가 말없이 개인 계정으로 돌아감)
- Because: E1, E4, D4
- You would notice it is wrong if: GitHub가 잠깐 답하지 않을 때, GitHub별로 따로 정한 것이 없는 사람도 설치가 `내 Mac 연결`에서 멈춘다
- To reverse: cheap
- Kept true by: tests/git-authors.test.mjs

## Known limits
- 설치한 뒤 새로 맡은 레포가 `github.com`의 다른 조직이면, 설치 명령을 다시 실행할 때까지 그 호스트의 작성자로 커밋한다(O5로 저절로 따라가지 않기로 함). 회사 GitHub 전체를 한 계정으로 정해 둔 Mac은 영향이 없다.
- 리뷰가 찾은, 작성자가 달라질 수 있는 드문 git 설정 셋(최종 리뷰 5절 1~3번. 2026-12-29 JongKun Kim이 셋 다 (a), 한계로 두기를 고름):
  - SSH 별칭 주소로만 정한 조건(`git@github.com-work:*/**`): 설치는 GitHub의 실제 주소로만 물으므로 전역 값이 된다.
  - 레포 하나의 주소로만 정한 조건(`https://github.com/me/tool.git`): 설치는 호스트와 조직까지만 물으므로 전역 값이 된다.
  - https와 ssh 주소에 서로 다른 계정을 정한 Mac: 설치는 두 주소를 함께 물어(D1) 나중에 적힌 조건 하나가 둘 다에 쓰인다.
