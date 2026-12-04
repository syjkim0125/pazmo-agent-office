# Decisions: 허브 Story가 레포마다 kit 세션으로 돈다

<!--
Entry format:
D1. <the decision in one line>                               Status: accepted   <!- - later: accepted | changed - ->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. kit "새 버전"은 kit 저장소 기본 브랜치의 `.claude-plugin/plugin.json` version이 바뀐 커밋이고, 허브는 그 커밋 sha로 kit를 고정한다.   Status: accepted
- Chosen: 기본 브랜치의 plugin.json version을 읽고, 바뀌면 그 커밋의 파일을 받아 시험한다.
- Instead of: git 태그(kit 저장소에는 태그가 없다, 2026-12-03 확인); 기본 브랜치의 모든 커밋.
- Because: E7("kit 저장소에 새 버전이 생김"). 태그가 없으므로 버전 표시는 plugin.json뿐이다.
- You would notice it is wrong if: kit가 새 버전을 냈는데 새 Story 화면의 "kit <버전>으로 진행합니다" 줄이 바뀌지 않는다.
- To reverse: cheap
- Kept true by: 허브 kit 버전 시험

D2. kit 세션 컨테이너에는 GitHub 토큰을 넣지 않는다. Office가 그 레포의 작업 사본(쓰기)과 앞 레포의 수락된 커밋(읽기 전용)을 넣어 준다.   Status: accepted
- Chosen: 레포는 지금처럼 Office가 받아 두고(`src/team/branch.ts` clone), kit 컨테이너에 연결해 준다.
- Instead of: H2의 "그 Story 레포만 읽는 GitHub 토큰"을 kit 컨테이너에 넣기.
- Because: 팀원의 gh 로그인 토큰을 레포 하나·읽기 전용으로 좁혀 새로 만들 방법이 없다. 넣어 주면 E5의 "앞 레포의 실제 코드"를 같게 보면서, 토큰이 컨테이너에 없어 E11(GitHub에 쓰는 일)이 더 확실히 막힌다. 허용 목록에는 GitHub 주소가 남지만 인증 없이 닿는다.
- You would notice it is wrong if: 다음 레포의 kit가 앞 레포 코드를 읽지 못했다고 말한다.
- To reverse: cheap
- Kept true by: kit 세션 컨테이너 시험(토큰 환경 변수 없음, /prev 읽기 전용)

D3. 허용 목록(H2)은 Office 이미지의 작은 HTTPS 프록시(CONNECT, 호스트 목록만)와 밖으로 못 나가는 docker 내부 네트워크로 만든다.   Status: accepted
- Chosen: kit 컨테이너는 `--internal` 네트워크에만 붙고, 프록시 컨테이너만 바깥에 닿는다. claude·git·npm은 `HTTPS_PROXY`로 나간다.
- Instead of: VM의 iptables 규칙; 컨테이너마다 DNS 막기.
- Because: Office는 이미 VM의 docker로 옆 컨테이너를 만든다(`src/runners/container-verifier.ts`). 같은 방식에서 끝난다.
- You would notice it is wrong if: kit의 QA나 보안 스캐너가 npm에서 받지 못해 실행 못 함으로 남거나, 목록 밖 주소에 닿는다.
- To reverse: cheap
- Kept true by: 프록시 시험(목록 안 허용, 밖 거절), 네트워크 시험

D4. 레포 나누기 제안은 kit 밖에서, 지금 기획 실행 경로(PL Office의 읽기 전용 스냅샷과 Office 프롬프트)로 만든다.   Status: accepted
- Chosen: 새 Office 역할 "레포 나누기" 하나: 요청과 프로젝트 레포 목록을 받아 레포별 몫 한 줄과 순서를 낸다.
- Instead of: kit 세션이 나누기; 사람이 처음부터 고르기.
- Because: kit는 레포 하나를 다룬다(E2, 사람이 "AI가 찾고 PL이 확인"을 고름).
- You would notice it is wrong if: 제안에 요청과 상관없는 레포가 들어가거나 필요한 레포가 빠진다(PL이 고칠 수 있음).
- To reverse: cheap
- Kept true by: 레포 나누기 출력 검사 시험

D5. kit 세션이 어느 단계인지는 kit가 쓴 파일의 표식으로 안다: 계획 파일의 `Status:` 줄(Draft·Approved), `*.review.md`가 있는지와 그 `Status: Accepted`.   Status: accepted
- Chosen: 세션 한 턴이 끝날 때마다 그 레포 작업 사본의 `docs/stories/*.md`를 읽는다.
- Instead of: kit 말의 글을 해석하기.
- Because: 허브는 kit 글을 해석하지 않는다(Outcome). 이 표식은 kit의 Story·리뷰 틀에 있고 호환 시험(E8)이 확인한다.
- You would notice it is wrong if: 계획이 나왔는데 계획 승인 버튼이 안 보이거나, 최종 리뷰가 나왔는데 수락 버튼이 안 보인다.
- To reverse: cheap
- Kept true by: 호환 시험, kit 단계 읽기 시험

D6. 새 Story 화면에서 위험도(보통·높음) 고르기와 G3 설계 단계를 뺀다.   Status: accepted
- Chosen: kit가 크기를 정하고 계획 승인 한 번만 받는다.
- Instead of: 위험도를 남겨 표시만 하기.
- Because: kit 흐름에는 G3가 없고 크기를 kit가 판단한다(Why: "판단은 kit").
- You would notice it is wrong if: 높은 위험 작업에 설계 확인이 필요했다고 느껴진다.
- To reverse: cheap
- Kept true by: 새 Story 화면 시험

D7. 레포 몫을 수락하면 그 몫을 실행한 Office가 kit 브랜치를 push하고 그 레포의 기준 브랜치로 PR을 열어 머지한다.   Status: accepted
- Chosen: 지금 finisher와 같은 gh 경로(`src/team/story-finish.ts`)로 레포 하나를 머지한다.
- Instead of: Story base 브랜치와 Task 브랜치를 거치기.
- Because: E5("수락하면 그 레포 몫은 지금 결과 승인 뒤와 같은 머지 흐름"). 레포 몫 하나가 이미 kit 브랜치 하나다.
- You would notice it is wrong if: 수락했는데 그 레포에 PR이 열리지 않거나 머지되지 않는다.
- To reverse: costly
- Kept true by: 수락 뒤 머지 시험

