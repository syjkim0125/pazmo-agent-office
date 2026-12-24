# Decisions: easy-tracker-setup

<!--
D1. <the decision in one line>                               Status: proposed   (later: accepted | changed)
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. The Hub turns "Jira + address + project key" into the server settings and the guide text an Office already takes   Status: accepted
- Chosen: a preset kept as data on the Hub; the Office receives the same shapes as before
- Instead of: a Jira client of the product's own; new fields every Office has to understand
- Because: E6, E7, H3; an Office that has not followed the Hub's version yet records as before
- You would notice it is wrong if: a Hub with only a key says `이 프로젝트에 기록 안내 글이 없습니다`
- To reverse: cheap (choose 직접 입력)
- Kept true by: tests/hub-tracker.test.mjs

D2. The Hub keeps the picked tracker and its address in `hub_tracker_team` (`preset`, `base_url`) and each project's key and 덧붙일 규칙 with who saved them in `hub_tracker_projects`; a Hub from before is on 직접 입력, a Hub nobody has set starts on Jira without an address; what 직접 입력 holds is neither used nor changed while Jira is picked, and the reverse   Status: accepted
- Chosen: columns and a table beside the old ones, so changing the tracker back and forth loses nothing
- Instead of: writing the made server, settings and guides over the typed ones; following a project's typed guide on Jira until it has a key
- Because: E1, E2, E7, H2
- You would notice it is wrong if: 직접 입력 opens empty after Jira was tried, or a project without a key records on Jira
- To reverse: cheap (choose 직접 입력; an older Hub version ignores the new columns)
- Kept true by: tests/hub-tracker.test.mjs

D3. The Jira address takes only `https://` and Jira's own address (a path in front such as `/jira` stays, the last `/` is dropped); a Jira page's address, http and Jira Cloud (atlassian.net) are refused with the reason. Emptied, nobody records   Status: accepted
- Chosen: refuse with what to write instead, keeping what was typed
- Instead of: cutting a pasted page address down silently; taking a Cloud address that a personal token cannot open
- Because: E1, E9, O1
- You would notice it is wrong if: [저장] refuses the address your Jira really opens at
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs

D4. A project key typed in lower case is stored in capitals (`abc` → `ABC`); anything else that is not a key is refused; an empty key may be saved and stops that project's records; 덧붙일 규칙 is up to 2000 characters; every [저장] moves 마지막 저장, also with the same values, and is a `project_saved` event with the project and key   Status: accepted
- Chosen: take what clearly means one key
- Instead of: refusing lower case
- Because: E2; Jira writes its keys in capitals
- You would notice it is wrong if: your Jira project's key is refused, or shows as another key
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs

