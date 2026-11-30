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

## Flags