D8. 옛 방식 기획은 허브가 새 버전으로 뜰 때 실패 상태와 "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요"로 바꾼다. 옛 방식으로 열린 Story는 새 Task를 내주지 않고, 이미 가져간 시도는 끝까지 간다.   Status: accepted
- Chosen: 위와 같다. 데이터는 지우지 않는다.
- Instead of: 가져간 시도까지 끊기.
- Because: H3(멈추고 새로 시작). 진행 중 시도를 끊으면 브랜치가 반쯤 남는다.
- You would notice it is wrong if: 업그레이드 뒤 옛 기획이 계속 질문하거나, 옛 Story의 새 Task가 시작된다.
- To reverse: costly
- Kept true by: 옛 방식 멈춤 시험

D9. kit 세션의 claude는 그 컨테이너 안에서 권한 확인 없이(`bypassPermissions`) 돈다. 실린 플러그인은 허브가 정한 kit 하나와 내장 것만 허용한다.   Status: accepted
- Chosen: 위와 같다. 지금 역할 실행(`--tools ""`, Office 도구만, `dontAsk`)과 다르다.
- Instead of: 지금처럼 Office 도구만 주기(kit의 명령 실행·파일 수정·도우미 AI가 막힘); 사람 확인 묻기(무인 실행이라 답할 사람이 없음).
- Because: kit를 그대로 돌린다(Outcome). 컨테이너 격리와 H2 허용 목록이 그 바깥을 막는다.
- You would notice it is wrong if: kit 세션이 "권한이 없어 실행하지 못했습니다"를 말한다.
- To reverse: cheap
- Kept true by: kit 프로필 init 검사 시험

D10. kit 출처와 고정은 허브 환경 변수로 정한다: `PAZMO_HUB_KIT_SOURCE`(기본 공개 kit 저장소; https·file 주소나 절대 경로; `off`면 찾지 않음)와 `PAZMO_HUB_KIT_PIN`(kit 저장소 커밋). 허브는 시작할 때와 10분마다 확인하고, 처음 확인 전에는 새 Story 화면에 "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 여기에 버전이 보입니다."를 보인다.   Status: accepted
- Chosen: 위와 같다. 고정은 커밋으로 하고, 고정한 커밋도 호환 시험을 거친다. 형식이 틀린 값이면 허브가 뜨지 않는다.
- Instead of: 관리자 화면의 설정(허브의 다른 배포 설정 `PAZMO_OFFICE_COMMIT` 등은 모두 환경에서 옴); 버전 문자열로 고정(태그가 없어 버전→커밋을 기록에서 다시 찾아야 함).
- Because: Operability("허브 설정으로 kit 버전을 이전 태그에 고정"), D1(태그 없음, 커밋으로 고정), QA의 "시험용 kit 사본(로컬 git)을 허브의 kit 출처로".
- You would notice it is wrong if: 고정을 넣고 허브를 다시 띄웠는데 새 Story 화면의 "kit <버전>으로 진행합니다" 줄이 그 버전으로 바뀌지 않는다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(kit settings, pin, startHub)

D11. 호환 시험(E8)은 kit 파일을 읽는 정적 검사다: plugin.json의 name이 pazmo-story-to-dev이고 버전이 있다; `skills/story/SKILL.md` 머리말에 name: story; `skills/story/assets/STORY.md`에 Draft와 Approved를 적는 `Status:` 줄; `skills/story/assets/REVIEW.md`에 Accepted를 적는 `Status:` 줄; 링크 파일·하위 모듈이 없고 2000개·20MB 이하. 거절 이유는 그 문장 그대로 "kit <버전>은 이 허브와 맞지 않습니다: <이유>"에 붙고, 그 줄은 거절한 버전이 허브가 본 가장 새 버전인 동안만 보인다.   Status: accepted
- Chosen: 위와 같다. 로컬 사본으로 확인한 결과 0.4.0·0.5.0·0.5.1·0.5.2는 통과, 0.2.2는 "story 스킬이 없습니다"로 거절.
- Instead of: 허브에서 kit 세션을 한 번 실제로 돌려 보기(허브에는 claude가 없음); 검사 없이 받기.
- Because: E8, 그리고 D5가 읽는 표식이 kit 틀에 있어야 계획 승인·수락 버튼이 뜬다.
- You would notice it is wrong if: 쓸 수 있는 새 kit가 "맞지 않습니다"로 거절되거나, 통과한 버전에서 계획이 나왔는데 계획 승인 버튼이 안 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(compatibility check, E7/E8)

D12. 받아들인 kit의 파일은 허브 데이터(`team-hub/kit/<커밋>/`)에 지우지 않고 남기고, 판정(받아들임·거절과 이유)은 커밋마다 한 번 허브 DB(`hub_kit_versions`)에 남긴다. 연결된 Office는 받아들인 어느 커밋이든 `GET /api/link/story/kit-files?commit=<40자리>`로 받는다(지금 kit와 거절은 `GET /api/link/story/kit`).   Status: accepted
- Chosen: 위와 같다. 거절한 커밋의 파일은 남기지 않는다.
- Instead of: 지금 kit 하나만 남기기; Office가 kit 저장소에서 직접 받기.
- Because: E7("진행 중인 세션은 시작한 버전으로 끝까지")이면 옛 버전을 다시 받을 수 있어야 하고, Office 쪽은 허브만 보면 된다(H2 허용 목록에 kit 저장소를 더하지 않음).
- You would notice it is wrong if: 새 kit가 들어온 뒤 진행 중이던 레포 몫이 kit를 받지 못해 멈춘다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(E7/E8: both accepted kits stay servable; link API)

D13. 새 Story는 kit 기획으로 옛 `hub_plans`와 따로 저장한다: `hub_kit_plans`(기획) · `hub_kit_shares`(레포 몫, 정한 순서) · `hub_kit_messages`(kit·Office·PL의 말 그대로) · `hub_kit_plan_events`(성공 지표가 세는 일). 옛 기획은 `hub_plans`에 그대로 남는다.   Status: accepted
- Chosen: 새 표 넷과 `KitPlanBoard`(`src/hub/kit-plan-store.ts`). Office는 새 링크 경로 `kit-split-*`(PL Office의 레포 나누기)와 `kit-share-*`(실행 Office의 kit 세션)로 일한다(`src/hub/kit-plan-protocol.ts`).
- Instead of: `hub_plans`에 kind 열 더하기(상태 CHECK를 바꾸려면 표를 다시 만들어야 하고, 옛 Office가 `plan-next`로 새 기획을 가져가 옛 방식으로 돌린다).
- Because: E10·H3(옛 방식은 멈추고 데이터는 지우지 않음), E3~E5(레포 몫마다 대화가 따로).
- You would notice it is wrong if: 업그레이드 뒤 옛 기획 화면이 깨지거나, 새 Story가 옛 PM 질문으로 시작한다.
- To reverse: costly
- Kept true by: tests/hub-kit-plan-store.test.mjs

