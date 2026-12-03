<!--
D<n>. <the decision in one line>                               Status: proposed   (later: accepted | changed)
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

# Decisions

D1. 회사 인증서는 이미지에 넣지 않는다. 설치 한 줄이 그 Mac의 시스템 키체인(`/Library/Keychains/System.keychain`, 관리자·MDM이 넣은 인증서)에서 읽어 Office 데이터에 두고, 실행할 때 VM의 docker(`/etc/docker/certs.d/<registry>/ca.crt`)와 컨테이너(`NODE_EXTRA_CA_CERTS`, git·gh)에 넘긴다      Status: accepted
- Chosen: 이미지에는 공개 루트 인증서만 두고, 회사 인증서는 Mac마다 설치 때 읽어 넘긴다. 넣을 인증서가 없으면 아무것도 넘기지 않는다.
- Instead of: 회사 인증서를 이미지에 넣기(다른 회사에서 쓸 수 없고 회사 정보가 공개 이미지에 실림); 팀원이 인증서 파일을 직접 고르기(E1의 한 줄 설치가 깨짐)
- Because: E1(회사 네트워크에서도 같음), Why(2026-11-30 시험: 회사 프록시가 api.anthropic.com과 ghcr.io의 TLS를 검사함). 사용자 질문(2026-11-30): 상용으로 낼 때 회사 인증서가 이미지에 없어야 함.
- You would notice it is wrong if: 회사 네트워크의 Mac에서 `Office 준비`나 `Claude 로그인`이 인증서 오류로 멈추거나, 공개 이미지 안에 회사 인증서가 보임
- To reverse: cheap
- Kept true by: 이미지 내용 검사(T1), 설치 시험(T4)

D2. Office 이미지는 main에 머지될 때 GitHub Actions가 arm64로 만들어 `ghcr.io/syjkim0125/pazmo-office:<커밋>`에 올리고, Mac은 허브가 알린 커밋의 이미지를 digest를 확인해 받는다      Status: accepted
- Chosen: ghcr.io 공개 패키지(사용자 결정 2026-11-30), 태그는 커밋 40자.
- Instead of: Mac에서 빌드; 회사 내부 레지스트리
- Because: E1, E3, H4. 상용으로 갈 때도 같은 비트를 나눠 줄 수 있음.
- You would notice it is wrong if: 허브를 배포했는데 그 커밋의 이미지가 ghcr.io에 없어 Mac 줄이 업데이트 실패를 보임
- To reverse: cheap
- Kept true by: 워크플로 시험(T1)

D3. 이미지는 자기가 만들어진 커밋을 `/opt/pazmo-office/version.json`(`{"commit":"<40자>"}`)과 `org.opencontainers.image.revision` 라벨에 적는다. 컨테이너 Office가 알리는 버전(`Office <짧은 커밋>`)은 이 파일에서 온다. 커밋 없이 만든 로컬 이미지는 `{"commit":null}`이라 버전을 알리지 않는다      Status: accepted
- Chosen: 빌드 인자 `OFFICE_COMMIT`(워크플로가 main 커밋을 넘김)을 이미지 안 파일과 라벨에 적음. 40자 소문자 16진수가 아니면 빌드가 멈춤.
- Instead of: 지금처럼 Office 폴더의 `git rev-parse HEAD`(이미지에는 `.git`이 없음); 이미지 태그만 믿기(컨테이너 안에서는 자기 태그를 모름)
- Because: E3(Mac 줄의 `Office <짧은 커밋> · 허브와 같음`), E7(멈춘 이유의 `Office <짧은 커밋>`). 허브 묶음의 `version.json`과 같은 모양.
- You would notice it is wrong if: 허브와 같은 커밋의 이미지로 켜진 Office의 Mac 줄이 다른 커밋이나 버전 없음을 보임
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs, scripts/check-office-image.mjs(워크플로가 올리기 전에 실행)

D4. 한 커밋의 이미지 태그는 한 번만 올린다. 워크플로는 그 태그가 ghcr.io에 이미 있으면 빌드도 올리기도 하지 않고, 있는지 확인하지 못하면 멈춘다. 잘못 만든 이미지는 바꿔 올리지 않고 새 커밋으로 고친다      Status: accepted
- Chosen: 태그 불변(커밋당 digest 하나)
- Instead of: 머지 때마다 같은 태그를 덮어쓰기(이미 받은 Mac의 digest와 어긋남)
- Because: D2(Mac이 커밋의 이미지를 digest로 확인함), Operability(되돌리기는 이전 허브 버전 = 이전 커밋의 이미지가 그대로 남아 있어야 함)
- You would notice it is wrong if: 같은 커밋인데 Mac마다 다른 digest의 이미지로 돌거나, 워크플로를 다시 돌렸을 때 이미 있는 태그가 바뀜
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs(워크플로 순서와 조건)

D5. Office 데이터 볼륨은 컨테이너의 홈 `/home/node`에 붙고, 팀원의 것은 모두 거기에만 있다: Office 데이터(`~/.local/share/pazmo-agent-office`, 담당 repo clone 포함), gh 로그인(`~/.config/gh`), git 설정, claude 토큰(`~/.pazmo-office/claude-oauth-token`, 600), 회사 인증서(`~/.pazmo-office/company-ca.pem`)와 Office가 만드는 인증서 묶음(`~/.pazmo-office/ca-bundle.pem`). VM의 docker 소켓은 컨테이너의 `/run/docker.sock`에 붙는다      Status: accepted
- Chosen: 볼륨 하나를 홈에 붙이고, 그 안의 고정 경로를 설치 한 줄(T4)·해제(T8)·실행기 판정(T3)이 같이 쓴다
- Instead of: 데이터·토큰·gh 로그인을 볼륨 여러 개로 나누기(설치·해제·이미지 교체가 붙일 것을 하나라도 빠뜨리면 로그인이 사라짐); 토큰을 docker 환경 변수(`docker run -e`)로 넘기기(`docker inspect`에 그대로 보임, E9)
- Because: H1(토큰은 Office 전용 VM의 데이터 볼륨에만, 600), H2(gh 로그인은 컨테이너 안), E3·T6(이미지를 바꿔 다시 켜도 로그인과 데이터가 남아야 함), E8(Mac의 `~/.claude`·`~/.docker`가 아닌 볼륨 안의 것만 씀)
- You would notice it is wrong if: 이미지를 바꿔 다시 켠 Office가 claude나 GitHub 로그인을 다시 요구하거나 담당 repo를 다시 받음, 또는 `docker inspect`에 토큰이 보임
- To reverse: costly (볼륨 배치를 바꾸면 설치된 Mac마다 옮겨야 함)
- Kept true by: tests/office-container.test.mjs

D6. claude 토큰은 Office가 claude를 띄울 때마다 볼륨의 파일에서 읽어 그 claude의 환경 변수 `CLAUDE_CODE_OAUTH_TOKEN`으로만 넘긴다. Office 자신의 환경, 인자, 기록에는 두지 않고, 로컬 자격 검사(fixture) 실행에는 넘기지 않는다. 파일이 600이 아니거나 링크이거나 한 줄 토큰이 아니면 없는 것으로 본다      Status: accepted
- Chosen: 실행마다 파일에서 읽어 claude 프로세스 환경에만
- Instead of: 컨테이너 환경 변수로 Office 전체에 두기(Office가 띄우는 git·gh·샌드박스 쪽으로 퍼질 수 있음); `claude setup-token`이 만든 토큰을 `~/.claude` 자격 파일로 옮기기(claude 버전마다 형식이 다름)
- Because: E9, H1. 2026-11-30 시험: 이미지의 claude 2.1.280이 이 환경 변수만으로 `auth status` loggedIn과 Office 방식 실행(샌드박스의 read_file 포함)을 끝냄
- You would notice it is wrong if: 토큰을 넣은 뒤에도 `실행기 준비됨`이 claude 로그인 필요를 보이거나, Office 기록·프로세스 인자에 토큰이 보임
- To reverse: cheap
- Kept true by: tests/office-container.test.mjs

D7. 샌드박스의 명령 서버(검증된 Linux codex exec-server 0.154.0)는 Office 이미지 빌드 때 npm 공식 묶음을 무결성(sha512)과 바이너리 sha256으로 확인해 이미지에 넣는다. Office가 처음 켜질 때 받지 않는다      Status: accepted
- Chosen: 이미지 안 `/usr/local/lib/pazmo-office/codex-exec-server`
- Instead of: 첫 실행 때 데이터 볼륨으로 받기(지금 Mac 방식, 회사 프록시 뒤에서 첫 기획 전에 npm 접속이 필요하고 Mac마다 다를 수 있음)
- Because: E8(버전 고정 이미지 안에서만), E2(첫 기획 전에 받을 것이 없음). codex 실행기는 넣지 않는다(O1): 이것은 모델을 부르지 않는 샌드박스 쪽 프로그램이다
- You would notice it is wrong if: 이미지로 켠 Office의 첫 기획이 실행기 검증(UNVERIFIED_EXEC_SERVER)이나 내려받기 실패로 멈춤
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs

D8. 컨테이너 Office는 실행기가 준비되지 않은 이유를 heartbeat detail `claude: <kind>`(image·login·ca·network·not_ready, 그리고 지금처럼 limit·billing)로 보내고, `/mac`의 `실행기 준비됨` 칸은 그 이유를 한국어로 말하며 limit·billing·network가 아니면 설치 한 줄을 고치는 명령으로 보인다. `image`는 이 컨테이너가 시작된 이미지 참조(`docker inspect`의 `.Config.Image`)가 Office VM의 docker에 더는 없을 때다. Mac의 회사 플러그인 허용 명령(`runner plugins --review`)은 칸에서 없어진다      Status: accepted
- Chosen: 문구 `claude 토큰이 없거나 만료됐습니다.`, `회사 인증서가 없어 Claude에 연결하지 못합니다.`, `Office 이미지가 없습니다.`, `claude 실행기가 준비되지 않았습니다.` 뒤에 `Mac 터미널에서 아래 설치 명령을 다시 실행하세요.`와 설치 한 줄. 옛 방식 Office가 보내는 이유(`codex: …`, 플러그인 거절 등)도 같은 설치 한 줄을 보인다(다시 실행하면 옮겨짐, E4)
- Instead of: 이유마다 다른 명령(`docker --context … exec … claude setup-token` 같은 것: 팀원이 컨테이너 이름·docker 컨텍스트를 알아야 하고 T4·T8과 따로 맞춰야 함); 이미지 없음을 허브가 알리는 커밋의 이미지로 판정(T6 전에는 허브 커밋이 없음)
- Because: E5(무엇이 안 됐는지와 고치는 명령, 그 명령을 실행하면 몇 분 안에 통과), E1(설치 한 줄이 Office 준비·Claude 로그인·회사 인증서 넘기기를 함), E4. 그래서 설치 한 줄(T4)은 다시 실행될 때 이미지가 없으면 다시 받고, 토큰이 없거나 API가 거절하면 Claude 로그인을 다시 하고, 회사 인증서를 다시 읽어 넘겨야 한다
- You would notice it is wrong if: 칸에 보인 설치 한 줄을 다시 실행했는데 몇 분 뒤에도 칸이 통과하지 않음(예: 토큰 파일이 있다고 Claude 로그인을 건너뛰어 만료된 토큰이 남음)
- To reverse: cheap
- Kept true by: tests/hub-setup.test.mjs, tests/team-office.test.mjs, tests/container-runner.test.mjs