D5. 덧붙일 규칙 may change issue types, fields and status names, and never the limits (nothing outside the key's project, nothing deleted, the marker line last): the made guide quotes the rules line by line and puts the limits after them   Status: accepted
- Chosen: limits last, and said to win
- Instead of: the rules at the end, as the last word
- Because: E9; people other than the admin write the rules, and they run with another member's Jira token
- You would notice it is wrong if: a rule that names another Jira project makes an issue there
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs (the text only; what a run really does is not checked by it)

D6. In Jira 시작일 goes to the first date field named Target start, Start date, Actual start or 시작일, and 끝난 날 to Target end, End date, Actual end, 종료일 or 완료일, never to Due date; work is logged as started at 09:00 Korean time on the day it ended   Status: accepted
- Chosen: a fixed order of names, each looked up in that Jira; 덧붙일 규칙 can name another field
- Instead of: asking each team for field numbers; using the due date when there is no end date
- Because: E6
- You would notice it is wrong if: the dates land in a field your team does not look at, or stay empty though a field exists
- To reverse: cheap for new records; dates already written stay in Jira
- Kept true by: nothing

D7. The plan screen's reason for a project without a guide now ends "작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다." instead of sending the person to the admin   Status: accepted
- Chosen: name what is missing, since the project's own people can put the key in
- Instead of: keeping "허브 관리자에게 … 넣어 달라고 하세요"
- Because: E2, H2
- You would notice it is wrong if: the line names a field the page does not show
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs

D8. `PAZMO_HUB_TRACKER_JIRA_IMAGE` on the Hub puts another image, pinned by digest, behind the Jira choice, for QA only; a malformed value stops the Hub at start and the page does not show that it is set   Status: accepted
- Chosen: one environment variable, unset on the company Hub
- Instead of: a hidden field on the page; a test-only build
- Because: QA of E6 and E11 must not reach a real Jira
- You would notice it is wrong if: the Hub's environment has this variable outside QA
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs

D9. With Jira a record cannot leave the project's key: the Hub gives the Office's Jira server the key as its limit (`JIRA_PROJECTS_FILTER`), and a record that still names an issue outside it is failed, not done, with "프로젝트 ABC 밖의 이슈(XYZ-3)에 남겨 기록한 것으로 치지 않습니다. …" and tried again. The one exception is the plan's existing issue, whose project is open to the plan's start and end records only   Status: accepted
- Chosen: both on the Hub, in the shapes an Office already takes, so older Offices are held to it too
- Instead of: the guide's words alone; a check in the Office
- Because: E9, D1, D5
- You would notice it is wrong if: a plan attached to an issue that has since moved to another Jira project fails under its old number (attach it by its current one); or an issue shows up in another project
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs, tests/fake-tracker-mcp.test.mjs

D10. When a project's key is changed while a plan runs, that plan's remaining records stay in the Jira project its Tasks were made in; a start record that failed is tried again with the new key, and a plan started later uses the new key. An emptied key stops the running plan's records as well   Status: accepted
- Chosen: read the project off the Task the record is for; a record an Office is making at that moment is held to the project it was handed out with, which the Hub keeps with that lease only (`leased_limit` on `hub_kit_records`, dropped when the lease ends)
- Instead of: following the new key at once (the plan's own Tasks would then count as outside it, and every record of it would fail; a start record under way would be refused and make its Story and Tasks a second time)
- Because: E2, E9
- You would notice it is wrong if: after changing the key you expect a running plan's issues to move
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs

D11. A saved key is looked up only by the Office of who saved it (작업 기록 on, token working), one key a cycle (about 5 minutes), with Jira tools that only read; the Hub keeps the Jira project's name or "none" with the save it is of (`hub_tracker_project_checks`), and every hub member sees it beside the key   Status: accepted
- Chosen: one answer per save; every [저장] of the project, also one that changes only 덧붙일 규칙, and every change of the Jira address asks anew
- Instead of: keeping the answer while the key's text stays the same; letting any connected member's Office look
- Because: E11; what a token may see is the saver's, and an old answer must never stand beside a new save
- You would notice it is wrong if: `확인됨` turns to `아직 확인하지 않았습니다.` after someone without 작업 기록 changes only the rules
- To reverse: cheap (an older Hub or Office version ignores the table and the new route)
- Kept true by: tests/hub-tracker.test.mjs, tests/hub-mac-api.test.mjs, tests/tracker-token.test.mjs

D12. `이 Jira에 ABC 프로젝트가 없거나 볼 권한이 없습니다.` shows only when Jira itself refused a search for that key; an empty project list, an outage or a refused token leaves `아직 확인하지 않았습니다.`, tried again after 1 hour, then 2, 4, … up to once a day. An answer, also "none", stands until the project is saved again   Status: accepted
- Chosen: read off what Jira's tools returned, not off what claude says of it
- Instead of: taking an empty list as "none" (the tool gives the same empty list when Jira is down); looking again by itself after "none"
- Because: E11
- You would notice it is wrong if: after you get permission for the project in Jira the line stays until [저장] is pressed again; or a wrong key stays `아직 확인하지 않았습니다.` though 작업 기록 is connected
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs, tests/tracker-token.test.mjs

D13. The install line and `tracker on` at a terminal ask every time there is something to ask: also again after an earlier `n`, and when the token in place was refused. Not asked besides E8: the switch is already on and a token waits for a Jira that did not answer. Enter or `y` is yes; `n`, an ended input and Ctrl-C are no; another answer is asked again, three times in all; what was typed before the question showed is dropped   Status: accepted
- Chosen: nothing about a "no" is stored; the question goes away once 작업 기록 연결됨 passes
- Instead of: remembering the "no"; counting an Enter pressed during the install as a yes
- Because: E3, E4, E8, E9
- You would notice it is wrong if: someone who said `n` finds the question a nuisance each time they run the install line again
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs, tests/tracker-switch.test.mjs

D14. After a yes the token is checked first, then takes its place, and the switch goes on last. A refused token is kept nowhere and turns nothing on; when Jira cannot be reached the token and the switch stay on with "토큰을 아직 확인하지 못했습니다: … Office가 나중에 다시 확인합니다.", but a token in place is not replaced when its last check said that it works and was of this same token, on the Hub's tracker server as it is now and for this Mac's connection; a check of another address, token or Mac does not count. A yes to another address than the one that token was given for always replaces it (D22). `tracker login` alone still puts the token in first, and only while the Hub names a tracker (D24) at the address the token in place was given for (D28)   Status: accepted
- Chosen: the switch last, so that 작업 기록 켜짐 never stands on a token Jira refused
- Instead of: the switch first (Ctrl-C at the token would leave it on without a token)
- Because: E3, E8
- You would notice it is wrong if: 작업 기록 is on though Jira refused the token, or a Jira outage during the install leaves it off
- To reverse: cheap
- Kept true by: tests/tracker-token.test.mjs

D15. Of Claude Code only the user's own servers in ~/.claude.json (`mcpServers.<any name>.env` with JIRA_URL and JIRA_PERSONAL_TOKEN) count, the first one at the Hub's address with a token written out; the token is copied once, so a token changed later in Claude Code is not followed. For Claude, `tracker on --check` gives the question without a token and `tracker on --from-claude <address>` is the yes to that address; the Office takes the token only while the Hub's Jira is still at that address (a later change of the Hub's address asks again: D22)   Status: accepted
- Chosen: the address is part of the yes, checked in the Office on the very server the token would go to
- Instead of: a plain "yes" option that takes whatever address the Hub has by then; reading Claude Code's file again at each record
- Because: E3, E5, E9, H1
- You would notice it is wrong if: your Jira works in Claude Code but the question is E4's (it is set in one project only, or its token is a ${...} name)
- To reverse: cheap; a copied token leaves with `mac disconnect`
- Kept true by: tests/hub-installer.test.mjs, tests/tracker-token.test.mjs

D16. The user in `작업 기록 연결됨: <내 아이디>`, which the Hub stores, is Jira's login name (`qa-admin`), not its inner key (`JIRAUSER10100`), also for a Jira set up in 직접 입력; other trackers' ids stay as they were. Nothing uses the stored id to assign an issue   Status: accepted
- Chosen: read off the profile Jira's tool returned (a key, a login name and a display name together)
- Instead of: trusting which of the two claude picks; the display name
- Because: E3
- You would notice it is wrong if: the line shows a JIRAUSER number more than 6 hours after the Office followed this version
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs

D17. Claude reads the projects' keys with `tracker projects` and saves one with `tracker key --project <이름 또는 id> --key <키>`, as this Mac's member. A refusal names the admin, the project's creator and, by name, the owners of its repos (which every member sees on 레포). From a Mac a key is not saved while the Hub has no Jira address or is on 직접 입력, and is not emptied; 덧붙일 규칙 stay   Status: accepted
- Chosen: the page's own save behind a Mac command, narrower than the page where a save would connect nothing or stop records
- Instead of: saving a key before the address is there, as the page does; emptying a key by a word in a chat
- Because: E10, H2
- You would notice it is wrong if: before the admin has put the Jira address in, "이 프로젝트 Jira는 ABC로 해 줘" is refused though the page takes the key
- To reverse: cheap
- Kept true by: tests/hub-mac-api.test.mjs, tests/tracker-switch.test.mjs, tests/hub-installer.test.mjs

D18. Claude asks before it turns 작업 기록 on with Claude Code's token and before every key it saves, also when the request already named the project and the key or said not to ask; without a Jira in Claude Code the person runs `tracker on` in a terminal. The install prompt no longer turns 작업 기록 on: the install window asks, and the person answers there   Status: accepted
- Chosen: the request is never the yes
- Instead of: taking "쿠폰 개편 Jira는 ABC로 해 줘" as the yes; `tracker on` run by Claude during the install
- Because: E5, E9, E10
- You would notice it is wrong if: the second question feels like a nuisance, or Claude saves or turns on without one
- To reverse: cheap (words only)
- Kept true by: tests/tracker-switch.test.mjs, tests/hub-mac-pages.test.mjs (the words; what a claude does with them was tried by hand)

D19. `tracker guide` says of a project without a guide "작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다." instead of sending the person to the admin, as D7 on the plan screen   Status: accepted
- Chosen: the words of D7
- Instead of: keeping "허브 관리자에게 … 넣어 달라고 하세요", which is no longer who does it
- Because: E2, H2
- You would notice it is wrong if: the line names a field the page does not show
- To reverse: cheap
- Kept true by: tests/tracker-switch.test.mjs

D20. When a new token that could not be checked takes the old one's place, the Hub forgets what it held of the member's token (none, or refused) before 작업 기록 goes on: /mac says that the Office is checking it, records are tried instead of skipped, and `tracker on` does not ask again. `tracker login` alone does the same (E13), before it checks the new token, so that a record started during the check is not skipped either; an old token whose last check said that it works stays known until the check is done   Status: accepted
- Chosen: the Office tells the Hub `unchecked`; a Hub from before it refuses the word, which changes nothing else
- Instead of: leaving the old state until the Office's own check (records started meanwhile were skipped for good)
- Because: E4, D13, D14
- You would notice it is wrong if: with Jira down, a token that later turns out refused shows `기록하지 못했습니다` on a plan where before nothing was tried
- To reverse: cheap
- Kept true by: tests/tracker-token.test.mjs, tests/hub-mac-api.test.mjs

D21. The Jira guide says that 덧붙일 규칙 were added by the project's people and that only what they say of issue types, fields, status names and values is followed; 지킬 것 gains two limits: read no issue the record does not need, and write nothing an issue contains (title, description, comments) into the answer's reason or skipped   Status: accepted
- Chosen: say who wrote the rules and what they may decide, also in the recording claude's prompt, which no longer calls the guide the admin's
- Instead of: treating the rules as the admin's words; checking a rule's text when it is saved
- Because: E9, D5; the rules run with another member's Jira token, the reason is shown to the whole team and skipped is kept on the Hub
- You would notice it is wrong if: a rule your team needs (say, a comment on the Story) is not followed
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs, tests/tracker-record.test.mjs (the words only; what a run really does is not checked by them)

D22. The Office keeps the address the person agreed to in a file of its own beside the token (`.tracker-token.address`, naming the token only by a salted hash), and starts no tracker server with the token at another address: no record, token check or project look-up. Every server setting counts as address except a short list that cannot send the token elsewhere (ENABLED_TOOLS, TOOLSETS, read-only, project filter, certificate check, logging): a proxy, a second address or a setting we do not know asks again; a new image, other tools, the same address saved again or a switch between Jira and 직접 입력 at one address does not. When the agreed address is back, the old token works again without a question   Status: accepted
- Chosen: one check in the one place that starts a tracker server; when in doubt, ask
- Instead of: comparing JIRA_URL alone (a proxy would get the token); asking on every change of the server
- Because: E12, E8
- You would notice it is wrong if: members are asked again though the admin changed only the image or the tools; with 직접 입력 and no address in the settings, another image repository asks
- To reverse: costly (the kept addresses would no longer be read, and tokens would follow the Hub again)
- Kept true by: tests/tracker-address.test.mjs, tests/tracker-token.test.mjs

D23. A token from before this version keeps working without a question when its last check was of this same token, server and Mac connection and did not refuse it: it said that it works, or Jira did not answer at that moment. Any other is asked about once with E12's sentence, though its address did not change: one never checked or refused, and one whose server settings the admin changed since its last check. A Mac still on the version from before when the admin changes the address is not covered: F7   Status: accepted
- Chosen: a check that decided nothing counts as well, since the token was going to that server already (changed in the review: at first only "works" counted, and a short Jira outage would have asked people whose records work)
- Instead of: taking the present address over for every stored token; asking everyone after the update
- Because: E12; nobody whose records work today is asked again
- You would notice it is wrong if: right after the update a member whose records worked sees "허브의 트래커 주소가 바뀌었습니다…" though nothing was changed
- To reverse: cheap (one `tracker on` answers it)
- Kept true by: tests/tracker-token.test.mjs

D24. `tracker login` puts a token in only while the Hub can say which tracker it is for. Without a Hub connection, with the Hub out of reach, or with no tracker on the Hub it now says why, keeps nothing and leaves the token in place as it was; before, it kept the new one for later   Status: accepted
- Chosen: no token without an address it was given for
- Instead of: keeping it without one and asking later
- Because: E12
- You would notice it is wrong if: someone puts their token in before the admin has set the tracker and has to do it again
- To reverse: cheap
- Kept true by: tests/tracker-token.test.mjs

D25. While a member's token waits for the answer, their records are not skipped: each fails with "허브의 트래커 주소가 바뀌었습니다. … 이 기록을 맡은 사람이 …" on the plan page and is tried again as any failed record (up to every 30 minutes, for 3 days). Those are made after the answer; one older than 3 days is not made any more   Status: accepted
- Chosen: the present retry rules, unchanged
- Instead of: skipping them as for a missing token (lost for good); holding them without an end
- Because: E12 ("이어서 기록"), H5
- You would notice it is wrong if: someone answers after more than 3 days and the records from before are missing in Jira
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs

D26. The Hub learns the waiting token as a new word, `moved`, kept as `missing` with a mark in a new column of `hub_tracker_tokens`. A Hub from before refuses the word and shows what it last knew, and the Office tells it again every hour; a Hub put back to an older version reads the token as missing. An Office put back to an older version reads its token as before and sends it wherever the Hub says, without asking   Status: accepted
- Chosen: an added column, so that the table and older versions stay as they are
- Instead of: rebuilding the table for a fourth state
- Because: E12; Macs and the Hub do not change version at the same moment
- You would notice it is wrong if: /mac still shows 작업 기록 연결됨 more than about 5 minutes after the address was changed
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs, tests/hub-mac-api.test.mjs

D27. When Jira is picked and has no address, `tracker on`, `tracker status` and `tracker guide` say "Jira 주소가 비어 있어 지금은 아무도 기록하지 않습니다. …"; 직접 입력, and a Hub from before, keep "트래커 MCP 서버가 비어 있어 …". The install prompt names both   Status: accepted
- Chosen: the Hub says which one is empty, the Office says the sentence
- Instead of: one new sentence for both
- Because: E14
- You would notice it is wrong if: Claude, with an old copied prompt, does not say what an empty Jira address means
- To reverse: cheap
- Kept true by: tests/tracker-switch.test.mjs, tests/hub-mac-pages.test.mjs

D28. `tracker login` is no answer to a changed address: while the token in place was given for another address than the Hub's, it keeps nothing new, sends nothing and says "토큰을 넣지 않았습니다. 허브의 트래커 주소가 바뀌었습니다. …" with `tracker on`   Status: accepted
- Chosen: only the question of `tracker on` (or Claude's) moves a member to a new address
- Instead of: taking the typed token as the yes, as it was until the review (it went to the new address, which nothing on the screen named)
- Because: E12, H5
- You would notice it is wrong if: someone who already made a token at the new Jira has to paste it again at `tracker on`
- To reverse: cheap
- Kept true by: tests/tracker-token.test.mjs

## Flags

F1. With Jira picked but no address yet, `tracker status` and `tracker on` on a Mac still say "트래커 MCP 서버가 비어 있어…", while the page says "Jira 주소가 비어 있어…"   Status: answered
- Options: (a) leave it, since the plan keeps `tracker status` Unchanged and the install prompt looks for those words; (b) change the sentence, the prompt and its test together
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-23): (b) change them together: E14

F2. When the admin changes the Jira address on the Hub, each connected member's Office checks its stored token at the new address by itself, also one copied from Claude Code after a yes to the old address; nobody is asked   Status: answered
- Options: (a) leave it, as it was before this work: only an admin changes the address; (b) keep the agreed address with the token and ask again (`tracker on`) after a change; until each member answers, their records stop
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-23): (b) keep the agreed address with the token and ask again: E12