D14. 레포 몫의 실행 Office는 그 레포 담당자 중 PL이 아닌 사람(여럿이면 이름순 첫 사람)이고, PL만 담당자이면 PL이다. 직접 수행이면 모두 PL이다. 이대로 시작을 누를 때 정해져 그 몫이 끝날 때까지 바뀌지 않는다.   Status: accepted
- Chosen: 위와 같다. 레포 나누기 제안에도 같은 규칙으로 이름이 보인다.
- Instead of: PL이 몫마다 담당자를 고르기(계획에 없는 칸); 먼저 가져가는 담당자 Office가 맡기(kit 세션은 Office 하나에서 이어져야 한다).
- Because: E2("실행할 Office(담당자 이름…)"), E6. 새 Story를 시작하는 PL은 프로젝트의 모든 레포 담당자라서, "담당자"는 PL 말고 다른 담당자다.
- You would notice it is wrong if: 담당자가 둘 이상인 레포에서 그 일을 하지 않는 사람이 실행 Office로 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (split proposal, 직접 수행)

D15. kit 기획은 시작할 때 허브의 지금 kit(버전과 커밋)를 기록하고, 그 기획의 모든 레포 몫이 그 kit로 돈다. 허브가 아직 kit를 받아들이지 않았으면 새 Story를 시작하지 못하고 "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다."를 받는다.   Status: accepted
- Chosen: 위와 같다.
- Instead of: 레포 몫마다 그 몫이 시작할 때의 kit(한 Story 안에서 계획·리뷰 틀의 버전이 섞임); kit 없이 시작해 기다리기.
- Because: E7("진행 중인 세션은 시작한 버전으로 끝까지"). E7의 "그다음 시작하는 kit 세션"은 새로 시작하는 Story의 세션으로 읽었다.
- You would notice it is wrong if: kit 새 버전이 나온 뒤 진행 중인 Story의 다음 레포 몫이 새 버전으로 돌거나, 새로 시작한 Story가 옛 버전으로 돈다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E5, E7)

D16. PL의 버튼은 kit의 말로 kit에 간다: 계획 승인 → "승인", 수락 → "수락", 고쳐서 수락 → "고쳐서 수락: <고칠 점>", 방향이 다름 → "방향이 다름: <예시나 범위>". 허브는 PL이 수락한 그 차례에서, 최종 리뷰 단계에서, kit 브랜치 커밋과 함께 온 `accepted`만 받는다.   Status: accepted
- Chosen: 위와 같다. 그 말은 PL의 말로 대화에 남는다.
- Instead of: Office가 버튼마다 말을 만들기(Office가 kit 글을 다루게 됨); Office가 보고한 accepted를 그대로 받기(kit 세션이 스스로 수락하면 다음 몫과 머지가 시작된다).
- Because: E4, E5, H5(최종 리뷰 답은 PL만), kit REVIEW.md "7 판단"의 말.
- You would notice it is wrong if: 수락을 눌렀는데 kit가 판단을 알아듣지 못했다고 말하거나, PL이 수락하지 않았는데 다음 레포 몫이 시작된다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (kit session)

D17. 한 차례에 PL의 말은 하나다: kit가 PL을 기다릴 때(대화·계획·만드는 중)만 보내기를 받고, 보내면 Office가 그 차례를 돌리는 동안은 받지 않는다. 최종 리뷰에는 세 판단으로만 답한다. PL의 모든 동작은 그 몫의 차례 번호를 함께 보내고, 다른 차례면 "그사이 기획이 바뀌었습니다"다.   Status: accepted
- Chosen: 위와 같다.
- Instead of: Office가 일하는 동안에도 말을 쌓기(kit 세션은 한 번에 입력 하나를 받는다).
- Because: E3, E4, 품질 기준 states("쓰는 중").
- You would notice it is wrong if: kit가 답하는 중에 PL이 쓴 말이 kit에 가지 않고 사라진다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (kit session)

D18. 다음 레포 몫은 앞 몫이 수락되면 머지를 기다리지 않고 시작하고, 앞 몫들의 수락 커밋·계획·최종 리뷰 글을 받는다. 머지 결과(PR 주소와 머지 커밋, 또는 실패 이유)는 몫마다 남고, 실패한 머지는 PL의 다시 하기로 다시 한다. 기획을 취소하면 수락 안 된 몫은 취소되고, 아직 하지 않은 머지도 하지 않는다.   Status: accepted
- Chosen: 위와 같다.
- Instead of: 머지가 끝난 뒤 다음 몫 시작(앞 레포의 CI를 기다리는 동안 다음 레포가 논다).
- Because: E5(수락하면 다음 레포 몫이 시작), D2(앞 레포의 수락된 커밋을 읽기 전용으로).
- You would notice it is wrong if: 앞 레포 머지가 실패했는데 그 사실이 기획 화면에 없다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E5, E7)

D19. 허브에 kit 기획이 있으면 새 Story 화면은 늘 kit 기획을 시작한다(제목 · 하고 싶은 일 · **직접 수행**, 위험도 없음). 옛 화면(위험도 보통·높음)은 kit 기획이 없는 허브에만 남고, 이미 있는 옛 기획은 `/plans/<id>`에서 옛 화면 그대로 보인다.   Status: accepted
- Chosen: 같은 주소(`/projects/<id>/new-story`, `POST /projects/<id>/plans`)가 kit 기획을 만든다. kit를 아직 받지 못했으면 적은 글을 그대로 둔 채 D15의 문장을 보인다.
- Instead of: kit 기획용 새 주소를 따로 두고 옛 새 Story 화면도 남기기(새 Story가 옛 엔진으로 시작될 길이 남음).
- Because: E1, D6, D13(새 Story는 kit 기획). 옛 기획 화면은 T4가 따로 멈춘다.
- You would notice it is wrong if: 새 Story 화면에 위험도가 보이거나, 시작한 Story가 PM 질문으로 시작한다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (E1, D6; plans made before the kit)

