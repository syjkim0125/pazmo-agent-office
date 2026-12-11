<!--
Entry format:

D1. <the decision in one line>                               Status: proposed   (later: accepted | changed)
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

# Decisions: mac-upload-starts-kit-plan

## Decisions

D1. A Mac-started plan's source is a row in a new table `hub_kit_plan_macs` (plan, Mac id, Mac name as it was, request hash); a web plan has none          Status: proposed
- Chosen: a side table created with `CREATE TABLE IF NOT EXISTS`, like `hub_story_uploads`; the `created` event's detail adds `source` (`web` | `mac`) and, for a Mac, `mac` (its name)
- Instead of: new columns on `hub_kit_plans` (an `ALTER TABLE` on every Hub's data); a `source` column only, with the Mac name kept in events
- Because: T1 and Success after launch ask for the source and Mac name on the plan and in `created`; a side table adds nothing to existing rows, so every plan made before reads as a web plan
- You would notice it is wrong if: a plan started on the web's 새 Story shows "Mac 기획" on `/board`, or a Mac plan's head line names a Mac other than the one the PL ran "허브에 올려줘" on
- To reverse: costly (the table holds every Mac plan's Mac once deployed)
- Kept true by: tests "H1 (가), E1: the PL's claude starts a kit plan through the current Mac's link…" in tests/hub-kit-plan-store.test.mjs

D2. "The same request" of E5 is the same PL sending the same project, title, text and 직접 수행 (as the Hub stores them); the Hub hashes them, the Mac sends no key          Status: proposed
- Chosen: one plan per (PL, request hash) that is not cancelled; a resend answers that plan with `already: true`, from any of the PL's current Macs; a done plan still counts
- Instead of: a key the command makes per run (a rerun by claude would make a new key and a second plan); counting only unfinished plans (a resend after the plan is done would start a new one)
- Because: E5's resend is claude running the same command again after losing the Hub's answer, and only a cancelled plan is named as not counting
- You would notice it is wrong if: the PL sends exactly the same words again after that plan finished and claude shows the finished plan's address instead of a new plan
- To reverse: cheap (the lookup rule in `startFromMac`)
- Kept true by: test "E5: the same request sent again answers the first plan…" in tests/hub-kit-plan-store.test.mjs

D3. S1's start is recorded as event `split_started` with no member; a Mac plan whose proposal names a repo the PL no longer owns waits at 나누기 확인 like a web plan          Status: proposed
- Chosen: the Hub inserts the shares in the proposal's order when the split arrives (`proposal` event, then `split_started`); if any proposed repo is not the PL's now, the plan stays `proposed` and the PL's 이대로 시작 refuses that repo as it does today
- Instead of: `split_confirmed` under the PL's id (the record would say the PL pressed 이대로 시작, E6); dropping the repos the PL no longer owns and starting the rest; failing the split
- Because: E6 says the immediate start is the Hub's, never the PL's click; the ownership rule of 이대로 시작 stays the only one (H1 unchanged)
- You would notice it is wrong if: a Mac plan sits at 나누기 확인 while the PL still owns every repo the Office proposed, or starts a repo the PL no longer owns
- To reverse: cheap
- Kept true by: tests "S1, E7: a Mac plan starts its first share as soon as the PL Office's split arrives…" and "S1: a Mac plan whose proposal names a repo the PL no longer owns…" in tests/hub-kit-plan-store.test.mjs

D4. The Office link contract for T3: `POST /api/link/story/kit-plan-start` {projectId, title, intent, direct} → {planId, title, already, path}; `GET /api/link/story/projects` adds `canPlan` per project only on a Hub with kit plans          Status: proposed
- Chosen: the start route checks the Mac rule before any field (a replaced or released Mac's link gets 403 NOT_YOUR_MAC even with an empty body, as the upload route); a Hub without kit plans answers it 404; a project list without `canPlan` means the Hub cannot start a plan from a Mac (E4's 옛 허브 sentence)
- Instead of: a separate project-list route for planning; the Hub answering a full `https://<허브>/plans/<id>` address (the link API does not know the Hub's public address in every mode)
- Because: E3 needs the projects this PL may plan in; E4 needs the four refusals told apart; Offices in the field will call these shapes
- You would notice it is wrong if: claude on an updated Mac says the Hub is old while the Hub has this version, or lists a project the PL does not own every repo of
- To reverse: costly (Office versions in the field depend on the shapes)
- Kept true by: test "link API: kit-plan-start from the PL's current Mac; projects say where the member may start one (E3)…" in tests/hub-kit-plan-store.test.mjs

## Flags

F1. E1 and E7 disagree on a Mac-started plan's split (raised by the T1 builder). E1's third bullet says the plan page shows
"나누기 확인" and [이대로 시작] once the PL's Office proposes the split; E7 (S1, chosen by the person) says a Mac plan starts
its first share with no [이대로 시작]. E1 was written before S1 was chosen. T1 built E7.
- Options: (a) E1's bullet is replaced by E7: the page goes from 레포 나누기 straight to 레포별 kit 진행 (나누기 확인 only in
  D3's edge case); (b) Mac plans wait at 나누기 확인, which drops S1/E7.
- Blocks: QA of E1's "나누기 확인과 [이대로 시작]" bullet. Parks no task.
