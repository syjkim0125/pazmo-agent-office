# Decisions: 끝난 기획을 완료 칸에 두고, 7일 뒤 보관함으로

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

D1. 끝난 kit 기획의 끝난 시각은 `done` 이벤트와 마지막 머지 중 늦은 쪽이다      Status: accepted
- Chosen: 저장된 `hub_kit_plan_events`의 `done` 이벤트(마지막 레포 몫 수락)와 레포 몫 머지 기록(`merge.at`) 중 늦은 시각. 머지 실패를 다시 해서 나중에 머지되면 그때부터 7일 완료 칸에 있다
- Instead of: `done` 이벤트만(머지 실패를 일주일 뒤에 다시 해 머지하면 완료 칸을 건너뛰고 바로 보관함으로 감); 새 열 추가
- Because: E1은 "수락·머지됨"을 끝남으로 보고, E4의 머지 실패 기획이 다시 머지되면 완료 칸에 보여야 사라졌다는 Why가 되풀이되지 않는다
- You would notice it is wrong if: 머지 실패를 다시 해서 머지된 오래된 기획이 완료 칸에 7일 동안 보이지 않고 바로 보관함에 있다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D2. 취소된 kit 기획은 취소한 때부터 바로 보관함에 있다(7일을 기다리지 않음)      Status: accepted
- Chosen: 취소 즉시 보관함(`archivedPlans`)에, 끝난 날짜는 `cancelled` 이벤트 시각
- Instead of: 취소 후 7일이 지나야 보관함에(그 7일 동안 어디에도 안 보임)
- Because: E8은 취소된 기획이 보드에 나오지 않는다고 하므로, 7일을 기다리면 Why의 "사라졌다"가 취소 기획에서 그대로 남는다
- You would notice it is wrong if: 방금 취소한 기획이 보관함에 없다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D3. 머지 보고가 아직 오지 않은 done 기획도 완료 칸에 넣는다(그 레포의 PR 링크 없이)      Status: accepted
- Chosen: 마지막 레포 몫이 수락되어 기획이 done이 되면 머지 보고 전이라도 완료 칸 목록(`recentPlans`)에 있고, 그 레포의 `prUrl`은 null
- Instead of: 머지가 모두 보고될 때까지 어디에도 두지 않음(지금처럼 잠깐 사라짐); 기획 중 칸에 둠(기획 중 칸은 Unchanged)
- Because: Why의 "사라졌다"를 머지를 기다리는 몇 분에도 만들지 않으려고; 기획 중 칸은 이 일의 Unchanged다
- You would notice it is wrong if: 수락 직후 완료 칸의 카드에 마지막 레포의 PR 링크가 잠깐 없다(머지 보고 뒤에 생긴다)
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D4. `hub_kit_plan_events(plan_id,kind,at)`에 인덱스를 더한다(열은 더하지 않음)      Status: accepted
- Chosen: 허브가 뜰 때 `CREATE INDEX IF NOT EXISTS hub_kit_plan_events_plan`; 끝난 시각을 기획마다 이벤트 표 전체를 훑지 않고 찾는다
- Instead of: 인덱스 없이(보드가 뜰 때마다 끝난 기획 수 × 이벤트 수만큼 읽음); 기획 표에 끝난 시각 열 추가(저장 데이터 변경)
- Because: Success after launch의 "Must not get worse: 보드가 뜨는 시간"
- You would notice it is wrong if: 끝난 기획이 많은 허브에서 보드가 눈에 띄게 늦게 뜬다
- To reverse: cheap (DROP INDEX; 데이터는 바뀌지 않음)
- Kept true by: nothing

D5. 완료 칸은 7일 안에 끝난 옛 Story와 kit 기획을 한 줄로 끝난 시각 최신순에 두고, 지금의 "최근 5개 + 이전 완료 보기" 접기를 둘 다에 그대로 쓴다      Status: accepted
- Chosen: 옛 Story(끝난 시각 = `finishedAt`)와 kit 기획(`FinishedKitPlan.finishedAt`)을 섞어 최신순, 위 5개는 보이고 나머지는 "이전 완료 보기" 안에; 칸 머리 수는 둘을 합한 수
- Instead of: kit 기획은 접지 않고 모두 보임(칸이 길어짐); 접기를 없앰(E7 "지금처럼"과 어긋남)
- Because: E1 "끝난 시각이 최근인 것이 위", E7 "7일 안에 끝난 옛 Story는 지금처럼 완료 칸에"
- You would notice it is wrong if: 7일 안에 끝난 것이 6개 이상인 프로젝트에서 kit 기획이 "이전 완료 보기" 안에 접혀 있어 바로 안 보인다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E1, E2, E5: ...", tests/hub-board-page.test.mjs "the 완료 column shows the five newest done Stories and folds the rest"