D20. 레포 나누기 확인은 스크립트 없는 한 폼이다: 프로젝트 레포마다 "이 레포 넣기" 체크, 순서 번호 고르기(1~레포 수), 할 몫 한 줄. AI 제안 레포가 먼저 체크된 채 제안 순서로 나오고, 나머지 레포는 체크 없이 아래에 "AI 제안에 없던 레포"로 나온다. 같은 번호는 화면 순서대로 둔다.   Status: accepted
- Chosen: 위와 같다. 거절된 확인(빈 줄 등)은 적은 그대로 돌아온다.
- Instead of: 끌어 놓기나 위·아래 버튼(스크립트가 필요하거나 버튼마다 화면을 다시 그림).
- Because: E2(빼기·더하기·순서), 품질 기준 keyboard·narrow(Tab만으로, 320px에서).
- You would notice it is wrong if: 순서를 바꿨는데 레포 칸이 바꾼 순서로 나오지 않는다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (E2, E6)

D21. 옛 방식 Story 멈춤은 허브가 kit 기획으로 처음 뜰 때 한 번만 정한다: 그때 초안이거나 열린 Story가 멈추고(`hub_old_way_since`에 그 시각, `hub_old_way_stories`에 그 Story들), 그 뒤 `team upload`로 올린 Story는 지금처럼 Task를 내준다. 멈춘 Story는 자동 가져가기·웹 작업하기·Story 검증을 내주지 않고, 이미 가져간 Task는 머지까지 가며 실패하면 맡은 사람이 다시 시도할 수 있다. 검증 중·승인 대기인 Story는 멈추지 않는다.   Status: accepted
- Chosen: 위와 같다. 화면 문장: "옛 방식으로 만든 Story입니다. 새 Task를 내주지 않습니다. 이미 가져간 Task는 끝까지 갑니다. 취소하고 새 Story로 다시 시작하세요."
- Instead of: 허브의 모든 옛 Story를 멈추기(업그레이드 뒤 올린 Story도 Task를 못 내줘 `team upload`가 쓸모없어짐, O2와 어긋남); 다시 시도까지 막기(맡은 사람의 실패한 Task가 PL이 풀 때까지 그 사람의 자리를 막음); 다 머지된 옛 Story는 검증까지 하기(D8의 "새 Task를 내주지 않고"와 어긋남).
- Because: H3("업그레이드 때 옛 방식으로 진행 중인 … 멈추고 새로 시작"), O2(`team upload`는 그대로), D8.
- You would notice it is wrong if: 업그레이드 뒤 `team upload`로 올린 Story의 Task를 아무도 가져가지 못하거나, 업그레이드 전에 열린 Story의 새 Task가 시작된다.
- To reverse: costly
- Kept true by: tests/hub-old-way.test.mjs (D8)

D22. 멈춘 옛 Story는 그 Story 화면에서 PL(또는 허브 관리자)이 취소한다. 머지 중인 Task(머지 잠금)가 있으면 "머지 중인 Task가 있습니다. 머지가 끝난 뒤 다시 취소하세요."로 거절한다.   Status: accepted
- Chosen: 멈춤 문장 아래 취소 폼(정말 취소합니다 체크). 같은 `/stories/<id>/cancel` 경로가 올린 초안 Story와 멈춘 옛 Story를 받는다.
- Instead of: 웹 취소 없음(지금 열린 Story에는 웹 취소가 없어 "취소하고"가 갈 곳이 없음).
- Because: E10의 "취소하고 다시 시작하세요", D8.
- You would notice it is wrong if: 멈춘 옛 Story 화면에 취소가 없거나, 다른 팀원 화면에 취소가 보인다.
- To reverse: cheap
- Kept true by: tests/hub-old-way.test.mjs (D8 page, cancel)

D23. 옛 기획 멈춤은 허브가 뜰 때마다 한다: 끝나지 않은 옛 기획은 실패와 E10 문장이 되고, 화면은 그 문장과 펼친 취소만 보인다(다시 시도 없음). 이미 다른 이유로 실패한 옛 기획은 그 이유 뒤에 E10 문장을 보이고 다시 시도가 없다. Story가 이미 열린 나누는 중 기획은 실패 대신 그 Story로 열림이 된다(취소했을 때와 같음).   Status: accepted
- Chosen: 위와 같다. 실패 기록의 단계(`from`)는 그 기획이 있던 Office 단계(대기·설계·나누기)다.
- Instead of: 다른 이유로 실패한 옛 기획에 다시 시도를 남기기(옛 엔진으로 다시 돎); 열린 Story가 있는 기획도 실패로 두기(취소를 누르면 그제야 열림이 됨).
- Because: H3, D8, E10.
- You would notice it is wrong if: 업그레이드 뒤 옛 기획 화면에 다시 시도가 보이거나, 옛 기획이 다시 질문한다.
- To reverse: costly (멈춘 기획의 원래 상태는 `hub_plan_events`의 old_way 기록에 남는다)
- Kept true by: tests/hub-old-way.test.mjs (E10)

D24. 레포 나누기는 PL Office가 새 역할 `split`(`assets/roles/split.md`, `upstream/skills.lock.json`에 digest로 고정) 한 턴으로 만들고, PM 역할의 실행기 선택으로 돈다. 출력은 레포마다 200자 이하 한 줄, 요청이 한국어면 한국어 줄(아니면 한글 없는 줄), 배열 순서가 실행 순서, 기획의 레포만 한 번씩, 1개 이상이어야 받는다. 어긋나면 두 번째 턴 없이 "AI의 답을 읽지 못했습니다. 다시 시도하세요."와 어긴 규칙으로 실패하고 PL이 다시 시도한다. 읽기 전용 스냅샷은 PL Mac의 `<데이터>/team/kit-splits/<기획 id>/`에 남는다.   Status: accepted
- Chosen: 위와 같다. 실행기 준비 안 됨·레포 연결 없음 등의 실패 문장은 기존 기획 단계(`src/team/planner.ts`)의 문장을 그대로 쓴다.
- Instead of: 레포 나누기용 실행기 설정을 따로 두기(설정 화면에 칸이 늘어남); Lead처럼 거절 이유를 붙여 한 번 더 돌리기(실패까지 최대 20분); 허브 한도(500자)만 보기.
- Because: D4, E2("레포마다 그 레포에서 할 몫 한 줄, 순서"). 한 줄이 짧아야 레포 나누기 폼에서 한눈에 읽힌다.
- You would notice it is wrong if: 한국어로 적은 요청의 레포 나누기가 자주 "AI의 답을 읽지 못했습니다"로 멈추거나, 제안 줄이 영어로 나온다.
- To reverse: cheap
- Kept true by: tests/team-kit-splitter.test.mjs (E2, strict output), tests/team-office.test.mjs (T5 claim tick)

