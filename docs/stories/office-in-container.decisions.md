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

D1. 회사 인증서는 이미지에 넣지 않는다. 설치 한 줄이 그 Mac의 시스템 키체인(`/Library/Keychains/System.keychain`, 관리자·MDM이 넣은 인증서)에서 읽어 Office 데이터에 두고, 실행할 때 VM의 docker(`/etc/docker/certs.d/<registry>/ca.crt`)와 컨테이너(`NODE_EXTRA_CA_CERTS`, git·gh)에 넘긴다      Status: proposed
- Chosen: 이미지에는 공개 루트 인증서만 두고, 회사 인증서는 Mac마다 설치 때 읽어 넘긴다. 넣을 인증서가 없으면 아무것도 넘기지 않는다.
- Instead of: 회사 인증서를 이미지에 넣기(다른 회사에서 쓸 수 없고 회사 정보가 공개 이미지에 실림); 팀원이 인증서 파일을 직접 고르기(E1의 한 줄 설치가 깨짐)
- Because: E1(회사 네트워크에서도 같음), Why(2026-11-30 시험: 회사 프록시가 api.anthropic.com과 ghcr.io의 TLS를 검사함). 사용자 질문(2026-11-30): 상용으로 낼 때 회사 인증서가 이미지에 없어야 함.
- You would notice it is wrong if: 회사 네트워크의 Mac에서 `Office 준비`나 `Claude 로그인`이 인증서 오류로 멈추거나, 공개 이미지 안에 회사 인증서가 보임
- To reverse: cheap
- Kept true by: 이미지 내용 검사(T1), 설치 시험(T4)

D2. Office 이미지는 main에 머지될 때 GitHub Actions가 arm64로 만들어 `ghcr.io/syjkim0125/pazmo-office:<커밋>`에 올리고, Mac은 허브가 알린 커밋의 이미지를 digest를 확인해 받는다      Status: proposed
- Chosen: ghcr.io 공개 패키지(사용자 결정 2026-11-30), 태그는 커밋 40자.
- Instead of: Mac에서 빌드; 회사 내부 레지스트리
- Because: E1, E3, H4. 상용으로 갈 때도 같은 비트를 나눠 줄 수 있음.
- You would notice it is wrong if: 허브를 배포했는데 그 커밋의 이미지가 ghcr.io에 없어 Mac 줄이 업데이트 실패를 보임
- To reverse: cheap
- Kept true by: 워크플로 시험(T1)

D3. 이미지는 자기가 만들어진 커밋을 `/opt/pazmo-office/version.json`(`{"commit":"<40자>"}`)과 `org.opencontainers.image.revision` 라벨에 적는다. 컨테이너 Office가 알리는 버전(`Office <짧은 커밋>`)은 이 파일에서 온다. 커밋 없이 만든 로컬 이미지는 `{"commit":null}`이라 버전을 알리지 않는다      Status: proposed
- Chosen: 빌드 인자 `OFFICE_COMMIT`(워크플로가 main 커밋을 넘김)을 이미지 안 파일과 라벨에 적음. 40자 소문자 16진수가 아니면 빌드가 멈춤.
- Instead of: 지금처럼 Office 폴더의 `git rev-parse HEAD`(이미지에는 `.git`이 없음); 이미지 태그만 믿기(컨테이너 안에서는 자기 태그를 모름)
- Because: E3(Mac 줄의 `Office <짧은 커밋> · 허브와 같음`), E7(멈춘 이유의 `Office <짧은 커밋>`). 허브 묶음의 `version.json`과 같은 모양.
- You would notice it is wrong if: 허브와 같은 커밋의 이미지로 켜진 Office의 Mac 줄이 다른 커밋이나 버전 없음을 보임
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs, scripts/check-office-image.mjs(워크플로가 올리기 전에 실행)

D4. 한 커밋의 이미지 태그는 한 번만 올린다. 워크플로는 그 태그가 ghcr.io에 이미 있으면 빌드도 올리기도 하지 않고, 있는지 확인하지 못하면 멈춘다. 잘못 만든 이미지는 바꿔 올리지 않고 새 커밋으로 고친다      Status: proposed
- Chosen: 태그 불변(커밋당 digest 하나)
- Instead of: 머지 때마다 같은 태그를 덮어쓰기(이미 받은 Mac의 digest와 어긋남)
- Because: D2(Mac이 커밋의 이미지를 digest로 확인함), Operability(되돌리기는 이전 허브 버전 = 이전 커밋의 이미지가 그대로 남아 있어야 함)
- You would notice it is wrong if: 같은 커밋인데 Mac마다 다른 digest의 이미지로 돌거나, 워크플로를 다시 돌렸을 때 이미 있는 태그가 바뀜
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs(워크플로 순서와 조건)

