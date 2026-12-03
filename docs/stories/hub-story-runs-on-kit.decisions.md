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

D13. 새 Story는 kit 기획으로 옛 `hub_plans`와 따로 저장한다: `hub_kit_plans`(기획) · `hub_kit_shares`(레포 몫, 정한 순서) · `hub_kit_messages`(kit·Office·PL의 말 그대로) · `hub_kit_plan_events`(성공 지표가 세는 일). 옛 기획은 `hub_plans`에 그대로 남는다.   Status: proposed
- Chosen: 새 표 넷과 `KitPlanBoard`(`src/hub/kit-plan-store.ts`). Office는 새 링크 경로 `kit-split-*`(PL Office의 레포 나누기)와 `kit-share-*`(실행 Office의 kit 세션)로 일한다(`src/hub/kit-plan-protocol.ts`).
- Instead of: `hub_plans`에 kind 열 더하기(상태 CHECK를 바꾸려면 표를 다시 만들어야 하고, 옛 Office가 `plan-next`로 새 기획을 가져가 옛 방식으로 돌린다).
- Because: E10·H3(옛 방식은 멈추고 데이터는 지우지 않음), E3~E5(레포 몫마다 대화가 따로).
- You would notice it is wrong if: 업그레이드 뒤 옛 기획 화면이 깨지거나, 새 Story가 옛 PM 질문으로 시작한다.
- To reverse: costly
- Kept true by: tests/hub-kit-plan-store.test.mjs

D14. 레포 몫의 실행 Office는 그 레포 담당자 중 PL이 아닌 사람(여럿이면 이름순 첫 사람)이고, PL만 담당자이면 PL이다. 직접 수행이면 모두 PL이다. 이대로 시작을 누를 때 정해져 그 몫이 끝날 때까지 바뀌지 않는다.   Status: proposed
- Chosen: 위와 같다. 레포 나누기 제안에도 같은 규칙으로 이름이 보인다.
- Instead of: PL이 몫마다 담당자를 고르기(계획에 없는 칸); 먼저 가져가는 담당자 Office가 맡기(kit 세션은 Office 하나에서 이어져야 한다).
- Because: E2("실행할 Office(담당자 이름…)"), E6. 새 Story를 시작하는 PL은 프로젝트의 모든 레포 담당자라서, "담당자"는 PL 말고 다른 담당자다.
- You would notice it is wrong if: 담당자가 둘 이상인 레포에서 그 일을 하지 않는 사람이 실행 Office로 보인다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (split proposal, 직접 수행)

D15. kit 기획은 시작할 때 허브의 지금 kit(버전과 커밋)를 기록하고, 그 기획의 모든 레포 몫이 그 kit로 돈다. 허브가 아직 kit를 받아들이지 않았으면 새 Story를 시작하지 못하고 "아직 kit를 받지 못했습니다. 허브가 kit 저장소를 확인하면 새 Story를 시작할 수 있습니다."를 받는다.   Status: proposed
- Chosen: 위와 같다.
- Instead of: 레포 몫마다 그 몫이 시작할 때의 kit(한 Story 안에서 계획·리뷰 틀의 버전이 섞임); kit 없이 시작해 기다리기.
- Because: E7("진행 중인 세션은 시작한 버전으로 끝까지"). E7의 "그다음 시작하는 kit 세션"은 새로 시작하는 Story의 세션으로 읽었다.
- You would notice it is wrong if: kit 새 버전이 나온 뒤 진행 중인 Story의 다음 레포 몫이 새 버전으로 돌거나, 새로 시작한 Story가 옛 버전으로 돈다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E5, E7)