D25. 레포 몫의 kit 작업 사본은 Office가 그 몫마다 새로 받는 자기만의 레포(`<데이터>/team/kit-sessions/<몫 id>/work`, 레포 주소에서 기준 브랜치를 받고 origin은 그 주소)이고, 지금 Office의 `story-checkout`(등록한 레포의 linked worktree)이 아니다. Office는 kit가 쓴 그 폴더에서 git을 돌리지 않고 파일로만 브랜치·커밋·단계를 읽는다.   Status: accepted
- Chosen: 위와 같다. 앞 레포는 수락 커밋을 따로 받아 그 파일만(`.git` 없이) `prev/<폴더>`에 둔다.
- Instead of: Office의 story-checkout을 그대로 kit 컨테이너에 넣기.
- Because: D2. linked worktree의 `.git`은 Office 컨테이너 안의 경로를 가리켜 kit 컨테이너에서 git이 깨지고, 권한 확인 없이 도는 kit(D9)가 Office 레포의 `.git/config`(예: `core.fsmonitor`)를 바꾸면 Office가 다음에 그 레포에서 git을 돌릴 때 토큰이 있는 Office 컨테이너에서 명령이 실행된다.
- You would notice it is wrong if: 큰 레포의 레포 몫이 시작까지 오래 걸리거나 Office 데이터 디스크가 찬다.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs (E3/E4/E5 turn by turn)

D26. kit 세션의 첫 요청은 `/pazmo-story-to-dev:story <레포 몫 한 줄>`, 전체 Story(제목·하고 싶은 일)와 이 레포가 몇 번째 몫인지, 앞 레포마다 `<순서>. <이름> (/prev/<폴더>): 커밋 <sha>, 계획 /prev/<폴더>/<경로>, 최종 리뷰 /prev/<폴더>/<경로> — <그 몫 한 줄>`이다. PL은 이 글을 Office의 말로 그대로 본다.   Status: accepted
- Chosen: 위와 같다. 명령은 `/story`가 아니라 플러그인 이름을 붙인 것이다.
- Instead of: `/story <요청>`(claude가 짧은 이름을 다른 story 명령에 맞출 수 있음); 앞 레포 글을 요청에 통째로 넣기(요청이 128 KiB를 넘을 수 있음, 파일은 /prev에 있음).
- Because: E5("다음 세션의 첫 요청에는 앞 레포의 수락된 커밋과 그 계획·최종 리뷰 글"), D2.
- You would notice it is wrong if: kit가 story 단계로 시작하지 않거나, 앞 레포 파일을 찾지 못했다고 말한다.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs (E3/E4/E5, first request)

D27. kit 세션의 hook 검사: 차례마다 kit 컨테이너 안에서 claude 자신의 hook 목록(`get_hooks_listing`, 같은 kit 프로필)이 허브 kit의 `hooks/hooks.json`(와 plugin.json `hooks`)에 적힌 hook만(출처 pluginHook, 플러그인 `pazmo-story-to-dev@inline`, 같은 이벤트·matcher·명령) 담아야 차례를 돌리고, 차례 중에는 kit가 적은 이벤트·matcher의 hook 사건만 통과한다. 다른 hook이 하나라도 있으면 "kit의 것이 아닌 hook"과 그 이름으로 멈춘다.   Status: accepted
- Chosen: 위와 같다. Office 역할 실행의 규칙(hook이 있으면 멈춤, D29/D40)과 실행기 찾기의 hook 막기는 그대로다: kit는 kit 세션의 claude에만 `--plugin-dir`로 실린다.
- Instead of: 역할 실행처럼 모든 hook에서 멈추기(kit 0.5.2의 PreToolUse hook 때문에 kit가 돌지 못함); 차례 중 사건만 보기(SessionEnd hook은 사건으로 나오지 않음).
- Because: D9(kit와 내장 것만), 작업 노트(kit 0.5.2는 플러그인 hook을 싣는다), E11.
- You would notice it is wrong if: 새 kit 버전에서 레포 몫이 "kit의 것이 아닌 hook"으로 멈춘다(그 kit의 hook 적는 방식이 바뀜).
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs (kit 0.5.2 hooks, E11)

D28. 허용 목록(H2, D3)의 주소는 `api.anthropic.com`, `registry.npmjs.org`, 그 레포 주소의 Git 호스트이고 443 포트만이다. kit 컨테이너의 claude는 필수가 아닌 통신(원격 측정·오류 보고·업데이트 확인)을 끈다. 한 차례는 2시간, kit 컨테이너는 메모리 4 GB·CPU 2개다.   Status: accepted
- Chosen: 위와 같다.
- Instead of: Anthropic의 다른 주소까지 열기; 차례 시간 제한 없음.
- Because: H2("Claude API, 회사 GitHub, npm 레지스트리"). 한 차례에 kit가 만들기·QA·리뷰까지 할 수 있다.
- You would notice it is wrong if: kit 세션이 Claude 주소에 닿지 못해 멈추거나, 큰 작업의 차례가 "시간 안에 차례를 끝내지 못해 멈췄습니다"로 끝난다.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs (proxy, E3/E4/E5)

D29. 실행 Office의 kit 레인은 claim tick마다 그 레포의 링크로 레포 몫을 묻고, 차례와 머지는 백그라운드에서 한 번에 하나만 돌린다. 리스는 1분마다 heartbeat로 유지하고, PL이 차례를 가진 동안은 heartbeat만으로 차례가 돌아왔는지 본다. kit 차례가 도는 동안에도 같은 tick의 다른 일(기획 단계, 레포 나누기, Story 검사·머지, Task 가져가기)은 그대로 돈다.   Status: accepted
- Chosen: 위와 같다. kit 차례나 머지가 도는 동안 Office는 일하는 중이라 재시작·버전 바꾸기를 기다린다. kit 차례는 Task 실행과 같은 VM에서 동시에 돌 수 있다(4 GB·CPU 2개, D28).
- Instead of: claim tick 안에서 차례를 끝까지 기다리기(최대 2시간 동안 다른 일이 멈춤); Task 실행과 kit 차례를 한 번에 하나로 묶기(Task가 이어지면 kit 차례가 밀림).
- Because: E3("몇 분 안에 첫 말"), D28(한 차례 2시간), E9(Mac이 켜지면 이어서).
- You would notice it is wrong if: kit 차례가 도는 동안 같은 Mac의 Task·Story 검사가 멈추거나, Task와 kit 차례가 함께 돌 때 VM 메모리가 모자라 둘 중 하나가 실패한다.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs (E3/E4), tests/team-office.test.mjs (T7 claim tick)

