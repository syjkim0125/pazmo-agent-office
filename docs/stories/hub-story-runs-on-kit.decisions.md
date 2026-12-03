# Decisions: 허브 Story가 레포마다 kit 세션으로 돈다

<!--
Entry format:
D1. <the decision in one line>                               Status: proposed   <!- - later: accepted | changed - ->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. kit "새 버전"은 kit 저장소 기본 브랜치의 `.claude-plugin/plugin.json` version이 바뀐 커밋이고, 허브는 그 커밋 sha로 kit를 고정한다.   Status: proposed
- Chosen: 기본 브랜치의 plugin.json version을 읽고, 바뀌면 그 커밋의 파일을 받아 시험한다.
- Instead of: git 태그(kit 저장소에는 태그가 없다, 2026-12-03 확인); 기본 브랜치의 모든 커밋.
- Because: E7("kit 저장소에 새 버전이 생김"). 태그가 없으므로 버전 표시는 plugin.json뿐이다.
- You would notice it is wrong if: kit가 새 버전을 냈는데 새 Story 화면의 "kit <버전>으로 진행합니다" 줄이 바뀌지 않는다.
- To reverse: cheap
- Kept true by: 허브 kit 버전 시험

D2. kit 세션 컨테이너에는 GitHub 토큰을 넣지 않는다. Office가 그 레포의 작업 사본(쓰기)과 앞 레포의 수락된 커밋(읽기 전용)을 넣어 준다.   Status: proposed
- Chosen: 레포는 지금처럼 Office가 받아 두고(`src/team/branch.ts` clone), kit 컨테이너에 연결해 준다.
- Instead of: H2의 "그 Story 레포만 읽는 GitHub 토큰"을 kit 컨테이너에 넣기.
- Because: 팀원의 gh 로그인 토큰을 레포 하나·읽기 전용으로 좁혀 새로 만들 방법이 없다. 넣어 주면 E5의 "앞 레포의 실제 코드"를 같게 보면서, 토큰이 컨테이너에 없어 E11(GitHub에 쓰는 일)이 더 확실히 막힌다. 허용 목록에는 GitHub 주소가 남지만 인증 없이 닿는다.
- You would notice it is wrong if: 다음 레포의 kit가 앞 레포 코드를 읽지 못했다고 말한다.
- To reverse: cheap
- Kept true by: kit 세션 컨테이너 시험(토큰 환경 변수 없음, /prev 읽기 전용)

D3. 허용 목록(H2)은 Office 이미지의 작은 HTTPS 프록시(CONNECT, 호스트 목록만)와 밖으로 못 나가는 docker 내부 네트워크로 만든다.   Status: proposed
- Chosen: kit 컨테이너는 `--internal` 네트워크에만 붙고, 프록시 컨테이너만 바깥에 닿는다. claude·git·npm은 `HTTPS_PROXY`로 나간다.
- Instead of: VM의 iptables 규칙; 컨테이너마다 DNS 막기.
- Because: Office는 이미 VM의 docker로 옆 컨테이너를 만든다(`src/runners/container-verifier.ts`). 같은 방식에서 끝난다.
- You would notice it is wrong if: kit의 QA나 보안 스캐너가 npm에서 받지 못해 실행 못 함으로 남거나, 목록 밖 주소에 닿는다.
- To reverse: cheap
- Kept true by: 프록시 시험(목록 안 허용, 밖 거절), 네트워크 시험

D4. 레포 나누기 제안은 kit 밖에서, 지금 기획 실행 경로(PL Office의 읽기 전용 스냅샷과 Office 프롬프트)로 만든다.   Status: proposed
- Chosen: 새 Office 역할 "레포 나누기" 하나: 요청과 프로젝트 레포 목록을 받아 레포별 몫 한 줄과 순서를 낸다.
- Instead of: kit 세션이 나누기; 사람이 처음부터 고르기.
- Because: kit는 레포 하나를 다룬다(E2, 사람이 "AI가 찾고 PL이 확인"을 고름).
- You would notice it is wrong if: 제안에 요청과 상관없는 레포가 들어가거나 필요한 레포가 빠진다(PL이 고칠 수 있음).
- To reverse: cheap
- Kept true by: 레포 나누기 출력 검사 시험