D9. claude 로그인과 API 연결은 컨테이너 안 claude를 Office 방식(같은 인자·환경, 팀원 토큰과 회사 인증서)으로 띄워 가장 싼 모델(haiku)에 한 단어 답을 한 번 받아 보고, API의 첫 대답에서 멈춘다. 대답을 받은 결과는 토큰·회사 인증서·claude가 바뀌거나, Office가 다시 켜지거나, 6시간이 지날 때만 다시 확인한다. 거절(토큰·인증서·한도)은 비용이 없어 확인할 때마다 다시 본다. 이 확인은 팀 Office 시작을 기다리게 하지 않고 시작 뒤에 이어 하며, 그 답이 나올 때까지 Mac 상태를 보내지 않고 일을 가져가지 않는다      Status: accepted
- Chosen: Office가 켜질 때마다 한 번, 그 뒤 6시간마다 한 번의 짧은 haiku 답(팀원 구독 사용량)
- Instead of: init까지만 보기(claude 2.1.280은 init을 API 호출 전에 내보내고, `auth status`는 토큰 값만 있으면 만료·해지돼도 loggedIn이라 E5의 만료·해지·인증서 없음을 못 가림); Office가 claude 없이 API를 직접 부르기(claude 밖의 공개되지 않은 계약에 기댐); 확인 주기(5분)마다 부르기(하루 수백 번 사용량을 씀)
- Because: E5(만료·해지된 토큰과 회사 인증서 없음은 API에 닿아 봐야 앎), Users(Office는 팀원 구독 사용량으로 돔). 2026-11-30 이미지 시험: 모르는 토큰에 `authentication_failed`, 인증서 없는 TLS 검사 네트워크에 `api_error: tls_untrusted_ca`가 사용량 0으로 나옴; 토큰은 있고 인증서가 없으면 claude 시작만 18초가 걸려 확인 전체가 팀 Office 시작 한도(30초)를 넘음
- You would notice it is wrong if: 팀원 claude 사용량에 Office가 하지 않은 짧은 요청이 하루 몇 번보다 많이 보이거나, 해지한 토큰인데 6시간 넘게(그 사이 실행이 없을 때) `실행기 준비됨`이 통과함
- To reverse: cheap
- Kept true by: tests/container-runner.test.mjs, tests/team-office.test.mjs

D10. 설치 한 줄이 만드는 것의 이름과 모양: Office VM은 지금 Mac Office와 같은 Colima 프로필 `pazmo-office`(vz, CPU 2, 메모리 4GB, 디스크 20GB, 호스트 폴더 공유 없음, 포트 전달 없음), Office 컨테이너 `pazmo-office`, 데이터 볼륨 `pazmo-office-data`. 컨테이너는 `docker run -d --init --stop-timeout 30 --log-opt max-size=10m --log-opt max-file=3 -v pazmo-office-data:/home/node -v /var/run/docker.sock:/run/docker.sock --group-add <VM 소켓 gid> <이미지>`로 켠다. Mac 쪽 docker는 `~/.docker` 대신 `~/.pazmo/docker` 설정과 그 VM의 소켓만 쓰고, 키체인에서 읽은 인증서는 `~/.pazmo/company-ca.pem`에 두었다가 넘긴다      Status: accepted
- Chosen: 위 이름과 docker run. 다시 실행하면 같은 이미지로 켜진 컨테이너는 그대로 두고, 다른 버전이면 `stop --team`이 받아들일 때(일하는 Task가 없을 때)만 멈추고 지워 새로 켠다. 멈춘 컨테이너는 지우고 새로 켠다. 허브에 보일 Mac 이름은 컨테이너가 아니라 Mac의 `hostname`에서 `.local`을 뺀 것을 `mac connect --name`으로 넘긴다
- Instead of: 새 프로필 이름(옛 Office VM이 남아 Mac에 VM이 둘이 됨); 이름에 허브나 사용자를 넣기(한 Mac에 Office는 하나); 컨테이너를 다시 실행할 때마다 바꾸기(일하는 Task가 끊김)
- Because: E1(필요한 프로그램은 colima·docker만, Office 준비는 VM과 이미지), E8(`~/.docker`·Mac 도구의 영향 없음), D5(볼륨 하나를 홈에, 소켓은 `/run/docker.sock`), T6·T7·T8이 같은 이름을 쓴다
- You would notice it is wrong if: 설치 한 줄을 다시 실행했을 때 일하던 Task가 끊기거나, `/mac`의 Mac 이름이 16진수 컨테이너 이름으로 보이거나, `~/.docker`의 옛 설정 때문에 `Office 준비`가 멈춤
- To reverse: costly (이름을 바꾸면 설치된 Mac마다 컨테이너·볼륨을 옮겨야 함)
- Kept true by: tests/hub-installer.test.mjs

D11. 설치 한 줄이 받는 Office 이미지의 커밋은 허브가 정한다: 허브 묶음의 `version.json`(묶은 파일이 커밋과 다르면 없음) 또는 허브의 `PAZMO_OFFICE_COMMIT`(형식이 틀리면 허브가 시작하지 않음). 커밋이 없는 허브의 설치 한 줄은 아무것도 깔지 않고 `이 허브는 Office 버전을 알리지 않아 Office를 설치할 수 없습니다. 허브 관리자에게 알리세요.`로 멈춘다. 이미지는 VM에 그 태그가 있으면 받지 않고, 받은 뒤든 있던 것이든 라벨 `org.opencontainers.image.revision`이 그 커밋이 아니면 쓰지 않는다. 옛 설치 한 줄이 쓰던 `PAZMO_OFFICE_REPO`·`PAZMO_OFFICE_REF`는 없앤다      Status: accepted
- Chosen: 허브 커밋을 설치 스크립트에 넣음(story/office-follows-hub-version 5c1136b의 `src/hub/office-commit.ts`와 묶음 `version.json`을 가져옴; heartbeat 답에 싣는 일은 T6). D2의 "digest를 확인해 받는다"는 허브가 digest를 모르므로 커밋 라벨 확인으로 한다
- Instead of: `main`의 최신 이미지(허브와 Office 버전이 어긋남, E3); 허브가 digest까지 알기(허브가 ghcr.io에 물어야 함); 커밋 없는 허브에서 아무 이미지나 받기
- Because: D2, D3, D4, E3(허브와 같은 버전), H4(옛 방식은 없앰). QA는 VM에 그 커밋 태그로 만든 이미지를 두고 `PAZMO_OFFICE_COMMIT`으로 허브 버전을 바꿀 수 있다
- You would notice it is wrong if: 허브를 배포했는데 설치 한 줄이 다른 커밋의 이미지를 받거나, 체크아웃에서 띄운 허브의 설치 한 줄이 Office를 깔려고 함
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs, tests/hub-bundle.test.mjs

D12. `GitHub 로그인` 단계는 허브에 등록된 모든 레포의 Git 호스트마다 컨테이너 안 gh로 로그인한다. 그 호스트 이름들은 요청마다 만드는 `/install.sh`에 들어가고, `/install.sh`는 지금처럼 로그인 없이 받는다. 레포가 없으면 단계 이름과 `허브에 등록된 레포가 아직 없어 GitHub 로그인은 담당 레포를 받을 때 합니다.`만 보인다      Status: accepted
- Chosen: 허브가 아는 호스트(레포 remote의 첫 부분)를 스크립트에 넣음. gh가 이미 로그인된 호스트는 건너뛴다. `mac connect`는 지금처럼 로그인 안 된 호스트를 터미널에서 다시 물어본다
- Instead of: 짝짓기 뒤 담당 레포의 호스트로만 로그인(그러면 `내 Mac 연결`이 먼저 와서 E1의 단계 순서가 깨짐); 팀원에게 호스트를 묻기
- Because: E1(`GitHub 로그인`이 `내 Mac 연결`보다 먼저, 회사 GitHub 브라우저 코드), H2
- You would notice it is wrong if: 팀원이 자기 담당이 아닌 호스트의 로그인까지 받거나(허브에 호스트가 여럿일 때), 로그인 없이 받은 `/install.sh`에 호스트 이름 말고 레포 이름·경로가 보임
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs

D13. `Claude 로그인`은 컨테이너 안에서 `claude setup-token`을 자기 터미널(util-linux `script`, 폭 1000칸)로 띄우고 그 화면은 보이지 않는다. Office가 승인 주소를 보이고 `코드: `로 브라우저의 코드를 물어 claude에 넣은 뒤, claude 화면에서 토큰을 받아 볼륨의 파일(600)에만 둔다. 토큰이 이미 있으면 D9의 짧은 확인을 한 번 하고, 새로 받은 토큰도 한 번 확인한다. 회사 인증서·네트워크 문제면 그 이유로 단계를 멈추고, 사용 한도·결제 문제면 로그인은 된 것으로 넘어간다      Status: accepted
- Chosen: 설치 한 줄을 한 번 실행할 때 haiku 짧은 답 최대 두 번(팀원 구독). 실패하면 claude가 남긴 말을 토큰처럼 보이는 것을 가린 채 보인다
- Instead of: claude 화면을 그대로 보이기(토큰이 터미널에 나옴, E9); claude 밖에서 OAuth 교환을 직접 하기(공개되지 않은 계약); 토큰 파일이 있으면 건너뛰기(D8: 만료된 토큰이 남음)
- Because: H1, E9, D8
- You would notice it is wrong if: 설치 터미널이나 그 기록에 `sk-ant-`로 시작하는 값이 보이거나, claude 버전이 바뀌어 승인 주소를 찾지 못해 `claude 로그인 화면을 받지 못했습니다`로 멈춤
- To reverse: cheap
- Kept true by: tests/container-setup.test.mjs

