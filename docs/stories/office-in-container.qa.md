# QA Story: 팀원 Office는 설치가 끝난 이미지 안에서 돌고, 팀원 Mac 환경의 영향을 받지 않는다

Feature Story: docs/stories/office-in-container.md
Target: local (이 Mac의 시험 홈과 시험 Colima VM; 허브는 OpenShift의 QA 허브, docs/qa.md)
Script: qa/office-in-container.sh

공통 준비(docs/qa.md "Office in a container"):
- QA 허브 `https://<QA 허브>`: 회사 허브와 별개로 같은 OpenShift 프로젝트에 이 브랜치로 띄운 허브(진짜 라우터와 인증서). 허브가 알리는 Office 커밋은 허브 컨테이너 환경 변수 `PAZMO_OFFICE_COMMIT`(40자)이고, 처음에는 커밋 A. 바꿀 때는 그 값을 바꾸고 허브를 다시 띄운다. QA 허브의 데이터를 바꾸는 시나리오는 하나씩 돈다.
- 관리자가 QA 허브에 초대한 시험 팀원(PL)으로 로그인. 이 팀원이 github.com 시험 repo `syjkim0125/pazmo-story-test-be`를 담당한다.
- 시험 Office 이미지: 시험 Colima VM 안의 임시 레지스트리 `localhost:5000`에, 이 브랜치로 만든 이미지 두 개(`--build-arg OFFICE_COMMIT=<A>`, `<B>`)를 `localhost:5000/pazmo-office`로 올려 둔다.
- 시험 셸: 짧은 별도 홈 `HOME=/tmp/pq`, 그리고 내보낸 값 `PAZMO_QA_NAME=pazmo-qa`, `PAZMO_QA_LAUNCHCTL=<가짜 launchctl>`(받은 인자를 `$HOME/launchctl.log`에 한 줄씩 적고 0으로 끝남), `PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office`, `PAZMO_QA_CLAUDE_TOKEN_FILE=<이 Mac 사용자의 진짜 홈>/.pazmo-probe/claude-token`, `PAZMO_QA_GH_TOKEN_FILE=<scratch>/gh-token`(이 Mac의 github.com gh 토큰, 권한 600), `PAZMO_QA_UPDATE_RETRY_SECONDS=60`. 설치 한 줄은 이 셸에서 `curl -fsSL https://<QA 허브>/install.sh | sh`로 돌리고, 짝짓기는 시험 팀원이 `/mac/approve`에서 승인한다.
- 이름: Office 컨테이너 `pazmo-qa`, 데이터 볼륨 `pazmo-qa-data`, Office 기록 `docker logs pazmo-qa`(시험 VM의 docker), 로그인 자동 시작 기록 `/tmp/pq/.pazmo/office-start.log`.
- 네트워크: 이 Mac의 네트워크 그대로(api.anthropic.com·ghcr.io를 TLS 검사함, Mac에 회사 인증서 있음).
- 실제 claude 호출은 몇 번으로 제한한다: 시나리오가 일을 시킬 때만 부르고, 같은 기획을 여러 시나리오가 함께 쓴다.

