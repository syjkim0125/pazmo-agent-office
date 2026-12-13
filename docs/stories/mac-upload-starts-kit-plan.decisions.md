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

D1. A Mac-started plan's source is a row in a new table `hub_kit_plan_macs` (plan, Mac id, Mac name as it was, request hash); a web plan has none          Status: accepted
- Chosen: a side table created with `CREATE TABLE IF NOT EXISTS`, like `hub_story_uploads`; the `created` event's detail adds `source` (`web` | `mac`) and, for a Mac, `mac` (its name)
- Instead of: new columns on `hub_kit_plans` (an `ALTER TABLE` on every Hub's data); a `source` column only, with the Mac name kept in events
- Because: T1 and Success after launch ask for the source and Mac name on the plan and in `created`; a side table adds nothing to existing rows, so every plan made before reads as a web plan
- You would notice it is wrong if: a plan started on the web's 새 Story shows "Mac 기획" on `/board`, or a Mac plan's head line names a Mac other than the one the PL ran "허브에 올려줘" on
- To reverse: costly (the table holds every Mac plan's Mac once deployed)
- Kept true by: tests "H1 (가), E1: the PL's claude starts a kit plan through the current Mac's link…" in tests/hub-kit-plan-store.test.mjs

D2. "The same request" of E5 is the same PL sending the same project, title, text and 직접 수행 (as the Hub stores them); the Hub hashes them, the Mac sends no key          Status: accepted
- Chosen: one plan per (PL, request hash) that is not cancelled; a resend answers that plan with `already: true`, from any of the PL's current Macs; a done plan still counts
- Instead of: a key the command makes per run (a rerun by claude would make a new key and a second plan); counting only unfinished plans (a resend after the plan is done would start a new one)
- Because: E5's resend is claude running the same command again after losing the Hub's answer, and only a cancelled plan is named as not counting
- You would notice it is wrong if: the PL sends exactly the same words again after that plan finished and claude shows the finished plan's address instead of a new plan
- To reverse: cheap (the lookup rule in `startFromMac`)
- Kept true by: test "E5: the same request sent again answers the first plan…" in tests/hub-kit-plan-store.test.mjs

D3. S1's start is recorded as event `split_started` with no member; a Mac plan whose proposal names a repo the PL no longer owns waits at 나누기 확인 like a web plan          Status: accepted
- Chosen: the Hub inserts the shares in the proposal's order when the split arrives (`proposal` event, then `split_started`); if any proposed repo is not the PL's now, the plan stays `proposed` and the PL's 이대로 시작 refuses that repo as it does today
- Instead of: `split_confirmed` under the PL's id (the record would say the PL pressed 이대로 시작, E6); dropping the repos the PL no longer owns and starting the rest; failing the split
- Because: E6 says the immediate start is the Hub's, never the PL's click; the ownership rule of 이대로 시작 stays the only one (H1 unchanged)
- You would notice it is wrong if: a Mac plan sits at 나누기 확인 while the PL still owns every repo the Office proposed, or starts a repo the PL no longer owns
- To reverse: cheap
- Kept true by: tests "S1, E7: a Mac plan starts its first share as soon as the PL Office's split arrives…" and "S1: a Mac plan whose proposal names a repo the PL no longer owns…" in tests/hub-kit-plan-store.test.mjs

D4. The Office link contract for T3: `POST /api/link/story/kit-plan-start` {projectId, title, intent, direct} → {planId, title, already, path}; `GET /api/link/story/projects` adds `canPlan` per project only on a Hub with kit plans          Status: accepted
- Chosen: the start route checks the Mac rule before any field (a replaced or released Mac's link gets 403 NOT_YOUR_MAC even with an empty body, as the upload route); a Hub without kit plans answers it 404; a project list without `canPlan` means the Hub cannot start a plan from a Mac (E4's 옛 허브 sentence)
- Instead of: a separate project-list route for planning; the Hub answering a full `https://<허브>/plans/<id>` address (the link API does not know the Hub's public address in every mode)
- Because: E3 needs the projects this PL may plan in; E4 needs the four refusals told apart; Offices in the field will call these shapes
- You would notice it is wrong if: claude on an updated Mac says the Hub is old while the Hub has this version, or lists a project the PL does not own every repo of
- To reverse: costly (Office versions in the field depend on the shapes)
- Kept true by: test "link API: kit-plan-start from the PL's current Mac; projects say where the member may start one (E3)…" in tests/hub-kit-plan-store.test.mjs

D5. The Office link contract for the PL's claude reading and answering kit plans (T3): `GET /api/link/story/kit-plans` → {plans}; `POST /api/link/story/kit-plan-send` {shareId, turn, text}, `kit-plan-approve` {shareId, turn, hash}, `kit-plan-review` {shareId, turn, verdict, note} → {ok, planId, path}          Status: accepted
- Chosen: all four take only a link the PL's current Mac minted, the read too (H3 (가); a replaced or released Mac's link gets 403 NOT_YOUR_MAC on each, before any field), then the web's own checks unchanged (the plan's PL, the turn shown, the plan text's sha256, the share's stage); STALE and STATE keep their codes and say "그사이 기획이 바뀌었습니다." (E13); the list is every plan of the PL the board lists, web or Mac (unfinished, and done with a failed merge), the one changed last first, at most 20, each with its address, the board card's word and repo, and per share waiting on the PL's word the kit's words of that turn, the plan text with its hash, or the final review text; a Hub without kit plans answers 404 on all four. Shapes in `kit-plan-protocol.ts` (`KitPlanSummary`, `KitPlanWait`, `KitPlanReplied`, `KIT_PLAN_CHANGED`)
- Instead of: one reply route with a kind; the read open to any of the PL's links (claude could read on a Mac it cannot answer from); the web's "화면을 새로 고쳐 확인하세요" sentences on these routes; a share's whole conversation in the list
- Because: E10 needs each plan's state and what waits per repo; E11–E12 keep the web's checks so the same turn is never recorded twice (E13); H3 (가) and E6 allow only the PL's current Mac
- You would notice it is wrong if: claude shows a kit question the plan page no longer asks, or says "그사이 기획이 바뀌었습니다." while the plan page still waits on the same question
- To reverse: costly (Office versions in the field depend on the shapes)
- Kept true by: tests "H3 (가), E10: the PL's claude reads the PL's plans…", "E13, E6: a reply from the conversation to a turn that moved on…" and "link API: the PL's plans and the PL's answer, 계획 승인 and final review from the PL's current Mac…" in tests/hub-kit-plan-store.test.mjs

D6. A word from the conversation is stored as the web's word plus the Mac it came from: a row in a new table `hub_kit_message_macs` (the message, Mac id, Mac name as it was), `mac` in the stored 계획 승인 and review call, and the event detail `{kind | verdict, source: "mac", mac}`; the web's records stay as they are          Status: accepted
- Chosen: a side table created with `CREATE TABLE IF NOT EXISTS`, like D1; the plan page adds "· Mac <name>에서" after the kind on that word's line and on the "계획 승인:" and "최종 리뷰 판단:" lines; a web word's `pl_answer` and `review_verdict` events keep their plain detail (`answer`, `accept`, …), which reads as web, as every event before
- Instead of: a column on `hub_kit_messages` (an `ALTER TABLE` on every Hub's data); a JSON detail with `source: "web"` on web events too (changes what every web answer stores, while the plain rows before stay plain anyway); the Mac only in events (the page could not show it per word)
- Because: E12 asks for "Mac <이름>에서" on the plan page; Success after launch asks for the source and Mac name on the answer, 계획 승인 and final review records
- You would notice it is wrong if: an answer typed on the web shows "Mac … 에서" on the plan page, or one sent from the conversation shows no Mac
- To reverse: costly (the table holds every conversation word's Mac once deployed)
- Kept true by: test "H3 (가), E11, E12: the PL's answer, 계획 승인 and final review from the conversation go as the web's do, recorded with the Mac…" in tests/hub-kit-plan-store.test.mjs; test "mac-upload-starts-kit-plan E11, E12: … say Mac <name>에서 on the plan page…" in tests/hub-kit-plan-pages.test.mjs

D7. The command the PL's claude runs is `team plan <start|projects|status|answer|approve|review>`; the PL's words come from `--text <file>` or `--text -` (standard input), and the Mac's `~/.pazmo/bin/pazmo-office team plan` hands them to `container plan <action>` on standard input byte for byte, everything else as options          Status: accepted
- Chosen: `start --title <제목> --text <file|-> [--project <name or id>] [--direct]` → {planId, title, url, already, project, direct}, with `url` the link's own Hub address plus the Hub's `path` (D4); without --project it takes the one project whose repos are all the PL's, and with several refuses PLAN_PROJECT naming them; `projects` → those projects with their repo names; `status` → the Hub's `KitPlanSummary` list (D5) with `url`; `answer --share --turn --text`, `approve --share --turn --hash`, `review --share --turn --verdict accept|fix|redirect [--text]` → {ok, planId, url}; the words are checked as the Hub checks them before anything is sent (UTF-8, not empty, 64KB of request, 4000 characters of answer or note; 수락 takes none); `team plan --guide` prints the `pazmo-hub-upload` guide; the Mac command sends no standard input without --text
- Instead of: the words as an option (seen in the process list, cut by quoting, limited in length); reading standard input whenever no file is named (a run from claude whose standard input never ends would wait for ever); one `reply` action with a kind; a JSON frame of every field on standard input (the sh command cannot write JSON safely)
- Because: E1, E3, E10–E12 need these steps from the conversation; T3 asks for the request from a file or standard input reaching the container byte for byte, as `team upload`'s Story does
- You would notice it is wrong if: the request on the plan page differs from what claude showed beyond line ends and the outer blank lines the Hub trims, or `team plan start` with one plannable project asks which project
- To reverse: costly (the Mac command an install line wrote calls `container plan` in the Office image of later Hub versions; T4's guide is written to these options)
- Kept true by: tests in tests/team-kit-plan.test.mjs; tests "mac-upload-starts-kit-plan T3: team plan hands the PL's words to the Office container…" and "… team plan refuses before sending anything…" in tests/hub-installer.test.mjs

D8. `team plan` says the Hub's refusals as E4 and E13 word them, adding how to go on where the sentence has none; a Hub without the routes is told by a project list without `canPlan` or the route's bare 404          Status: accepted
- Chosen: FORBIDDEN is E4's "프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다." plus "허브 관리자에게 이 프로젝트의 레포를 모두 맡겨 달라고 하거나, 레포를 모두 맡은 팀원에게 올려 달라고 하세요." (and the projects the PL may start in, if any); NO_KIT is E4's sentence plus "몇 분 뒤 다시 실행하고, 계속 이러면 허브 관리자에게 kit 저장소를 확인해 달라고 하세요."; NOT_YOUR_MAC is the Hub's E4 sentence (after a 401 on the project list, the upload's empty-body probe asks for it); PLAN_HUB_OLD is E4's 옛 허브 sentence for `start` and `projects`, and for `status`, `answer`, `approve`, `review` "허브가 아직 Mac에서 기획을 읽고 답하기를 모릅니다. 허브 관리자에게 업데이트를 요청하거나, 허브 웹의 기획 화면에서 보고 답하세요."; STALE and STATE keep their codes with "그사이 기획이 바뀌었습니다. team plan status로 지금 상태를 다시 확인하세요."
- Instead of: the Hub's sentence alone (E4 asks for how to go on with each); E4's 옛 허브 sentence for reading and answering too (it sends the PL to 새 Story, which does not answer a kit question); any 404 as an old Hub (a share or project that is not there is the Hub's own NOT_FOUND sentence)
- Because: E4 and E13 name these sentences, and claude passes on what the command says
- You would notice it is wrong if: claude says the Hub is old while the plan page works from the Mac, or answers "그사이 기획이 바뀌었습니다." while the plan page still waits on the same turn
- To reverse: cheap (sentences in src/team/kit-plan.ts)
- Kept true by: tests "E4: the Hub's refusals in E4's sentences…", "E4: a Hub without the routes says so…" and "E10–E13: …" in tests/team-kit-plan.test.mjs

D9. The request claude uploads on "허브에 올려줘" (stored with the plan, read by teammates and the repos' kit sessions) has H2 (가)'s parts as named parts: 무엇을 왜 만드는지, 정한 것, 뺀 것, 남은 질문, and a kit plan file of the conversation under a heading naming its path; when claude left anything out, its last line is "대화에 있던 <뺀 것의 종류>는 이 글에서 뺐습니다."          Status: accepted
- Chosen: only what the conversation said; tokens, passwords, API keys, secrets, connection details and personal data (phone numbers, email and home addresses, ID or account numbers, customer records) left out; the last line names the kinds left out, never the values, and only when something was left out; at most 64KB
- Instead of: a free summary with no named parts; the "뺐습니다" line on every request (noise on most plans); naming each item left out (hints at the value)
- Because: H2 (가) names these parts and asks claude to say what it left out; E6 (no token, password or connection detail in the request)
- You would notice it is wrong if: a Mac plan's "처음에 적은 하고 싶은 일" shows a token, a password or an address with a login, or a request with something left out has no "뺐습니다" line
- To reverse: cheap (the guide; plans already started keep their text)
- Kept true by: test "T4, S4b, E1–E4, E6, E10–E13, H2: the guide makes "허브에 올려줘" start a kit plan at once…" in tests/team-kit-plan.test.mjs (the guide's words; what claude writes is the QA's to see)

D10. claude sends the PL's word only to a `waiting` entry it showed in this conversation from `team plan status`, with that entry's share, turn and plan hash as shown, and does not read the status again between the PL's word and sending it; after STALE or STATE it shows the status again and sends nothing until the PL answers what it now shows          Status: accepted
- Chosen: the PL's words unchanged on standard input through a quoted here-document (`--text -`, nothing written to a file on the Mac); 계획 승인 only on "승인" or a plain approval of that plan, the final review only on one of the three calls; a draft claude wrote goes only after the PL says to send that text; anything unclear (which repo or plan, whether it is an approval, which call) is asked
- Instead of: reading the status right before sending and sending to the newest turn (the PL's word would go to a question the PL never saw); sending the word again by itself after STALE; a temporary file for the words (left on the Mac)
- Because: E6 (never a word the PL did not say, never changed), E13 (the same turn is never recorded twice), D7 (`--text -`)
- You would notice it is wrong if: the plan page shows a PL answer "Mac <이름>에서" under a kit question the conversation never showed, or a word recorded after "그사이 기획이 바뀌었습니다." that the PL did not say again
- To reverse: cheap (the guide)
- Kept true by: tests "T4, E1–E3, E10–E13: the guide's own command lines…" and "T4, S4b, E1–E4, E6, E10–E13, H2: …" in tests/team-kit-plan.test.mjs

D11. `team upload` stays in the guide only as its last section, "`team upload`, run by hand", with its Task file format and error codes, which its unchanged refusals point to (`team upload --guide`); "허브에 올려줘" never runs it or writes its Task file, also on a Hub too old for kit plans          Status: accepted
- Chosen: on PLAN_HUB_OLD claude passes on E4's 옛 허브 sentence and shows the request it wrote for the PL to paste into the Hub web's 새 Story; the guide's description names only `team plan`
- Instead of: dropping team upload's reference from the guide (its refusals "`pazmo-office team upload --guide`의 모양대로 고친 뒤" would point at nothing); a separate guide for team upload (a second skill claude could pick on "허브에 올려줘"); falling back to team upload on an old Hub (S4a, declined)
- Because: S4b, Unchanged (`team upload` and its refusal sentences), Operability (a rolled-back Hub sends the PL to 새 Story)
- You would notice it is wrong if: claude answers "허브에 올려줘" with a Story number or a tasks.json, or `team upload --guide` no longer shows the Task file format
- To reverse: cheap (the guide)
- Kept true by: test "guide prints the file format" in tests/hub-upload-office.test.mjs; test "T4, S4b, …" in tests/team-kit-plan.test.mjs

D12. A part of the uploaded request the conversation has nothing for is left out, heading and all, and claude adds nothing of its own (refines D9's "named parts")          Status: accepted
- Chosen: each of H2 (가)'s parts only when the conversation has something for it; 뺀 것 only what the conversation left out of the work, 남은 질문 only questions raised in the conversation and left open; no `없음` or "대화에서 정한 것이 없습니다" line; no requirement, decision, question, risk or suggestion nobody raised
- Instead of: every part always there, with "없음" when empty (how D9 read so far); claude adding the open questions it sees itself (the request would carry questions nobody raised, which the repos' kit sessions read as the PL's)
- Because: H2 (가) is a summary of the conversation and E6 sends nothing the PL did not say; a QA run saw three 남은 질문 nobody raised and "대화에서 정한 것이 없다" under 뺀 것
- You would notice it is wrong if: a Mac plan's "처음에 적은 하고 싶은 일" has a 남은 질문 nobody asked in the conversation, or a part that only says there is nothing
- To reverse: cheap (the guide; plans already started keep their text)
- Kept true by: test "T4, S4b, E1–E4, E6, E10–E13, H2: …" in tests/team-kit-plan.test.mjs (the guide's words; what claude writes is the QA's to see)

D13. claude says "그사이 기획이 바뀌었습니다." also when it can tell before sending that the PL's word is for a turn that moved on: the entry it showed already got a word from this conversation, or the word is for a question, plan or review it has not shown in a plan it showed; it sends nothing, runs status and shows the plans again (refines D10)          Status: accepted
- Chosen: that sentence first and in these words, then the plans as E10 shows them; for a plan the conversation showed nothing of, the plans with no sentence, unless nothing in that plan waits for the kind of word the PL said
- Instead of: sending the word to the answered turn so that the Hub refuses it with STALE (a call claude knows cannot be recorded); showing the new turn in claude's own words (the QA run: E13's sentence never said); the sentence also for every plan the conversation never showed (it would claim a change claude cannot see)
- Because: E13 asks for the sentence whenever the turn moved on before the PL's word could go; E6 and D10 (the word goes only to what claude showed and still waits)
- You would notice it is wrong if: after claude sent "고쳐서 수락" and the kit posted a new final review, the PL's "수락" in the conversation is answered without "그사이 기획이 바뀌었습니다.", or is recorded on the plan page before the PL says it again to the review claude then showed
- To reverse: cheap (the guide)
- Kept true by: test "T4, S4b, E1–E4, E6, E10–E13, H2: …" in tests/team-kit-plan.test.mjs (the guide's words; what claude says is the QA's to see)

D14. At login, once the Office container is on, `~/.pazmo/office-start.sh` asks that container's image for this Mac's files (`~/.pazmo/bin/pazmo-office` from `pazmo-office container mac-command --name <Office name> --launchctl <launchctl>`, the script itself from `container start-script --name … --launchctl … --hub <hub>`, then the two claude guides by the install line's own sh functions) and puts each in place only when the Hub, asked over HTTPS (D16), gives the same sha256 for it; otherwise the file stays (F2 (b))          Status: changed
- Chosen: the image fills its own copy of the install line's text with the names the script gives (the install line, the image and the Hub's sums agree byte for byte); a file is looked at only when the image's run worked, it starts with `#!/bin/sh`, `sh -n` reads it and it differs, and goes in only when the Hub's sha256 for it is the same, as a new file moved into place (never written over: the running script reads on from its own file); the Mac command and the script are refreshed only when they are there (`mac disconnect` and `uninstall` remove the script, and it must not come back), a missing guide is written when the Hub vouches for it, a guide the PL changed or reached through a link stays; an image without the actions leaves the Mac command and the script as they are; a Hub that cannot say (one from before this work, one rolled back past it, one out of reach) leaves all four as they are, so a Hub rolled back past this work leaves the Mac this version's guide, whose E4 sentence sends the PL to 새 Story (Operability); every file written or left by the Hub's sums is a line of the record (D17)
- Instead of: the image as the only source (as T5 built it: whatever runs as the Office container could change two scripts the Mac runs, F2 (a)); the guides only at login and the Mac command and script only from the install line (F2 (b) as first worded: E9's `~/.pazmo/bin/pazmo-office` part would need the install line again); the files themselves from the Hub (F2 (c): the Hub's copy can lag behind the Office version the Mac command calls)
- Because: S5 and E9 ("Office가 켜지며 … 새 버전으로 바뀝니다"; "허브가 HTTPS로 알려 준 sha256과 맞을 때만 씁니다"); E6 (an image that gives other files than the Hub said is never used); F2 answered (b) by syjkim0125, 2026-12-12; Unchanged keeps the install line's rule for a guide the PL changed
- You would notice it is wrong if: after the Hub's next version and a login, `~/.pazmo/office-start.log` has no "Mac 명령 … 바꿨습니다" line while `/mac` shows the Office on that version and the Hub announces its own commit; a file changed at login with no "같아 씁니다" line for it in `~/.pazmo/mac-files.log`; a guide the PL edited changed at login; `~/.pazmo/office-start.sh` is back after `mac disconnect`
- To reverse: costly (every later Office image must keep answering `container mac-command --name --launchctl` and `container start-script --name --launchctl --hub` with the whole file, and every later Hub `/mac-files.sha256` (D16), because the scripts already on Macs ask for them; the script that would stop it reaches a Mac only through this one)
- Kept true by: tests "mac-upload-starts-kit-plan T5, T7, E9: at login, once the Office container is on, …", "… T5, E9: an Office that changes to the hub's version after the login …", "… T5, T7: container mac-command and container start-script print …", "… T7, E9, E6: at login a file the Office image gives goes in only when the hub …", "… T7, E9: when the hub cannot say …" and the T5 lines of "D21: under PAZMO_QA_NAME …" in tests/hub-installer.test.mjs

D15. After the Office comes on at login, the start script keeps looking for half an hour, once a minute, at which image the Office container runs, and puts each new image's files in place (D14); a file it did not get from the image, or the Hub could not say for, is looked at again at the next look          Status: accepted
- Chosen: 30 looks 60 seconds apart; each file is looked at when an image is first seen running (the first look, and again after the Office followed the Hub to another version), and again at each next look while the image's run of it failed or did not print a whole file, or the Hub could not say (a network to the Hub that comes up a minute or more after the Office, say a VPN that connects after the login; an image from before the Mac files, whose two Mac files are then asked for at every look); a file written, the same already, not there or the PL's, not what the Hub says, or whose record line could not be written stands for that image for the rest of the login; the image is done once all four stand; every line goes to `~/.pazmo/office-start.log`, which keeps the last login only (a look again repeats the image's "가 이 Mac에 둘 것을 확인합니다" line and the lines of the files it looks at again)
- Instead of: once, right after the Office came on (a Mac that was off while the Hub moved starts the earlier Office, which follows the Hub minutes later: its files would wait for the next login, days away); until the next logout (a process kept for the whole session for a change that comes in minutes); asking the Office whether it is about to change (no such local question exists); each image once whatever came of it (as first built: a Mac whose network to the Hub came up after the first look kept its files until a login with the Hub in reach, a code review finding); every file at every look (a file the Hub said differs would be asked about and recorded every minute)
- Because: E9 says the files change as the Office comes on at login, also when the Office first has to follow the Hub (office-in-container T6: heartbeat every 60 s, then the image, then the change once idle), and also on a Mac whose network reaches the Hub only some minutes after the login
- You would notice it is wrong if: a login after the Hub moved while the Mac was off ends with the Office on the new version but `~/.pazmo/office-start.log` shows only the earlier image's "가 이 Mac에 둘 것을 확인합니다" line, more than a few minutes after the change; or, on a Mac whose VPN connects a few minutes after the login, `~/.pazmo/mac-files.log` has only "허브가 sha256을 알려 주지 않아 그대로 둡니다" lines for that login's image while the Hub answers `/mac-files.sha256` within the half hour
- To reverse: cheap (the script's loop; the next version's script reaches Macs at their next login)
- Kept true by: tests "mac-upload-starts-kit-plan T5, E9: an Office that changes to the hub's version after the login …" and "… T7, E9: when the hub cannot say at the first look and does at a later one in the same login …" in tests/hub-installer.test.mjs

D16. What the Hub says to the start script: `GET /mac-files.sha256?name=<Office name>&launchctl=<launchctl>` answers `<sha256>  <file>` lines for `mac-command`, `start-script`, `guide-upload` and `guide-finish`, made from the Hub's own code for those names and its own address; it is open without a session like `/install.sh`, only on a Hub that serves `/install.sh`; the start script carries the Hub address its install line wrote (`HUB=`) and asks it with `curl`, as the install line was fetched          Status: accepted
- Chosen: the Hub fills its own copy of the Mac command and start script (the start script's hub is the Hub's public origin, which its install line wrote) and reads the two guides from its bundle, which now carries `skills/pazmo-hub-upload|finish/SKILL.md` (the files `team upload|finish --guide` prints); names no install line writes get 400, a Hub without the install line (self-CA mode, a router Hub with no installer) 404; the script asks `$HUB/mac-files.sha256` with `curl -fsS --proto =https --max-time 30 --max-filesize 65536` (the system's trust, no redirect, no credential), at most once a look and only when a file it looks at differs, so again at each look that looks at a file again (D15: one the Hub could not say for), and reads only lines whose sum is 64 lowercase hex characters; a Hub from before this work answers the route with its sign-in wall (401 behind the router), which curl -f takes as no answer; a look that waits on a Hub out of reach takes up to 30 s more, so the 30 looks can stretch to some 45 minutes
- Instead of: sums the Hub would learn from the image (the image is the party not trusted); the Mac sending each file for the Hub to judge (Mac data to the Hub, a POST route); a signing key in the install line (a key to keep and rotate, for the trust the Hub's HTTPS already gives the install line); the Hub address from the Office container's Mac link (the container could point the script at a Hub of its own); a route behind the Mac link (the Mac outside the container holds no credential of its own, and the hashes are no secret)
- Because: F2 (b) ("허브가 HTTPS로 알려 준 sha256과 맞을 때만 씀"); E9 (the files carry this Mac's names); the install line's own trust and open access need no new authentication rule (H1 and H3 are about the Mac link, which this does not use)
- You would notice it is wrong if: `https://<허브>/mac-files.sha256?name=pazmo-office&launchctl=launchctl` answers anything but four hash lines on a Hub whose `/mac` shows the install line; on a Hub that announces its own commit, a Mac records "달라 그대로 둡니다" for a file that Hub's Office image printed
- To reverse: costly (the start scripts on Macs ask this route at every login; a Hub without it leaves their files as they are, which is the safe side)
- Kept true by: tests "mac-upload-starts-kit-plan T7, F2 (b): /mac-files.sha256, open like /install.sh, …", "… T7, E9, E6: at login a file the Office image gives goes in only when the hub …" and "… T7, E9: when the hub cannot say at the first look and does at a later one in the same login …" in tests/hub-installer.test.mjs; "the bundle alone starts the hub behind a router …" and "the bundle holds only …" in tests/hub-bundle.test.mjs

D17. The record of the login refresh is `~/.pazmo/mac-files.log`: one line per file written or left by the Hub's sums, `<UTC time> <file> <what was done> sha256=<what the image gave> hub=<what the Hub said, or -> office=<image>`, appended before the file is written and never cut or removed by the start script, the Mac command or the install line          Status: accepted
- Chosen: three outcomes in the PL's words ("허브가 알려 준 sha256과 같아 씁니다", "허브가 알려 준 sha256과 달라 그대로 둡니다", "허브가 sha256을 알려 주지 않아 그대로 둡니다"); the line for a write comes first, and when it cannot be appended the file is not written (`office-start.log` says "기록 파일 ~/.pazmo/mac-files.log에 쓰지 못해 그대로 둡니다"); no line when nothing differs, when the image gives nothing or not a whole sh script, or for a guide the PL changed; "허브가 sha256을 알려 주지 않아 그대로 둡니다" once per image and file in a run of the start script, though the file is looked at again at the next looks (D15), and no line at a later look for a file that stands for that image; the image name keeps only the characters an image reference has (any other becomes `?`), so the image cannot add lines of its own; the install line, which the person runs, writes no line
- Instead of: `office-start.log` only (it keeps the last login only); the line after the file (a write whose line failed would go unrecorded); a record capped or rotated (F2's answer asks for one that is never deleted); a line at every look (up to 120 lines a login while a Hub is out of reach)
- Because: F2 answered (b) with "바꿀 때마다 지우지 않는 기록 파일에 한 줄" (syjkim0125, 2026-12-12); E9's second bullet
- You would notice it is wrong if: a Mac's `~/.pazmo/bin/pazmo-office` or `~/.pazmo/office-start.sh` changed at login with no "같아 씁니다" line for it in `~/.pazmo/mac-files.log`, or that file shrank or was gone after `mac disconnect`
- To reverse: cheap (the script's lines; records already written stay on the Macs)
- Kept true by: tests "mac-upload-starts-kit-plan T7, E9, E6: …", "… T7, E9: when the hub cannot say (out of reach, …" and "… T7, E9: when the hub cannot say at the first look and does at a later one in the same login …" in tests/hub-installer.test.mjs

D18. claude tells a plan at 나누기 확인 by the `state: "proposed"` that D5's `KitPlanSummary` already carries (no Hub change), and with each such plan says `<title>: 레포 나누기 제안이 나왔습니다. 기획 화면에서 확인하고 [이대로 시작]을 누르세요. <url>`; when no plan has a `waiting` entry, those lines come first in place of "지금 PL의 답을 기다리는 것이 없습니다."          Status: accepted
- Chosen: the board's own 확인할 것 sentence for a split that waits (`kitCardAsks`), between the plan's title and address, as a fixed line of the guide; the line goes with such a plan also when another plan waits on a word; a plan at 멈춤 or 머지 실패 with nothing else waiting still gets "지금 PL의 답을 기다리는 것이 없습니다." first, then its address and what to do there, as before
- Instead of: a new field in `KitPlanSummary` saying what the plan waits for (`state` and `word` already say 나누기 확인, and Offices in the field read that shape); claude's own sentence each time (nothing to hold it to); the same replacement for 멈춤 and 머지 실패 (E10's last sentence names only 나누기 확인)
- Because: E10's last sentence (final review, syjkim0125, "추천대로 고쳐서 수락", 2026-12-12)
- You would notice it is wrong if: with only a plan at 나누기 확인 (a web plan, or a Mac plan by D3), "허브 기획 어떻게 됐어?" answers "지금 PL의 답을 기다리는 것이 없습니다.", or says the split must be confirmed without the plan's address
- To reverse: cheap (the guide)
- Kept true by: test "T8, E4, E5, E6, E10: the guide's changes from the final review: …" in tests/team-kit-plan.test.mjs (what status gives for a plan at 나누기 확인, and the guide's words); what claude says is the QA's to see

D19. 정한 것 holds what the PL decided, in the PL's own words or by plainly saying yes to a suggestion; 뺀 것 only what the PL said to leave out; a suggestion of claude's the PL did not plainly say yes to is in neither (refines D12)          Status: accepted
- Chosen: a suggestion the PL did not answer, or answered with something else, stays out of the request; the guide's example is the QA rerun's ("환불은 이번 범위에서 빼죠", then the PL's "환불 승인자는 아직 몰라요": no 뺀 것); "Never" adds it
- Instead of: never any suggestion of claude's in those parts, even after the PL's plain yes (a request would drop what the PL decided by agreeing); 뺀 것 as "what the conversation decided to leave out" (D12 as worded: the QA rerun put claude's own proposal there)
- Because: E6's bullet on 정한 것 and 뺀 것 (final review, syjkim0125, "추천대로 고쳐서 수락", 2026-12-12); H2 (가)
- You would notice it is wrong if: a Mac plan's "처음에 적은 하고 싶은 일" has under 정한 것 or 뺀 것 something only claude proposed, which the PL never said yes to in the conversation
- To reverse: cheap (the guide; plans already started keep their text)
- Kept true by: test "T8, E4, E5, E6, E10: …" in tests/team-kit-plan.test.mjs (the guide's words); what claude writes is the QA's to see

D20. claude talks to the PL in the PL's language in every step, not only around E4's refusals; what the command prints for the PL (the Hub's `error` sentence, the kit's words and texts) and the guide's own lines in code (허브에 기획을 시작했습니다., 지금 PL의 답을 기다리는 것이 없습니다., 보냈습니다., 그사이 기획이 바뀌었습니다., …) stay word for word          Status: accepted
- Chosen: a "Talking to the PL" section that holds for the whole guide, which Errors points to; with a PL who talks Korean, Korean before and after a Hub sentence
- Instead of: the rule only for E4's refusals, where the plan writes it (claude's other words could still go English around a Korean line); the guide's fixed lines said in the PL's language too (E1, E5, E10, E11 and E13 name those sentences in Korean)
- Because: E4's last line (final review, syjkim0125, "추천대로 고쳐서 수락", 2026-12-12); the QA saw a Korean refusal wrapped in English
- You would notice it is wrong if: with a PL who talks Korean, claude passes on an E4 sentence with English around it, or puts "허브에 기획을 시작했습니다." in words of its own
- To reverse: cheap (the guide)
- Kept true by: test "T8, E4, E5, E6, E10: …" in tests/team-kit-plan.test.mjs (the guide's words); what claude says is the QA's to see

## Flags

F1. E1 and E7 disagree on a Mac-started plan's split (raised by the T1 builder). E1's third bullet says the plan page shows
"나누기 확인" and [이대로 시작] once the PL's Office proposes the split; E7 (S1, chosen by the person) says a Mac plan starts
its first share with no [이대로 시작]. E1 was written before S1 was chosen. T1 built E7.
- Options: (a) E1's bullet is replaced by E7: the page goes from 레포 나누기 straight to 레포별 kit 진행 (나누기 확인 only in
  D3's edge case); (b) Mac plans wait at 나누기 확인, which drops S1/E7.
- Blocks: QA of E1's "나누기 확인과 [이대로 시작]" bullet. Parks no task.
- Answer (syjkim0125, 2026-12-11): "E7대로 바꾸기" — option (a). The plan's E1 bullet now says the page goes straight to
  "레포별 kit 진행" with no [이대로 시작].

F2. Trust boundary of T5's login refresh (raised by the T5 builder). Until now the Office container gave the Mac only the
claude guides, and only while the person ran the install line. With T5 (D14), what the running Office image prints
becomes `~/.pazmo/bin/pazmo-office` and `~/.pazmo/office-start.sh`, which the Mac runs at every login and the PL's
claude runs. Whoever takes control of the Office container (its user can use the VM's docker socket) can then get code
run on the Mac. The plan does not weigh this boundary.
- Options: (a) keep as built; (b) only the guides at login, the Mac command and login script only from the install line
  (cheap: drop the two `mac_file` calls; E9's `~/.pazmo/bin/pazmo-office` part then needs the install line again);
  (c) the Mac command and login script from the Hub over HTTPS (a new Hub route and the Hub address in the script; it
  can lag behind the Office's version).
- Blocks: nothing built; parks no task. For the security review and the person at the final review.
- Answer (syjkim0125, 2026-12-12, final review: "추천대로 고쳐서 수락"): option (b), plus an append-only record of
  each replacement. The plan's E9 and E6 now say so; D14 is changed by this answer.