D14. 옮기기(E4): 그 Mac에 옛 Office의 LaunchAgent(`com.pazmo.office`)가 있거나 launchd가 그것을 알거나 옛 Office가 켜져 있으면, `필요한 프로그램 설치` 뒤·`Office 준비` 앞에 `옛 Office 옮기기` 단계가 나온다. 옛 Office의 node·코드·데이터 폴더는 그 LaunchAgent가 적은 것(없으면 옛 설치 한 줄이 둔 `~/.pazmo/office`, Homebrew node@24, 기본 데이터 폴더)이고, 옛 Office 자신의 `stop --team`으로 멈춘다(일하는 중이면 그것이 거절하고, 설치는 E4의 문구와 설치 한 줄을 보이며 exit 1로 끝나며 아무것도 바꾸지 않음). 그 뒤 LaunchAgent를 bootout하고 파일을 지운 다음 한 번 더 멈춘다. 옛 Office의 `mac-link.json`은 `내 Mac 연결` 직전에 표준 입력으로 컨테이너의 `container mac-link --hub`에 넘겨 볼륨에 복사한다(이 허브의 것이고 볼륨에 이 허브의 연결이 없을 때만). Mac 쪽 옛 데이터(clone, repo 연결 파일, `mac-link.json`, `~/.pazmo/office`, node@24)는 지우지 않는다      Status: accepted
- Chosen: 옛 Office 스스로 멈추게 하고, Mac 연결은 복사, 옛 데이터는 그대로 둠
- Instead of: launchctl만 내리고 프로세스를 직접 죽이기(일하던 Task가 끊김, E4); 옮긴 뒤 옛 `mac-link.json`·clone을 지우기(되돌리기 때 옛 설치 한 줄이 같은 Mac 연결을 다시 쓰지 못하고, 아직 올리지 않은 작업이 clone에 있을 수 있어 되돌릴 수 없음); 컨테이너에서 새로 짝짓기(E4의 `다시 짝짓지 않습니다`와 어긋남)
- Because: E4, H3, Operability(되돌리기는 이전 허브의 설치 한 줄을 다시 실행해 지금 방식으로 돌아감). 두 Office가 함께 돌면 같은 일을 두 번 가져가므로 컨테이너는 옛 Office가 멈춘 뒤에만 켠다
- You would notice it is wrong if: 옮긴 Mac의 `/mac`에 같은 사람의 Mac이 둘로 보이거나, 옮긴 뒤 로그인할 때 옛 Office가 다시 켜지거나, 옛 Office가 일하는 중인데 설치 한 줄이 그 Task를 끊음. 옛 Office의 CLI로 `mac disconnect`를 하면 컨테이너가 쓰는 같은 Mac 연결도 허브에서 해제됨
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs(E4 시험들), tests/container-setup.test.mjs, tests/team-mac-cli.test.mjs

D15. 컨테이너 Office는 허브가 heartbeat 답에 알린 커밋(`office`)이 자기 이미지의 커밋(D3)과 다르면 스스로 그 커밋의 이미지로 바뀐다. 먼저 일을 계속하면서 이미지를 받고(D11처럼 라벨 확인), 받은 뒤에는 새 Task·기획 단계를 가져가지 않고 지금 하는 일이 끝나기를 기다렸다가, 일이 없으면 VM의 docker에 자기와 같은 이미지(이미지 id)로 교체 컨테이너 `pazmo-office-update`(`container replace --from <자기 id> --to <커밋>`, 데이터 볼륨과 VM 소켓)를 띄운다. 교체 컨테이너는 Office의 `stop --team`(Task가 돌면 거절)으로 멈추고 옛 컨테이너를 `pazmo-office-previous`로 남긴 채 D10의 `docker run`으로 새 컨테이너를 켜고, 150초 안에 새 Office가 그 커밋으로 켜졌다고 답하면 옛 컨테이너를 지우고, 아니면 새 것을 지우고 옛 것을 다시 켠다. 결과는 볼륨의 `team/office-update.json`에 남고, 바뀐 뒤 새 Office는 옛 이미지를 VM에서 지운다      Status: accepted
- Chosen: 위 순서. "일하지 않음"은 허브 Mac 줄의 일하는 중/대기와 같은 기준(Task·기획 단계·확인·머지·dev PR이 돌지 않고 claim 확인 중이 아님; 실패한 Task 기록만 열려 있으면 일하지 않음). 이미지를 못 받으면 10분 뒤, 새 버전이 켜지지 않으면 30분 뒤 다시 시도한다. 허브가 옛 커밋으로 돌아가도 같은 방법으로 따라간다
- Instead of: Office가 자기 컨테이너를 직접 멈추고 다시 켜기(자기가 멈추면 새 것을 켤 프로세스가 없음); 새 이미지로 교체 컨테이너 띄우기(교체 방법이 그 새 버전의 코드에 달리고, 이 기능 전 커밋으로 되돌릴 때 교체가 없음); 이미지를 받는 동안에도 일을 멈추기(이미지가 아직 올라오지 않았으면 일을 오래 멈춤); 옛 이미지를 남겨 두기(배포마다 이미지가 쌓여 VM 디스크 20GB가 참)
- Because: E3(1시간 안에 일하지 않는 Office가 바뀌고, 일하는 중이면 그 일이 끝난 뒤), D4(이미지 태그 불변이라 옛 이미지는 다시 받을 수 있음), Operability(허브를 되돌리면 Office도 되돌아감), D10(컨테이너 이름과 docker run이 설치 한 줄과 같음)
- You would notice it is wrong if: 허브를 배포하고 1시간이 지나도 일하지 않는 Mac 줄이 `일이 끝나면 새 버전으로 바뀜`에 머물거나, 바뀌는 순간 하던 Task나 기획 단계가 끊기거나, `/mac`이 몇 분 넘게 꺼짐을 보이거나, VM에 `pazmo-office-previous`·`pazmo-office-update`가 남음
- To reverse: cheap
- Kept true by: tests/office-update.test.mjs, tests/team-office.test.mjs(office-in-container E3 시험들)

D16. `/mac`의 내 Mac 표 `상태` 칸과 `/team`의 Mac 칸에 Office 버전 줄을 한 줄 더 보인다: 허브와 같으면 `Office <짧은 커밋> · 허브와 같음`, 바뀌기를 기다리면 `Office <짧은 커밋> · 일이 끝나면 새 버전으로 바뀜`, 바꾸지 못해 다시 시도를 기다리면 `Office <짧은 커밋> · 새 버전으로 바꾸지 못해 다시 시도함`(`/mac`에서만 이유를 괄호로), 그 밖에 다르면 `· 허브와 다름`, 허브가 커밋을 알리지 않으면 `Office <짧은 커밋>`만. 꺼진 Mac과 커밋을 알리지 않는 Office(로컬 이미지, 옛 Office)는 버전 줄이 없다. 허브는 각 Mac의 마지막 heartbeat가 말한 커밋과 업데이트 상태를 `hub_macs.office_commit`·`office_update`(JSON)에 둔다      Status: accepted
- Chosen: 상태 칸 아래 줄(새 열을 더하지 않음). heartbeat의 `office`·`update`가 틀린 모양이면 그 heartbeat를 400으로 거절(Office 쪽이 보내기 전에 맞춰 보냄)
- Instead of: 표에 `버전` 열 더하기(320px 폭에서 가로 스크롤, Quality bars narrow); 헤더의 내 Mac 칩에도 보이기(모든 화면에 커밋이 보임); 꺼진 Mac에도 마지막 버전 보이기(꺼진 Mac은 다른 것도 말하지 않음)
- Because: E3(두 문구), Quality bars(상태: 같음·바뀌는 중이 각각 보임; 320px), Success after launch(허브 Mac 기록의 버전과 업데이트 상태)
- You would notice it is wrong if: 허브와 같은 이미지로 켜진 Mac 줄에 `허브와 다름`이 보이거나, 업데이트에 실패한 Mac의 `/team` 줄에 긴 이유가 보이거나, 꺼진 Mac에 버전이 보임
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs, tests/hub-mac-api.test.mjs, tests/hub-store-mac.test.mjs

D17. 로그인 때 자동 시작(E6)은 설치 한 줄이 `Office 준비` 끝에 두는 컨테이너 Office 전용 LaunchAgent `com.pazmo.office.container`(`~/Library/LaunchAgents/com.pazmo.office.container.plist`, RunAtLoad, AbandonProcessGroup, 주기 실행 없음)가 sh 스크립트 `~/.pazmo/office-start.sh`를 돌려서 한다. 스크립트는 Office VM의 docker가 답하지 않으면 그 Colima 프로필을 설치 한 줄과 같은 옵션으로 켜고, Office 컨테이너가 멈춰 있으면 `docker start`로 켠다. 새로 만드는 것은 없다(VM 폴더나 컨테이너가 없으면 설치 명령을 다시 실행하라고만 남김). 기록은 `~/.pazmo/office-start.log`에 마지막 로그인 것만 남는다      Status: accepted
- Chosen: 옛 Office의 `com.pazmo.office`와 다른 라벨(그 라벨은 E4가 옮기는 표시). 설치 때는 파일만 쓰고 `launchctl enable`만 하며 지금 불러오지 않는다(Office가 이미 켜져 있고, launchd는 다음 로그인에 읽음). VM이 바로 켜지지 않으면 1분 간격으로 다섯 번 시도한다. 교체 컨테이너 `pazmo-office-update`가 돌고 있으면 건드리지 않고, 바꾸다 끊겨 `pazmo-office-previous`만 남았으면 그것을 `pazmo-office`로 되돌려 켠다
- Instead of: 컨테이너에 `docker run --restart unless-stopped`를 붙이고 VM만 켜기(D10의 docker run과 T6 교체기가 같이 바뀌고, `stop --team` 뒤 Office가 스스로 끝나면 docker가 다시 켜 설치·교체 순서와 겹침); 옛 Office처럼 30분 주기로 다시 실행(설치 한 줄이나 교체기가 컨테이너를 멈춘 사이에 다시 켜 둘이 함께 돌 수 있음); `brew services start colima`(기본 프로필만 켬)
- Because: E6(재부팅·로그인 뒤 몇 분 안에 `Office 켜짐`), E1(Mac에 node가 없어 sh), D10(같은 VM·컨테이너 이름과 옵션), D15(교체 중인 Office를 끊지 않음)
- You would notice it is wrong if: 재부팅하고 로그인한 지 몇 분이 지나도 `/mac`의 `Office 켜짐`이 꺼짐을 보이거나, 로그인할 때 `pazmo-office-previous`와 `pazmo-office`가 함께 켜지거나, 설치한 적 없는 Office VM이 로그인 때 새로 만들어짐. `mac disconnect`(컨테이너 안)는 이 Mac 쪽 파일을 지우지 못하므로 해제·되돌리기(T8)가 이 LaunchAgent와 스크립트를 지워야 한다
- To reverse: cheap (설치된 Mac마다 plist와 스크립트 두 파일)
- Kept true by: tests/hub-installer.test.mjs(E6 시험들)