D5. Office 데이터 볼륨은 컨테이너의 홈 `/home/node`에 붙고, 팀원의 것은 모두 거기에만 있다: Office 데이터(`~/.local/share/pazmo-agent-office`, 담당 repo clone 포함), gh 로그인(`~/.config/gh`), git 설정, claude 토큰(`~/.pazmo-office/claude-oauth-token`, 600), 회사 인증서(`~/.pazmo-office/company-ca.pem`)와 Office가 만드는 인증서 묶음(`~/.pazmo-office/ca-bundle.pem`). VM의 docker 소켓은 컨테이너의 `/run/docker.sock`에 붙는다      Status: proposed
- Chosen: 볼륨 하나를 홈에 붙이고, 그 안의 고정 경로를 설치 한 줄(T4)·해제(T8)·실행기 판정(T3)이 같이 쓴다
- Instead of: 데이터·토큰·gh 로그인을 볼륨 여러 개로 나누기(설치·해제·이미지 교체가 붙일 것을 하나라도 빠뜨리면 로그인이 사라짐); 토큰을 docker 환경 변수(`docker run -e`)로 넘기기(`docker inspect`에 그대로 보임, E9)
- Because: H1(토큰은 Office 전용 VM의 데이터 볼륨에만, 600), H2(gh 로그인은 컨테이너 안), E3·T6(이미지를 바꿔 다시 켜도 로그인과 데이터가 남아야 함), E8(Mac의 `~/.claude`·`~/.docker`가 아닌 볼륨 안의 것만 씀)
- You would notice it is wrong if: 이미지를 바꿔 다시 켠 Office가 claude나 GitHub 로그인을 다시 요구하거나 담당 repo를 다시 받음, 또는 `docker inspect`에 토큰이 보임
- To reverse: costly (볼륨 배치를 바꾸면 설치된 Mac마다 옮겨야 함)
- Kept true by: tests/office-container.test.mjs

D6. claude 토큰은 Office가 claude를 띄울 때마다 볼륨의 파일에서 읽어 그 claude의 환경 변수 `CLAUDE_CODE_OAUTH_TOKEN`으로만 넘긴다. Office 자신의 환경, 인자, 기록에는 두지 않고, 로컬 자격 검사(fixture) 실행에는 넘기지 않는다. 파일이 600이 아니거나 링크이거나 한 줄 토큰이 아니면 없는 것으로 본다      Status: proposed
- Chosen: 실행마다 파일에서 읽어 claude 프로세스 환경에만
- Instead of: 컨테이너 환경 변수로 Office 전체에 두기(Office가 띄우는 git·gh·샌드박스 쪽으로 퍼질 수 있음); `claude setup-token`이 만든 토큰을 `~/.claude` 자격 파일로 옮기기(claude 버전마다 형식이 다름)
- Because: E9, H1. 2026-11-30 시험: 이미지의 claude 2.1.280이 이 환경 변수만으로 `auth status` loggedIn과 Office 방식 실행(샌드박스의 read_file 포함)을 끝냄
- You would notice it is wrong if: 토큰을 넣은 뒤에도 `실행기 준비됨`이 claude 로그인 필요를 보이거나, Office 기록·프로세스 인자에 토큰이 보임
- To reverse: cheap
- Kept true by: tests/office-container.test.mjs

D7. 샌드박스의 명령 서버(검증된 Linux codex exec-server 0.154.0)는 Office 이미지 빌드 때 npm 공식 묶음을 무결성(sha512)과 바이너리 sha256으로 확인해 이미지에 넣는다. Office가 처음 켜질 때 받지 않는다      Status: proposed
- Chosen: 이미지 안 `/usr/local/lib/pazmo-office/codex-exec-server`
- Instead of: 첫 실행 때 데이터 볼륨으로 받기(지금 Mac 방식, 회사 프록시 뒤에서 첫 기획 전에 npm 접속이 필요하고 Mac마다 다를 수 있음)
- Because: E8(버전 고정 이미지 안에서만), E2(첫 기획 전에 받을 것이 없음). codex 실행기는 넣지 않는다(O1): 이것은 모델을 부르지 않는 샌드박스 쪽 프로그램이다
- You would notice it is wrong if: 이미지로 켠 Office의 첫 기획이 실행기 검증(UNVERIFIED_EXEC_SERVER)이나 내려받기 실패로 멈춤
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs

D8. 컨테이너 Office는 실행기가 준비되지 않은 이유를 heartbeat detail `claude: <kind>`(image·login·ca·network·not_ready, 그리고 지금처럼 limit·billing)로 보내고, `/mac`의 `실행기 준비됨` 칸은 그 이유를 한국어로 말하며 limit·billing·network가 아니면 설치 한 줄을 고치는 명령으로 보인다. `image`는 이 컨테이너가 시작된 이미지 참조(`docker inspect`의 `.Config.Image`)가 Office VM의 docker에 더는 없을 때다. Mac의 회사 플러그인 허용 명령(`runner plugins --review`)은 칸에서 없어진다      Status: proposed
- Chosen: 문구 `claude 토큰이 없거나 만료됐습니다.`, `회사 인증서가 없어 Claude에 연결하지 못합니다.`, `Office 이미지가 없습니다.`, `claude 실행기가 준비되지 않았습니다.` 뒤에 `Mac 터미널에서 아래 설치 명령을 다시 실행하세요.`와 설치 한 줄. 옛 방식 Office가 보내는 이유(`codex: …`, 플러그인 거절 등)도 같은 설치 한 줄을 보인다(다시 실행하면 옮겨짐, E4)
- Instead of: 이유마다 다른 명령(`docker --context … exec … claude setup-token` 같은 것: 팀원이 컨테이너 이름·docker 컨텍스트를 알아야 하고 T4·T8과 따로 맞춰야 함); 이미지 없음을 허브가 알리는 커밋의 이미지로 판정(T6 전에는 허브 커밋이 없음)
- Because: E5(무엇이 안 됐는지와 고치는 명령, 그 명령을 실행하면 몇 분 안에 통과), E1(설치 한 줄이 Office 준비·Claude 로그인·회사 인증서 넘기기를 함), E4. 그래서 설치 한 줄(T4)은 다시 실행될 때 이미지가 없으면 다시 받고, 토큰이 없거나 API가 거절하면 Claude 로그인을 다시 하고, 회사 인증서를 다시 읽어 넘겨야 한다
- You would notice it is wrong if: 칸에 보인 설치 한 줄을 다시 실행했는데 몇 분 뒤에도 칸이 통과하지 않음(예: 토큰 파일이 있다고 Claude 로그인을 건너뛰어 만료된 토큰이 남음)
- To reverse: cheap
- Kept true by: tests/hub-setup.test.mjs, tests/team-office.test.mjs, tests/container-runner.test.mjs

D9. claude 로그인과 API 연결은 컨테이너 안 claude를 Office 방식(같은 인자·환경, 팀원 토큰과 회사 인증서)으로 띄워 가장 싼 모델(haiku)에 한 단어 답을 한 번 받아 보고, API의 첫 대답에서 멈춘다. 대답을 받은 결과는 토큰·회사 인증서·claude가 바뀌거나, Office가 다시 켜지거나, 6시간이 지날 때만 다시 확인한다. 거절(토큰·인증서·한도)은 비용이 없어 확인할 때마다 다시 본다. 이 확인은 팀 Office 시작을 기다리게 하지 않고 시작 뒤에 이어 하며, 그 답이 나올 때까지 Mac 상태를 보내지 않고 일을 가져가지 않는다      Status: proposed
- Chosen: Office가 켜질 때마다 한 번, 그 뒤 6시간마다 한 번의 짧은 haiku 답(팀원 구독 사용량)
- Instead of: init까지만 보기(claude 2.1.280은 init을 API 호출 전에 내보내고, `auth status`는 토큰 값만 있으면 만료·해지돼도 loggedIn이라 E5의 만료·해지·인증서 없음을 못 가림); Office가 claude 없이 API를 직접 부르기(claude 밖의 공개되지 않은 계약에 기댐); 확인 주기(5분)마다 부르기(하루 수백 번 사용량을 씀)
- Because: E5(만료·해지된 토큰과 회사 인증서 없음은 API에 닿아 봐야 앎), Users(Office는 팀원 구독 사용량으로 돔). 2026-11-30 이미지 시험: 모르는 토큰에 `authentication_failed`, 인증서 없는 TLS 검사 네트워크에 `api_error: tls_untrusted_ca`가 사용량 0으로 나옴; 토큰은 있고 인증서가 없으면 claude 시작만 18초가 걸려 확인 전체가 팀 Office 시작 한도(30초)를 넘음
- You would notice it is wrong if: 팀원 claude 사용량에 Office가 하지 않은 짧은 요청이 하루 몇 번보다 많이 보이거나, 해지한 토큰인데 6시간 넘게(그 사이 실행이 없을 때) `실행기 준비됨`이 통과함
- To reverse: cheap
- Kept true by: tests/container-runner.test.mjs, tests/team-office.test.mjs

## Flags
- F1. Task 화면의 "쉬는 중" 문구(`src/hub/story-pages.ts` `waitText`, `src/hub/store.ts` `WAIT_DETAIL`)는 계획이 그대로 두는 화면인데, 이번 변경으로 틀리거나 날것이 된다. `claude: login`·`not_ready`는 여전히 "Mac 터미널에서 claude를 실행해 로그인…"이라고 하고, 새 `image`·`ca`·`network`는 "쉬는 중입니다(claude: ca)"처럼 나온다.
  - Options: (a) 그 문구가 `/mac`과 설치 한 줄을 가리키게 고치고 새 종류를 `WAIT_DETAIL`에 더함 / (b) 그대로 둠
  - Blocks: 없음. 최종 리뷰에서 정합니다.
