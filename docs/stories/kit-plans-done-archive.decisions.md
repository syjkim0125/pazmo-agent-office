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

D1. 끝난 kit 기획의 끝난 시각은 `done` 이벤트와 마지막 머지 중 늦은 쪽이다      Status: proposed
- Chosen: 저장된 `hub_kit_plan_events`의 `done` 이벤트(마지막 레포 몫 수락)와 레포 몫 머지 기록(`merge.at`) 중 늦은 시각. 머지 실패를 다시 해서 나중에 머지되면 그때부터 7일 완료 칸에 있다
- Instead of: `done` 이벤트만(머지 실패를 일주일 뒤에 다시 해 머지하면 완료 칸을 건너뛰고 바로 보관함으로 감); 새 열 추가
- Because: E1은 "수락·머지됨"을 끝남으로 보고, E4의 머지 실패 기획이 다시 머지되면 완료 칸에 보여야 사라졌다는 Why가 되풀이되지 않는다
- You would notice it is wrong if: 머지 실패를 다시 해서 머지된 오래된 기획이 완료 칸에 7일 동안 보이지 않고 바로 보관함에 있다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D2. 취소된 kit 기획은 취소한 때부터 바로 보관함에 있다(7일을 기다리지 않음)      Status: proposed
- Chosen: 취소 즉시 보관함(`archivedPlans`)에, 끝난 날짜는 `cancelled` 이벤트 시각
- Instead of: 취소 후 7일이 지나야 보관함에(그 7일 동안 어디에도 안 보임)
- Because: E8은 취소된 기획이 보드에 나오지 않는다고 하므로, 7일을 기다리면 Why의 "사라졌다"가 취소 기획에서 그대로 남는다
- You would notice it is wrong if: 방금 취소한 기획이 보관함에 없다
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D3. 머지 보고가 아직 오지 않은 done 기획도 완료 칸에 넣는다(그 레포의 PR 링크 없이)      Status: proposed
- Chosen: 마지막 레포 몫이 수락되어 기획이 done이 되면 머지 보고 전이라도 완료 칸 목록(`recentPlans`)에 있고, 그 레포의 `prUrl`은 null
- Instead of: 머지가 모두 보고될 때까지 어디에도 두지 않음(지금처럼 잠깐 사라짐); 기획 중 칸에 둠(기획 중 칸은 Unchanged)
- Because: Why의 "사라졌다"를 머지를 기다리는 몇 분에도 만들지 않으려고; 기획 중 칸은 이 일의 Unchanged다
- You would notice it is wrong if: 수락 직후 완료 칸의 카드에 마지막 레포의 PR 링크가 잠깐 없다(머지 보고 뒤에 생긴다)
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "kit-plans-done-archive: a finished plan's time, ..."

D4. `hub_kit_plan_events(plan_id,kind,at)`에 인덱스를 더한다(열은 더하지 않음)      Status: proposed
- Chosen: 허브가 뜰 때 `CREATE INDEX IF NOT EXISTS hub_kit_plan_events_plan`; 끝난 시각을 기획마다 이벤트 표 전체를 훑지 않고 찾는다
- Instead of: 인덱스 없이(보드가 뜰 때마다 끝난 기획 수 × 이벤트 수만큼 읽음); 기획 표에 끝난 시각 열 추가(저장 데이터 변경)
- Because: Success after launch의 "Must not get worse: 보드가 뜨는 시간"
- You would notice it is wrong if: 끝난 기획이 많은 허브에서 보드가 눈에 띄게 늦게 뜬다
- To reverse: cheap (DROP INDEX; 데이터는 바뀌지 않음)
- Kept true by: nothing

## Flags