D18. 컨테이너 Office의 해제와 되돌리기는 설치 한 줄이 `Office 준비` 맨 앞에 두는 Mac 쪽 sh 명령 `~/.pazmo/bin/pazmo-office`로 한다: `mac disconnect`(허브에서 이 Mac 해제)와 `uninstall`(되돌리기, 허브 연결은 남김). 둘 다 `stop --team`(Task가 돌면 거절, 아무것도 안 바꿈) → 컨테이너 정지 → LaunchAgent `com.pazmo.office.container` bootout과 `~/.pazmo/office-start.sh` 삭제 → 멈춘 컨테이너의 이미지로 볼륨만 붙인 일회용 컨테이너에서 `container disconnect|uninstall` → 컨테이너 삭제 순이다. 둘 다 볼륨의 claude 토큰과 gh 로그인(`~/.config/gh/hosts.yml`)을 지우고, Office VM·데이터 볼륨(clone)·이미지는 남긴다      Status: accepted
- Chosen: 위 명령 둘. 컨테이너 안 `mac disconnect`도 로그인을 지우고 launchd는 건드리지 않음. 일회용 컨테이너 명령은 pid 1일 때만 돈다(켜진 Office 안의 `docker exec`는 `CONTAINER_ONE_OFF`로 거절)
- Instead of: 허브가 주는 해제 스크립트(되돌릴 때의 이전 허브는 컨테이너를 모름); 켜진 컨테이너 안에서 `docker exec mac disconnect`(그 사이 `container run`이 Office를 다시 켬, 멈춘 컨테이너에는 못 씀); 되돌리기 때 토큰을 남기기(쓰지 않는 1년 토큰이 VM에 남음); 볼륨·VM까지 지우기(아직 올리지 않은 작업이 clone에 있을 수 있어 되돌릴 수 없고, 옛 Office가 같은 VM에서 샌드박스를 띄움)
- Because: Personal data(토큰은 `mac disconnect`가 지움), Operability(되돌리기 전에 컨테이너 Office를 멈추고 지우는 명령, 둘이 함께 돌면 같은 일을 두 번 가져감), D14(옛 데이터·Mac 연결은 되돌리기용으로 남김), D17(해제·되돌리기가 그 LaunchAgent와 스크립트를 지움), E9
- You would notice it is wrong if: 해제나 되돌리기 뒤 로그인할 때 Office 컨테이너가 다시 켜지거나, 볼륨에 `claude-oauth-token`·`hosts.yml`이 남거나, Task가 도는 중에 명령이 그 Task를 끊거나, 되돌린 뒤 옛 설치 한 줄이 켠 Office와 컨테이너 Office가 함께 보임
- To reverse: cheap (설치 한 줄을 다시 실행하면 Claude·GitHub 로그인을 다시 하고 컨테이너를 다시 켬)
- Kept true by: tests/hub-installer.test.mjs(T8 시험들), tests/team-mac-cli.test.mjs, tests/container-setup.test.mjs

D19. PL의 허브 올리기와 결과 승인(H5, F2 (a))은 T8의 Mac 쪽 명령에 더한 `~/.pazmo/bin/pazmo-office team upload --story <Story.md> --tasks <tasks.json> [--project <이름 또는 id>]`와 `team finish --story <N>`(둘 다 `--guide`)로 한다. 명령은 켜진 Office 컨테이너에 `docker exec -i`로 `container upload|finish`를 부르고, 그 안에서 지금의 `team upload`·`team finish`가 Office의 Mac 연결·clone·gh 로그인으로 돈다. Story·Task 파일은 표준 입력(`<Story 바이트 수>\n<Story><Task 파일>`)으로 넘겨 컨테이너가 이 실행만의 폴더(700)에 두었다가 지운다. PL의 승인 기록은 Mac의 `~/.pazmo/approvals/story-<N>-g4.json`(폴더 700)에 PL의 claude가 쓰고, 실행마다 컨테이너의 기록 자리로 넘겨졌다가 실행이 끝나면 거기서 지워진다(승인에 쓰인 것은 지금처럼 볼륨에 `….approved.json`으로 남음). 허브가 받거나 이미 있던 승인에 밀린 기록은 Mac에서도 컨테이너가 알려 준 이름(`recordSetAside`, `story-<N>-g4.<sha256 앞 12자>.approved|superseded.json`)으로 옮긴다. Office 컨테이너가 켜져 있지 않으면 아무것도 보내지 않고 `{"code":"OFFICE_OFF",…}`로 멈춘다      Status: accepted
- Chosen: 켜진 Office 안에서 `docker exec`, 기록은 Mac에 두고 실행마다 넘김. 컨테이너 안 `team upload`의 연결·repo 안내는 `mac connect` 대신 Mac 터미널에서 허브 /mac의 설치 명령을 다시 실행하라고 한다
- Instead of: 멈춘 Office의 이미지로 일회용 컨테이너를 띄워 올리기(T8 방식: 켜진 Office와 같은 데이터·clone을 동시에 쓰고, 결과 승인 뒤의 머지는 어차피 켜진 Office가 함); `docker cp`로 파일을 컨테이너에 두기(root 소유 파일이 `/tmp`에 남아 node 사용자가 못 지움); 승인 기록을 컨테이너에만 두기(Mac의 claude가 쓸 수 없고, PL이 Mac에서 지운 기록이 컨테이너에 남아 계속 `FINISH_STALE`이 됨)
- Because: H5, Unchanged(PL의 "허브에 올려줘"·"결과 승인해줘"가 컨테이너 방식 Mac에서도 그대로 됨), E1(Mac에 node·Office 없음), E9(파일·기록만 넘기고 토큰은 넘기지 않음). 지금 방식과 달리 올리기에도 Office가 켜져 있어야 한다(E6으로 로그인 때 켜짐)
- You would notice it is wrong if: PL의 claude가 승인 기록을 쓴 뒤 같은 명령을 다시 실행했는데 `needs-approval`이 다시 나오거나, 승인 뒤 Mac의 `~/.pazmo/approvals`에 `story-<N>-g4.json`이 남아 다음 승인 차례에 PL의 새 답 없이 쓰이거나, Office가 켜져 있는데 `OFFICE_OFF`가 나옴
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs(T9 시험들), tests/container-team.test.mjs

D20. claude용 안내 `~/.claude/skills/pazmo-hub-upload`·`pazmo-hub-finish`는 설치 한 줄이 `내 Mac 연결`의 `mac connect` 뒤에 둔다: 켜진 Office 컨테이너의 `team upload|finish --guide`가 찍는 글(이미지의 skills 파일 그대로)을 받아, 지금 `mac connect`가 두던 규칙(front matter가 첫 바이트, 옆의 `.pazmo-managed`에 쓴 글의 sha256, 고친 안내·sidecar 없는 안내·링크는 그대로 둠)으로 쓰고, 지금과 같은 문구(`…두었습니다`, `…이미 최신입니다`, `…고친 안내가 있어 그대로 둡니다`, `…두지 못했습니다. ~/.pazmo/bin/pazmo-office team upload|finish --guide로 볼 수 있습니다`)로 알린다. 안내를 두지 못해도 단계는 실패하지 않는다. 두 안내의 글은 Mac 쪽 명령 `~/.pazmo/bin/pazmo-office`를 부르라고 하고, 승인 기록 자리(`~/.pazmo/approvals`)와 `OFFICE_OFF`를 말한다      Status: accepted
- Chosen: 이미지에서 받은 안내(그 Office 버전의 명령과 맞음), E1의 단계 이름과 순서는 그대로
- Instead of: 허브가 설치 스크립트에 안내 글을 넣기(스크립트가 커지고, 같은 글이 이미지에도 있음); 새 단계 `claude 안내`(E1의 단계 순서가 바뀜); `~/.pazmo/bin`을 셸 설정의 PATH에 더해 안내가 `pazmo-office`를 그대로 부르게 하기(팀원의 셸 설정을 바꿈)
- Because: H5(설치 한 줄이 그 명령과 안내를 둠), E1, 지금 `mac connect`의 안내 규칙(docs/solutions의 front matter 기록)
- You would notice it is wrong if: 설치 한 줄을 실행한 PL Mac의 claude가 "허브에 올려줘"에 안내를 찾지 못하거나 `pazmo-office: command not found`로 멈추거나, PL이 고친 안내가 설치 한 줄을 다시 실행한 뒤 바뀜. 허브 버전을 따라 Office 이미지가 바뀌어도(T6) Mac의 안내는 설치 한 줄을 다시 실행할 때까지 그 전 글이다
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs(T9 시험들), tests/hub-upload-office.test.mjs

