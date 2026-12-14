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

D12. The tracker keys show as text, not links: `트래커: <key>` in the plan head and each repo box     Status: proposed
- Chosen: the key in bold text (see F2 for the link).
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

## Flags

F1. Company certificate for the tracker MCP container (from T3)
- What: the Office starts the admin's tracker MCP image without the company root certificate. A tracker whose TLS certificate comes from the company CA (likely the company Jira) fails with a connection or certificate reason.
- Options: (a) mount the Office's CA bundle read-only into the tracker container and set SSL_CERT_FILE, REQUESTS_CA_BUNDLE and NODE_EXTRA_CA_CERTS; (b) say on the 작업 기록 연동 page that the admin's image must carry the CA itself; (c) leave it.
- Blocks: no task; blocks the final review's real record on a company-CA tracker.

F2. Tracker keys as links (S1) (from T4)
- What: S1 and E3/E6 say the plan page shows `트래커: <key>` as a link. The recording run returns only keys, and none of E1's fields gives an issue address, so the keys show as text (D12).
- Options: (a) add an "이슈 주소" field to E1's team settings, such as `https://jira.example.com/browse/{key}` (a change to E1); (b) have the recording claude report each issue's web address from the tracker's own tool results, taken only when it is https and appears in a result (no plan change; depends on each tracker MCP giving an address, and T2's fake tracker would need one); (c) keep text.
- Blocks: the "링크로" part of E3 and E6; nothing else.