D16. PL의 버튼은 kit의 말로 kit에 간다: 계획 승인 → "승인", 수락 → "수락", 고쳐서 수락 → "고쳐서 수락: <고칠 점>", 방향이 다름 → "방향이 다름: <예시나 범위>". 허브는 PL이 수락한 그 차례에서, 최종 리뷰 단계에서, kit 브랜치 커밋과 함께 온 `accepted`만 받는다.   Status: proposed
- Chosen: 위와 같다. 그 말은 PL의 말로 대화에 남는다.
- Instead of: Office가 버튼마다 말을 만들기(Office가 kit 글을 다루게 됨); Office가 보고한 accepted를 그대로 받기(kit 세션이 스스로 수락하면 다음 몫과 머지가 시작된다).
- Because: E4, E5, H5(최종 리뷰 답은 PL만), kit REVIEW.md "7 판단"의 말.
- You would notice it is wrong if: 수락을 눌렀는데 kit가 판단을 알아듣지 못했다고 말하거나, PL이 수락하지 않았는데 다음 레포 몫이 시작된다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (kit session)

D17. 한 차례에 PL의 말은 하나다: kit가 PL을 기다릴 때(대화·계획·만드는 중)만 보내기를 받고, 보내면 Office가 그 차례를 돌리는 동안은 받지 않는다. 최종 리뷰에는 세 판단으로만 답한다. PL의 모든 동작은 그 몫의 차례 번호를 함께 보내고, 다른 차례면 "그사이 기획이 바뀌었습니다"다.   Status: proposed
- Chosen: 위와 같다.
- Instead of: Office가 일하는 동안에도 말을 쌓기(kit 세션은 한 번에 입력 하나를 받는다).
- Because: E3, E4, 품질 기준 states("쓰는 중").
- You would notice it is wrong if: kit가 답하는 중에 PL이 쓴 말이 kit에 가지 않고 사라진다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (kit session)

D18. 다음 레포 몫은 앞 몫이 수락되면 머지를 기다리지 않고 시작하고, 앞 몫들의 수락 커밋·계획·최종 리뷰 글을 받는다. 머지 결과(PR 주소와 머지 커밋, 또는 실패 이유)는 몫마다 남고, 실패한 머지는 PL의 다시 하기로 다시 한다. 기획을 취소하면 수락 안 된 몫은 취소되고, 아직 하지 않은 머지도 하지 않는다.   Status: proposed
- Chosen: 위와 같다.
- Instead of: 머지가 끝난 뒤 다음 몫 시작(앞 레포의 CI를 기다리는 동안 다음 레포가 논다).
- Because: E5(수락하면 다음 레포 몫이 시작), D2(앞 레포의 수락된 커밋을 읽기 전용으로).
- You would notice it is wrong if: 앞 레포 머지가 실패했는데 그 사실이 기획 화면에 없다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs (E5, E7)

D19. 허브에 kit 기획이 있으면 새 Story 화면은 늘 kit 기획을 시작한다(제목 · 하고 싶은 일 · **직접 수행**, 위험도 없음). 옛 화면(위험도 보통·높음)은 kit 기획이 없는 허브에만 남고, 이미 있는 옛 기획은 `/plans/<id>`에서 옛 화면 그대로 보인다.   Status: proposed
- Chosen: 같은 주소(`/projects/<id>/new-story`, `POST /projects/<id>/plans`)가 kit 기획을 만든다. kit를 아직 받지 못했으면 적은 글을 그대로 둔 채 D15의 문장을 보인다.
- Instead of: kit 기획용 새 주소를 따로 두고 옛 새 Story 화면도 남기기(새 Story가 옛 엔진으로 시작될 길이 남음).
- Because: E1, D6, D13(새 Story는 kit 기획). 옛 기획 화면은 T4가 따로 멈춘다.
- You would notice it is wrong if: 새 Story 화면에 위험도가 보이거나, 시작한 Story가 PM 질문으로 시작한다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (E1, D6; plans made before the kit)

