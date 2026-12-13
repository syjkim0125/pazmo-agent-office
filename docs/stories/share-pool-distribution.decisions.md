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

D1. A share's executor is picked when the share can start (the first share at 이대로 시작, a later one when the share before it is accepted), not for every share at 이대로 시작; once an Office takes it, it stays there.   Status: proposed
- Chosen: pick at the moment the share can start; fixed from then until the share ends.
- Instead of: every share's executor fixed at 이대로 시작 (hub-story-runs-on-kit D14, the way the code does it today); the first Office that asks takes it.
- Because: E3 needs the load at the time the share starts, not when the plan started; D14's reason (a kit session must stay on one Office) still holds after the pick (E9).
- You would notice it is wrong if: a later repo's share goes to someone who was busy when it started while another owner was free.
- To reverse: cheap
- Kept true by: tests to come (T1)

D2. "Load" is the number of the member's shares of that repo that are assigned and not finished: stages starting, talking, plan, building, review, and accepted with the merge not done, across every running plan; 3 is the cap.   Status: proposed
- Chosen: count of unfinished assigned shares of the same repo.
- Instead of: count of running kit turns; count across all repos.
- Because: the request is "같은 레포의 Story를 한 사람이 최대 3개"; S1a means held, not running (E4, E9).
- You would notice it is wrong if: a member shows 3 shares of a repo while the page says they can take another, or the cap stops at a share that has already merged.
- To reverse: cheap
- Kept true by: tests to come (T1)

D3. An owner may be picked when: still on the team, owns the repo, is not the PL (unless 직접 수행, or the PL is the repo's only owner, as today), the Mac reported within the offline window (S2), and the Office has the repo connected; owners whose Mac is off or who lack the repo are skipped while someone else can take it.   Status: proposed
- Chosen: skip owners who cannot run it now.
- Instead of: skip only Macs that are off (S2 as worded).
- Because: an owner without the repo connected waits like an owner whose Mac is off ("담당 X의 Office에 <repo>가 연결되지 않았습니다"); E6's purpose is that the share goes to someone who can start it.
- You would notice it is wrong if: a share goes to an owner whose Office says the repo is not connected while another owner has it.
- To reverse: cheap
- Kept true by: tests to come (T1)

D4. Ties go to the owner whose last assignment of this repo is the oldest (never assigned counts as oldest, then by name).   Status: proposed
- Chosen: least loaded, then longest since last assignment of this repo.
- Instead of: pure round robin in name order; random.
- Because: the person asked for round robin or least loaded; E3.
- You would notice it is wrong if: with equal loads the same owner gets two shares in a row while another owner waits.
- To reverse: cheap
- Kept true by: tests to come (T1)

D5. A share that no one has taken yet keeps the old rule's executor in `executor_member_id` and is marked unassigned in a new column, so a Hub rolled back to the previous version still runs it the old way (H2).   Status: proposed
- Chosen: old-rule executor kept + an assigned flag.
- Instead of: a nullable executor column (the previous Hub cannot read it).
- Because: H2.
- You would notice it is wrong if: after a rollback a waiting share has no Office.
- To reverse: cheap
- Kept true by: tests to come (T1)

## Flags
