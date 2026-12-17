# Decisions: my-turn-on-hub

D1. The person hears what waits through Claude: the plugin's new-conversation hook (SessionStart) gives the Office's lines to Claude with the note to start its first answer with them   Status: accepted
- Chosen: a SessionStart hook whose plain output goes into the conversation for Claude (Claude Code adds it before the first message)
- Instead of: the hook's `systemMessage` shown by Claude Code itself (documented as a warning to the user; not documented as shown on SessionStart or in the desktop app's Code tab); a skill the person asks, as the plugin's other skills run (office-manage: the person asks, a script runs, Claude says its output) — the existing way, which needs the person to ask
- Because: Why — the person must learn it without asking; E2 names what is sure to be seen, Claude's first answer
- You would notice it is wrong if: a new conversation's first answer does not start with `허브에서 기다리는 것 N건:` while the board's 확인할 것 lists something for that person
- To reverse: cheap (remove `hooks/hooks.json`)
- Kept true by: tests/office-plugin-install.test.mjs (hooks.json shape, the note and lines passed on)

D2. Only a new conversation asks: matcher `startup`, not `resume`, `clear`, `compact`   Status: accepted
- Chosen: `startup` only
- Instead of: every SessionStart source
- Because: E5; a continued conversation already said it, and compaction would repeat it mid-work
- You would notice it is wrong if: `claude --resume` or `/clear` repeats the lines
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs (hooks.json shape)

D3. `mac waiting` asks only an Office container that is on (or the earlier one while the Office changes version); an Office VM or container that is off ends it with exit 1 and no output   Status: accepted
- Chosen: no one-off container on the Office's data, no VM start
- Instead of: what `mac status` does when the Office container is off (a container of its own from the Office's image on the data volume)
- Because: E4 — the hook runs at every new conversation and must not hold it up or start anything; a one-off container takes seconds and a stopped Office cannot have new work anyway
- You would notice it is wrong if: a Mac whose Office is stopped starts a container, or the VM, when Claude Code starts
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs (my-turn-on-hub E2, E4)

D4. The hook gives the Mac command 4 seconds; the hook's own limit in hooks.json is 10   Status: accepted
- Chosen: 4 s, then nothing is said
- Instead of: Claude Code's default hook limit (600 s)
- Because: E4 "시작이 5초 넘게 늦어지지 않는다"; `docker exec` plus one hub call normally answers in about a second
- You would notice it is wrong if: a slow but working hub never gets its lines said (then raise it)
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs (a Mac command that does not answer)

D5. Since when an item waits: a kit share's last stage change (its `updated_at`; heartbeats and leases do not change it), a kit split's last plan change, a failed merge's share change, a Story's last change, a held Task's last heartbeat, a failed Task's last state change, a web plan's last change; said as 방금 (under an hour), N시간째 (under a day), N일째, rounded down, by the board's clock   Status: accepted
- Chosen: stored times only, no new column
- Instead of: a new "waiting since" column per item kind; the plan events' `waiting` rows (kit shares only)
- Because: E1; every kind has a stored time that moves exactly when what it asks changes, and a share's `updated_at` was checked on the company hub (2026-12-14 16:14 while its heartbeat moved on to 12-16)
- You would notice it is wrong if: an item's time resets while nobody acted on it (for example after an Office restart)
- To reverse: cheap
- Kept true by: tests/hub-board-page.test.mjs (my-turn-on-hub E1, E2, E6)

D6. The hub answers `GET /api/mac/waiting` (Mac token) with the member's 확인할 것 items, built by the same function as the board, with full addresses and the waited words   Status: accepted
- Chosen: one function (`waitingItems`) for the board and the Mac
- Instead of: `team plan status` (`GET kit-plans` on the repo link), which lists only the PL's kit plans
- Because: E2 "항목과 순서는 확인할 것과 같다"; Stories, Tasks and web plans wait on people too
- You would notice it is wrong if: the board and the first answer list different things for the same person
- To reverse: cheap
- Kept true by: tests/hub-board-page.test.mjs (my-turn-on-hub E1, E2, E6)

D7. The plugin gets a `hooks` folder, which claude-plugin-installs-office T3's test had pinned as absent   Status: accepted
- Chosen: `plugins/pazmo-office/hooks/hooks.json` with the one hook; the manifest still names no `hooks` key (the folder is found by its place)
- Instead of: keeping the plugin hook-free
- Because: D1
- You would notice it is wrong if: `/plugin` shows more than the one SessionStart hook for pazmo-office
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs (T3, E1 layout test, updated)

D8. The hook passes on only the Office's own answer: its first line must be `허브에서 기다리는 것 N건:`; at most 51 lines, each without control characters and at most 4000 bytes, as office-manage.sh says the Office's lines   Status: accepted
- Chosen: check the header, then pass the lines as they are
- Instead of: passing whatever the Mac command printed
- Because: E4, E6 — an old or broken command's text, or anything else, is not said
- You would notice it is wrong if: Claude says a line that is not on the person's 확인할 것
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs (my-turn-on-hub E3, E4)

D9. More than 50 waiting items: the first line still counts all of them, 49 are listed, and a last line `· 그 밖에 N건 — <허브 주소>/` counts the rest   Status: accepted
- Chosen: header with the hub's full count, 49 items and one rest line (51 lines at most, D8 unchanged)
- Instead of: listing the first 50 and saying `50건` (what the build did: the count then differs from the board's 확인할 것)
- Because: E2 "항목과 순서는 확인할 것과 같다" — the count must not say fewer than the board lists; found by the code review in step 3
- You would notice it is wrong if: a person with more than 50 items hears a count other than the board's 확인할 것 count
- To reverse: cheap
- Kept true by: tests/team-mac-cli.test.mjs (my-turn-on-hub E2, E3)

## Flags
- 없음