D5. kit 세션이 어느 단계인지는 kit가 쓴 파일의 표식으로 안다: 계획 파일의 `Status:` 줄(Draft·Approved), `*.review.md`가 있는지와 그 `Status: Accepted`.   Status: proposed
- Chosen: 세션 한 턴이 끝날 때마다 그 레포 작업 사본의 `docs/stories/*.md`를 읽는다.
- Instead of: kit 말의 글을 해석하기.
- Because: 허브는 kit 글을 해석하지 않는다(Outcome). 이 표식은 kit의 Story·리뷰 틀에 있고 호환 시험(E8)이 확인한다.
- You would notice it is wrong if: 계획이 나왔는데 계획 승인 버튼이 안 보이거나, 최종 리뷰가 나왔는데 수락 버튼이 안 보인다.
- To reverse: cheap
- Kept true by: 호환 시험, kit 단계 읽기 시험

D6. 새 Story 화면에서 위험도(보통·높음) 고르기와 G3 설계 단계를 뺀다.   Status: proposed
- Chosen: kit가 크기를 정하고 계획 승인 한 번만 받는다.
- Instead of: 위험도를 남겨 표시만 하기.
- Because: kit 흐름에는 G3가 없고 크기를 kit가 판단한다(Why: "판단은 kit").
- You would notice it is wrong if: 높은 위험 작업에 설계 확인이 필요했다고 느껴진다.
- To reverse: cheap
- Kept true by: 새 Story 화면 시험

D7. 레포 몫을 수락하면 그 몫을 실행한 Office가 kit 브랜치를 push하고 그 레포의 기준 브랜치로 PR을 열어 머지한다.   Status: proposed
- Chosen: 지금 finisher와 같은 gh 경로(`src/team/story-finish.ts`)로 레포 하나를 머지한다.
- Instead of: Story base 브랜치와 Task 브랜치를 거치기.
- Because: E5("수락하면 그 레포 몫은 지금 결과 승인 뒤와 같은 머지 흐름"). 레포 몫 하나가 이미 kit 브랜치 하나다.
- You would notice it is wrong if: 수락했는데 그 레포에 PR이 열리지 않거나 머지되지 않는다.
- To reverse: costly
- Kept true by: 수락 뒤 머지 시험

D8. 옛 방식 기획은 허브가 새 버전으로 뜰 때 실패 상태와 "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요"로 바꾼다. 옛 방식으로 열린 Story는 새 Task를 내주지 않고, 이미 가져간 시도는 끝까지 간다.   Status: proposed
- Chosen: 위와 같다. 데이터는 지우지 않는다.
- Instead of: 가져간 시도까지 끊기.
- Because: H3(멈추고 새로 시작). 진행 중 시도를 끊으면 브랜치가 반쯤 남는다.
- You would notice it is wrong if: 업그레이드 뒤 옛 기획이 계속 질문하거나, 옛 Story의 새 Task가 시작된다.
- To reverse: costly
- Kept true by: 옛 방식 멈춤 시험

D9. kit 세션의 claude는 그 컨테이너 안에서 권한 확인 없이(`bypassPermissions`) 돈다. 실린 플러그인은 허브가 정한 kit 하나와 내장 것만 허용한다.   Status: proposed
- Chosen: 위와 같다. 지금 역할 실행(`--tools ""`, Office 도구만, `dontAsk`)과 다르다.
- Instead of: 지금처럼 Office 도구만 주기(kit의 명령 실행·파일 수정·도우미 AI가 막힘); 사람 확인 묻기(무인 실행이라 답할 사람이 없음).
- Because: kit를 그대로 돌린다(Outcome). 컨테이너 격리와 H2 허용 목록이 그 바깥을 막는다.
- You would notice it is wrong if: kit 세션이 "권한이 없어 실행하지 못했습니다"를 말한다.
- To reverse: cheap
- Kept true by: kit 프로필 init 검사 시험

