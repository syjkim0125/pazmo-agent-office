# Decisions: kit 기획의 남은 여섯 곳 다듬기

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

D1. A turn's earlier kit messages travel as a new optional `before` list beside `message` in `kit-share-report`, and the Hub keeps each as its own kit message row, in order, before the last one     Status: proposed
- Chosen: `before: string[]` (the main thread's messages with words before the last, in order, verbatim); `message` stays the last one, which the stage reading (F6 report as the final review) keeps using. The Hub stores request, then each `before`, then `message`, all `kind: kit`, and records a `kit_messages` event `{turn, count}`. An older Office sends no `before` (the box shows the last message only, as today); an older Hub ignores `before` (same). A `before` without `message` is refused.
- Instead of: replacing `message` with one joined text (one box entry, and the F6 review text would carry the 작은 작업 line); a `messages` list replacing `message` (an older Hub would refuse the report as missing its message).
- Because: E1 shows the 작은 작업 line and the report as the kit wrote them, in order, and the link stays compatible both ways during a rollout.
- You would notice it is wrong if: a small-work share's box shows only the report, or shows the 작은 작업 line inside the final review text.
- To reverse: cheap (rows already stored stay as separate kit messages)
- Kept true by: tests/hub-kit-plan-store.test.mjs "S1a, E1", tests/hub-kit-plan-pages.test.mjs "S1a, E1", tests/team-kit-lane.test.mjs "S1a, E1", tests/team-kit-session.test.mjs "S1a, E1"

D2. At most 200 earlier messages and 128 KiB of them per turn reach the Hub; past that the Office sends the first ones that fit and leaves the rest out     Status: proposed
- Chosen: `KIT_PLAN_LIMITS.kitBeforeMax` 200 and `kitBeforeBytes` 131072; the Office keeps whole messages from the first and stops at the first one that does not fit (no gap in what the box shows); the Office log says how many were left out. The last message is always sent.
- Instead of: keeping the latest ones (would drop the 작은 작업 line, which comes first); raising the Hub's 1 MiB link body limit.
- Because: a report already may carry a 128 KiB message, a 128 KiB request and 256 KiB plan and review files inside the 1 MiB link body; E1's line is the turn's first words.
- You would notice it is wrong if: a long turn's box stops partway through the kit's narration and jumps to its report (the Office log line "left out past the Hub's limits" says it happened).
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "kitReport and kitBefore", tests/hub-kit-plan-store.test.mjs "S1a, E1"

## Flags
