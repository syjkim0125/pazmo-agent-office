# Decisions: tracker-records-kit-plans

<!--
Entry format:
D1. <the decision in one line>                               Status: proposed   <!-- later: accepted | changed -->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. Office role runs normally load only the Office's own MCP bridge; the recording run loads the hub's tracker MCP server as its only MCP server     Status: proposed
- Chosen: a separate short claude run per record with a strict MCP config holding only the tracker MCP, outside any kit session.
- Instead of: Office code calling one tracker's REST API (couples the product to Jira); the kit session's claude recording through MCP (token in the sandbox, absent at take and merge).
- Because: the plan's Why (no coupling to one tracker) and E9 (no token in the kit session). The existing way is `src/runners/claude-profile.ts:45` (`--strict-mcp-config` with the Office bridge only); the recording run keeps strict config but names the tracker server.
- You would notice it is wrong if: a record names a field or tracker the guide did not ask for, or a kit session's init lists an MCP server.
- To reverse: costly
- Kept true by: nothing yet

D2. The Office runs a container image the hub admin chose, beside itself, for the tracker MCP server     Status: proposed
- Chosen: the admin's image (pinned by digest) or a URL; started only for a record or a token check, removed after.
- Instead of: carrying tracker MCP servers in the Office image (couples the image to trackers, needs a release per tracker).
- Because: the plan's Why and H7 (only the admin chooses the server). The existing way runs only images fixed in code (the Office image and the sandbox image, `src/runners/container-verifier.ts`).
- You would notice it is wrong if: a member can change which server runs with their token, or a tracker change needs a new Office image.
- To reverse: costly
- Kept true by: nothing yet

