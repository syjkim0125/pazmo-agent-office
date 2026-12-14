<!-- Entry format:
D1. <the decision in one line>                               Status: proposed   (later: accepted | changed)
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->
# Decisions: share-pool-distribution

## Decisions

D1. A share's executor is picked when the share can start (the first share at 이대로 시작, a later one when the share before it is accepted), not for every share at 이대로 시작; once an Office takes it, it stays there.   Status: accepted
- Chosen: pick at the moment the share can start; fixed from then until the share ends.
- Instead of: every share's executor fixed at 이대로 시작 (hub-story-runs-on-kit D14, the way the code does it today); the first Office that asks takes it.
- Because: E3 needs the load at the time the share starts, not when the plan started; D14's reason (a kit session must stay on one Office) still holds after the pick (E9).
- You would notice it is wrong if: a later repo's share goes to someone who was busy when it started while another owner was free.
- To reverse: cheap
- Kept true by: tests to come (T1)

D2. "Load" is the number of the member's shares of that repo that are assigned and not finished: stages starting, talking, plan, building, review, and accepted with the merge not done, across every running plan; 3 is the cap.   Status: accepted
- Chosen: count of unfinished assigned shares of the same repo.
- Instead of: count of running kit turns; count across all repos.
- Because: the request is "같은 레포의 Story를 한 사람이 최대 3개"; S1a means held, not running (E4, E9).
- You would notice it is wrong if: a member shows 3 shares of a repo while the page says they can take another, or the cap stops at a share that has already merged.
- To reverse: cheap
- Kept true by: tests to come (T1)