F3. Whoever may set a project's key also writes rules that another member's recording claude reads with that member's token. With the words before D21 a rule made it copy another issue's title into `skipped` (2 of 2 tries on the fake Jira; `reason`, which the plan page shows, 0 of 2); with D21 0 of 4. It is held by words, not by code   Status: answered
- Options: (a) leave it at D21; (b) also never show the model's own sentence as the reason of a failed Jira record (fixed sentences only; the plan page then says less of why); (c) an admin approves each project's key and rules, which changes H2
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-23): (a) leave it at D21

F4. `tracker login` alone while Jira is down leaves the Hub at the old token's state ("none" or "refused"), so records started meanwhile are skipped (final review, 4)   Status: answered
- Options: (a) leave it, as before this work; (b) the same as `tracker on` (D20)
- Answer (JongKun Kim, 2026-12-23): (b): E13

F5. The admin keeps the Jira address and, on 직접 입력, puts in an image from another repository, or turns the certificate check off (JIRA_SSL_VERIFY=false). Each connected member's token then goes to that program, or over a connection someone on the network could pose on, without a question (security review; confirmed for the image by tracing, for the certificate in part)   Status: answered
- Options: (a) leave it: E12 asks about the address only, and only an admin can change either; (b) ask again when the image is from another repository than the product's own or the one agreed to, and when the certificate check is changed. A new version of the product asks nothing either way; switching from Jira to 직접 입력 at the same address would then ask when the image is another one, which E12 says it does not
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-24): (a) leave it

F6. On 직접 입력 the question of `tracker on` names no address ("트래커에 내 작업 기록을 남길까요?"), and `tracker login` names none with Jira either, so a member agrees to an address they do not see; an admin's change between the question and the pasted token goes unnoticed there (security and code review; confirmed). With Jira picked, `tracker on` ties the yes to the address and E3's question or the token page shows it   Status: answered
- Options: (a) leave the words, as before this work; (b) print where the token would go before it is read, in both commands, and refuse when it changed meanwhile
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-24): (a) leave the words

F7. A Mac that was off, or did not update yet, still runs the Office from before. When the admin changes the Jira address then, that Office sends the token to the new address once more, and after its update the new version takes that address as agreed (security review; confirmed by reading both versions, not run)   Status: answered
- Options: (a) leave it and change the address only once every Mac shows the new version; (b) the Hub gives an Office from before this version no tracker server once the address has changed, so its records stop until it has updated
- Blocks: nothing (for the final review)
- Answer (JongKun Kim, 2026-12-24): (a) leave it; the address is changed only once every Mac shows the new version