D3. The 트래커 MCP 서버 field takes only an image pinned by sha256 digest or an https:// address without user info, `?` or `#`; an image needs a 토큰을 넘길 이름 (an environment variable name), an address may leave it empty (the token goes in `Authorization`) or name a header     Status: proposed
- Chosen: refuse anything else on [저장] with the reason, keeping what was typed.
- Instead of: any image tag or URL (a moving tag changes the code that holds members' tokens; http or a query can carry or leak a token); a separate field for the header name.
- Because: D2 (pinned image), E1's placeholder for 토큰을 넘길 이름, and E9 (no token on the Hub or on the wire in clear).
- You would notice it is wrong if: an admin cannot enter the server the team really uses (for example one that needs a query parameter).
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs "what the fields refuse"

D4. 서버 설정 refuses a line whose name looks secret (TOKEN, SECRET, PASSWORD, PASSWD, API_KEY, PRIVATE_KEY, CREDENTIAL) or equals the 토큰을 넘길 이름     Status: proposed
- Chosen: a name check on [저장], with "토큰·비밀번호는 허브에 넣지 말고 각자 Mac에서 넣습니다."
- Instead of: no check (an admin could paste their own token into the Hub's database); guessing secrets from values.
- Because: E9 (a token never on the Hub, screen or DB) and H8.
- You would notice it is wrong if: a tracker MCP server needs a non-secret setting whose name contains one of those words.
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs "what the fields refuse"

D5. The 작업 기록 연동 page is `/tracker`, linked from the 팀 page's 더 보기 for every member; one [저장] saves the team fields and every project's 기록 안내 글 together; the Hub keeps `hub_tracker_events` (작업 기록 켜짐/꺼짐 per member, 팀 설정 저장 by whom) and shows the switch's last change and the last save     Status: proposed
- Chosen: one page and one form; the events in their own table that later tasks add their kinds to (토큰 통함/안 통함).
- Instead of: a page per project for the guides; a link in the header menu; no stored events.
- Because: E1 (one [저장], 내 설정 on the same page) and the plan's Events to record (작업 기록 켜짐/꺼짐).
- You would notice it is wrong if: a member cannot find the page from the 팀 page, or an admin's save of one guide undoes another admin's guide saved meanwhile (the last save wins).
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs

D6. Every issue the records create ends its description with a marker line (`pazmo:<plan id>` for the Story, `pazmo:<plan id>/<share id>` for a Task), and the merged record's work log carries the share's marker as its comment; a record reads the parent's children and the Task's work logs first and reuses what carries its marker     Status: proposed
- Chosen: a marker the recording claude writes and looks for, besides the keys the caller already holds (`known`).
- Instead of: only the keys kept by the Office (a record whose answer was lost after the tracker made the issue makes it again); searching the tracker by title (titles repeat; not every tracker MCP can search).
- Because: E9 (no Story or Task twice, even when a turn runs again or the Office restarts) and E5 (the merged record once).
- You would notice it is wrong if: a team does not want the `pazmo:` line in its issues, or a Task appears twice after an Office restart mid-record.
- To reverse: cheap (issues already made keep the line)
- Kept true by: tests/tracker-record.test.mjs "a started plan makes one Story and one Task per share…", "taking, merging and finishing…"

D7. For an address (https) server the token goes as `Authorization: Bearer <token>`, or as the raw value of the header the 토큰을 넘길 이름 names; each 서버 설정 line goes as a header of that name     Status: proposed
- Chosen: claude's own `headers` in the MCP config, the token named as `${PAZMO_TRACKER_TOKEN}` (claude 2.1.346 expands it from its environment; checked by hand), so the token is in no file or argument.
- Instead of: the raw token in Authorization (most token servers want Bearer); ignoring 서버 설정 for an address server.
- Because: E1's placeholder for 토큰을 넘길 이름 ("비워 두면 Authorization 헤더로 넘깁니다") and E9.
- You would notice it is wrong if: an address server the team uses refuses the token (wants another scheme in Authorization) or rejects an unknown header.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "an address server takes the token in Authorization or the named header…"

D8. A record refuses, with a reason on the plan screen, an address server or address-server setting holding `${`, an image not pinned by digest, and a 토큰을 넘길 이름 that docker reads itself (PATH, HOME, DOCKER_*, LD_*, DYLD_*); an image's 서버 설정 go to docker as an env-file, untouched     Status: proposed
- Chosen: the check at record time in the Office (claude expands `${NAME}` anywhere in its MCP config, has no escape for it, and its environment holds the member's claude token: a setting `${CLAUDE_CODE_OAUTH_TOKEN}` would hand that token to the admin's server).
- Instead of: refusing it on the Hub's [저장] as well (T1's form; would show the problem to the admin when they type it; can be added later); passing settings through claude's config.
- Because: E9 (no token where it does not belong) and D3 (only a pinned image).
- You would notice it is wrong if: a tracker needs a setting value with `${` in it (it fails with "서버 설정 …의 값에 ${ 가 들어 있어 쓸 수 없습니다").
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "an address server takes the token…"

D9. A project with no 기록 안내 글 records nothing: the record fails with "이 프로젝트에 기록 안내 글이 없습니다. 허브 관리자에게 작업 기록 연동 페이지에서 넣어 달라고 하세요." (the token check needs no guide)     Status: proposed
- Chosen: no record without the guide, shown as a failed record line.
- Instead of: letting claude pick the tracker project and issue types itself.
- Because: H6 (the guide per project says which tracker project the work goes to) and the plan's Why (the product knows no tracker).
- You would notice it is wrong if: a team that set only the server expects records and sees this reason on every plan.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "a server that cannot start, no token, no server or no guide fails before claude"

D10. The tracker MCP container runs `docker run -i --rm --pull never --network bridge --cap-drop ALL --security-opt no-new-privileges --pids-limit 256`, labelled `pazmo.tracker.run=<run id>`, after `docker pull` by digest when missing; the recording claude gets a new empty home each run, removed after     Status: proposed
- Chosen: a locked-down container per record, removed by label after the run (and `cleanupTrackerContainers` for what a stopped Office left).
- Instead of: a long-running tracker container per Office (a token in a running container between records); no capability limits.
- Because: D2 (started only for a record or a token check, removed after) and E9.
- You would notice it is wrong if: an admin's tracker MCP image needs a Linux capability or writes as root and fails to start.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "a token check starts the admin's image…", "a run that does not end in time…", "leftover tracker containers are removed by label"

D11. The Hub keeps a plan's records in `hub_kit_records`, one row per (plan, share or plan, kind): `plan_started` and `plan_done` are the PL's Office's, `share_taken` and `share_merged` the share's executor's Office's, each taken through any of that member's links (`kit-record-next`, `kit-record-result`); a share's records wait for the plan's start record; a share that started over on another member makes that member's `share_taken` on the same row; every outcome is also a plan event (`tracker_recorded`, `tracker_failed`, `tracker_skipped`) with its reason     Status: proposed
- Chosen: a record queue beside the kit plan tables, rows made where the events happen (이대로 시작, an Office's first lease of a share, the merge, the last share merged) only for a plan whose PL had 작업 기록 on, on a Hub with a tracker server, at 이대로 시작; nullable columns `hub_kit_shares.estimate_minutes`, `hub_kit_shares.work_seconds` and `hub_kit_plans.tracker_issue` that T6, T7 and T8 fill, read when a record is leased; `hub_tracker_tokens` (ok, refused, missing; no row: unknown) that T5 fills.
- Instead of: one Office recording everything with the PL's token (E9: nothing in the name of someone who did not turn it on); records inside the kit lane's lease (a record would hold the share's lease and wait on the tracker).
- Because: E3–E5 (who records what, when), E7's last line, E9 (one row per record: a retry or restart never makes a second Story or Task) and the plan's Events to record.
- You would notice it is wrong if: a Task changes in the name of someone other than the share's executor, or a plan started while its PL had 작업 기록 off shows a tracker line.
- To reverse: costly (stored rows and events)
- Kept true by: tests/hub-kit-records.test.mjs

D12. The tracker keys show as text, not links: `트래커: <key>` in the plan head and each repo box     Status: changed
- Chosen: the key in bold text (see F2 for the link).
- Changed (JongKun Kim, 2026-12-15 final review, F2 (a), H9): keys link through the admin's 이슈 주소 (D35); bold text stays only while it is empty.
- Instead of: a link built from 서버 설정 (a Jira-only guess such as JIRA_URL + /browse/; the product knows no tracker); a link the recording claude reports (not checked against any tracker yet).
- Because: S1 needs an issue address, and the recording run returns keys only; no field of E1 gives an address.
- You would notice it is wrong if: a person expects to click `트래커: EEVEE-12` to open the issue.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans S1, E3, E4, E5, E7, E8…"

D13. A failed record is retried 2, 4, 8, 15 and then every 30 minutes, for 3 days from its first failure; after that its line says `기록하지 못했습니다: <이유>. 더 시도하지 않습니다.`     Status: proposed
- Chosen: retries spaced out, a bound, and the line saying so when it ends; the reason a run already ends with "Office가 다시 시도합니다." is said once.
- Instead of: retrying every few minutes forever (each try is a claude run on the member's subscription, and a wrong guide or a removed project would never stop); retrying only while the plan runs (a merge and the plan's end come when it is done).
- Because: H5 and E8 (the missing record filled within minutes of the tracker coming back; the kit goes on meanwhile).
- You would notice it is wrong if: a tracker down over a long holiday leaves records that are never filled, with no way to try again.
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs "H5, E8: a failed record is retried later…"

D14. H4 in detail: a record is skipped when it is made or taken while its member has 작업 기록 off or the Hub holds `missing` or `refused` for their token (an unknown token is recorded); an executor's Office that finds no token file (NO_TOKEN) skips that share's record with E7's sentence, while a PL's plan record with NO_TOKEN fails and is retried; a PL who turns 작업 기록 off before the start is recorded skips it, and the shares' records then say `트래커에 이 기획의 Story를 만들지 않아 기록하지 않았습니다.`     Status: proposed
- Chosen: skip as soon as the Hub or the Office knows, with the reason on the plan page and in the plan's events; a skipped record is not made later when the member turns it on.
- Instead of: retrying a missing token forever (E7 says the record is left empty); recording a PL's plan without its Story.
- Because: H4, E7 and E9 (nothing in the name of someone who has it off).
- You would notice it is wrong if: a member who turns 작업 기록 on or puts a token in during a share expects its earlier taking to be recorded.
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs "H4, E7…", "the roll back…"

D15. A plan attached to an existing issue (S3, E6; T8 fills it) moves that issue to 완료 once every share is merged, as a plan's own Story     Status: proposed
- Chosen: the existing issue stands for the plan's Story in every record, `plan_done` included.
- Instead of: leaving the existing issue's status alone (it may hold work besides this plan).
- Because: E5 (the Story 완료 when every share is merged) and E6 (the issue takes the Story's place).
- You would notice it is wrong if: a team attaches several plans to one issue and sees it 완료 after the first plan.
- To reverse: cheap
- Kept true by: nothing yet (T8 sets the existing issue)

D16. The record lines read `기록 전: 기획 시작` / `맡음` / `머지`, `기록됨: 맡음 · <the time it was taken>`, `기록됨: 머지 · 작업 시간 <h시간 m분>` (`기록됨: 머지 · <the time it was merged>` while the work time is unknown, before T7), `기록됨: 완료 · <time>` in the plan head once the Story is done, and a share's two skipped records say E7's sentence once     Status: proposed
- Chosen: the event's own time (as the Task's dates), the team's zone; work time "1시간 5분", "2시간", "45분", minutes rounded up.
- Instead of: the time the record was written.
- Because: E4, E5 and the quality bar's states (기록 전, 기록됨, 기록하지 못함 each visible).
- You would notice it is wrong if: a person reads `기록됨: 맡음 · 14:05` as the time the tracker was written and it differs by minutes.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans S1, E3, E4, E5, E7, E8…"

D17. The Office records one record at a time in the background, asked for in its claim tick after the kit shares, only when live with its runners ready; the recording run uses the image's claude with model `sonnet` and the token file `/home/node/.pazmo-office/tracker-token` (`CONTAINER_TRACKER_TOKEN`, in the Office data volume, where T5 puts it)     Status: proposed
- Chosen: a lane of its own beside the kit lane; a result the Hub did not get is sent again, never recorded again.
- Instead of: recording inside the kit lane's job (a merge would wait for the tracker, against the plan's "기록은 일을 기다리게 하지 않는다"); the member's role model (a record is a handful of tool calls).
- Because: H5, H8 and the plan's Must not get worse.
- You would notice it is wrong if: a share's merge waits while a record runs, or records stop when the Office runs on another model setting.
- To reverse: cheap
- Kept true by: tests/team-tracker-lane.test.mjs

D18. The /mac row 작업 기록 연결됨 comes after the four rows, only on a hub with a tracker MCP server, and never counts in the setup check: the hub opens with the four rows as before; `/api/mac/setup` gives it apart from `rows`, as `tracker`, and `mac status` prints it last     Status: proposed
- Chosen: pass `작업 기록 연결됨: <트래커의 내 아이디>`; refused `아직: 트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.` and no token `아직: 이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.`, each with `~/.pazmo/bin/pazmo-office tracker login`; before an Office has said, `확인 중: Office가 트래커 토큰을 확인하는 중입니다.` (or the earlier rows' `Mac을 연결하면 확인합니다.` / `Office가 켜지면 확인합니다.`); what the Office last found stands while it is off; with the row shown and the four not passed, the line above reads `아래 처음 네 칸이 모두 통과하면 허브로 들어갑니다. 작업 기록 연결됨은 작업 기록을 쓸 때만 필요합니다.`
- Instead of: a fifth row in `rows` that the hub's gate waits on (members who never record would be held at /mac; a Mac from before T5 refuses an unknown row key in `mac status`).
- Because: S6, E2 and the plan's Unchanged (the four rows' names and judgments; 작업 기록 off is the default).
- You would notice it is wrong if: a team expects members without a token to be held at /mac, or the row shows on a hub whose tracker server is empty.
- To reverse: cheap
- Kept true by: tests/hub-setup.test.mjs "tracker-records-kit-plans S6, E2…", tests/hub-mac-api.test.mjs "tracker-records-kit-plans T5…", tests/hub-tracker.test.mjs "S6, E2: trackerRow…"

D19. A token is `refused` only when the recording claude says, after a tracker tool call, that the tracker refused the token itself (whoami's answer carries `"token": "refused"`, code `TOKEN_REFUSED`); `missing` when the Office has no token file; any other failed check (tracker down, MCP server not connecting, claude not ready) is no judgment: nothing goes to the Hub, which keeps what it knew     Status: proposed
- Chosen: the whoami prompt asks claude to mark a refusal of the token apart from other failures; `tracker login` prints `토큰을 확인하지 못했습니다: <이유>. Office가 나중에 다시 확인합니다.` for the rest.
- Instead of: any failed whoami as refused (a tracker outage during a check would mark every member refused, and D14 skips their records for good).
- Because: H4, D14 and E8 (the tracker being down is H5's, not a missing token).
- You would notice it is wrong if: an address (https) server that refuses a bad token already at connection never shows `트래커가 이 토큰을 받지 않습니다` on /mac, only `토큰을 확인하지 못했습니다` at `tracker login`.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "a tracker that does not answer or refuses the token…", tests/tracker-token.test.mjs

D20. The Office checks the token at `tracker login`, when the Hub's tracker server or the token file changed, every 6 hours after a settled result and every hour after a check that could not judge; a missing token is told without claude; the last check is kept in `<Office data>/team/tracker-check.json` as a hash of the server and the token file's identity (inode, size, time, mode), never of the token     Status: proposed
- Chosen: a token watch beside the record lane in the Office image, looking every 5 minutes (the Mac check's period) and running whoami only when a check is due, live and with its runners ready; `tracker login` and the watch share the file, so neither checks what the other just did.
- Instead of: hourly checks (24 claude runs a day per member with a token); checks only at login (an expired token would show as working on /mac for good).
- Because: E2 ("몇 분 안에" after login), the plan's Events to record and the cost of a claude run per check.
- You would notice it is wrong if: a token revoked in the tracker still shows `작업 기록 연결됨` on /mac hours later (until the next check, or the next record fails with H5's line).
- To reverse: cheap
- Kept true by: tests/tracker-token.test.mjs "T5: the Office tells the Hub a token that is not there without claude…", "T5, H4…"

D21. The Hub keeps each member's token state in `hub_tracker_tokens` (state, the tracker user only while it works, when checked), told by their Office over the Mac token (`GET /api/mac/tracker` gives the server, `POST /api/mac/tracker-token` takes `ok`+user, `refused` or `missing`); a change is a `token_ok` (detail: user) or `token_not_ok` (detail: state) event in `hub_tracker_events`, the same answer again none; `mac disconnect` (`/api/mac/revoke`) forgets the state (unknown), `uninstall` does not reach the Hub and leaves it     Status: proposed
- Chosen: the Mac API rather than a repo link (a member with no repo still has a Mac link); stored rows kept, no token or token hash on the Hub.
- Instead of: putting the state in the heartbeat (every beat would carry it; an old Hub would refuse the field); keeping the state after a disconnect (H4 would go on recording for a token that is gone).
- Because: E2, E9 (no token on the Hub), H4 and the plan's Events to record (토큰 통함/안 통함).
- You would notice it is wrong if: after `mac disconnect` and a new install, /mac shows the earlier tracker user before the new Office has checked.
- To reverse: costly (stored rows and events)
- Kept true by: tests/hub-tracker.test.mjs "T5: what a member's Office found…", tests/hub-mac-api.test.mjs "tracker-records-kit-plans T5…"

D22. `~/.pazmo/bin/pazmo-office tracker login` takes no argument; it reads the token at the terminal with echo off, or one line from a pipe (a socket pair counts, as node gives its children); a file or no input is refused (`TRACKER_TTY`), so is an empty token (`TRACKER_TOKEN_EMPTY`) and an Office that is off (`OFFICE_OFF`); the Office takes one line of 8–4000 printable characters without spaces, and the command exits 1 unless the token was confirmed working or the hub has no server yet     Status: proposed
- Chosen: the token on the Office container's standard input through the shell's own printf (in no process's arguments); `mac disconnect` and `uninstall` remove it with the claude and GitHub logins (`Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다`).
- Instead of: taking the token as an argument or from a file (shell history, file left behind).
- Because: E2, E9 and H8.
- You would notice it is wrong if: a person's script that redirects a file into the command is refused.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "tracker-records-kit-plans T5…", tests/container-setup.test.mjs "forgetContainerLogins removes…"

D23. The split form's 예상 시간 field shows on each repo line only while the plan's PL has 작업 기록 on and the Hub has a tracker server; it is prefilled with the AI's estimate (`4시간`, `1시간 30분`, `45분`) and takes `<n>시간`, `<n>분` or `<n>시간 <n>분` up to 999시간, or empty for no estimate; anything else is refused with `레포 <repo>의 예상 시간은 4시간, 90분, 1시간 30분처럼 999시간까지 적거나 비워 두세요.` and what was typed stays     Status: proposed
- Chosen: the field only for a plan that would have records (the same rule as `onPlanStarted`); a form without the field (the PL off, or an older page) keeps the AI's estimate for the proposed repos and none for a repo the PL added.
- Instead of: the field for every PL (changes the split form of PLs who are off); free text passed to the tracker; hours only.
- Because: E3 (a PL with 작업 기록 on sees the AI's value and may change it), H2, and the plan's Unchanged (the form of a PL who is off, or on a Hub without a server).
- You would notice it is wrong if: a PL who turns 작업 기록 on after the proposal came expects the field before reloading the page, or types `4h` / `반나절` and expects it taken.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans T6, E3…", tests/hub-kit-records.test.mjs "T6: a form that did not ask…"

D24. The repo split's AI answers `estimateMinutes` per share, a whole number of minutes 1–59940 (split role `pazmo-split@1.1.0`); the proposal keeps it, the share stores it in `hub_kit_shares.estimate_minutes` at 이대로 시작 (or when the Hub starts a Mac plan's proposal as it came), and the plan-started and share-taken records carry it     Status: proposed
- Chosen: an integer the Office checks strictly (a non-integer, zero or more than 999시간 fails the split as any broken rule does); a share with the key absent or null is taken without an estimate; a proposal stored before T6, or from an older Office, confirms with none.
- Instead of: a duration string from the AI (needs parsing of model text); failing a split that gives no estimate (the estimate matters only for records).
- Because: H2 (the AI proposes per share) and E3 (each Task's estimate is the confirm screen's value).
- You would notice it is wrong if: a Mac plan's Tasks carry estimates the PL never saw (Mac plans start without the confirm screen, so they take the AI's), or a split fails with `estimateMinutes: not a whole number of minutes`.
- To reverse: cheap
- Kept true by: tests/team-kit-splitter.test.mjs "tracker-records-kit-plans T6, E3…", tests/hub-kit-records.test.mjs "tracker-records-kit-plans T6, E3…", tests/hub-kit-plan-store.test.mjs "tracker-records-kit-plans T6: a Mac plan…"

D25. A share's work time is the sum, on the Office that ran its current kit session, of each kit turn's claude run (from the claude run's start to its end; conflict fixes, retries and failed turns included), kept in the share's session state (`state.json`, saved every minute while a turn runs) and sent with the merge result (`workSeconds`); a share that started over on another member's Office counts only the new Office's turns, and a session folder made before T7 sends none     Status: proposed
- Chosen: the executor Office's own session record, read once GitHub has merged; the Hub stores it in `hub_kit_shares.work_seconds` with the merge and drops (stores null) a value that is not 0 to 366 days of whole seconds, never refusing the merge for it.
- Instead of: adding the earlier executor's turns on a handover (that Office's session folder is gone or unreachable, and its turns were the earlier member's work, not the one the Task is logged under); counting from the share's start to its merge on the Hub's clock (counts the waiting for the PL, against H1); a partial sum for a session already running when the Office updated (an undercount logged as the work time).
- Because: H1 and E5 (the AI's actual run time of the share's turns, the conflict fix turns included, logged once at the merge) and the plan's "기록은 일을 기다리게 하지 않는다".
- You would notice it is wrong if: after a handover the Task's work log is much shorter than the plan page's conversation suggests, or a share in flight during the Office update shows `기록됨: 머지 · <시각>` without a work time and no work log in the tracker.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs "tracker-records-kit-plans T7, E5, H1…", tests/team-kit-lane.test.mjs "tracker-records-kit-plans T7, E5…", tests/hub-kit-records.test.mjs "E5: the executor records its merge once…", "tracker-records-kit-plans T7, E5…"

D26. 기존 트래커 이슈 (S3, E6) takes a key of ASCII letters, digits, `-` and `_`, starting with a letter or digit, up to 100 characters (trimmed; empty is none), the same on the web's 새 Story field and `team plan start --issue <key>`; it is stored in `hub_kit_plans.tracker_issue` (and the `created` event) when the plan is made, and taken only while that plan would have records (the PL's 작업 기록 on, a tracker server on the Hub), else refused     Status: proposed
- Chosen: the web field after 직접 수행 (label `기존 트래커 이슈 (선택)`, placeholder `예: EEVEE-77`), shown only while the plan would have records, or after a refused send that carried a value; a bad key is refused with `기존 트래커 이슈는 EEVEE-77처럼 영문자, 숫자, -, _로 100자까지 적거나 비워 두세요.`, a key while the plan would not record with `작업 기록이 꺼져 있거나 허브에 트래커 MCP 서버가 없어 기존 트래커 이슈에 붙일 수 없습니다. …`, the typed values kept. On the Mac the key is checked before anything is sent; the link's project list says `trackerIssue` (whether a plan may attach now), and a Hub without it refuses `--issue` (`PLAN_HUB_OLD`) rather than start a plan with a new Story; the issue is part of the Mac request's resend key only when given (a request without one keys as before).
- Instead of: any non-space text up to 200 (the records' TRACKER_KEY: lets a URL or `owner/repo#12` through, which a recording claude may read as something to open); keeping the key silently on a plan that will not record (the PL would think it attached); checking that the issue exists when the plan is made (the Hub knows no tracker; the start record fails with the tracker's reason and is retried, D13).
- Because: S3, E6 ("EEVEE-77에 붙여서 허브에 올려줘"), the plan's Why (tracker-neutral) and Unchanged (the form of a PL who is off, or on a Hub without a server).
- You would notice it is wrong if: a team's tracker keys hold other characters (`#`, `/`, `.`) and are refused, or a PL who turns 작업 기록 on with the 새 Story page open does not see the field until they reload it.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "tracker-records-kit-plans T8, S3, E6…", "tracker-records-kit-plans T8: link API…", tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans T8, S3, E6…", tests/team-kit-plan.test.mjs "tracker-records-kit-plans T8, S3, E6…", tests/hub-installer.test.mjs "tracker-records-kit-plans T8, S3…"

D27. A plan attached to an existing issue names it in its head from the start: before 이대로 시작 (while it would record) `트래커: <key> · 이대로 시작하면 새 Story 없이 이 이슈 아래에 레포 몫마다 Task를 붙입니다.`, after it `트래커: <key> · <the start record's line>` until the Tasks are made, then `트래커: <key>` as T4's line     Status: proposed
- Chosen: the PL's own key shown at once (bold text, as D12), the start record's state beside it.
- Instead of: T4's line unchanged (`트래커: 기록 전: 기획 시작` until the record is done: the PL cannot check on the confirm screen which issue the Tasks will go under).
- Because: E6 (`트래커: EEVEE-77` in the head) and the quality bar's states (기록 전, 기록됨, 기록하지 못함 each visible).
- You would notice it is wrong if: a person reads `트래커: EEVEE-77` before the record as a sign the Tasks are already in the tracker.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans T8, S3, E6…"

D28. Mac claude's 작업 기록 guide (S7, E2) is a part of the existing hub upload guide, not a new skill: `skills/pazmo-hub-upload/SKILL.md` (what `team upload --guide` prints, the install line puts in `~/.claude/skills` and the plugin's thin `pazmo-hub-upload` follows) gets a `## 작업 기록` section, its "when to use" sentence names "작업 기록 켜 줘", "작업 기록 켜졌어?", "작업 기록 안내 글 보여 줘", "토큰 넣어 줘" and "EEVEE-77에 붙여서 허브에 올려줘" for every team member, and the same sentence is the plugin wrapper's (a test keeps them equal)     Status: proposed
- Chosen: one guide that both ways of putting guides on a Mac already carry (#129's canonical copy is the repo's `skills/`, printed by the Mac's Office); "토큰 넣어 줘" is answered with `토큰은 채팅으로 받지 않습니다. Mac 터미널에서 아래 명령을 실행해 넣으세요(화면에 보이지 않게 입력받습니다).` and `~/.pazmo/bin/pazmo-office tracker login`, never running it; a token already pasted is not repeated or used, and the person is told to make a new one; `--issue '<key>'` is added to the start for "<KEY>에 붙여서 허브에 올려줘"; the Never list says claude does not create, change, comment on or log work on a tracker issue for a Hub plan, also with a tracker tool in the conversation (E9). The plugin wrapper also keeps tokens out of the chat when the guide cannot be read, and says the older-Office sentence when the printed guide has no part for the request.
- Instead of: a new skill `pazmo-tracker` in `skills/` (the install line, the login refresh, `/mac-files.sha256`, the hub bundle and the plugin detection of claude-plugin-installs-office D12/D13 all know exactly two guides: a much larger change); a plugin-only skill with its own steps (a Mac without the plugin gets no 작업 기록 by voice, and its steps could disagree with the Office's commands, against claude-plugin-installs-office D2).
- Because: S7 and E2 (by voice, `작업 기록을 켰습니다.`, the token only in the terminal), E6 (S3 from Mac claude) and E9 (no token in the claude chat; no second record).
- You would notice it is wrong if: "작업 기록 켜 줘" on a Mac does not reach this guide (claude answers on its own), or a repo owner who is not a PL is told the guide is only for the PL.
- To reverse: cheap
- Kept true by: tests/tracker-switch.test.mjs "tracker-records-kit-plans T9, S7, E2: the hub upload guide…", "T9, E9: no token in the chat…", "T9, S3, E6…", tests/office-plugin-install.test.mjs "claude-plugin-installs-office T6, E8, D2…"

D29. `~/.pazmo/bin/pazmo-office tracker on|off|status|guide [--project <name or id>]` runs `container tracker <action>` in the Office container, which asks the Hub's new Mac route `/api/mac/tracker-records` (GET: the switch, whether the Hub has a server, the 작업 기록 연결됨 row on a hub with one, and every project with its 기록 안내 글; POST `{on}`: the switch of the Mac token's member only, the page's same switch and 작업 기록 켜짐/꺼짐 event); the lines are `작업 기록을 켰습니다.` / `작업 기록을 껐습니다.` + `이제 내 이름으로는 트래커에 아무것도 남지 않습니다.` / `작업 기록 켜짐` or `작업 기록 꺼짐`, each followed by the row as `mac status` says it (only while on) or the hub's no-server sentence; guide prints `<project> 기록 안내 글:` and the text, every project's without --project     Status: proposed
- Chosen: the Mac token (the member is whoever this Mac is connected as; no body field can name another member); `on` says `작업 기록을 켰습니다.` also when it was already on (the switch is on after it, as E2 says); the guides go to every member's Mac, as the 작업 기록 연동 page shows them to every member; a refusal is the Office's `{"code","error"}` (`OFFICE_OFF`, `MAC_NOT_CONNECTED`, `MAC_REVOKED`, `HUB_TOO_OLD` on a Hub without the route, `HUB_UNREACHABLE`, `HUB_BAD_RESPONSE`, `TRACKER_PROJECT`).
- Instead of: the repo link API (a member with no repo link yet could not turn it); a separate route per action; `작업 기록이 이미 켜져 있습니다.` for a switch already on (E2 gives one reply).
- Because: S7, E2 (the switch E1 shows, by voice), E9 (a member changes only their own switch; no token on this route) and the plan's Events to record (작업 기록 켜짐/꺼짐).
- You would notice it is wrong if: the Mac says `작업 기록을 켰습니다.` while the 작업 기록 연동 page still says `작업 기록 꺼짐`, or a member's guide shows a project they expect to be hidden from them.
- To reverse: cheap
- Kept true by: tests/hub-mac-api.test.mjs "tracker-records-kit-plans T9, S7, E2, E9…", tests/tracker-switch.test.mjs "T9, E2: tracker on…", "T9, E2: tracker off and status…", "T9, E2: tracker guide…", tests/hub-installer.test.mjs "tracker-records-kit-plans T9, S7, E2…"

D30. A plan's start record looks for its Story in the tracker by the marker (`pazmo:<plan id>`, D6) before it makes one, and reuses an issue whose description ends with that line; a tracker MCP server with no tool that searches issues makes no Story: the record fails with `트래커 MCP 서버에 이슈를 찾는 도구가 없어 Story를 만들지 않았습니다(같은 Story가 두 번 생기지 않게).` and is retried (D13); an issue claude says it reused (its answer's `reused`) counts only when a tracker result of the same run shows that key with its own marker line     Status: proposed
- Chosen: the recording claude searches the tracker's issues for the marker text (then the plan's title), reads what it finds and reuses the one whose last line is the marker; Tasks are still found among the parent's children and work logs by their comment (D6). The answer check takes a reused key the caller did not give only with its marker beside it in one result, and `pazmo:<plan>/<share>` never passes for `pazmo:<plan>`. The fake tracker (T2) gained `search_issues`, and `FAKE_TRACKER_NO_SEARCH=1` leaves it out.
- Instead of: making the Story unless the Hub already holds its key (what made EEVEE-82 and EEVEE-83 in E9's QA: the Office stopped after the Story was made and before the record was reported); the Office keeping the keys it saw in a local file (a rerun by another lease holder or after the data is gone still makes it again); making the Story without looking on a tracker that cannot search (E9 again after any restart).
- Because: E9 (no Story twice, even when the Office restarts mid-record) and the plan's Roll back (a second issue is what makes the admin empty the server).
- You would notice it is wrong if: a team's tracker MCP server has a search tool but the start record still fails with the no-search sentence, or the search returns another plan's issue and the plan's Tasks go under it.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "E9: a rerun after the Office stopped between making the Story (or a Task) and reporting it…", "E9: a Story claude says it reused counts only when…", "the prompt carries the guide…"; tests/fake-tracker-mcp.test.mjs "T2 E9: search_issues…"

D31. `tracker login` at the terminal turns the echo off before it asks whether the Office is on and before it shows its prompt (the prompt's words unchanged), and puts the terminal back on every way out (the token read, a refusal, Ctrl-C with exit 130); a terminal that cannot turn its echo off is refused with `TRACKER_TTY` `터미널이 입력을 숨기지 못해 토큰을 받지 않았습니다. Mac 터미널에서 다시 실행하세요.`     Status: proposed
- Chosen: `stty -g`, the EXIT and INT/TERM/HUP traps, `stty -echo`, then the Office check and the prompt.
- Instead of: the prompt first and the echo off after it (a token pasted the moment the prompt shows was shown, E9's QA); reading the token with the echo still on when `stty -echo` fails.
- Because: E9 (no token on the terminal) and E2 (the token taken without showing it).
- You would notice it is wrong if: after `tracker login` stops (Ctrl-C, Office off) the terminal no longer shows what is typed.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "tracker-records-kit-plans T3, E9: at the terminal, tracker login turns the echo off before…"

D32. A share's record whose plan start record was given up (D13, 3 days of failures) is skipped as having no Story, with `트래커에 이 기획의 Story를 만들지 않아 기록하지 않았습니다.` (D14), when the executor's Office next asks     Status: proposed
- Chosen: the Hub's `next()` skips it with `no_story`, as it already does for a start record that was skipped.
- Instead of: leaving it `기록 전` for good (what the review found: nothing would ever make it); a manual retry (none exists in the plan).
- Because: E8 and D13 (a record stops being tried after 3 days) and D14's no-Story sentence.
- You would notice it is wrong if: a share's line says the Story was not made while the plan head shows `트래커: <key>`.
- To reverse: cheap
- Kept true by: tests/hub-kit-records.test.mjs "H5, E8: a failed record is retried later…"

D33. A share's record (맡음, 머지) first reads the Task the Hub names and changes it only when its description ends with that share's marker line (D6); otherwise it fails with `트래커의 <key>가 이 레포 몫의 Task가 아니어서(설명 끝에 몫 표식이 없음) 바꾸지 않았습니다.`, and the answer check takes a done answer only when a tracker result of the run shows the Task with that marker     Status: proposed
- Chosen: the prompt's first step and `checkAnswer`'s `carries(taskKey, shareMarker)` (the security review's finding: a PL's Office could report any key as a share's Task, and the executor's token would then change that issue in the executor's name).
- Instead of: trusting the key the PL's Office reported (the existing way: `seen(taskKey)` only); checking only on the Hub (it cannot read the tracker).
- Because: E9 (nothing in the name of someone who did not ask for it) and D6 (every Task ends with its marker).
- You would notice it is wrong if: a share's line says this sentence for a Task that does end with `pazmo:<plan>/<share>` (a tracker MCP whose issue read leaves out the description).
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "E9: a share's record given an issue that is not that share's Task…"

D34. A Mac ended on the web (`/macs/<id>/revoke` once the member has no connected Mac left, or `/members/<id>/revoke`) makes the Hub forget the member's token state, as `mac disconnect` does (D21); the Office's last token check is keyed by the Mac's connection too, so a Mac connected again checks at once     Status: proposed
- Chosen: `forgetToken` on both web routes; `trackerCheckKey(server, tokenFile, macId)`.
- Instead of: only `/api/mac/revoke` forgetting (the /mac row then said 작업 기록 연결됨 for a member whose Mac was ended); deleting the check file at disconnect (the disconnect does not know the Office data folder).
- Because: E2 (the row says what is true now) and H4 (a member with no working token is skipped).
- You would notice it is wrong if: after a Mac is ended on the web, /mac still says `작업 기록 연결됨: <id>`, or after connecting again it says `Office가 트래커 토큰을 확인하는 중입니다` for hours.
- To reverse: cheap
- Kept true by: tests/hub-setup.test.mjs "tracker-records-kit-plans S6, E2: /mac shows 작업 기록 연결됨…"

D35. 이슈 주소 (H9, F2) is the fifth team setting, stored in `hub_tracker_team.issue_url` (a column added empty to a Hub from before); it takes an https:// address without user info, spaces or `${`, up to 500 characters, with `{key}` exactly once after the host (a path or query, never the host or port); with it, every `트래커: <key>` on the plan page (head, repo boxes, the attached existing issue before and after 이대로 시작) is `<a href="<address with the key URL-encoded in place of {key}>" rel="noopener noreferrer">` opening in the same tab; empty, the keys stay bold text (D12)     Status: proposed
- Chosen: one template the admin types (placeholder `예: https://jira.example.com/browse/{key}`), placed after 토큰을 넘길 이름 with the hint `이슈 키가 들어갈 자리를 {key}로 적은 https:// 주소입니다. …`, shown read only to members under `이슈 주소`; a link is built only from this setting and a key that passed TRACKER_KEY, with `encodeURIComponent`; a refused address says why (`이슈 주소는 https://로 시작해야 합니다.`, `이슈 주소에는 키 자리 {key}가 한 번 들어가야 합니다.`, `이슈 주소의 {key}는 주소의 호스트 뒤(경로나 ? 뒤)에 두세요.`, …) and keeps what was typed; the Office gets no address (it records keys only).
- Instead of: allowing `{key}` in the host (a key from the tracker run would choose the site the link opens); `http://` addresses; opening in a new tab (the request said opens normally); an address per project (H6 keeps one tracker server per Hub).
- Because: H9 and F2 (a), S1 and E3/E6 (`트래커: <key>` as a link), E9 (nothing from the tracker run decides where a link goes).
- You would notice it is wrong if: a team's tracker opens issues at an address whose key is not a path part or query value (for example in the host), or a key with `/` opens the wrong page because the tracker expects it unencoded.
- To reverse: cheap (an added column; empty restores D12)
- Kept true by: tests/hub-tracker.test.mjs "tracker-records-kit-plans T10, H9, E1…" (3 tests), tests/hub-kit-plan-pages.test.mjs "tracker-records-kit-plans T10, H9, S1, E3, E6…"

D36. `${` is refused on [저장] in the 트래커 MCP 서버, in any 서버 설정 value (also for an image server, whose settings the Office passes untouched) and in the 이슈 주소, with `트래커 MCP 서버에는 ${ 를 넣을 수 없습니다(기록용 claude가 ${…}를 다른 값으로 바꿔 읽습니다).` / `서버 설정 <n>번째 줄(<name>)의 값에는 ${ 를 넣을 수 없습니다(…).`, what was typed kept; a lone `$` or `{` is taken     Status: proposed
- Chosen: the Hub's check beside D3/D4 (H12, R1); the Office's record-time refusal of D8 stays for what a Hub from before stored.
- Instead of: refusing `${` only for an address server (the plan's E1 says either field, whatever the server); keeping D8's record-time check alone (the Hub stored it and every record failed for 3 days).
- Because: H12, E1 (the reason shown, the input kept) and E9 (no `${CLAUDE_CODE_OAUTH_TOKEN}` reaching the admin's server).
- You would notice it is wrong if: an image tracker server needs a setting value holding `${` (its docker env-file would have taken it).
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs "tracker-records-kit-plans T10, H12, E1…", "tracker-records-kit-plans T10, H9, E1: the page has the 이슈 주소 field…"

D37. An image tracker MCP container gets the Office's company CA bundle (`~/.pazmo-office/ca-bundle.pem`, the image's public roots and the Mac's company certificate, the bundle the Office's git and gh use) as a per-run copy alone in `<Office data volume>/.pazmo-tracker-ca/<run>/ca-bundle.pem`, mounted read only at `/pazmo-tracker-ca` (`--mount type=volume,…,readonly,volume-subpath=.pazmo-tracker-ca/<run>`), with `-e SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE`, `NODE_EXTRA_CA_CERTS` and `CURL_CA_BUNDLE` = `/pazmo-tracker-ca/ca-bundle.pem`; a name the admin's 서버 설정 (or 토큰을 넘길 이름) already holds keeps the admin's value and the run logs `keeps the server's own <names> over the Office's company CA bundle`; with no bundle nothing is mounted or set; the copy is removed after the run     Status: proposed
- Chosen: the kit session's way of handing the CA to a container on the Office VM's docker (a folder of the data volume by `volume-subpath`), a folder outside the Office's secrets folder holding only the bundle; an address server gets nothing new (claude connects itself and already trusts the company certificate).
- Instead of: mounting the bundle file in place (its folder holds the member's claude and tracker tokens; a file subpath is not what the kit's mounts rely on); only NODE_EXTRA_CA_CERTS (python and curl servers read the others); the admin's value overridden by the Office's.
- Because: H10 and F1 (a), the plan's Why (any tracker's MCP image, whatever its TLS stack) and E9 (nothing but the bundle reaches the admin's container).
- You would notice it is wrong if: a company-CA tracker still fails with a certificate reason (an MCP server reading another variable, or a Java one that reads none), or a server's own SSL_CERT_FILE setting is overridden.
- To reverse: cheap
- Kept true by: tests/tracker-record.test.mjs "tracker-records-kit-plans T10, H10…" (3 tests; the third: a copy left by a run the Office was stopped in, older than twice the longest run, is removed by the next image run, from the round-2 code review)

## Flags

F1. Company certificate for the tracker MCP container (from T3)
- What: the Office starts the admin's tracker MCP image without the company root certificate. A tracker whose TLS certificate comes from the company CA (likely the company Jira) fails with a connection or certificate reason.
- Options: (a) mount the Office's CA bundle read-only into the tracker container and set SSL_CERT_FILE, REQUESTS_CA_BUNDLE and NODE_EXTRA_CA_CERTS; (b) say on the 작업 기록 연동 page that the admin's image must carry the CA itself; (c) leave it.
- Blocks: no task; blocks the final review's real record on a company-CA tracker.
- Answer (JongKun Kim, 2026-12-15 final review): (a) pass the Office's company CA bundle read-only into the tracker container (H10).

F2. Tracker keys as links (S1) (from T4)
- What: S1 and E3/E6 say the plan page shows `트래커: <key>` as a link. The recording run returns only keys, and none of E1's fields gives an issue address, so the keys show as text (D12).
- Options: (a) add an "이슈 주소" field to E1's team settings, such as `https://jira.example.com/browse/{key}` (a change to E1); (b) have the recording claude report each issue's web address from the tracker's own tool results, taken only when it is https and appears in a result (no plan change; depends on each tracker MCP giving an address, and T2's fake tracker would need one); (c) keep text.
- Blocks: the "링크로" part of E3 and E6; nothing else.
- Answer (JongKun Kim, 2026-12-15 final review): (a) add an 이슈 주소 field to the team settings; keys link through it (H9).

F3. The 예상 시간 field on the Mac entrance (from E3's QA)
- What: a plan started from Mac claude ("허브에 올려줘") starts its split as proposed, with no confirm screen (mac-upload-starts-kit-plan S1), so the PL never sees or changes 예상 시간 there; the Tasks take the AI's estimate (D24). E3's first bullet (the PL changes 예상 시간 on the confirm screen) holds only on the web entrance.
- Options: (a) accept: on the Mac entrance the AI's estimate stands, and E3's first bullet is read as the web entrance; (b) let the PL give or change estimates in the Mac conversation (claude asks, or "예상 시간은 레포마다 …"), which adds to E3 and the Mac guide; (c) a Mac plan waits on the web confirm screen when 작업 기록 is on (changes the Mac flow).
- Blocks: nothing built; E3's Mac reading.
- Answer (JongKun Kim, 2026-12-15 final review): (a) accept; a Mac-started plan keeps the AI's estimate (H11).


R1. A `${` in the MCP server or server settings is refused on [저장] (review finding; JongKun Kim, 2026-12-15 final review, H12).