D10. kit 출처와 고정은 허브 환경 변수로 정한다: `PAZMO_HUB_KIT_SOURCE`(기본 공개 kit 저장소; https·file 주소나 절대 경로; `off`면 찾지 않음)와 `PAZMO_HUB_KIT_PIN`(kit 저장소 커밋). 허브는 시작할 때와 10분마다 확인하고, 처음 확인 전에는 새 Story 화면에 "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 여기에 버전이 보입니다."를 보인다.   Status: proposed
- Chosen: 위와 같다. 고정은 커밋으로 하고, 고정한 커밋도 호환 시험을 거친다. 형식이 틀린 값이면 허브가 뜨지 않는다.
- Instead of: 관리자 화면의 설정(허브의 다른 배포 설정 `PAZMO_OFFICE_COMMIT` 등은 모두 환경에서 옴); 버전 문자열로 고정(태그가 없어 버전→커밋을 기록에서 다시 찾아야 함).
- Because: Operability("허브 설정으로 kit 버전을 이전 태그에 고정"), D1(태그 없음, 커밋으로 고정), QA의 "시험용 kit 사본(로컬 git)을 허브의 kit 출처로".
- You would notice it is wrong if: 고정을 넣고 허브를 다시 띄웠는데 새 Story 화면의 "kit <버전>으로 진행합니다" 줄이 그 버전으로 바뀌지 않는다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(kit settings, pin, startHub)

D11. 호환 시험(E8)은 kit 파일을 읽는 정적 검사다: plugin.json의 name이 pazmo-story-to-dev이고 버전이 있다; `skills/story/SKILL.md` 머리말에 name: story; `skills/story/assets/STORY.md`에 Draft와 Approved를 적는 `Status:` 줄; `skills/story/assets/REVIEW.md`에 Accepted를 적는 `Status:` 줄; 링크 파일·하위 모듈이 없고 2000개·20MB 이하. 거절 이유는 그 문장 그대로 "kit <버전>은 이 허브와 맞지 않습니다: <이유>"에 붙고, 그 줄은 거절한 버전이 허브가 본 가장 새 버전인 동안만 보인다.   Status: proposed
- Chosen: 위와 같다. 로컬 사본으로 확인한 결과 0.4.0·0.5.0·0.5.1·0.5.2는 통과, 0.2.2는 "story 스킬이 없습니다"로 거절.
- Instead of: 허브에서 kit 세션을 한 번 실제로 돌려 보기(허브에는 claude가 없음); 검사 없이 받기.
- Because: E8, 그리고 D5가 읽는 표식이 kit 틀에 있어야 계획 승인·수락 버튼이 뜬다.
- You would notice it is wrong if: 쓸 수 있는 새 kit가 "맞지 않습니다"로 거절되거나, 통과한 버전에서 계획이 나왔는데 계획 승인 버튼이 안 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(compatibility check, E7/E8)

D12. 받아들인 kit의 파일은 허브 데이터(`team-hub/kit/<커밋>/`)에 지우지 않고 남기고, 판정(받아들임·거절과 이유)은 커밋마다 한 번 허브 DB(`hub_kit_versions`)에 남긴다. 연결된 Office는 받아들인 어느 커밋이든 `GET /api/link/story/kit-files?commit=<40자리>`로 받는다(지금 kit와 거절은 `GET /api/link/story/kit`).   Status: proposed
- Chosen: 위와 같다. 거절한 커밋의 파일은 남기지 않는다.
- Instead of: 지금 kit 하나만 남기기; Office가 kit 저장소에서 직접 받기.
- Because: E7("진행 중인 세션은 시작한 버전으로 끝까지")이면 옛 버전을 다시 받을 수 있어야 하고, Office 쪽은 허브만 보면 된다(H2 허용 목록에 kit 저장소를 더하지 않음).
- You would notice it is wrong if: 새 kit가 들어온 뒤 진행 중이던 레포 몫이 kit를 받지 못해 멈춘다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(E7/E8: both accepted kits stay servable; link API)

## Flags
- F1 (T1, blocks nothing). The deployed Hub now needs a `git` binary and outbound access to the kit source (github.com). Whether the company Hub's build image has git and can reach github.com is not checked. Options: confirm at deploy time (O8); or set `PAZMO_HUB_KIT_SOURCE` to a mirror the Hub can reach. If neither holds, that Hub never gets a kit. → final review.
- F2 (T1, blocks nothing). E1 shows "kit 0.5.1" as an example; the public kit is at 0.5.2 now, so the page will read "kit 0.5.2로 진행합니다". Read the version in E1 as an example; QA may pin or seed a copy.