D20. 레포 나누기 확인은 스크립트 없는 한 폼이다: 프로젝트 레포마다 "이 레포 넣기" 체크, 순서 번호 고르기(1~레포 수), 할 몫 한 줄. AI 제안 레포가 먼저 체크된 채 제안 순서로 나오고, 나머지 레포는 체크 없이 아래에 "AI 제안에 없던 레포"로 나온다. 같은 번호는 화면 순서대로 둔다.   Status: proposed
- Chosen: 위와 같다. 거절된 확인(빈 줄 등)은 적은 그대로 돌아온다.
- Instead of: 끌어 놓기나 위·아래 버튼(스크립트가 필요하거나 버튼마다 화면을 다시 그림).
- Because: E2(빼기·더하기·순서), 품질 기준 keyboard·narrow(Tab만으로, 320px에서).
- You would notice it is wrong if: 순서를 바꿨는데 레포 칸이 바꾼 순서로 나오지 않는다.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs (E2, E6)

D21. 옛 방식 Story 멈춤은 허브가 kit 기획으로 처음 뜰 때 한 번만 정한다: 그때 초안이거나 열린 Story가 멈추고(`hub_old_way_since`에 그 시각, `hub_old_way_stories`에 그 Story들), 그 뒤 `team upload`로 올린 Story는 지금처럼 Task를 내준다. 멈춘 Story는 자동 가져가기·웹 작업하기·Story 검증을 내주지 않고, 이미 가져간 Task는 머지까지 가며 실패하면 맡은 사람이 다시 시도할 수 있다. 검증 중·승인 대기인 Story는 멈추지 않는다.   Status: proposed
- Chosen: 위와 같다. 화면 문장: "옛 방식으로 만든 Story입니다. 새 Task를 내주지 않습니다. 이미 가져간 Task는 끝까지 갑니다. 취소하고 새 Story로 다시 시작하세요."
- Instead of: 허브의 모든 옛 Story를 멈추기(업그레이드 뒤 올린 Story도 Task를 못 내줘 `team upload`가 쓸모없어짐, O2와 어긋남); 다시 시도까지 막기(맡은 사람의 실패한 Task가 PL이 풀 때까지 그 사람의 자리를 막음); 다 머지된 옛 Story는 검증까지 하기(D8의 "새 Task를 내주지 않고"와 어긋남).
- Because: H3("업그레이드 때 옛 방식으로 진행 중인 … 멈추고 새로 시작"), O2(`team upload`는 그대로), D8.
- You would notice it is wrong if: 업그레이드 뒤 `team upload`로 올린 Story의 Task를 아무도 가져가지 못하거나, 업그레이드 전에 열린 Story의 새 Task가 시작된다.
- To reverse: costly
- Kept true by: tests/hub-old-way.test.mjs (D8)

D22. 멈춘 옛 Story는 그 Story 화면에서 PL(또는 허브 관리자)이 취소한다. 머지 중인 Task(머지 잠금)가 있으면 "머지 중인 Task가 있습니다. 머지가 끝난 뒤 다시 취소하세요."로 거절한다.   Status: proposed
- Chosen: 멈춤 문장 아래 취소 폼(정말 취소합니다 체크). 같은 `/stories/<id>/cancel` 경로가 올린 초안 Story와 멈춘 옛 Story를 받는다.
- Instead of: 웹 취소 없음(지금 열린 Story에는 웹 취소가 없어 "취소하고"가 갈 곳이 없음).
- Because: E10의 "취소하고 다시 시작하세요", D8.
- You would notice it is wrong if: 멈춘 옛 Story 화면에 취소가 없거나, 다른 팀원 화면에 취소가 보인다.
- To reverse: cheap
- Kept true by: tests/hub-old-way.test.mjs (D8 page, cancel)

