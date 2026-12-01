# QA Story: 팀원 Office는 설치가 끝난 이미지 안에서 돌고, 팀원 Mac 환경의 영향을 받지 않는다

Feature Story: docs/stories/office-in-container.md
Target: local (docs/qa.md: 이 Mac, 라우터 모드 허브 사본)
Script: qa/office-in-container.sh

공통 준비(아래 "공통 준비"): 새 `VACUUM INTO` 사본으로 띄운 라우터 모드 허브 사본(Mac을 짝지을 수 있게), 관리자가 초대한 시험 팀원으로 로그인, 그 팀원이 담당하는 회사 GitHub 시험 repo 하나, 이 Mac의 진짜 Office와 로그인 자동 실행을 건드리지 않는 별도 사용자 홈(`HOME=<scratch 폴더>`)과 별도 Colima 프로필, claude는 시험용 팀 계정 토큰, GitHub는 시험 계정.

## Scenarios
- Q1 [E1] (script). 별도 홈의 터미널, 허브 사본 `/mac` · 공통 준비, 그 홈에 Office 없음(Homebrew 있음), 실행 전 `brew list --formula`와 `brew list --cask`를 적어 둠 · `/mac`에 보이는 설치 한 줄 `curl -fsSL https://<허브>/install.sh | sh` 실행 → 터미널 단계가 `필요한 프로그램 설치`, `Office 준비`, `Claude 로그인`, `GitHub 로그인`, `내 Mac 연결` 순으로 나오고 설치 한 줄이 0으로 끝남; 실행 뒤 `brew list`에 새로 생긴 것은 colima·docker 밖에 없음(node·gh·claude-code 새 설치 없음); 몇 분 안에 `/mac`의 `Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨` 네 칸이 모두 통과. 두 번 실행: 보통 네트워크에서, 그리고 TLS를 검사하는 회사 네트워크(Mac에 회사 인증서 있음)에서.
- Q2 [E2] (script). 허브 사본 `/plans/<id>` · Q1을 마친 팀원과 그 Office(일하지 않음) · 그 팀원으로 담당 repo가 든 프로젝트에 새 Story 기획 시작(`POST /projects/<projectId>/plans`) → 몇 분 안에 그 팀원의 Office가 기획을 가져가고 `/plans/<id>`가 `AI 질문` 단계를 보임.
- Q3 [E3] (script). 허브 사본 `/mac`과 `/team`의 Mac 줄 · Q1을 마친 Office가 일하지 않음; 허브가 알리는 버전을 시험용 설정으로 새 커밋으로 바꿈 · 최대 1시간 기다림 → 1시간 안에 Office가 그 버전의 이미지로 다시 켜지고, `/mac`과 `/team`의 그 Mac 줄에 `Office <새 짧은 커밋> · 허브와 같음`이 보이며 `Office 켜짐` 칸이 통과.
- Q4 [E3] (script). 허브 사본 `/mac`과 `/team`의 Mac 줄, `/plans/<id>` · Q2처럼 Office가 기획을 가져가 일하는 중; 그동안 허브가 알리는 버전을 시험용 설정으로 새 커밋으로 바꿈 · 그 일이 끝날 때까지와 끝난 뒤 1시간까지 지켜봄 → 일하는 동안 Mac 줄에 `Office <옛 짧은 커밋> · 일이 끝나면 새 버전으로 바뀜`이 보이고 그 기획은 끊기지 않고 `AI 질문`에 이름; 그 일이 끝난 뒤 1시간 안에 Mac 줄이 `Office <새 짧은 커밋> · 허브와 같음`으로 바뀜.
- Q5 [E4] (script). 별도 홈의 터미널, 허브 사본 `/mac`과 `/team` · 공통 준비로 만든 "지금 방식으로 설치된 Mac"(허브 사본에 짝지어짐, 옛 Office가 켜져 있고 일하지 않음, 로그인 자동 실행 있음; 만드는 법은 Gaps) · 새 설치 한 줄 실행 → 터미널에 `이미 이 허브에 연결된 Mac입니다`와 `다시 짝짓지 않습니다`가 나옴; 옛 Office 프로세스가 없고 그 홈의 로그인 자동 실행 항목이 지워짐; `/mac`과 `/team`에 이름이 같은 그 Mac 하나만 있고 새 Mac 짝짓기는 없음; 몇 분 안에 네 칸이 모두 통과(`담당 레포 연결됨`은 컨테이너 쪽에 새로 받은 repo로).
- Q6 [E4] (script). 별도 홈의 터미널, 허브 사본 `/mac` · Q5와 같되 옛 Office가 기획이나 Task를 일하는 중 · 새 설치 한 줄 실행 → 터미널이 `옛 Office가 일하는 중이라 옮기지 않았습니다. 일이 끝난 뒤 설치 한 줄을 다시 실행하세요`를 보이며 끝남; 옛 Office는 계속 켜져 그 일을 이어 가고, 로그인 자동 실행 항목은 그대로이며, 그 Colima 프로필에 Office 컨테이너가 켜지지 않음.
- Q7 [E5] (script). 허브 사본 `/mac`의 `실행기 준비됨` 칸, `/plans/<id>` · Q1을 마친 Office에 하나씩: (a) Office 이미지를 지움, (b) 컨테이너 안 claude 토큰을 지움, (c) 토큰을 해지한 시험 토큰으로 바꿈, (d) 회사 인증서 없이 TLS 검사 네트워크에서 Office를 켬 · 몇 분 기다린 뒤 새 기획 시작 → 칸이 통과하지 않고 무엇이 안 됐는지와 고치는 명령을 보임: (b)(c) `아직: claude 토큰이 없거나 만료됐습니다`, (d) `아직: 회사 인증서가 없어 Claude에 연결하지 못합니다`, (a) `아직:`으로 시작해 Office 이미지가 없음을 말함; 그 Office는 그 기획을 가져가지 않음(몇 분 동안 `AI 질문`으로 넘어가지 않음); 보인 명령을 그대로 실행하면 몇 분 안에 칸이 통과하고 그 기획을 가져가 `AI 질문`에 이름. 네 경우 각각 한 번씩.
- Q8 [E6] (person). 허브 사본 `/mac` · Q1처럼 설치를 마치고 허브 사본에 연결된 실제 Mac(최종 리뷰에서 사람이) · 그 Mac을 재부팅하고 로그인 → 몇 분 안에 Office가 저절로 다시 켜지고 `/mac`의 `Office 켜짐` 칸이 통과.
- Q9 [E7] (script). 허브 사본의 "자세한 이유" · Q1을 마친 Office에서 멈춤을 만듦(만드는 법은 Gaps): (a) 기획 단계, (b) Task · 멈춘 화면에서 "자세한 이유"를 엶 → 그 마지막 줄이 `Office <짧은 커밋>`이고, 그 커밋은 `/mac` Mac 줄의 `Office <짧은 커밋>`과 같음. 두 경우 각각.
- Q10 [E8] (script). 별도 홈의 터미널, 허브 사본 `/mac`과 `/plans/<id>` · 공통 준비에 더해 별도 홈에: `~/.claude/settings.json`에 모든 이벤트에서 `$HOME/host-hook-ran`을 만드는 hook, `~/.claude/plugins/`에 켜진 비내장 플러그인과 그 캐시 파일; `~/.docker/config.json`에 옛 Docker 설정(`"credsStore": "desktop"`, `"currentContext": "desktop-linux"`); PATH 맨 앞에 `node`·`gh`·`claude`·`git` shim(불리면 `$HOME/host-tool-ran`에 제 이름을 적고 1로 끝남) · Q1의 설치 한 줄, 이어서 Q2의 기획 시작 → 네 칸이 모두 통과하고 기획이 `AI 질문`에 이름; `$HOME/host-hook-ran`과 `$HOME/host-tool-ran`이 없음.
- Q11 [E9] (script). 터미널 출력, Office 기록, 허브 사본 화면과 데이터 폴더, 프로세스 명령줄 · Q1과 Q2를 하는 동안, 시험 claude 토큰과 GitHub 토큰 문자열을 알고 있음 · 두 토큰(전체와 앞 12자)을 찾음: 설치 한 줄의 터미널 출력 전체, Office 기록 전체, 허브 사본의 `/mac`·`/team`·`/plans/<id>` 응답, 허브 사본 데이터 폴더의 모든 파일(`grep -a`), 설치와 기획 동안 1초마다 모은 Mac·Colima VM·Office 컨테이너의 `ps` 명령줄 → 어디에서도 나오지 않음. Q20을 하는 동안에도 같은 곳(그때의 Mac claude 출력 포함)에서 찾음.
- Q12 [Unchanged] (script). 허브 사본 `/mac` · 시험 팀원 로그인, 그 팀원의 Mac 없음 · `GET /mac` → 설치 한 줄 `curl -fsSL https://hub.example.test/install.sh | sh`와 `복사` 버튼이 보임.
- Q13 [Unchanged] (script). 허브 사본 `/mac` · 시험 팀원, docs/qa.md의 API로 시험 Mac을 짝짓고 heartbeat와 `/api/mac/link`를 보냄 · 단계마다 `/mac`을 읽음 → 네 칸 이름 `Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨`이 보임; `Mac 연결됨`은 짝짓기 전 통과하지 않고 뒤에 통과; `Office 켜짐`은 180초 안의 heartbeat로 통과하고 180초 넘게 없으면 통과하지 않음; `담당 레포 연결됨`은 link 전 통과하지 않고 뒤에 통과.
- Q14 [Unchanged] (agent). 허브 사본의 Task 화면 · Q1을 마친 Office, 그 팀원 repo의 Task 하나(AI가 `curl -sS https://example.com`과 repo 밖 `/tmp/qa-sandbox-write` 쓰기를 해 보게 하는 Task; Gaps) · Office가 Task를 가져가 실행 → Task 기록에서 두 명령이 네트워크 없음과 읽기 전용으로 실패함; Mac·Colima VM·Office 컨테이너 어디에도 `/tmp/qa-sandbox-write`가 없음.
- Q15 [Unchanged] (agent). 허브 사본 `/plans/<id>`와 Story·Task 화면 · Q2의 기획이 `AI 질문` 단계 · 브라우저로 질문에 답하고 승인까지 이어 감 → 답과 승인마다 화면이 다음 단계로 넘어가고, 끝나면 그 Story와 Task 화면이 열림.
- Q16 [Unchanged] (person). 시험용 팀 계정의 claude 사용량 화면 · Q2 전후로 사용량을 적음 · Q2의 기획 실행 → 시험용 팀 계정의 구독 사용량이 늘고, API 키 사용료는 생기지 않음(E2의 "그 팀원의 구독으로 돈다"도 이것으로 봄).
- Q17 [quality: a11y-scan] (script). 허브 사본 `/mac`: 네 칸 모두 통과, `실행기 준비됨` 확인 중, `아직: claude 토큰이 없거나 만료됐습니다`(Q7 b); `/team`: Mac 줄 `Office <짧은 커밋> · 허브와 같음`, `Office <옛 커밋> · 일이 끝나면 새 버전으로 바뀜`(Q3·Q4) · 각 상태에서 규칙 검사 → WCAG 2.2 A·AA 위반 0.
- Q18 [quality: narrow] (agent). Q17과 같은 `/mac`과 `/team` 상태들, 고치는 명령이 보이는 Q7 (a)~(d) 칸 포함 · 320px 폭, 글자 200% → 설치 확인 칸과 Mac 줄의 글자가 잘리지 않고 가로 스크롤이 생기지 않음.
- Q19 [quality: states] (agent). 허브 사본 `/mac`과 `/team` · Q1(Office가 막 켜진 때와 통과 뒤), Q7 (b), Q3, Q4의 상태 · 각 상태에서 화면을 봄 → `실행기 준비됨` 칸의 확인 중·통과·로그인 필요(`아직: claude 토큰이 없거나 만료됐습니다`와 고치는 명령) 세 상태와, Mac 줄의 `허브와 같음`·`일이 끝나면 새 버전으로 바뀜` 두 상태가 각각 보임.
- Q20 [Unchanged] (script). 별도 홈의 터미널(그 홈의 Mac claude), 허브 사본 · Q1을 마친 PL 시험 팀원(컨테이너 방식 설치, 그 홈에 Mac Office 없음), 그 PL의 담당 repo 작업 폴더; (a) 허브에 아직 없는 Story 하나, (b) 결과 승인을 기다리는 일 하나(둘 다 만드는 법은 Gaps) · 그 작업 폴더에서 Mac의 claude로 (a) `허브에 올려줘`, (b) `결과 승인해줘` → (a) claude가 올리기를 마쳤다고 답하고, 그 Story가 허브 사본의 기획·Story 화면에 보임; (b) claude가 승인을 마쳤다고 답하고, 그 일이 허브 사본에서 승인된 것으로 보임. 둘 다 오류나 "Office가 없다"는 말 없이 끝남. 두 경우 각각.