D3. An owner may be picked when: still on the team, owns the repo, is not the PL (unless 직접 수행, or the PL is the repo's only owner, as today), the Mac reported within the offline window (S2), and the Office has the repo connected; owners whose Mac is off or who lack the repo are skipped while someone else can take it.   Status: accepted
- Chosen: skip owners who cannot run it now.
- Instead of: skip only Macs that are off (S2 as worded).
- Because: an owner without the repo connected waits like an owner whose Mac is off ("담당 X의 Office에 <repo>가 연결되지 않았습니다"); E6's purpose is that the share goes to someone who can start it.
- You would notice it is wrong if: a share goes to an owner whose Office says the repo is not connected while another owner has it.
- To reverse: cheap
- Kept true by: tests to come (T1)

D4. Ties go to the owner whose last assignment of this repo is the oldest (never assigned counts as oldest, then by name).   Status: accepted
- Chosen: least loaded, then longest since last assignment of this repo.
- Instead of: pure round robin in name order; random.
- Because: the person asked for round robin or least loaded; E3.
- You would notice it is wrong if: with equal loads the same owner gets two shares in a row while another owner waits.
- To reverse: cheap
- Kept true by: tests to come (T1)

D5. A share that no one has taken yet keeps the old rule's executor in `executor_member_id` and is marked unassigned in a new column, so a Hub rolled back to the previous version still runs it the old way (H2).   Status: accepted
- Chosen: old-rule executor kept + an assigned flag.
- Instead of: a nullable executor column (the previous Hub cannot read it).
- Because: H2.
- You would notice it is wrong if: after a rollback a waiting share has no Office.
- To reverse: cheap
- Kept true by: tests to come (T1)

D6. The load of D2 also counts a share whose turn failed (waiting for the PL's 다시 하기) and an accepted share whose merge failed (waiting for 다시 하기): both keep their executor and come back to them.   Status: accepted
- Chosen: failed turns and failed merges hold their place in the 3.
- Instead of: only the stages D2 lists (a failed share frees its place while it waits for 다시 하기).
- Because: E9: after 다시 하기 the share is that owner's again, so not counting it would let the owner reach 4.
- You would notice it is wrong if: an owner whose only shares of a repo all stopped on a failure gets no new share while another owner with more running shares does.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E4, E9, D2, D6"

D7. When no owner can take a share, the reason is `full` if some owner is on with the repo connected (they all hold 3), and `off` only if no owner is on with the repo connected (an owner without the repo connected counts as off, D3).   Status: accepted
- Chosen: `full` wins over `off` when the owners are a mix of full and off.
- Instead of: `off` wins; a third reason for the mix.
- Because: E4 and E6 name the two pure cases only; with an owner on and full, a share ending there starts it as surely as a Mac coming back.
- You would notice it is wrong if: the page says every owner holds 3 shares while an owner who holds fewer is off (or the other way round).
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E6, S2, D3, D7"

D8. An owner's Office asking the Hub for a repo's work (its lease call or a lease heartbeat on that repo's link) counts as that owner being on for that repo, besides its Mac's heartbeat; shares waiting for an owner are given out at every Office lease call and heartbeat, every Mac heartbeat, a share accepted, merged or cancelled, a split started, and the Hub's start.   Status: accepted
- Chosen: the asking Office counts as on; every one of those moments re-picks.
- Instead of: the Mac's heartbeat alone (S2 as worded); a timer on the Hub.
- Because: an Office linked with a connection string has no Mac to report, yet runs shares today (Unchanged); E4 and E6 ask for the pick within minutes of a share ending or a Mac coming back.
- You would notice it is wrong if: a share waits with "Mac이 모두 꺼져 있습니다" while an owner's Office is taking another share of that repo.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E6: over a real Hub" and "S6c" tests

D9. A 직접 수행 share goes only to the PL; if the PL no longer owns the repo it waits with no one able to take it (`no_owner`), instead of moving to another owner as the earlier handover rule did.   Status: accepted
- Chosen: the PL or no one.
- Instead of: the earlier rule (the repo's other owner when the PL left the repo).
- Because: E9 (직접 수행 Story의 몫이 PL 아닌 사람에게 가는 일 must not happen).
- You would notice it is wrong if: a 직접 수행 plan's repo box names an owner other than the PL.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E9, D9"

D10. The Office↔Hub contract for holding several shares: `kit-share-next` takes `held` (the share ids this Office instance holds on the link) and answers one more share, up to 3 live leases per Office instance and link, each with its own lease and heartbeat; without `held` the Hub keeps the old one-share-per-link answer, so an Office still on the previous version keeps working (one share at a time).   Status: accepted
- Chosen: an opt-in `held` list on the existing route; null in that mode ends none of the held leases.
- Instead of: a new route answering every held lease at once; changing the existing answer for every Office (an Office on the previous version would drop its share whenever a second one came back).
- Because: S1a, E5 (held 3, run one); Operability (members' Offices follow the Hub version, so for a while some run the previous one).
- You would notice it is wrong if: an owner's Office holds one share of a repo while the page shows its other shares of that repo as not taken, after the Office is on the new version.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E5, E9, D10, D11, D12", "share-pool-distribution D10, D12: an Office of the previous version", "share-pool-distribution D10, D11: over a real Hub"

D11. What the Office says runs now is stored on the share row (new column `running`: 1 its turn or merge runs, 0 held and not running, null no lease or an Office that never says), set by the heartbeat's `running`; true for one share sets the same Office instance's others to 0; it is cleared with the lease, set to 0 when a turn passes to the PL, and on the Hub start cleared on rows with no lease.   Status: accepted
- Chosen: a nullable column beside the lease, added with ALTER TABLE.
- Instead of: memory only (lost at every Hub restart until the next heartbeat); a separate "running" route.
- Because: E5 needs the Hub to tell "taken, behind another plan's turn" from "waiting for the Office to take it"; a Hub rolled back ignores the column (H2).
- You would notice it is wrong if: the E5 line names a plan whose turn has ended, or stays missing while the Office runs another plan's turn.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E5, E9, D10, D11, D12"

D12. `behind` on the share view (for T4's E5 line) names another plan only: with an Office that holds several shares, the share is taken (`leased`), has Office work (a turn, or an accepted share's merge), is not running, and the same Office instance runs another plan's share now, of any repo (the Office runs one at a time); with an Office of the previous version, the old S5a rule (not taken, same executor's Office holds another plan's share of the repo). A share behind another share of its own plan names nothing.   Status: accepted
- Chosen: a running share of the same Office instance, any repo, another plan.
- Instead of: only the same repo (misses a turn of another repo holding the Office); naming the own plan's share too (E5's line says 다른 기획).
- Because: E5; S1a runs one kit turn or merge at a time across the Office.
- You would notice it is wrong if: a taken share shows no wait line while the same Office runs another plan's turn, or shows one while it waits on the PL.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E5, E9, D10, D11, D12"

D13. When several held shares have Office work, the Office runs the one of the oldest plan first, by the plan's creation time the Hub now sends on the share (`plan.createdAt`, optional on the wire), then plan id and the share's place, as the Hub orders its leases; a share whose last job ended with no outcome the Hub heard (its session not ready yet, a report or merge result not sent) goes after the others until one is heard.   Status: accepted
- Chosen: oldest plan by the Hub's creation time, a stalled share last.
- Instead of: the order the Office took its leases (a share taken again after 다시 하기 would go behind newer plans); strict oldest plan first (a share that keeps failing to start holds every other share of the Office).
- Because: the task's "oldest plan first" and "a failed or finished share must not block the others" (S1a: one job at a time across the Office); E5's wait line names the plan that runs.
- You would notice it is wrong if: with two plans' shares on one Office both waiting on the Office, the newer plan's turn runs first while the older one could start, or a share that cannot start keeps the other plans' boxes on "다른 기획 … 차례를 마치면" for longer than a tick.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "share-pool-distribution E5, S1a" and "share-pool-distribution S1a: a share whose job gets nowhere"

D14. The Office asks each repo link for one more share at every claim tick, also while a job runs, listing what it holds; it tells the Hub at once (a heartbeat with `running: true`) when a job starts, and `running: false` at once when a job ends with no outcome; a held share waiting on the PL is polled by heartbeat only while nothing runs.   Status: accepted
- Chosen: one more share per link and tick, the running share told at job start.
- Instead of: take shares only when idle (a share behind another's turn would not be taken, so E5's line could not show); take up to 3 in one tick (more Hub calls each tick for an Office of the previous Hub version, which hands the same share back).
- Because: D12 names the wait only for a taken share, and E5 asks for the line while the other turn runs; D11's running is read from heartbeats.
- You would notice it is wrong if: a plan's box says it waits for the Office to take it while that Office runs another plan's turn for more than a claim tick or two.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "share-pool-distribution E5, S1a"; tests/team-office.test.mjs "hub-story-runs-on-kit E3 (T7)"

D15. The plan page's lines the plan does not give: a share no one can take now reads "실행 Office: 담당자 중 먼저 비는 사람" (no "지금이면"); a 직접 수행 share keeps "실행 Office: PL Office" and waits with its own lines: the PL holds 3 → "PL이 이 레포 몫을 3개 맡고 있습니다. 하나가 끝나면 시작합니다.", the PL no longer owns the repo (D9, also on a share the PL's Office held) → "직접 수행 기획은 PL Office만 실행하는데 PL이 이 레포 담당이 아닙니다. 관리자가 PL을 이 레포 담당으로 정하면 이어집니다."; with the PL's Mac off it keeps the PL's Mac lines as before.   Status: accepted
- Chosen: those lines.
- Instead of: E4's "담당자 모두 …" and the Unchanged "이 레포를 맡은 사람이 없습니다" for 직접 수행 too (wrong there: C may own the repo, and only the PL may run it); naming the old rule's executor while no one can take it (D5 keeps it only for a rollback).
- Because: E1, E4, E6, E9 (직접 수행 never goes to another owner); Unchanged (직접 수행: every box PL Office).
- You would notice it is wrong if: a 직접 수행 plan's box says the repo has no owner while it has one, or a box waiting for an owner names someone who is not taking it.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "share-pool-distribution E1, E4, E6" and "share-pool-distribution D9, D15"

D16. Before 이대로 시작 a repo that is not 직접 수행 shows the pool's wait (E4's or E6's line, or "이 레포를 맡은 사람이 없습니다") instead of the named executor's Mac line (executor-mac-state E1: "담당 <이름>의 Mac이 꺼져 있습니다 … 시작하면 켜질 때까지 이 레포 몫은 기다립니다"); an accepted share whose merge waits behind another plan's turn shows E5's line instead of "실행 Office가 머지하고 있습니다."; with the PL's Office as executor E5's line reads "PL의 Office가 …".   Status: accepted
- Chosen: the pool's lines in the split, E5's line for a waiting merge too.
- Instead of: keep the executor-mac-state lines for the owner the old rule names (the share no longer waits for that owner, S2); "머지하고 있습니다" while it does not.
- Because: E6 (the first owner on takes it); E5 and D12 (an accepted share's merge waits behind another plan's turn like a kit turn).
- You would notice it is wrong if: before 이대로 시작 a repo says one owner's Mac is off while another owner could take it, or an accepted share says it is merging while its Office runs another plan's turn.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "executor-mac-state E1, E2", "share-pool-distribution E5"

D17. A merge refusal is a conflict only when, after GitHub refused, a trial merge (`git merge-tree`) of the accepted commit with the base branch as it is now, in a repo of the Office's own, leaves files in conflict; any other refusal, or a trial that cannot be made, fails the merge with GitHub's reason as today. On a conflict the Office brings the base branch into the work copy as `refs/remotes/origin/<base>` (a bundle fetched by git in a networkless container of its own) and tells the kit to `git merge origin/<base>`, not rebase.   Status: accepted
- Chosen: a local trial merge after the refusal; the base given to the kit as a remote-tracking ref.
- Instead of: reading gh's refusal text or GitHub's `mergeable` (worded by GitHub, `UNKNOWN` while it computes); the Office merging the base itself (only the kit resolves).
- Because: E7, E8 (Unchanged: other refusals as today); the kit's container reaches no Git host with a login (hub-story-runs-on-kit H2) and Office runs no git in the kit's folder (hub-story-runs-on-kit D25).
- You would notice it is wrong if: a refusal for a required check shows the conflict line, or a conflicting merge shows GitHub's refusal instead of the kit fixing it.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "share-pool-distribution E7, S3b", "share-pool-distribution E8, E9, Unchanged", "share-pool-distribution S3b on real git"; tests/team-kit-session.test.mjs (importBase)

D18. While the kit fixes a conflict the share is 만들고 확인 with the turn on its executor's Office under the same lease (stored cause `retry`, since the column allows no new value; the Office tells the fix by `conflict.open`), then the PL's final review; the conflict is kept on the share in a new column `conflict` (round, open, the plan merged first, files). A plan already done goes back to running (event `reopened`) and is done again when the share is accepted again; the share after it in the plan, started at the first 수락, is not started again, and still sees the accepted commit as its earlier one.   Status: accepted
- Chosen: back to `building` and the PL's review in the same plan, which runs again.
- Instead of: keeping the share `accepted` with a merge sub-state (the PL's three calls and 고쳐서 수락's further turns would need a second review flow); keeping the plan `done` while it has work (every action checks a running plan).
- Because: E7 (수락 / 고쳐서 수락 / 방향이 다름 again, the same kit session); E9 (the share stays its executor's); H2 (a rolled-back Hub reads a running plan with a turn on the Office and ignores the column).
- You would notice it is wrong if: a plan whose share is being fixed stays under 완료, or its next repo starts over after the re-acceptance.
- To reverse: costly (the column and the `reopened` events stay in the Hub's data)
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E7, S3b" and "share-pool-distribution S3b: an earlier share"

D19. The plan "merged first" (E7) is the kit plan whose merge commit is the newest base-branch commit (first-parent line, since the share's branch left it) that changed a conflicting file; with none (a person's commit, or an older merge) the line reads "먼저 머지된 변경과 충돌해 kit가 <base>을(를) 합치고 다시 확인하고 있습니다." The line names the repo's base branch, not always main (을 or 를 as it is said: main을, master를), and puts 과 or 와 after the title as its last letter reads.   Status: accepted
- Chosen: match the base commits touching the files against stored merge commits; the base branch's own name.
- Instead of: the kit plan of the repo merged most recently (may name a plan that did not touch the files); "main" for every repo.
- Because: E7 names the plan the conflict is with; a repo's base branch may be develop.
- You would notice it is wrong if: the line names a plan that changed other files, or says main for a repo on develop.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E7, S3b"; tests/hub-kit-plan-pages.test.mjs "share-pool-distribution E7, E8"

D20. After a fix, the Office makes the trial merge again before GitHub, and also counts conflict markers (`<<<<<<<`, `>>>>>>>` lines) left in the files that conflicted as a conflict: either one is the next round (or the give-up), and nothing goes to GitHub.   Status: accepted
- Chosen: check before GitHub after a fix, markers included.
- Instead of: only GitHub's refusal (a fix committed with markers merges clean on GitHub).
- Because: E9 (충돌이 남은 채 main에 머지되는 일 must not happen).
- You would notice it is wrong if: a fixed share merges with a conflict marker in a file that conflicted, or a fixed share that merges clean is sent back to the kit.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "share-pool-distribution S3b on real git", "share-pool-distribution E8, E9, Unchanged"

D21. Rounds count per share and are not reset: the third conflict fails the merge with E8's line (event `merge_conflict_gave_up`, and `merge_failed` so the failure rate counts it); the PL's 다시 하기 then merges the same accepted commit again, and a conflict then fails it again at once, with no further fix.   Status: accepted
- Chosen: two fixes per share in all.
- Instead of: 다시 하기 giving the kit two more rounds.
- Because: E8 ("두 번 맞춰도 … 손으로 풀고 다시 하기"); the person's own fix is what 다시 하기 follows (see the flag on hand resolution).
- You would notice it is wrong if: after E8's line, 다시 하기 starts another kit fix, or a third round runs before the line.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "share-pool-distribution E8, E9"

D22. The Office reports a conflict within what the Hub stores: the conflicting files in git's order with paths the Hub refuses (over 500 characters, control characters) left out, at most 200 (if none is left, the first made readable), and at most 200 base commits, newest first; it reads a Hub's 400 as "an older Hub" only when that Hub refuses the result's kind (`merged 또는 failed`), and any other refusal of the conflict report fails the merge with "충돌(<파일들>) 보고를 Hub가 받지 않았습니다: <이유>".   Status: accepted
- Chosen: cap and filter on the Office; the older-Hub fallback only on the kind refusal.
- Instead of: raise the Hub's limits (a conflict of thousands of files still refused); any 400 is an older Hub (a conflict of many files failed the merge as "충돌: …" instead of the kit fixing it).
- Because: E7 (a conflict goes back to the kit); D10/D12 compatibility (an Office talking to a previous Hub still fails the merge as before, with GitHub's reason).
- You would notice it is wrong if: a conflict of many files ends as "머지하지 못했습니다" instead of the E7 line, or the E7/E8 file list names a file the trial merge did not.
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "share-pool-distribution E7: a conflict of many files …", "conflictReport: …", "share-pool-distribution E8, E9, Unchanged"

## Flags

F1. (T5) E8 tells the person "손으로 풀고 다시 하기를 누르세요", but 다시 하기 merges only at the accepted commit (`mergeKitPr`, `--match-head-commit <accepted>`), and the conflict rounds are not reset (D21). If the person fixes the conflict on the share branch or merges the PR on GitHub by hand, the next 다시 하기 still fails, so the hand-recovery path cannot finish.
- Options: (a) on 다시 하기 after the give-up, record a PR the person merged by hand, if its head contains the accepted commit, as merged; (b) merge the PR at its current head if that head descends from the accepted commit, so the person's fix lands without a new PL review in the Hub; (c) let 다시 하기 reset the rounds and give the kit two more tries; (d) keep what is built.
- Blocks: only the completion of E8's hand-recovery path; E8's message and the 다시 하기 button are built. Parks no task: answered at the final review.
- Answer: (d) keep what is built: the person accepted the final review without choosing another option (syjkim0125, 2026-12-14).
