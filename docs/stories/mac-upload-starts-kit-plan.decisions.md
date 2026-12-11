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

D5. The Office link contract for the PL's claude reading and answering kit plans (T3): `GET /api/link/story/kit-plans` → {plans}; `POST /api/link/story/kit-plan-send` {shareId, turn, text}, `kit-plan-approve` {shareId, turn, hash}, `kit-plan-review` {shareId, turn, verdict, note} → {ok, planId, path}          Status: proposed
- Chosen: all four take only a link the PL's current Mac minted, the read too (H3 (가); a replaced or released Mac's link gets 403 NOT_YOUR_MAC on each, before any field), then the web's own checks unchanged (the plan's PL, the turn shown, the plan text's sha256, the share's stage); STALE and STATE keep their codes and say "그사이 기획이 바뀌었습니다." (E13); the list is every plan of the PL the board lists, web or Mac (unfinished, and done with a failed merge), the one changed last first, at most 20, each with its address, the board card's word and repo, and per share waiting on the PL's word the kit's words of that turn, the plan text with its hash, or the final review text; a Hub without kit plans answers 404 on all four. Shapes in `kit-plan-protocol.ts` (`KitPlanSummary`, `KitPlanWait`, `KitPlanReplied`, `KIT_PLAN_CHANGED`)
- Instead of: one reply route with a kind; the read open to any of the PL's links (claude could read on a Mac it cannot answer from); the web's "화면을 새로 고쳐 확인하세요" sentences on these routes; a share's whole conversation in the list
- Because: E10 needs each plan's state and what waits per repo; E11–E12 keep the web's checks so the same turn is never recorded twice (E13); H3 (가) and E6 allow only the PL's current Mac
- You would notice it is wrong if: claude shows a kit question the plan page no longer asks, or says "그사이 기획이 바뀌었습니다." while the plan page still waits on the same question
- To reverse: costly (Office versions in the field depend on the shapes)
- Kept true by: tests "H3 (가), E10: the PL's claude reads the PL's plans…", "E13, E6: a reply from the conversation to a turn that moved on…" and "link API: the PL's plans and the PL's answer, 계획 승인 and final review from the PL's current Mac…" in tests/hub-kit-plan-store.test.mjs

D6. A word from the conversation is stored as the web's word plus the Mac it came from: a row in a new table `hub_kit_message_macs` (the message, Mac id, Mac name as it was), `mac` in the stored 계획 승인 and review call, and the event detail `{kind | verdict, source: "mac", mac}`; the web's records stay as they are          Status: proposed
- Chosen: a side table created with `CREATE TABLE IF NOT EXISTS`, like D1; the plan page adds "· Mac <name>에서" after the kind on that word's line and on the "계획 승인:" and "최종 리뷰 판단:" lines; a web word's `pl_answer` and `review_verdict` events keep their plain detail (`answer`, `accept`, …), which reads as web, as every event before
- Instead of: a column on `hub_kit_messages` (an `ALTER TABLE` on every Hub's data); a JSON detail with `source: "web"` on web events too (changes what every web answer stores, while the plain rows before stay plain anyway); the Mac only in events (the page could not show it per word)
- Because: E12 asks for "Mac <이름>에서" on the plan page; Success after launch asks for the source and Mac name on the answer, 계획 승인 and final review records
- You would notice it is wrong if: an answer typed on the web shows "Mac … 에서" on the plan page, or one sent from the conversation shows no Mac
- To reverse: costly (the table holds every conversation word's Mac once deployed)
- Kept true by: test "H3 (가), E11, E12: the PL's answer, 계획 승인 and final review from the conversation go as the web's do, recorded with the Mac…" in tests/hub-kit-plan-store.test.mjs; test "mac-upload-starts-kit-plan E11, E12: … say Mac <name>에서 on the plan page…" in tests/hub-kit-plan-pages.test.mjs

## Flags

F1. E1 and E7 disagree on a Mac-started plan's split (raised by the T1 builder). E1's third bullet says the plan page shows
"나누기 확인" and [이대로 시작] once the PL's Office proposes the split; E7 (S1, chosen by the person) says a Mac plan starts
its first share with no [이대로 시작]. E1 was written before S1 was chosen. T1 built E7.
- Options: (a) E1's bullet is replaced by E7: the page goes from 레포 나누기 straight to 레포별 kit 진행 (나누기 확인 only in
  D3's edge case); (b) Mac plans wait at 나누기 확인, which drops S1/E7.
- Blocks: QA of E1's "나누기 확인과 [이대로 시작]" bullet. Parks no task.