D21. QA 전용 설정은 `PAZMO_QA_` 환경 변수로만 켜진다. 사람은 설정하지 않고, 기본값은 지금의 실제 값뿐이다. 설치 한 줄(`curl … | PAZMO_QA_…=… sh`)이 받아 확인하고, Office가 읽는 것은 Office 컨테이너에 `docker run -e`로 넘기며, Office는 자기가 띄우는 컨테이너(교체기, 새 Office 컨테이너)에 그대로 넘긴다. 쓸 수 없는 값과, 목록에 없는 `PAZMO_QA_` 이름(오타)은 아무것도 바꾸기 전에 `<이름> cannot be used: …`로 멈춘다(Office 쪽은 `QA_SETTING`으로 컨테이너 명령이 돌지 않음)      Status: accepted
- Chosen: 설치 한 줄(Mac)에서 쓰는 것
  - `PAZMO_QA_NAME=pazmo-qa | pazmo-qa-<소문자·숫자 1~12자>`: Office VM(Colima 프로필 `<이름>`, VM docker 이름 `colima-<이름>`), Office 컨테이너 `<이름>`, 데이터 볼륨 `<이름>-data`, 버전 교체의 `<이름>-update`·`<이름>-previous`, 자동 시작 LaunchAgent 라벨 `com.<이름>.container`(파일 `~/Library/LaunchAgents/com.<이름>.container.plist`)를 이 이름으로 쓴다. Mac 쪽 명령 `~/.pazmo/bin/pazmo-office`와 `~/.pazmo/office-start.sh`에도 이 이름이 들어간다. `HOME`이 이 사용자의 진짜 홈(`dscl`의 NFSHomeDirectory)이면, 또는 `PAZMO_QA_LAUNCHCTL`이 없으면 거절한다. `~/.pazmo`, `~/.colima`, `~/.claude/skills` 같은 홈 아래 경로는 그대로 두고 별도 홈(계획의 QA 방식)이 떼어 놓는다. 옛 Office 표시(E4)의 라벨 `com.pazmo.office`와 그 파일 경로는 바꾸지 않는다(QA가 옛 설치로 만든 "지금 방식 Mac"을 찾아야 함; launchctl은 대역이라 진짜 것에 닿지 않음)
  - `PAZMO_QA_LAUNCHCTL=<실행 파일의 절대 경로>`(글자·숫자·`._/-`만): 설치 한 줄과 Mac 쪽 명령이 launchctl 대신 부른다(enable, print, bootout)
  - `PAZMO_QA_IMAGE_REPOSITORY=<레지스트리 host[:port]>/<경로>`(소문자, 태그 없음, 예 `localhost:5000/pazmo-office`): 설치 한 줄과 Office가 `ghcr.io/syjkim0125/pazmo-office` 대신 `<저장소>:<허브 커밋>`을 받는다. 라벨 확인(D11)은 그대로다. 받는 쪽은 Office VM의 docker이므로 평문 HTTP 레지스트리는 그 VM에서 `localhost`로 닿아야 한다(docker가 `localhost`만 평문을 허용)
  - `PAZMO_QA_UPDATE_RETRY_SECONDS=10~3600`: 허브 버전을 따르는 교체(D15)의 다시 시도 대기(이미지 못 받음 10분, 바뀌지 않음 30분)를 이 초로 줄인다. 허브 버전 자체는 이미 heartbeat마다(60초) 읽으므로 "확인 주기"로 길어지는 것은 이 두 대기뿐이다
  - `PAZMO_QA_CLAUDE_TOKEN_FILE=<파일>`: `Claude 로그인`이 브라우저 `claude setup-token` 대신 이 파일의 한 줄 토큰을 컨테이너 표준 입력으로 넘긴다(`docker exec -i -e PAZMO_QA_TOKEN_STDIN=1 … container claude-login`). 흐름은 같다: 볼륨의 토큰이 받아들여지면 그대로 두고, 없거나 거절되면 파일의 토큰을 볼륨(600)에 쓰고 짧게 확인한다. 지어낸 토큰은 볼륨에 남은 채 단계가 `CLAUDE_LOGIN_FAILED`로 멈춘다(만료·해지 토큰 대역, E5)
  - `PAZMO_QA_GH_TOKEN_FILE=<파일>`: `GitHub 로그인`이 허브의 각 Git 호스트에 브라우저 코드 대신 이 토큰으로 `gh auth login --with-token`(표준 입력)을 한다. 이미 로그인된 호스트는 그대로
  - `PAZMO_QA_NO_COMPANY_CA=1`: 키체인을 읽지 않고 빈 회사 인증서를 넘겨, VM docker와 Office 데이터에서 회사 인증서를 지운다(E5의 인증서 없음)
  - `PAZMO_QA_FAILING_CLAUDE=1`: Office 컨테이너로 넘어가, 역할의 claude 실행(기획 단계·Task)마다 실행기 확인·자격 검사(로컬 fixture)까지는 실제처럼 한 뒤 claude를 띄우지 않고 `exitCode=1; error=QA_FAILING_CLAUDE`로 실패한다(E7, API 호출 없음). `실행기 준비됨`의 haiku 확인(D9)은 그대로 실제 API로 한다
  - 쓰는 법(예): `curl -fsSL https://<QA 허브>/install.sh | HOME=/tmp/pq PAZMO_QA_NAME=pazmo-qa PAZMO_QA_LAUNCHCTL=<대역> PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office PAZMO_QA_UPDATE_RETRY_SECONDS=60 PAZMO_QA_CLAUDE_TOKEN_FILE=<파일> PAZMO_QA_GH_TOKEN_FILE=<파일> sh`. 별도 홈은 짧은 경로가 좋다(Colima·lima 소켓 경로 길이 한도). 설정은 설치 때 컨테이너에 들어가므로, 바꾸려면 설치 한 줄을 다시 실행한다(같은 이미지면 켜진 컨테이너는 그대로 두므로, 컨테이너를 지운 뒤)
- Instead of: 명령줄 옵션(설치 한 줄 `curl … | sh`는 인자를 받지 않고, 사람이 보는 사용법에 시험용 옵션이 생김); 홈 아래 경로까지 QA 이름으로 바꾸기(이미지의 claude 안내가 `~/.pazmo/bin/pazmo-office`를 부르므로 Q20이 깨짐); 토큰을 환경 변수 값으로 받기(`ps`·`docker inspect`에 보임, E9); 진짜 claude를 실패하는 가짜 API에 붙이기(준비 확인도 같이 실패해 일을 가져가지 않음)
- Because: QA가 계획의 상태(E1~E7, Unchanged)에 이 Mac의 진짜 Office·자동 실행을 건드리지 않고 닿는 방법(사용자 결정 2026-12-01, T10). E9(토큰은 파일→표준 입력, 인자·출력·기록에 없음)
- You would notice it is wrong if: QA 실행 뒤 이 Mac의 `pazmo-office` 프로필·컨테이너·`com.pazmo.office*` LaunchAgent가 바뀌거나, QA 설정 없이 설치한 Mac의 `docker inspect`에 `PAZMO_QA_`가 보이거나, 잘못 쓴 `PAZMO_QA_` 값으로 설치 한 줄이 무언가를 바꾼 뒤에 멈춤
- To reverse: cheap
- Kept true by: tests/qa-settings.test.mjs, tests/hub-installer.test.mjs(D21 시험들), tests/runner-jobs.test.mjs(D21 시험)

D22. QA 허브의 시험 데이터(T11 `scripts/qa-hub-data.mjs`)는 그 팀원 Office가 쓰는 것과 같은 레포 연결로 팀 Story 경로(`/api/link/story/*`)에 만든다. 연결은 Office 자신의 `hub-link.json`(컨테이너 Office는 볼륨에서 `docker exec`로, 옛 Office는 데이터 폴더에서)을 읽어 쓰고, 그 값은 출력·인자에 두지 않는다. Story는 프로젝트 `QA 시험 <레포>`(없으면 base 브랜치 `main`으로 만듦)에 둔다. 결과 승인 대기 일은 fixture가 그 Task를 가져가 머지됐다고, Story 검사가 통과했다고 보고해 만들고, 그 머지 커밋·검사 커밋·PR 주소(`https://qa-fixture.invalid/…`)는 어느 repo에도 없는 지어낸 값이다      Status: accepted
- Chosen: Office의 연결을 빌려 씀(`--office-container`·`--office-data`), Office가 아직 없는 팀원만 Mac API로 새로 짝지음(`--pair`). 결과 승인 대기 Story는 PL이 승인하면 PL Office의 머지가 없는 Story base(`feature/story-<N>/base`)에서 멈춰 repo에 아무것도 쓰지 않는다
- Instead of: fixture가 Mac API로 연결을 새로 받기(허브가 같은 팀원·레포의 이전 연결을 끊어 켜진 Office의 연결이 죽고, 새 짝짓기는 그 팀원의 Mac을 바꿈); 결과 승인 대기를 `team upload`와 진짜 Task 실행으로 만들기(시험 repo에 Story base를 올리고 claude를 돌림, Q20 a가 바로 그 올리기를 봄); 진짜 커밋을 검사 커밋으로 적기(승인 뒤 PL Office가 시험 repo의 `main`에 머지할 수 있음, docs/qa.md: `main`에 쓰기는 사람의 허락)
- Because: Q20 b(결과 승인 대기 일 하나), Q6·Q9 b·Q14(시험 repo의 Task 하나), docs/qa.md(QA 허브는 공유되고 계속 남음, 시험 repo의 `main`·`dev` 쓰기는 사람의 허락)
- You would notice it is wrong if: fixture를 돌린 뒤 그 팀원의 `/mac`에 Mac이 바뀌거나 Office가 레포 연결을 잃거나, 시험 repo에 QA가 만들지 않은 머지·브랜치가 생기거나, `team finish --story <N>`가 그 Story를 승인하지 못함
- To reverse: cheap (QA 허브의 시험 Story는 웹에서 취소)
- Kept true by: tests/qa-fixtures.test.mjs(가드만), 2026-12-01 로컬 라우터 허브 사본에서 만든 Story를 이 브랜치의 `runFinish`가 승인함(수동)

D23. "지금 방식으로 설치된 Mac"(T11 `scripts/qa-earlier-office.mjs`)은 시험 홈 안에 옛 설치 한 줄이 남기던 그대로 둔다: main 코드(`git archive main`)는 `<홈>/.pazmo/office`, 데이터는 `<홈>/.local/share/pazmo-agent-office`, Mac 연결 `team/mac-link.json`은 허브 Mac API(start, 팀원의 `/mac/approve` 허용, token)로 짝지어 쓰고, LaunchAgent `<홈>/Library/LaunchAgents/com.pazmo.office.plist`는 main 코드의 `launchAgentPlist`로 쓴 뒤 가짜 launchctl(`scripts/qa-fake-launchctl`)에만 올린다. 가짜 launchctl은 받은 인자를 `$HOME/launchctl.log`에 적고, `bootstrap`과 `bootout` 사이에만 `print`가 0으로 답한다      Status: accepted
- Chosen: 옛 Office를 main 코드의 `up --team --no-open --data-dir <데이터>`로 `HOME=<시험 홈>`에서 켬. 시험 홈은 링크를 푼 경로(macOS `/tmp`는 `/private/tmp`, Office는 링크를 거친 경로를 거절)이고 이 사용자의 진짜 홈이면 거절. `/bin/launchctl`과 옛 코드의 `mac connect`·`mac disconnect`는 부르지 않음
- Instead of: 받은 인자를 적고 늘 0으로 끝나는 가짜 launchctl(QA Story 공통 준비의 글: 설치 한 줄이 `bootout` 뒤 `print`를 세 번 보고 아직 붙들고 있다며 멈춰 Q5가 통과할 수 없음); 옛 코드의 `mac connect`(같은 라벨로 진짜 `/bin/launchctl`을 부름); 데이터 폴더를 따로 두기(설치 한 줄은 LaunchAgent가 없을 때 이 기본 자리에서 옛 Office를 찾음)
- Because: E4·Q5·Q6, docs/qa.md("A Mac installed the current way"), D14(설치 한 줄이 옛 Office를 LaunchAgent·launchd·`status --team`으로 찾음), D21(`PAZMO_QA_LAUNCHCTL`)
- You would notice it is wrong if: fixture나 Q5·Q6 뒤 이 Mac의 진짜 `com.pazmo.office`·`~/Library/LaunchAgents`·진짜 Office가 바뀌거나, Q5에서 설치 한 줄이 `launchd가 아직 붙들고 있습니다`로 멈추거나, 옮긴 뒤 `/mac`에 같은 사람의 Mac이 둘 보임
- To reverse: cheap
- Kept true by: tests/qa-fixtures.test.mjs