D23. 옛 기획 멈춤은 허브가 뜰 때마다 한다: 끝나지 않은 옛 기획은 실패와 E10 문장이 되고, 화면은 그 문장과 펼친 취소만 보인다(다시 시도 없음). 이미 다른 이유로 실패한 옛 기획은 그 이유 뒤에 E10 문장을 보이고 다시 시도가 없다. Story가 이미 열린 나누는 중 기획은 실패 대신 그 Story로 열림이 된다(취소했을 때와 같음).   Status: proposed
- Chosen: 위와 같다. 실패 기록의 단계(`from`)는 그 기획이 있던 Office 단계(대기·설계·나누기)다.
- Instead of: 다른 이유로 실패한 옛 기획에 다시 시도를 남기기(옛 엔진으로 다시 돎); 열린 Story가 있는 기획도 실패로 두기(취소를 누르면 그제야 열림이 됨).
- Because: H3, D8, E10.
- You would notice it is wrong if: 업그레이드 뒤 옛 기획 화면에 다시 시도가 보이거나, 옛 기획이 다시 질문한다.
- To reverse: costly (멈춘 기획의 원래 상태는 `hub_plan_events`의 old_way 기록에 남는다)
- Kept true by: tests/hub-old-way.test.mjs (E10)

D24. 레포 나누기는 PL Office가 새 역할 `split`(`assets/roles/split.md`, `upstream/skills.lock.json`에 digest로 고정) 한 턴으로 만들고, PM 역할의 실행기 선택으로 돈다. 출력은 레포마다 200자 이하 한 줄, 요청이 한국어면 한국어 줄(아니면 한글 없는 줄), 배열 순서가 실행 순서, 기획의 레포만 한 번씩, 1개 이상이어야 받는다. 어긋나면 두 번째 턴 없이 "AI의 답을 읽지 못했습니다. 다시 시도하세요."와 어긴 규칙으로 실패하고 PL이 다시 시도한다. 읽기 전용 스냅샷은 PL Mac의 `<데이터>/team/kit-splits/<기획 id>/`에 남는다.   Status: proposed
- Chosen: 위와 같다. 실행기 준비 안 됨·레포 연결 없음 등의 실패 문장은 기존 기획 단계(`src/team/planner.ts`)의 문장을 그대로 쓴다.
- Instead of: 레포 나누기용 실행기 설정을 따로 두기(설정 화면에 칸이 늘어남); Lead처럼 거절 이유를 붙여 한 번 더 돌리기(실패까지 최대 20분); 허브 한도(500자)만 보기.
- Because: D4, E2("레포마다 그 레포에서 할 몫 한 줄, 순서"). 한 줄이 짧아야 레포 나누기 폼에서 한눈에 읽힌다.
- You would notice it is wrong if: 한국어로 적은 요청의 레포 나누기가 자주 "AI의 답을 읽지 못했습니다"로 멈추거나, 제안 줄이 영어로 나온다.
- To reverse: cheap
- Kept true by: tests/team-kit-splitter.test.mjs (E2, strict output), tests/team-office.test.mjs (T5 claim tick)

## Flags
- F1 (T1, blocks nothing). The deployed Hub now needs a `git` binary and outbound access to the kit source (github.com). Whether the company Hub's build image has git and can reach github.com is not checked. Options: confirm at deploy time (O8); or set `PAZMO_HUB_KIT_SOURCE` to a mirror the Hub can reach. If neither holds, that Hub never gets a kit. → final review.
- F2 (T1, blocks nothing). E1 shows "kit 0.5.1" as an example; the public kit is at 0.5.2 now, so the page will read "kit 0.5.2로 진행합니다". Read the version in E1 as an example; QA may pin or seed a copy.
- F3 (T2, blocks nothing). A share's executor is fixed at 이대로 시작 (D14). If that member stops owning the repo or leaves the team before the share ends, no Office can take the share and it stays where it is; no example covers this. Options: leave it until an admin restores the owner (the PL can cancel); let the PL pick another owner for that share; re-pick the executor by the D14 rule when the share is next leased. → final review.
- F4 (T3, blocks nothing in E1–E11). Kit plans are not on the board (기획 중 column, 확인할 것) or on /me (내가 쓰는 Story): the PL reaches a kit plan by the redirect after 기획 시작 or by its `/plans/<id>` address only. No task lists them, and adding cards changes the board the plan keeps Unchanged. Options: add kit plan cards (`KitPlanBoard.projectPlans` / `myPlans` exist) to the board and /me as a new task; or leave it to a later Epic. → final review.