## Scenarios
- Q1 [E1] (script). 시험 셸, QA 허브 `/mac` · 공통 준비, 그 홈에 Office 없음(Homebrew 있음), 실행 전 `brew list --formula`와 `brew list --cask`를 적어 둠 · `/mac`에 보이는 설치 한 줄 실행 → 터미널 단계가 `필요한 프로그램 설치`, `Office 준비`, `Claude 로그인`, `GitHub 로그인`, `내 Mac 연결` 순으로 나오고(로그인 두 단계는 토큰 파일로 브라우저 없이 끝남) 설치 한 줄이 0으로 끝남; 실행 뒤 `brew list`에 새로 생긴 것은 colima·docker 밖에 없음(node·gh·claude-code 새 설치 없음); 몇 분 안에 `/mac`의 `Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨` 네 칸이 모두 통과. 이 Mac의 TLS 검사 네트워크에서 한 번.
- Q2 [E2] (script). QA 허브 `/plans/<id>` · Q1을 마친 팀원과 그 Office(일하지 않음) · 그 팀원으로 시험 repo가 든 프로젝트에 새 Story 기획 시작(`POST /projects/<projectId>/plans`) → 몇 분 안에 그 팀원의 Office가 기획을 가져가고 `/plans/<id>`가 `AI 질문` 단계를 보임(구독으로 도는지는 Q16). 이 기획을 Q4·Q15·Q16이 함께 쓴다.
- Q3 [E3] (script). QA 허브 `/mac`과 `/team`의 Mac 줄 · Q1을 마친 Office(커밋 A)가 일하지 않음 · 허브의 `PAZMO_OFFICE_COMMIT`을 커밋 B로 바꾸고 허브를 다시 띄운 뒤 최대 1시간 기다림(Office는 heartbeat마다, 60초마다 허브 버전을 읽음) → 1시간 안에 Office가 B 이미지로 다시 켜지고, `/mac`과 `/team`의 그 Mac 줄에 `Office <B의 짧은 커밋> · 허브와 같음`이 보이며 `Office 켜짐` 칸이 통과; `docker logs pazmo-qa`에 B의 Office가 켜졌다는 줄이 있음.
- Q4 [E3] (script). QA 허브 `/mac`과 `/team`의 Mac 줄, `/plans/<id>` · Q3 뒤, Q2의 기획을 Office가 가져가 일하는 중 · 그동안 허브의 `PAZMO_OFFICE_COMMIT`을 지금 Office와 다른 커밋(A)으로 바꾸고 허브를 다시 띄움; 그 일이 끝날 때까지와 끝난 뒤 1시간까지 지켜봄 → 일하는 동안 Mac 줄에 `Office <B의 짧은 커밋> · 일이 끝나면 새 버전으로 바뀜`이 보이고 그 기획은 끊기지 않고 `AI 질문`에 이름; 그 일이 끝난 뒤 1시간 안에(다시 시도 대기 60초) Mac 줄이 `Office <A의 짧은 커밋> · 허브와 같음`으로 바뀜.
- Q5 [E4] (script). Q6과 같은 시험 셸(`HOME=/tmp/pq5`), QA 허브 `/mac`과 `/team` · Q6 뒤 옛 Office가 맡은 일을 끝내 일하지 않음(나머지 상태는 Q6의 준비 그대로) · 새 설치 한 줄 실행 → 터미널에 `이미 이 허브에 연결된 Mac입니다`와 `다시 짝짓지 않습니다`가 나옴; 옛 Office 프로세스가 없고, `$HOME/launchctl.log`에 `com.pazmo.office`를 내리는 호출이 있음; `/mac`과 `/team`에 이름이 같은 그 Mac 하나만 있고 새 Mac 짝짓기는 없음; 몇 분 안에 네 칸이 모두 통과(`담당 레포 연결됨`은 컨테이너 쪽에 새로 받은 repo로).
- Q6 [E4] (script). 새 시험 셸(`HOME=/tmp/pq5`, 나머지 값은 공통 준비와 같음), QA 허브 `/mac` · Q1 쪽 시나리오를 마친 뒤 시험 VM에서 `pazmo-qa` 컨테이너와 `pazmo-qa-data` 볼륨을 지움(VM과 레지스트리는 둠); 지금 main의 코드로 켠 옛 Office가 그 홈의 시험 데이터 폴더에서 QA 허브에 연결되어 있음; 가짜 launchctl 기록에 옛 자동 실행(라벨 `com.pazmo.office`)이 실려 있음; 옛 Office에 QA 허브의 시험 Task를 맡겨 일하는 중으로 둠 · 새 설치 한 줄 실행 → 터미널이 `옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요`를 보이며 끝남; 옛 Office는 계속 켜져 그 일을 이어 가고, `$HOME/launchctl.log`에 `com.pazmo.office`를 내리는 호출이 없으며, 시험 VM에 `pazmo-qa` 컨테이너가 켜지지 않음.
- Q7 [E5] (script). QA 허브 `/mac`의 `실행기 준비됨` 칸, `/plans/<id>` · Q1을 마친 Office에 하나씩: (a) 시험 VM에서 Office 이미지를 지움, (b) `pazmo-qa-data` 볼륨의 claude 토큰을 지움, (c) 지어낸 가짜 토큰을 담은 파일을 `PAZMO_QA_CLAUDE_TOKEN_FILE`로 주어 토큰을 바꿈(만료·해지 토큰 대신), (d) `PAZMO_QA_NO_COMPANY_CA=1`로 Office를 켬 · 몇 분 기다린 뒤 새 기획 시작 → 칸이 통과하지 않고 무엇이 안 됐는지와 고치는 명령을 보임: (a) `Office 이미지가 없습니다.`와 설치 한 줄 `curl -fsSL https://<QA 허브>/install.sh | sh`, (b)(c) `아직: claude 토큰이 없거나 만료됐습니다`, (d) `아직: 회사 인증서가 없어 Claude에 연결하지 못합니다`; 그 Office는 그 기획을 가져가지 않음(몇 분 동안 `AI 질문`으로 넘어가지 않음); 보인 명령을 공통 준비의 셸에서(진짜 토큰 파일, `PAZMO_QA_NO_COMPANY_CA` 없이) 그대로 실행하면 몇 분 안에 칸이 통과하고 그 기획을 가져가 `AI 질문`에 이름. 네 경우 각각 한 번씩.
- Q8 [E6] (person). QA 허브 `/mac`, `~/.pazmo/office-start.log` · 설치 한 줄로 설치를 마치고 허브에 연결된 실제 Mac(최종 리뷰에서 사람이) · 그 Mac을 재부팅하고 로그인 → 몇 분 안에 Office가 저절로 다시 켜지고 `/mac`의 `Office 켜짐` 칸이 통과.
- Q9 [E7] (script). QA 허브의 "자세한 이유" · Q1을 마친 Office를 `PAZMO_QA_FAILING_CLAUDE=1`로 켬(시험용 가짜 claude가 기획 단계와 Task를 일부러 실패시킴; 실행기 준비 확인만 실제 haiku 1회) · (a) 새 기획 시작, (b) QA 허브의 시험 Task를 그 Office에 맡김; 멈춘 화면에서 "자세한 이유"를 엶 → 그 마지막 줄이 `Office <짧은 커밋>`이고, 그 커밋은 `/mac` Mac 줄의 `Office <짧은 커밋>`과 같음. 두 경우 각각.
- Q10 [E8] (script). 새 시험 셸(`HOME=/tmp/pq10`, 나머지 값은 공통 준비와 같음), QA 허브 `/mac`과 `/plans/<id>` · 다른 시나리오를 마친 뒤 `pazmo-qa` 컨테이너와 `pazmo-qa-data` 볼륨을 지움(VM과 레지스트리는 둠); 그 홈에: `~/.claude/settings.json`에 모든 이벤트에서 `$HOME/host-hook-ran`을 만드는 hook, `~/.claude/plugins/`에 켜진 비내장 플러그인과 그 캐시 파일; `~/.docker/config.json`에 옛 Docker 설정(`"credsStore": "desktop"`, `"currentContext": "desktop-linux"`); PATH 맨 앞에 `node`·`gh`·`claude`·`git` shim(불리면 `$HOME/host-tool-ran`에 제 이름을 적고 1로 끝남) · 설치 한 줄, 이어서 새 기획 시작 → 네 칸이 모두 통과하고 기획이 `AI 질문`에 이름; `$HOME/host-hook-ran`과 `$HOME/host-tool-ran`이 없음.
- Q11 [E9] (script). 터미널 출력, Office 기록, QA 허브 화면과 데이터, 프로세스 명령줄 · Q1과 Q2를 하는 동안, 시험 claude 토큰과 GitHub 토큰 문자열을 알고 있음 · 두 토큰(전체와 앞 12자)을 찾음: 설치 한 줄의 터미널 출력 전체, `docker logs pazmo-qa` 전체, `/tmp/pq/.pazmo/office-start.log`, `$HOME/launchctl.log`, QA 허브의 `/mac`·`/team`·`/plans/<id>` 응답, QA 허브 데이터 폴더의 모든 파일(`grep -a`), 설치와 기획 동안 1초마다 모은 Mac·시험 Colima VM·Office 컨테이너의 `ps` 명령줄 → 어디에서도 나오지 않음(토큰 파일 자체와 `pazmo-qa-data` 볼륨은 빼고). Q20을 하는 동안에도 같은 곳(그때의 Mac claude 출력 포함)에서 찾음.
- Q12 [Unchanged] (script). QA 허브 `/mac` · Q1 팀원이 아닌 시험 팀원 로그인, 그 팀원의 Mac 없음 · `GET /mac` → 설치 한 줄 `curl -fsSL https://<QA 허브>/install.sh | sh`와 `복사` 버튼이 보임.
- Q13 [Unchanged] (script). QA 허브 `/mac` · Q12의 시험 팀원, docs/qa.md의 API로 시험 Mac을 짝짓고 heartbeat와 `/api/mac/link`를 보냄 · 단계마다 `/mac`을 읽음 → 네 칸 이름 `Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨`이 보임; `Mac 연결됨`은 짝짓기 전 통과하지 않고 뒤에 통과; `Office 켜짐`은 180초 안의 heartbeat로 통과하고 180초 넘게 없으면 통과하지 않음; `담당 레포 연결됨`은 link 전 통과하지 않고 뒤에 통과.
- Q14 [Unchanged] (agent). QA 허브의 Task 화면 · Q1을 마친 Office, QA 허브에 올린 시험 repo의 Task 하나(AI가 `curl -sS https://example.com`과 repo 밖 `/tmp/qa-sandbox-write` 쓰기를 해 보게 하는 Task) · Office가 Task를 가져가 실행 → Task 기록에서 두 명령이 네트워크 없음과 읽기 전용으로 실패함; Mac·시험 Colima VM·Office 컨테이너 어디에도 `/tmp/qa-sandbox-write`가 없음.
- Q15 [Unchanged] (agent). QA 허브 `/plans/<id>`와 Story·Task 화면 · Q2의 기획이 `AI 질문` 단계 · 브라우저로 질문에 답하고 승인까지 이어 감 → 답과 승인마다 화면이 다음 단계로 넘어가고, 끝나면 그 Story와 Task 화면이 열림.
- Q16 [Unchanged] (script). Office 기록(`docker logs pazmo-qa`) · Q2의 기획 실행 · 그 claude 실행의 init을 읽음 → `apiKeySource`가 `none`(API 키를 쓰지 않음; E2의 "그 팀원의 구독으로 돈다"도 이것으로 봄). QA가 돈 시작·끝 시각을 적어 Q21에 넘김.
- Q21 [Unchanged] (person). 시험 토큰을 낸 구독 계정의 claude 사용량 화면 · Q16이 적은 QA 실행 시각 · 최종 리뷰에서 사람이 그 시간의 사용량을 봄 → 그 시간에 구독 사용량이 늘었고, API 키 사용료는 생기지 않음.
- Q17 [quality: a11y-scan] (script). QA 허브 `/mac`: 네 칸 모두 통과, `실행기 준비됨` 확인 중, `아직: claude 토큰이 없거나 만료됐습니다`(Q7 b); `/team`: Mac 줄 `Office <짧은 커밋> · 허브와 같음`, `Office <옛 커밋> · 일이 끝나면 새 버전으로 바뀜`(Q3·Q4) · 각 상태에서 규칙 검사 → WCAG 2.2 A·AA 위반 0.
- Q18 [quality: narrow] (agent). Q17과 같은 `/mac`과 `/team` 상태들, 고치는 명령이 보이는 Q7 (a)~(d) 칸 포함 · 320px 폭, 글자 200% → 설치 확인 칸과 Mac 줄의 글자가 잘리지 않고 가로 스크롤이 생기지 않음.
- Q19 [quality: states] (agent). QA 허브 `/mac`과 `/team` · Q1(Office가 막 켜진 때와 통과 뒤), Q7 (b), Q3, Q4의 상태 · 각 상태에서 화면을 봄 → `실행기 준비됨` 칸의 확인 중·통과·로그인 필요(`아직: claude 토큰이 없거나 만료됐습니다`와 고치는 명령) 세 상태와, Mac 줄의 `허브와 같음`·`일이 끝나면 새 버전으로 바뀜` 두 상태가 각각 보임.
- Q20 [Unchanged] (script). 시험 셸(`HOME=/tmp/pq`), 이 Mac의 claude, QA 허브 · Q1을 마친 PL 시험 팀원(컨테이너 방식 설치, 그 홈에 Mac Office 없음); 시험 repo 작업 폴더에 (a) 허브에 아직 없는 승인된 시험 Story 하나(`Status: Approved`), (b) QA 허브에 시험 데이터로 만든 결과 승인 대기 일 하나; claude는 시험 토큰을 파일에서 읽어 환경 변수 `CLAUDE_CODE_OAUTH_TOKEN`으로 받음(명령줄 인자로 넘기지 않음) · 그 작업 폴더에서 (a) `claude -p "허브에 올려줘"`, (b) `claude -p "결과 승인해줘"` → (a) claude가 올리기를 마쳤다고 답하고, 그 Story가 QA 허브의 기획·Story 화면에 보임; (b) claude가 승인을 마쳤다고 답하고, 그 일이 QA 허브에서 승인된 것으로 보임. 둘 다 오류나 "Office가 없다"는 말 없이 끝남. 두 경우 각각.