D30. Office가 스스로 시작하는 차례(PL의 다시 하기, 차례 중에 Office가 꺼졌다 켜짐)는 kit 세션이 이미 시작됐으면 "Office: 앞 차례가 끝나지 못해 이어서 합니다. 멈춘 곳부터 이어서 하세요."와, 끝나지 못한 차례에 PL이 보낸 말이 있으면 그 말을 함께 보낸다. 그 글은 Office의 말로 대화에 남는다. 실패 이유는 첫 줄에 PL이 읽는 문장(실행기나 준비 단계의 문장), 다음 줄에 코드다. 허브가 답하지 않아 세션을 준비하지 못한 것은 실패로 알리지 않고 다음 tick에 다시 한다.   Status: accepted
- Chosen: 위와 같다. 차례 결과를 허브에 보내지 못하면 차례를 다시 돌리지 않고 같은 결과를 다음 tick에 다시 보낸다(최대 3번, 레포 나누기와 같다).
- Instead of: 다시 하기에 kit에 아무것도 보내지 않기(세션이 시작됐으면 claude에 보낼 말이 없다); PL의 말을 다시 보내지 않기(그 말이 claude에 닿지 못했을 수 있다).
- Because: 품질 기준 states("멈춤(이유와 다시 하는 법, 쓴 답은 남음)"), E9.
- You would notice it is wrong if: 다시 하기 뒤 kit가 같은 질문을 처음부터 다시 하거나, 실패 칸의 첫 줄이 PL이 무엇을 할지 말하지 않는다.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs (kitNudge, kitReport, a report sent again)

D31. 수락한 레포 몫(D7)은 수락 차례가 끝나면 허브에 accepted를 알리기 전에 브랜치부터 올린다. 작업 사본의 이력은 네트워크 없는 컨테이너의 git이 bundle로 꺼내고, Office는 그 파일만 자기 저장소로 받아 사람의 git 로그인으로 `<kit 브랜치>-<몫 id 앞 8자>`(kit 브랜치가 없거나 기준 브랜치면 `kit/<몫 id 앞 8자>`)에 강제 없이 push한다. PR은 제목 "<Story 제목> · <레포>", 한국어 본문으로 열고, 수락한 커밋 그대로(--match-head-commit) merge commit으로 머지한다. 머지된 몫과 취소된 기획의 몫은 그 Mac의 세션 폴더(작업 사본)를 지운다.   Status: accepted
- Chosen: 위와 같다. 머지가 거절되면(보호 규칙, 필요한 리뷰·검사) PR 주소와 gh의 이유로 머지 실패가 되고 PL의 다시 하기가 같은 PR을 다시 머지한다. 머지에 실패한 몫의 작업 사본은 다시 하기를 위해 남는다.
- Instead of: kit 브랜치 이름 그대로(두 기획의 kit가 같은 `story/<slug>`를 쓰면 두 번째 push가 거절됨); 머지 때 push(다음 레포 몫의 Office가 그 커밋을 받지 못함, F5); Office가 작업 사본 폴더에서 git을 돌려 push(D25).
- Because: D7, D18(수락하면 머지를 기다리지 않고 다음 몫 시작), D25, E5.
- You would notice it is wrong if: 수락했는데 다음 레포 몫이 "앞 레포 …의 수락 커밋을 받지 못했습니다"로 멈추거나, GitHub에 그 레포 몫의 브랜치·PR이 없다.
- To reverse: costly (GitHub에 남은 브랜치와 머지)
- Kept true by: tests/team-kit-lane.test.mjs (E5, D7 on real git), tests/team-kit-session.test.mjs (F6 … exportHead)

D32. F6를 이렇게 만든다: 리뷰 파일이 없고, 승인을 기다리는 계획이 없으며(계획 파일이 없거나 `Status: Approved (small…`), 차례가 끝날 때 kit 컨테이너 안의 `git status`가 깨끗하고, 기준 커밋 뒤에 커밋이 있으면 그 차례의 kit 말을 최종 리뷰로 본다. 그 리뷰의 경로 칸은 "kit의 보고(최종 리뷰 파일 없음)"이다. 그 리뷰에 PL이 수락하면 그 차례의 커밋으로 accepted가 되고 리뷰 글은 PL이 본 그대로 남는다. 다음 레포 몫의 첫 요청에는 그 보고 글이 16 KiB까지 들어간다.   Status: accepted
- Chosen: 위와 같다. 중간·큰 계획이 승인되어 만드는 중인 차례는 커밋이 있어도 `building`이다(그 kit는 최종 리뷰 파일을 쓴다).
- Instead of: 승인된 모든 계획에 같은 규칙(중간 작업이 만드는 중에 질문하면 최종 리뷰로 잘못 읽음); 작은 작업을 kit 기획에서 빼기.
- Because: F6 답(작은 작업과 계획 없는 직접 진행), E4, E5, D5.
- You would notice it is wrong if: 작은 작업이 끝났는데 수락 버튼이 안 보이거나, 중간 작업이 만드는 중에 수락 버튼이 나온다.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs (F6), tests/team-kit-lane.test.mjs (F6)

D33. F5를 이렇게 만든다: 허브의 레포 몫 기록에서 앞 레포마다 허브가 가진 레포 주소(`host/path`, 소문자)를 함께 준다. 실행 Office는 자기 레포가 아니면 `https://<주소>.git`에서 수락 커밋을 사람의 git 로그인으로 받는다. 받지 못하면 "이 Mac의 git 로그인으로 앞 레포 <이름>의 수락 커밋 <7자리>을 받지 못했습니다: <git의 이유>. 앞 레포 몫의 머지 결과를 확인한 뒤 다시 하기를 누르세요."로 멈춘다.   Status: accepted
- Chosen: 위와 같다(허브는 이미 Story 머지 때 레포 주소를 Office에 보낸다).
- Instead of: 그 레포의 링크가 있는 Office만 실행하기; 커밋만 이름으로 알리고 코드는 넣지 않기(D2와 어긋남).
- Because: F5 답, D2, E5.
- You would notice it is wrong if: be와 fe의 담당자가 다른 Story에서 fe 몫이 "레포 be의 주소를 모릅니다"로 멈춘다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E5, E7), tests/team-kit-session.test.mjs (prepare says which earlier repo)