D6. "보관함 보기(<n>)"는 0이어도 보이고, n은 그 프로젝트의 보관함 전체 수(내 Story만과 무관), 링크는 `/archive#archive-<프로젝트>`; 보관함 페이지는 필터 없이 보관된 것이 있는 프로젝트만 보인다      Status: accepted
- Chosen: 완료 칸 맨 아래에 늘 링크; n = 그 프로젝트의 보관된 옛 Story + 보관된 kit 기획(완료·취소); n이 0이면 `/archive`로. 보관된 kit 기획만 있는 프로젝트도 보드에 칸을 그려 링크가 보이게 함(내 Story만일 때는 아님). `/archive`에 내 Story만·프로젝트 칩은 없음
- Instead of: n이 0이면 링크 숨김(빈 보관함 화면 E3에 갈 길이 없음); n을 내 Story만에 맞춰 셈(링크가 가는 페이지의 수와 달라짐)
- Because: E2, E3(빈 상태도 보여야 함), Why의 "찾아갈 길이 없다"
- You would notice it is wrong if: 보관함 보기(3)을 눌렀는데 그 프로젝트 아래 3개가 아니다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E3, E8: ...", tests/hub-board-page.test.mjs "kit-plans-done-archive E7: ..."

D7. PR 링크는 "<레포> PR #<번호>"로 쓰고, https 머지 PR이 없는 레포(머지 보고 전, 취소 전 수락 안 됨)는 카드에서 빠진다      Status: accepted
- Chosen: 저장된 `prUrl`이 https일 때만 그대로 링크, 글자는 주소 끝 `/pull/<n>`에서 번호를 읽고 없으면 "<레포> PR"; 취소된 기획도 취소 전에 머지된 레포가 있으면 그 PR 링크를 보인다
- Instead of: 머지 전 레포를 "머지 중"처럼 새 말로 보임(계획에 없는 말); 링크 글자를 주소 그대로(화면 읽기 프로그램이 긴 주소를 읽음)
- Because: E1, E3 "레포마다 머지된 PR 링크", D3
- You would notice it is wrong if: 머지된 레포의 PR 링크가 카드에 없다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E1, E2, E5: ...", "...escape every stored value..."

D8. Story 보드의 프로젝트 칩 수는 보관된 Story를 빼고 7일 안에 끝난 kit 기획을 더한다; 모든 Task(`/tasks`)는 그대로(보관된 Story의 레인도 남음)      Status: accepted
- Chosen: `/` 칩 = 보이는 Story(보관 아님) + 웹 기획 + 진행 중 kit 기획 + 7일 안 kit 기획; `/tasks` 칩·레인은 지금과 같음
- Instead of: 칩 수를 지금처럼 모든 Story로(완료 칸에 안 보이는 것까지 셈); `/tasks`에서도 보관된 Story 레인을 뺌(계획 밖)
- Because: 칩은 "필터 아래 보이는 Story 수"(D44); E7은 보드의 완료 칸만 말함
- You would notice it is wrong if: Story 보드 칩의 수가 그 프로젝트 칸들에 보이는 카드 수와 다르다
- To reverse: cheap
- Kept true by: nothing

D9. `/me`의 "내가 쓰는 Story"에서 7일 안에 끝난 kit 기획은 진행 중 기획과 한 목록에 끝난 시각으로 자리 잡고, 둘째 줄은 프로젝트 이름만이다      Status: accepted
- Chosen: 진행 중 웹·kit 기획(바뀐 시각)과 끝난 kit 기획(`FinishedKitPlan.finishedAt`)을 섞어 최신순; 끝난 기획은 제목(기획 화면 링크), "완료"(done 색), 프로젝트 이름. 수는 자르지 않음(7일 창이 자름)
- Instead of: 끝난 기획을 목록 맨 아래에 따로(오래된 진행 중 기획보다 아래로 밀림); 둘째 줄에 레포나 PR 링크(`/me`의 진행 중 기획 줄과 모양이 달라짐, PR은 보드 완료 칸에 있음)
- Because: E9 "내가 쓰는 Story에 완료로", F4 목록이 이미 바뀐 시각 최신순
- You would notice it is wrong if: 방금 끝난 기획이 `/me`에서 며칠 전 바뀐 진행 중 기획보다 아래에 있다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "kit-plans-done-archive E9: ..."

## Flags