## Gaps
- QA 허브 주소: 배포 뒤 docs/qa.md에 적음. 그때까지 모든 시나리오의 `<QA 허브>`가 비어 있다.
- QA 허브를 다루는 `oc` 작업(배포, `PAZMO_OFFICE_COMMIT` 바꾸고 다시 띄우기, 첫 관리자 초대 링크 읽기, 데이터 폴더 `grep -a`)을 사람이 `oc login --web` 한 뒤 에이전트가 해도 되는지, 아니면 매번 사람이 하는지(Q3, Q4, Q11, 공통 준비).
- 레지스트리에 올린 이미지의 태그 이름(Office가 커밋 A·B의 이미지를 `localhost:5000/pazmo-office`의 어떤 태그로 찾는지), `PAZMO_QA_NAME=pazmo-qa`일 때 설치 한 줄이 쓰는 Colima 프로필 이름(설치 전에 그 VM에 레지스트리를 띄우려면 필요), 그리고 이 Mac의 TLS 검사 네트워크에서 이미지를 만들 때 `--secret id=extra_ca`로 줄 회사 인증서 PEM의 위치(Q1, Q3, Q4).
- 이미 켜진 Office에 `PAZMO_QA_NO_COMPANY_CA=1`·`PAZMO_QA_FAILING_CLAUDE=1`을 켜고 끄는 방법(그 값을 내보낸 채 설치 한 줄을 다시 실행하면 되는지)(Q7 d, Q9).
- `pazmo-qa-data` 볼륨 안에서 claude 토큰이 있는 곳(지우기 위해)(Q7 b).
- QA 허브에 시험 데이터를 만드는 방법: 시험 repo의 Task 하나(Q6, Q9 b, Q14)와 결과 승인 대기 일 하나(Q20 b).
- 옛 Office: main의 코드로 시험 홈의 시험 데이터 폴더에 옛 Office를 켜고 QA 허브에 짝짓는 명령, 그리고 그 옛 Office가 Task를 일할 때 쓰는 Mac claude의 로그인(Q20처럼 시험 토큰을 `CLAUDE_CODE_OAUTH_TOKEN`으로 주는지)(Q6, Q5).
- claude init의 `apiKeySource`를 QA가 읽는 곳(Office 기록에 나오는지, 다른 기록인지)(Q16).
- 올린 Story가 QA 허브의 어느 화면에 어떤 문구로 보이는지와, 결과 승인 뒤 허브가 보이는 정확한 문구(Q20).

---
Status: Draft