D34. kit 기획은 옛 기획이 보이던 곳에 같은 모양으로 보인다(F4): 보드 기획 중 칸과 /tasks의 기획 중 줄에 "웹 기획" 카드, /me 내가 쓰는 Story에 한 줄. 카드의 말은 도는 레포 몫의 단계(kit 대화 · 계획 승인 대기 · 만들고 확인 · 최종 리뷰 · 멈춤 등, 그 밖에는 기획 상태: 나누기 대기 · 나누기 확인)이고 그 레포 이름("app-be 레포 몫")이 붙는다. PL의 확인할 것에는 레포 나누기가 이대로 시작을 기다릴 때, 레포 몫이 PL의 답·계획 승인·최종 리뷰를 기다릴 때, 그리고 옛 기획처럼 멈췄을 때(레포 나누기 실패, 레포 몫 실패) 한 줄씩 들어간다.   Status: accepted
- Chosen: 위와 같다. 다른 팀원에게는 PL을 기다리는 카드가 "진행 중" 색(run)이고, 멈춘 카드는 누구에게나 멈춤 색이다(옛 기획과 같음). 같은 시각에 바뀐 /me 줄은 옛 기획 다음에 kit 기획 순이다.
- Instead of: 카드에 기획 상태만("진행 중") 쓰기(PL이 무엇을 할 차례인지 보드에서 모름); 멈춘 것은 넣지 않기(옛 기획은 멈추면 확인할 것에 들어갔다).
- Because: Unchanged("보드에 있는 Story는 지금처럼 보인다"), F4(옛 경로에서는 새 기획이 보드와 /me에 보였다), H5(답·승인·리뷰는 PL만).
- You would notice it is wrong if: kit가 PL에게 묻는데 PL의 보드 확인할 것에 그 기획이 없거나, PL이 아닌 팀원의 확인할 것에 남의 kit 기획이 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (F4)

D35. 얕은 사본(`git clone --depth`)도 kit 출처가 된다: 허브는 그 사본의 얕은 기록을 그대로 받아(`--update-shallow`), D1의 "버전이 바뀐 커밋"은 사본에 있는 기록 안에서만 찾는다. 허브의 kit 캐시가 얕아진 뒤 출처가 전체 기록을 주면 다시 깊게 받는다(`--unshallow`).   Status: accepted
- Chosen: 위와 같다. 매 확인은 기본 브랜치를 먼저 지운 받는 칸(`refs/kit/incoming`)에 받고, 받지 못했으면(git이 0으로 끝나도) "kit 저장소의 기본 브랜치(HEAD)를 받지 못했습니다: <git의 말>"로 실패한다.
- Instead of: 얕은 출처를 거절하고 이유만 보이기(QA의 "시험용 kit 사본"이 흔히 얕은 사본); 허브가 늘 `--depth`로 받기(전체 출처에서도 D1이 500커밋까지 못 봄).
- Because: E7("kit 저장소에 새 버전이 생김"), D10(QA는 로컬 사본을 출처로 둠), T10.
- You would notice it is wrong if: 깊이 1인 사본을 출처로 두고 허브를 띄웠는데 새 Story 화면이 "kit <버전>으로 진행합니다" 대신 "아직 kit를 받지 못했습니다"에 머문다. 얕은 사본에서 버전을 바꾼 커밋이 사본 밖에 있으면 허브는 사본의 가장 오래된 커밋을 그 버전으로 고정한다(같은 버전의 파일).
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(a shallow copy as the source)

D36. 허브가 아직 kit를 하나도 받아들이지 않았는데 확인이 실패하면, 새 Story 화면의 "아직 kit를 받지 못했습니다" 아래에 "허브가 kit 저장소를 확인하지 못했습니다: <이유>. 허브 관리자는 kit 출처(PAZMO_HUB_KIT_SOURCE)와 고정(PAZMO_HUB_KIT_PIN)이 맞는지, 허브에서 그 저장소에 닿는지 확인하세요. …"가 보인다.   Status: accepted
- Chosen: 위와 같다. <이유>는 허브가 남긴 마지막 실패(git의 fatal·error·warning 줄, 또는 고정 커밋을 못 찾음 같은 허브의 문장, 500자까지; git의 말에는 출처 주소나 경로가 들어가며, 출처에는 사용자 정보를 넣을 수 없다(D10))이고, 새 Story 화면을 여는 누구에게나 보인다. kit를 받아들인 뒤의 실패는 지금처럼 화면에 말하지 않고 지금 kit로 돈다.
- Instead of: 허브 관리자에게만 보이기(새 Story 화면을 여는 PL이 관리자에게 그대로 전할 수 있어야 함); 로그에만 남기기(지금, 관리자가 이유를 모름).
- Because: T10("관리자가 고칠 수 있는 이유"), D10(처음 확인 전 문장은 그대로).
- You would notice it is wrong if: 출처 주소를 틀리게 두고 허브를 띄운 뒤 새 Story 화면에 이유 줄이 없거나, kit가 이미 있는데 일시적인 실패로 이유 줄이 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit.test.mjs(a check that fails before any kit was accepted)

D37. F7을 이렇게 만든다: 수락한 레포 몫의 머지가 실패하면, 기획이 끝났든(모두 수락) 다음 레포 몫이 돌든, 보드·/tasks·/me 카드의 말은 "머지 실패"(멈춤 색, 그 레포 이름)이고, PL의 확인할 것에는 "머지 실패" 줄과, 도는 레포 몫이 PL을 기다리면 그 줄도 함께 들어간다. PL이 다시 하기를 누르면 끝난 기획은 보드와 /me에서 빠진다.   Status: accepted
- Chosen: 위와 같다. 확인할 것의 문장은 "수락한 레포 몫의 머지가 실패했습니다. 기획 화면에서 이유를 읽고 다시 하기를 누르세요."이고, 머지 실패가 여럿이면 카드는 순서가 앞선 레포를 말한다.
- Instead of: 카드에는 도는 레포 몫의 단계를 그대로 두고 확인할 것에만 넣기(보드에서 멈춘 것이 안 보임); 끝난 기획만 남기기(돌고 있는 기획에서는 다음 몫이 가림, F7).
- Because: F7(옛 흐름은 머지 실패를 PL에게 보였다), D34(멈춘 것은 멈춤 색, 확인할 것에 한 줄).
- You would notice it is wrong if: 수락한 레포 몫의 머지가 실패했는데 PL의 보드 확인할 것에 "머지 실패"가 없거나, 다시 하기 뒤에도 끝난 기획이 보드에 남는다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (F7)