D24. 컨테이너를 바꾸거나 지우려고 Office를 멈출 때(교체기, 설치 한 줄, Mac 쪽 `~/.pazmo/bin/pazmo-office mac disconnect|uninstall`)는 `stop --team --hold`로 멈춘다. 그러면 볼륨의 `team/container-hold.json`이 남아 있는 동안 컨테이너의 주 프로세스(`container run`)는 팀 Office를 다시 켜지 않고, 다른 팀 시작(`up --team`, `mac restart`)도 시작 잠금 안에서 `OFFICE_HELD`로 거절된다. 멈추기가 거절되면(`TASK_ACTIVE`) 그 표시는 바로 지워진다. 표시는 그 컨테이너와 함께 끝난다: 새 주 프로세스(새 컨테이너, 되돌리기로 다시 켠 옛 컨테이너)가 지우고, 부른 쪽이 `docker stop`에 실패해 남긴 것은 5분 뒤 효력이 없어져 Office가 다시 켜진다      Status: accepted
- Chosen: `stop --team`에 `--hold`를 더함(멈추기 전에 쓰고, 멈춘 뒤 다시 써서 5분이 그때부터 셈)
- Instead of: 컨테이너의 SIGTERM이 `TASK_ACTIVE`를 확인하는 멈추기를 하게 하기(`docker stop`은 거절을 받을 수 없어 30초 뒤 SIGKILL로 Task를 끊음); 표시를 시간 제한 없이 두기(`docker stop`이 실패하면 그 컨테이너의 Office가 다시 켜지지 않음); 컨테이너 안의 모든 `stop --team`이 붙들게 하기(`mac restart`의 멈춤 뒤 다시 켜기가 거절됨)
- Because: E3("일하는 중인 Office는 그 일이 끝난 뒤 바뀌고"): `stop --team`과 `docker stop` 사이에 주 프로세스가 5초마다 보고 Office를 다시 켜면, 그 Office가 가져간 Task나 기획 단계를 `docker stop`이 끊고 두 번째 교체기를 띄울 수 있음. D10·D15·D18의 멈추는 순서는 그대로
- You would notice it is wrong if: 교체·설치 한 줄·해제 뒤 Office 기록에 바뀌기 직전 `Office … 켜짐`이 한 번 더 보이거나 하던 Task가 끊김, 또는 `docker stop`이 실패한 뒤 몇 분이 지나도 `/mac`이 꺼짐을 보임
- To reverse: cheap
- Kept true by: tests/office-container.test.mjs(hold 시험들), tests/office-update.test.mjs, tests/hub-installer.test.mjs

D25. `GitHub 로그인`은 이 Mac 팀원이 허브에서 담당하는 레포의 Git 호스트에만 로그인한다(D12의 "허브에 등록된 모든 레포의 호스트"를 바꿈). 허브는 Mac이 연결된 뒤에야 누구의 레포인지 알므로, 이미 연결된 Mac(설치 한 줄을 다시 실행, 옛 Office의 연결을 옮긴 Mac)은 `GitHub 로그인` 단계에서 `container gh-login --hub`가 Mac API의 담당 레포 목록으로 로그인하고, 아직 연결되지 않은 Mac은 그 단계에서 `담당 레포의 GitHub 로그인은 다음 단계(내 Mac 연결)에서 이 Mac을 허브에 연결한 뒤 합니다.`만 보이고 `내 Mac 연결`의 `mac connect`가 짝짓기 뒤 담당 레포를 받으면서 로그인 안 된 호스트에 같은 방식(브라우저 코드, QA는 토큰 파일)으로 로그인한다. `/install.sh`에는 레포·호스트 이름이 들어가지 않는다. 옛 Office의 Mac 연결은 `GitHub 로그인` 맨 앞에서 옮긴다      Status: accepted
- Chosen: 팀원 자기 레포의 호스트만, 단계 이름과 순서(E1)는 그대로. 처음 설치하는 Mac에서는 GitHub 브라우저 코드가 `내 Mac 연결` 단계 안(Mac 허용 뒤)에 나온다
- Instead of: 허브의 모든 호스트에 로그인하되 실패를 넘기기(다른 팀원 호스트의 브라우저 코드를 여전히 물음); 짝짓기를 `GitHub 로그인` 단계로 당기기(E1·E4의 `내 Mac 연결` 문구가 다른 단계에 나옴); 팀원에게 호스트를 묻기
- Because: E1, H2. QA(2026-12-02): 다른 팀원의 레포가 닿지 않는 호스트에 있어 팀원의 설치가 `GH_LOGIN_FAILED`로 멈춤
- You would notice it is wrong if: 설치 한 줄이 내 담당이 아닌 호스트의 코드를 묻거나, 처음 설치한 Mac의 `담당 레포 연결됨`이 GitHub 로그인이 없어 통과하지 않거나, 받은 `/install.sh`에 호스트 이름이 보임
- To reverse: cheap
- Kept true by: tests/container-setup.test.mjs(D25 시험), tests/hub-installer.test.mjs(단계 순서, D21·E4 시험들)

D26. 팀 기획의 AI 차례 하나(PM·Lead) 시간 한도를 240초에서 600초로 늘린다. Task의 역할 차례는 지금처럼 240초다      Status: accepted
- Chosen: `PLAN_TURN_MS` 600초(team 기획 `planTurn`에만). 허브의 기획 lease는 단계의 heartbeat로 이어지므로 한도와 상관없다
- Instead of: 240초 그대로(작은 레포에서도 Lead의 Task 나누기가 한도에 걸림); 모든 역할 차례를 늘리기(Task 쪽은 QA가 본 실패가 없음); 컨테이너 VM의 CPU·메모리 늘리기(원인이 아님)
- Because: Must not get worse, Q15. 2026-12-02 측정(같은 시험 계정·모델 claude-sonnet-5, 파일 28개 레포, 실제 Lead 꾸러미와 Office 도구): Office 이미지 안 212초, Mac의 claude 233초. 도구 호출(12개 파일 읽기 0.4초 간격)과 한 번 답(12초 대 9초)은 둘이 비슷해, 컨테이너가 느린 것이 아니라 240초가 Lead 차례에 짧았다
- You would notice it is wrong if: Lead의 Task 나누기가 여전히 `timed out`으로 멈추거나, 멈춘 claude 차례가 10분 동안 기획 단계를 붙잡음
- To reverse: cheap
- Kept true by: tests/runner-jobs.test.mjs(PLAN_TURN_MS 시험)

D27. `/mac`의 내 Mac 표, 머리말의 내 Mac, `/team`의 Mac 칸은 실행기가 준비되지 않아 쉬는 Mac(heartbeat detail `<runner>: login|not_ready|image|ca|network`)을 `쉬는 중(실행기 준비 안 됨)`으로 보인다. 사용 한도·결제(`limit`·`billing`)와 그 밖의 이유는 지금처럼 `쉬는 중(한도)`다      Status: accepted
- Chosen: 상태 이름만 바꾸고 detail은 지금처럼 뒤에 붙임(`쉬는 중(실행기 준비 안 됨) — claude: ca`). 허브의 Mac 배지에 detail을 함께 둠
- Instead of: 새 상태(`not_ready`)를 heartbeat에 더하기(옛 Office와 허브 프로토콜이 바뀜); `한도`를 그대로 두기
- Because: E5(무엇이 안 됐는지), Quality bars(states). QA(2026-12-02): `claude: ca`·`image`인 Mac이 `쉬는 중(한도)`로 보임. Task 화면의 쉬는 중 문구(F1)는 건드리지 않음
- You would notice it is wrong if: 한도에 걸린 Mac이 `실행기 준비 안 됨`으로 보이거나, 인증서·이미지·토큰 문제인 Mac이 `한도`로 보임
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs(D27 시험), tests/hub-store-mac.test.mjs

D28. 컨테이너 Office의 기록 줄은 컨테이너 출력(`docker logs`)에도 나온다: 주 프로세스(`container run`)가 볼륨의 `team/office.log`를 따라 읽어 내보낸다(켜질 때 파일 끝부터, 줄어든 파일은 처음부터). 팀 Office는 켜질 때 `team: Office <짧은 커밋> 켜짐`을 남긴다. 교체 컨테이너는 `team: Office를 <A>에서 <B>로 바꿉니다`와 `team: Office를 <B>로 바꿨습니다`를 office.log에 더하고, 바꾸기 시작한 자리를 볼륨의 `team/office-log-from`에 적어 새 컨테이너의 출력이 그 자리부터 시작한다(한 번 쓰고 지움)      Status: accepted
- Chosen: 파일을 따라 읽기(1초마다, 한 번에 1MB까지). 팀 Office를 누가 켰든(주 프로세스, `mac restart`) 같은 기록이 나옴
- Instead of: 서비스 출력을 주 프로세스가 직접 받아 나누기(`mac restart`가 켠 Office의 줄은 빠짐); 새 컨테이너가 파일 끝부터만 읽기(바꾼 뒤 `docker logs`에 바꾼 줄이 없음, 옛 컨테이너는 지워짐)
- Because: E3(Q3: `docker logs`에 B의 Office가 켜졌다는 줄), Success after launch(Events to record: `Office <커밋> 켜짐`, 이미지 교체)
- You would notice it is wrong if: 바꾼 뒤 `docker logs <컨테이너>`에 `Office를 A에서 B로 바꿉니다`나 `Office B 켜짐`이 없거나, 같은 줄이 두 번 나옴
- To reverse: cheap
- Kept true by: tests/office-container.test.mjs(E3 기록 시험), tests/team-office.test.mjs(office-in-container E3)