## Gaps
- 허브 사본에 Mac을 짝짓는 방식: 라우터 모드 사본은 127.0.0.1에서 평문 HTTP로 듣고 공개 URL이 `https://hub.example.test`라서, `curl -fsSL https://<허브>/install.sh | sh`와 별도 Colima 프로필의 VM 안 Office가 사본에 닿는 주소·인증서·공개 URL을 docs/qa.md가 말하지 않음(Q1~Q11, Q14~Q20).
- 허브가 알리는 버전을 바꾸는 시험용 설정의 이름과 방법, 그리고 그 시험 버전의 Office 이미지를 어디서 받게 하는지(Q3, Q4, Q17~Q19).
- E3의 "1시간 안에" 확인 주기를 사본에서 줄일 수 있는지; 없으면 Q3·Q4는 한 번에 최대 1시간을 기다림.
- Office 이미지를 어디서 받는지(레지스트리 또는 로컬 빌드)와, 별도 Colima 프로필에서 그것을 지우는 방법(Q1, Q7 a).
- 설치 한 줄의 `Claude 로그인`과 E5의 고치는 명령이 브라우저 승인 없이 시험용 팀 계정 토큰을 받는 방법, 그 토큰과 해지한 시험 토큰을 어디서 얻는지(Q1, Q7 b·c).
- `GitHub 로그인`(회사 GitHub, 브라우저 코드)을 사람 없이 마치는 시험 계정과 방법, 그리고 시험 팀원이 담당할 회사 GitHub 시험 repo(docs/qa.md의 시험 repo는 github.com의 개인 계정 repo)(Q1).
- 별도 사용자 홈과 별도 Colima 프로필을 설치 한 줄에 넘기는 방법(`HOME`만으로 되는지, 프로필 이름을 정하는 옵션), 그리고 로그인 자동 실행이 HOME이 아니라 사용자 단위(launchd)라서 별도 홈의 자동 실행을 이 Mac의 진짜 것과 떼어 두는 방법(Q1, Q5, Q6).
- 다른 브랜치의 설치 한 줄을 돌리지 않고 "지금 방식으로 설치된 Mac"(옛 Office, 로그인 자동 실행, 허브 사본과의 Mac 연결)을 만드는 방법과, 그 옛 Office를 일하는 중으로 두는 방법(Q5, Q6).
- TLS를 검사하는 회사 네트워크와 회사 인증서를 QA가 쓸 수 있는지(이 Mac의 네트워크가 TLS를 검사하는지), 회사 인증서를 빼고 Office를 켜는 방법(Q1 두 번째 실행, Q7 d).
- 컨테이너 Office에서 기획 단계와 Task를 멈추게 하는 방법(Q9).
- Office 기록을 읽는 곳과 Office 컨테이너의 이름(Q11, Q14).
- Office 이미지가 없을 때 `실행기 준비됨` 칸의 정확한 문구(계획은 토큰과 인증서의 예만 줌)(Q7 a).
- 네트워크 접근과 repo 밖 쓰기를 해 보게 하는 Task를 사본에서 만들어 돌리는 방법과, 그것이 쓸 수 있는 시험 repo(Q14).
- 시험용 팀 계정의 claude 구독 사용량을 보는 화면과 그 로그인(Q16).
- 별도 홈에서 PL이 쓰는 Mac의 claude를 어떻게 두는지(설치 한 줄은 Mac에 claude를 깔지 않으므로, 이미 있는 claude를 시험용 팀 계정 토큰으로 사람 없이 로그인시키는 방법)와, 그것을 대화 없이(`claude -p` 등) 부를 수 있는지(Q20).
- 허브에 올릴 Story를 PL 작업 폴더에 두는 방법과 올린 뒤 허브의 어느 화면에 어떤 문구로 보이는지, 결과 승인을 기다리는 일을 사본에서 만드는 방법과 승인 뒤 허브가 보이는 정확한 문구(Q20).

---
Status: Approved