D38. 레포 몫 칸의 "만들고 확인"은 차례가 끝나기 전에 보인다: PL이 **계획 승인**을 누르면 허브가 그 몫을 바로 `building`으로 두고, 차례가 도는 동안 실행 Office가 kit의 파일을 20초마다 읽어 만드는 중이면 한 번 `kit-share-progress`로 알린다. 만드는 중은 승인된 계획(작은 작업의 `Approved (small, not asked)` 포함), 또는 계획 파일 없이(kit의 직접 진행) 기준 커밋 뒤 커밋이나 바뀐 파일(kit 컨테이너 안의 `git --no-optional-locks status`)이 있을 때다. 허브는 시작 대기·kit 대화·계획 승인 대기인 몫만 `building`으로 바꾸고, 차례는 Office에 남으며, 최종 리뷰 차례는 바꾸지 않는다. 차례 끝의 보고가 그 뒤 단계를 정한다.   Status: accepted
- Chosen: 위와 같다. kit 글은 읽지 않는다(D5). PL이 계획 승인 대기에서 보내기로 답한 차례도 kit 파일이 승인된 계획을 보이면 `building`이 된다.
- Instead of: 차례 끝에만 단계를 바꾸기(kit 0.5.3은 만들기·확인·최종 리뷰를 한 차례에 해 "만들고 확인"이 보이지 않음, 라이브 QA E4); 계획 승인만 `building`으로(작은 작업과 직접 진행은 여전히 보이지 않음); kit의 "작은 작업(바로 진행)" 줄을 읽기(허브·Office가 kit 글을 해석하게 됨).
- Because: E4("계획 승인을 눌러야 '만들고 확인'으로 바뀌고", "작은 작업은 … 줄 뒤 바로 '만들고 확인'으로"), D5, D16(수락은 `review` 차례에서만 받으므로 최종 리뷰 차례는 그대로).
- You would notice it is wrong if: 계획 승인을 누른 뒤나 작은 작업이 만드는 동안 칸이 "계획 승인 대기"·"kit 대화"에 머물거나, 승인 전 계획 차례에 "만들고 확인"이 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E4 progress, kit session), tests/team-kit-session.test.mjs (E4: while a turn runs), tests/team-kit-lane.test.mjs (E4), tests/hub-kit-plan-pages.test.mjs

## Flags
- F1 (T1, blocks nothing). The deployed Hub now needs a `git` binary and outbound access to the kit source (github.com). Whether the company Hub's build image has git and can reach github.com is not checked. Options: confirm at deploy time (O8); or set `PAZMO_HUB_KIT_SOURCE` to a mirror the Hub can reach. If neither holds, that Hub never gets a kit. → final review.
- F2 (T1, blocks nothing). E1 shows "kit 0.5.1" as an example; the public kit is at 0.5.2 now, so the page will read "kit 0.5.2로 진행합니다". Read the version in E1 as an example; QA may pin or seed a copy.
- F3 (T2, blocks nothing). A share's executor is fixed at 이대로 시작 (D14). If that member stops owning the repo or leaves the team before the share ends, no Office can take the share and it stays where it is; no example covers this. Options: leave it until an admin restores the owner (the PL can cancel); let the PL pick another owner for that share; re-pick the executor by the D14 rule when the share is next leased. → final review.
- F4 (T3, blocks nothing in E1–E11). Kit plans are not on the board (기획 중 column, 확인할 것) or on /me (내가 쓰는 Story): the PL reaches a kit plan by the redirect after 기획 시작 or by its `/plans/<id>` address only. No task lists them, and adding cards changes the board the plan keeps Unchanged. Options: add kit plan cards (`KitPlanBoard.projectPlans` / `myPlans` exist) to the board and /me as a new task; or leave it to a later Epic. → final review.
- F5 (T6, blocks E5 for a share whose executor does not own the earlier repo). The share record's earlier shares carry the repo's id, name and base branch but not its address, so an Office that has no link for an earlier repo cannot fetch that repo's accepted commit: `prepare` stops with "이 Office는 레포 <이름>의 주소를 모릅니다" (the usual case when be and fe have different owners). An earlier repo the member's own git login cannot read fails the same way. Options: the Hub adds each earlier repo's address to the share record (it already sends repo addresses to Offices for a Story finish); or the Office mounts nothing for such a repo and the first request only names the commit (the kit cannot read that code, against D2). → T7 or the person.
- F6 (T6, blocks E4's small path into E5). kit 0.5.x small work sets `Status: Approved (small, not asked)` and goes on to build, but writes no final review file (its step 6 is a five-line report and "the person merges"), so by D5 a small share stays `building` and never reaches `review` or `accepted`: the PL gets no 수락 and the next share never starts. Options: read a small plan whose turn ended with the kit branch committed as `review`, with the kit's report as the review text; let the PL accept from `building` when the plan says small; or leave small work out of kit plans. → the person.
  - F2 answered (2026-12-03): the person asked for kit 0.5.3 ("0.5.3으로 업뎃해"); the plan's E1 now names 0.5.3 as a correction. The Hub still shows whatever version it accepted.
  - F5 answered by the coordinator (2026-12-04): not a risks.md item and no scope change; it is how two parts of this branch talk. The Hub puts each earlier repo's address in the share record, and the executor Office fetches that accepted commit outside the kit container with its own git login (D2 kept: no token in the kit container). If that login cannot read the repo, the share stops with the reason. Built in T7.
  - F6 answered by the coordinator (2026-12-04): E4 and E5 already say small work goes straight to building and every share ends in a final review the PL answers. A turn that ends with no plan awaiting approval, a clean work tree and commits beyond the share's base, while the kit wrote no review file (small work, or the direct lane with no plan file), is the share's final review; its text is the kit's report as written. Built in T7.
- F7 (T9). A failed merge of an accepted share is not in the PL's 확인할 것 (a last share makes the plan done, and done plans are left out; a later running share hides it). Answered by the coordinator (2026-12-04): the old flow showed a failed merge to the PL, so this restores it — keep done plans with a failed merge in both lists and show 머지 실패 on the card and in 확인할 것. Fixed in step 4.
- F8 (T8, blocks nothing; already so before this work, on `team upload`, which O2 keeps as it is). The command's own refusal sentences still tell the PL to use `/story-qa`, a skill kit 0.5.x no longer has (src/team/upload.ts:95, 162, 182, 188). Options: (a) reword them to describe the story-qa shape and point a `/story` plan to the Hub web's 새 Story; (b) leave them until Epic 3 (O2). → final review, the person.