D29. Office의 커밋 작성자(git `user.name`·`user.email`)는 이 Mac의 git 것을 쓴다. 설치 한 줄의 `내 Mac 연결`이 `mac connect` 뒤에 Mac의 `git config --get user.name`·`user.email`(repo 밖 `/`에서, Mac Office의 git이 읽던 그대로)을 읽어 Office 컨테이너의 `git config --global`(데이터 볼륨의 `/home/node/.gitconfig`)에 값마다 인자 하나로 넣고 `Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다`만 보인다. 실행마다 다시 넣는다(옮기기 E4도 같은 단계). Mac의 git에 둘 중 없는 값이 있거나 쓸 git이 없으면(명령줄 개발자 도구 없는 `/usr/bin/git`은 부르지 않음) 컨테이너 안 `pazmo-office container git-identity`가 그 값만 채운다: 볼륨에 이미 있으면 그대로, 없으면 gh 로그인 파일의 첫 호스트부터 `gh api user`로 읽은 계정의 이름(없으면 login)과 `<id>+<login>@users.noreply.<호스트>`를 넣고 그 사실을 한 줄로 말한다. 그것도 못 하면 고치는 법을 말하고 설치는 계속한다. 작성자가 없어 커밋·병합·되돌리기가 실패하면 Task의 이유는 git 원문 대신 `GIT_FAILED: 커밋 작성자(git user.name·user.email)가 없어 커밋하지 못했습니다. Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요.`다      Status: accepted
- Chosen: Mac의 값을 설치 때 복사, 빠진 값만 gh 계정(noreply)으로 채움, 이름·이메일은 터미널에 찍지 않음(gh 대체 때 호스트만). 볼륨의 작성자는 `mac disconnect`·`uninstall`이 지우지 않음(F4)
- Instead of: Office가 커밋할 때마다 gh 계정에서 읽기(Mac에서 쓰던 이메일과 달라짐); Mac에 작성자가 없으면 설치를 멈추기(담당 레포가 아직 없는 팀원도 설치가 막힘); gh 계정의 공개 이메일 쓰기(대부분 비어 있고, 있으면 공개 범위가 사람마다 다름); 값을 `sh -c` 문자열로 넘기기(따옴표·`$()`가 해석됨)
- Because: Unchanged(Task가 검증된 변경을 커밋·푸시해 넘김). QA(2026-12-02): 컨테이너 Office의 Task #17이 넘기기에서 `GIT_FAILED: Author identity unknown`으로 세 번 실패하고 멈춤. 컨테이너의 `~/.gitconfig`에는 gh의 credential helper뿐이었고, 이전에는 Mac Office가 Mac의 git 작성자로 커밋했다
- You would notice it is wrong if: 설치 뒤 Task의 커밋 작성자가 그 Mac의 `git config user.name`·`user.email`과 다르거나, 설치 출력에 이메일이 보이거나, Mac에 작성자가 없는 팀원의 커밋 이메일이 GitHub Enterprise 계정에 이어지지 않음(GHE의 noreply 형식이 서버 설정에 따라 다를 수 있음), 작성자가 없는 Task의 실패 이유가 영어 `Author identity unknown`으로 보임
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs(D29 시험 셋, E4 옮기기 시험), tests/container-setup.test.mjs(D29 시험 넷), tests/team-branch.test.mjs(D29 commitAll 시험)

D30. Task 화면과 내 할 일(`/me`)의 "쉬는 중" 문구는 실행기가 준비되지 않은 Mac(heartbeat detail `<runner>: login|not_ready|image|ca|network`)을 `Mac의 실행기가 준비되지 않아 쉬는 중입니다.` 뒤에 `/mac`의 `실행기 준비됨` 칸과 같은 이유 문장(`claude 토큰이 없거나 만료됐습니다.`, `Office 이미지가 없습니다.`, `회사 인증서가 없어 Claude에 연결하지 못합니다.`, `<runner> 실행기가 준비되지 않았습니다.` 등)으로 말하고, 설치 한 줄이 고치는 것이면 `내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`(그 Mac의 팀원에게는 `내 Mac 화면`이 `/mac` 링크), 다른 사람(PL)에게는 `맡은 사람이 내 Mac 화면에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하면 됩니다.`(링크 없음)를 붙인다. `network`는 설치 명령 대신 `Mac의 네트워크가 연결되면 <언제> 다시 시도합니다.`다. limit·billing과 읽을 수 없는 이유는 지금 문구 그대로다      Status: accepted
- Chosen: 이유 문장은 `/mac` 칸의 것을 그대로 씀(`src/hub/setup.ts` `runnerProblem`을 두 화면이 함께 씀), 설치 한 줄 자체는 Task 화면에 두지 않고 `/mac`을 가리킴
- Instead of: Task 화면에도 설치 한 줄과 [복사]를 둠(허브 주소가 든 명령이 Task마다 반복되고, 그 Mac의 팀원이 아닌 PL에게는 쓸모없음); PL이 보는 화면에도 `/mac` 링크(PL의 `/mac`은 PL 자신의 Mac이라 맡은 사람의 Mac을 고칠 수 없음); `network`에도 설치 명령(D8: 다시 설치해도 네트워크는 고쳐지지 않음)
- Because: H6(F1의 (a): `/mac`과 설치 한 줄을 가리키고 image·ca·network를 한국어로), E5(무엇이 안 됐는지와 고치는 명령), D8의 문구
- You would notice it is wrong if: Task 화면에 `쉬는 중입니다(claude: ca)` 같은 날것이 보이거나, 컨테이너 Office의 팀원에게 `Mac 터미널에서 claude를 실행해 로그인`이라고 하거나, `/mac` 칸과 Task 화면의 이유가 서로 다르거나, PL 화면의 링크가 PL 자신의 Mac으로 감
- To reverse: cheap
- Kept true by: tests/hub-story-pages.test.mjs(inTime·waitText 시험, office-in-container H6 시험), tests/hub-store-mac.test.mjs(macWait 시험)

D31. `/mac`의 내 Mac 표는 `/team`과 같은 `table.stack`이다: 860px 이하에서 머리줄을 감추고 줄마다 `이름`·`상태`·`마지막 확인`을 칸 이름과 함께 쌓고, `해제` 버튼 칸은 이름 없이 그 아래에 둔다(버튼 글자 `해제` 그대로). 쌓인 칸은 끊을 곳 없는 긴 글자(긴 Mac 이름 등)를 아무 데서나 줄바꿈한다(`overflow-wrap:anywhere`); 이것은 같은 `table.stack`을 쓰는 `/team`과 내 로그인(`/account`) 표의 좁은 화면에도 적용된다. 넓은 화면은 지금 그대로다      Status: accepted
- Chosen: `/team`·내 로그인 표와 같은 쌓기 규칙과 칸 이름, 쌓인 칸의 긴 낱말 줄바꿈
- Instead of: `/mac` 전용 카드 목록(같은 일을 하는 두 번째 규칙); 가로 스크롤을 두고 `해제` 칸을 앞으로 옮김(H7은 가로 스크롤 없음); `해제` 칸에도 칸 이름(버튼 글자가 이미 무엇을 하는지 말함)
- Because: H7(F3의 (a): 320px에서 줄마다 쌓아 가로 스크롤과 잘림이 없게), Quality bar narrow(320px, 글자 200%)
- You would notice it is wrong if: 320px(또는 160px, 글자 200%에 해당)에서 `/mac` 표가 가로로 스크롤되거나 `해제` 버튼이 잘리거나, 넓은 화면의 `/mac` 표가 바뀌었거나, `/team`·`/account` 표가 좁은 화면에서 짧은 낱말 중간에서 끊김
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs(/mac lists my Macs 시험의 H7 단언)

D32. `mac disconnect`와 `uninstall`(Mac 쪽 `~/.pazmo/bin/pazmo-office`가 일회용 컨테이너에서 부르는 `container disconnect|uninstall`, 컨테이너 안 `mac disconnect`)은 claude 토큰·gh 로그인과 함께 데이터 볼륨 git의 커밋 작성자(D29)도 지운다: `/home/node/.gitconfig`에서 git 자신의 `git config --global --unset-all user.name`·`user.email`로 지워 gh의 credential helper 등 나머지 설정은 남기고, 이미 없으면(git의 5) 그냥 넘어간다. 지운 뒤 말하는 줄은 `Office 데이터에서 claude와 GitHub 로그인, 커밋 작성자를 지웠습니다`, 허브에 닿지 않을 때의 안내는 `Office의 연결 파일과 로그인, 커밋 작성자는 지웠습니다.`다. git이 지우지 못하면(설정 파일이 깨짐 등) 토큰과 gh 로그인을 지운 뒤 `GIT_FAILED`로 멈추고, Mac 쪽 명령은 컨테이너를 지우지 않고 다시 실행하라고 한다      Status: accepted
- Chosen: 작성자 두 값만 git으로 지움(값이 여럿이면 모두), 없으면 성공, 문구는 늘 같은 한 줄. D29 Chosen의 "볼륨의 작성자는 `mac disconnect`·`uninstall`이 지우지 않음(F4)"을 바꿈
- Instead of: 그대로 남김(F4의 (a)); `.gitconfig` 파일째 지움(gh의 credential helper가 함께 없어짐); 지우지 못해도 성공으로 넘어감(지웠다고 말한 이름·이메일이 볼륨에 남음); 실제로 있던 것만 문구에 넣기(지금 문구도 로그인이 있었는지와 상관없이 말함)
- Because: H8(F4의 (b)), 계획 Personal data(커밋 작성자도 `mac disconnect`가 지움), D18
- You would notice it is wrong if: 해제나 되돌리기 뒤 볼륨의 `/home/node/.gitconfig`에 `user.name`·`user.email`이 남거나, gh의 credential helper가 없어지거나, 작성자가 없던 볼륨에서 명령이 실패함
- To reverse: cheap (설치 한 줄을 다시 실행하면 작성자를 다시 넣음)
- Kept true by: tests/container-setup.test.mjs(H8 forgetContainerLogins 시험, container disconnect|uninstall 시험), tests/team-mac-cli.test.mjs(container disconnect 시험의 문구)

D33. 결과 승인 뒤 머지 동안의 Story 보드 카드(E10)는 새로 저장하는 상태 없이, 허브가 이미 가진 승인 기록(`hub_story_finish.approval`, Story 화면의 `결과가 승인됐습니다…`와 PL Office의 머지 목록이 읽는 것)으로 정한다: 상태가 `awaiting_g4`이고 승인이 있으면 카드의 글자는 `머지 중`, 색은 진행(run)이다. 카드는 머지가 끝날 때까지 `승인 대기` 칸(단계)에 그대로 있고 그 칸의 개수에도 든다. 그 Story는 PL의 확인할 것에 `승인 대기` 줄로 나오지 않고, 프로젝트 칩의 `승인 대기 있음` 점도 만들지 않는다. 사람이 머지할 PR이 남았을 때(handed)와 머지가 계속 실패할 때(problem)도 `머지 중`이다. 승인이 끝나면(Task 추가, 다시 검사 실패, 취소) 원래 글자로 돌아가고, 머지가 끝나면 지금처럼 `완료`다      Status: accepted
- Chosen: 승인 기록에서 끌어낸 `머지 중`(run), 칸은 `승인 대기` 그대로, 확인할 것·칩에서 뺌, handed·problem도 `머지 중`
- Instead of: Story 상태에 `merging`을 새로 저장(같은 사실을 두 곳에 둠, 마이그레이션); 카드를 `완료` 칸이나 새 칸으로 옮김(다섯 단계 D43이 바뀜); handed일 때 `사람 머지 대기`를 따로 보임(계획에 없는 글자, 그 사람을 보드가 모름)
- Because: H11(E10), D48·D49(승인 기록과 머지 보고)
- You would notice it is wrong if: 승인한 Story 카드가 여전히 `승인 대기`이거나 PL의 확인할 것에 남거나, 승인을 기다리는 Story가 `머지 중`으로 보이거나, 머지가 끝난 Story가 `완료` 칸으로 가지 않음
- To reverse: cheap
- Kept true by: tests/hub-board-page.test.mjs(E10 시험 두 개)

D34. 컨테이너 안 `mac disconnect`(Mac 쪽 `~/.pazmo/bin/pazmo-office mac disconnect`가 부르는 `container disconnect`)는 Office를 멈춘 바로 뒤, 허브 해제와 연결 파일 삭제보다 먼저 claude 토큰·gh 로그인·커밋 작성자를 지운다(D32의 순서를 바꿈). 그래서 git이 작성자를 지우지 못하면(`GIT_FAILED`) 허브의 이 Mac과 연결 파일은 그대로 남고, Mac 쪽 명령이 말하는 대로 다시 실행하면 같은 길로 허브에서 해제한다      Status: accepted
- Chosen: 로그인·작성자를 먼저 지우고, 그 뒤 허브 해제와 연결 파일 삭제. D32의 문구와 git 실패 때의 동작(토큰·gh 로그인을 지운 뒤 멈춤, Mac 쪽은 컨테이너를 지우지 않고 다시 실행하라고 함)은 그대로
- Instead of: 허브 해제 뒤에 지움(지금까지: git이 실패하면 허브는 이미 해제됐는데 연결 파일이 없어진 채라, 다시 실행하면 "연결되지 않음" 길로 가 `hubRevoked:false`를 내고 Mac 쪽 명령이 허브 /mac에서 직접 해제하라고 틀리게 말함); 실패를 무시하고 해제를 마침(D32: 지웠다고 말한 이름·이메일이 남음)
- Because: D32, H8, D18(Mac 쪽 명령은 실패하면 다시 실행하라고 함)
- You would notice it is wrong if: git이 작성자를 지우지 못한 뒤 다시 실행한 `mac disconnect`가 `허브에서는 이 Mac을 해제하지 못했으니 … /mac 화면에서 해제하세요`라고 하는데 허브 /mac에는 그 Mac이 이미 없음, 또는 첫 실행이 실패한 뒤 허브 /mac에서 그 Mac이 사라짐
- To reverse: cheap
- Kept true by: tests/team-mac-cli.test.mjs(mac disconnect in the Office image 시험 둘)

D35. 컨테이너 안 `mac connect`는 팀 Office가 이미 켜져 있을 때도(`mac disconnect`가 gh 로그인을 지운 뒤 설치 한 줄을 다시 실행, 옮긴 clone이 남은 Mac) 이 Mac 팀원의 담당 레포 Git 호스트 중 gh 로그인이 없는 곳에 D25와 같은 방식(브라우저 코드, QA는 토큰 파일)으로 로그인한다. registry·폴더·연결은 바꾸지 않고 Office를 새로 켜지 않는다. 로그인하지 못한 호스트는 `GitHub(<호스트>) 로그인이 되어 있지 않아 팀 Office가 이 호스트의 담당 repo 일을 가져가지 않습니다 — 다시 하려면 Mac 터미널에서 실행하세요: <설치 한 줄>`로 말한다. 컨테이너 Office의 gh 이유(Office 기록의 `not claiming yet`, 담당 repo 맞추기의 문제 줄)는 `gh auth login` 대신 `허브의 내 Mac 화면(/mac)에서 설치 명령을 복사해 Mac 터미널에서 다시 실행하세요.`로 끝난다      Status: accepted
- Chosen: 켜진 Office 길에서 Mac API의 담당 레포 목록으로 호스트를 구해, gh가 로그인되지 않은 호스트에만 `container gh-login`과 같은 로그인을 함. 컨테이너의 gh 문구는 D8·D30처럼 설치 한 줄을 가리킴
- Instead of: 설치 한 줄이 `mac connect` 전에 컨테이너 Office를 멈추고 전체 맞추기를 하게 하기(일하는 Office를 멈추는 길이 늘고, 켜진 Office와 겹침); `GitHub 로그인` 단계를 `mac connect` 뒤로 한 번 더 부르기(설치 스크립트 단계가 바뀜); 문구는 그대로 두기(컨테이너에는 Mac 터미널에서 닿는 gh가 없음)
- Because: E1·E9(QA 2026-12-03: `mac disconnect` 뒤 설치 한 줄을 다시 실행한 Mac의 Office가 gh 로그인이 없어 `not claiming yet`으로 Task를 가져가지 않음), D18, D25
- You would notice it is wrong if: `mac disconnect` 뒤 설치 한 줄을 다시 실행한 Mac의 Office 기록에 `not claiming yet: gh가 … 로그인되어 있지 않습니다`가 남거나, 이미 로그인된 호스트의 코드를 다시 묻거나, 컨테이너 Office 기록이 `gh auth login`을 실행하라고 함
- To reverse: cheap
- Kept true by: tests/team-mac-cli.test.mjs(mac connect in the Office image while the team Office runs 시험 둘, gh login problem as the install line 시험), tests/team-gh.test.mjs(in the Office image the hints 시험)

## Flags
- F1. Task 화면의 "쉬는 중" 문구(`src/hub/story-pages.ts` `waitText`, `src/hub/store.ts` `WAIT_DETAIL`)는 계획이 그대로 두는 화면인데, 이번 변경으로 틀리거나 날것이 된다. `claude: login`·`not_ready`는 여전히 "Mac 터미널에서 claude를 실행해 로그인…"이라고 하고, 새 `image`·`ca`·`network`는 "쉬는 중입니다(claude: ca)"처럼 나온다.
  - Options: (a) 그 문구가 `/mac`과 설치 한 줄을 가리키게 고치고 새 종류를 `WAIT_DETAIL`에 더함 / (b) 그대로 둠
  - Blocks: 없음. 최종 리뷰에서 정합니다.
  - Answer (JongKun Kim, 2026-12-02 최종 리뷰): (a). 계획 H6, T12.
- F2. PL이 Mac에서 하는 `team upload`·`team finish`(skills `pazmo-hub-upload`·`pazmo-hub-finish`)는 Mac의 Office CLI(node)를 부르는데, 새 설치 한 줄은 Mac에 Office와 node를 두지 않는다(E1). 그래서 컨테이너 방식으로 설치한 PL의 Mac에서는 그 두 명령과 안내가 없다. 계획은 이것을 말하지 않는다. T4는 컨테이너 안 `mac connect`에서 그 안내를 두지 않는다(컨테이너의 claude용이 아님).
  - Options: (a) PL용으로 `docker exec`로 컨테이너의 `pazmo-office team upload|finish`를 부르는 Mac 쪽 명령과 안내를 더함(Story 파일은 컨테이너의 clone에 있어야 함) / (b) 이번 범위 밖으로 두고 다음 Story / (c) PL Mac에만 Mac 쪽 Office CLI를 남김(E1과 어긋남)
  - Blocks: E1~E9는 아님. 컨테이너 방식으로 설치한 PL의 허브 올리기·결과 승인.
  - Answer (JongKun Kim, 2026-12-01): (a). 계획 H5와 Unchanged에 반영, T9로 만든다.
- F3. `/mac`의 내 Mac 표(이름·상태·마지막 확인·해제)는 320px 폭에서 가로로 스크롤되고 `해제` 칸이 잘린다. 이 브랜치 전(66a1cdc)에도 같다: 같은 Mac 두 대(이름 `Team-MacBook-Pro`)로 그린 표가 66a1cdc에서 scrollWidth 338, 지금 338(보이는 폭 256). 계획의 narrow 기준(설치 확인 칸과 Mac 줄에 가로 스크롤 없음)에 걸린다.
  - Options: (a) `/team`처럼 좁은 화면에서 표를 줄마다 쌓기(`table.stack`과 칸 이름) / (b) 그대로 두고 narrow 기준에서 `/mac` 표를 뺌
  - Blocks: Quality bar narrow(Q18)의 `/mac` 표. E1~E9는 아님.
  - Answer (JongKun Kim, 2026-12-02 최종 리뷰): (a). 계획 H7, T13.
- F4. Office 데이터 볼륨에 둔 커밋 작성자(이 Mac 팀원의 git 이름·이메일, 또는 gh 계정 이름과 noreply 주소, D29)는 계획의 Personal data 줄(claude·GitHub 토큰, `mac disconnect`가 지움)에 없다. 지금은 `mac disconnect`·`uninstall`이 지우지 않고 남긴다(같은 이름·이메일이 남는 repo 사본처럼).
  - Options: (a) 그대로 남김 / (b) `mac disconnect`·`uninstall`이 볼륨의 `user.name`·`user.email`도 지움
  - Blocks: 없음. Personal data 줄을 정할 때 함께 정합니다.
  - Answer (JongKun Kim, 2026-12-02 최종 리뷰): (b). 계획 H8과 Personal data, T14.
- F5. Task 화면의 멈춘 이유(`src/hub/story-pages.ts` `FAILURES`, `plainFailure`)는 계획이 그대로 두는 화면인데, 이번 변경으로 틀린다. 컨테이너 Office가 6시간 넘게 claude 로그인·실행기 문제로 Task를 멈추면(`RUNNER_LOGIN`·`RUNNER_NOT_READY`, `src/team/executor.ts` `ACCOUNT_CODES`) 여전히 "Mac 터미널에서 claude를 실행해 로그인한 뒤 다시 시도하세요"·"Mac에서 claude 설치와 로그인을 확인한 뒤"라고 한다. H6은 "쉬는 중" 문구만 말한다.
  - Options: (a) 그 두 문구도 D30처럼 `내 Mac 화면`의 설치 명령을 다시 실행한 뒤 다시 시도하라고 고침 / (b) 그대로 둠
  - Blocks: 없음. E1~E10은 아님.
- F6. 결과 승인 뒤 머지 동안 Story 보드 카드는 `머지 중`이지만(E10, D33), 계획이 그대로 두는 Story 화면 머리의 상태 글자와 `/tasks`(모든 Task) 보드의 Story 줄 머리 글자는 여전히 `승인 대기`다(Story 화면 본문은 `결과가 승인됐습니다. PL의 Mac이 레포마다 머지하고 있습니다.`라고 함). 같은 Story가 화면마다 다른 글자로 보인다.
  - Options: (a) 두 곳도 승인 뒤에는 `머지 중`(run)으로 보임(Story 화면의 단계 줄은 `승인 대기`에 그대로) / (b) 그대로 둠(E10은 Story 보드 카드만 말함)
  - Blocks: 없음. E10의 Story 보드 카드는 만들었습니다.
