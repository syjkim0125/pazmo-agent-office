<!--
D<n>. <the decision in one line>                               Status: proposed   <!- - later: accepted | changed - ->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. The Mac reads its member's four setup checks from the hub with its Mac token (a read-only Mac API beside `/api/mac/repos`), and the Mac command shows the hub's own rows, not rows worked out on the Mac.   Status: accepted
- Chosen: the hub's `setupRows` for the Mac's member, read with the Mac token; nothing written.
- Instead of: working the four checks out from the container's own `mac status` (its idea of "runner ready" and "repos linked" can differ from what /mac shows); asking the person to look at /mac.
- Because: E2 and E9 show "the four checks" by the names and verdicts /mac uses (Unchanged); the Mac token already reads its member's repos (`/api/mac/repos`), so this adds no new kind of access.
- You would notice it is wrong if: Claude says a check passed that /mac shows as 아직, or the reverse.
- To reverse: cheap
- Kept true by: tests/hub-mac-api.test.mjs "claude-plugin-installs-office D1: /api/mac/setup gives the Mac's member the four setup rows in /mac's words and the Office version line, and records nothing"; tests/team-mac-cli.test.mjs "claude-plugin-installs-office T1, D1: container mac-status says the hub's four setup checks …"

D2. The plugin's hub upload and result approval guides are thin: they follow what the Mac command's `--guide` prints, so their steps match the hub's version, as the login refresh of mac-upload-starts-kit-plan keeps the Mac command matched to the hub.   Status: accepted
- Chosen: the plugin skill names when to use it and has Claude read `~/.pazmo/bin/pazmo-office team upload --guide`, `team finish --guide`, `team plan --guide` for the steps.
- Instead of: copying the guide text into the plugin (the plugin updates with the marketplace, the Mac command with the hub: the two could disagree on a command).
- Because: E8, and mac-upload-starts-kit-plan E9 (guides and Mac command follow the hub version, checked by sha256).
- You would notice it is wrong if: on a Mac with the plugin, "허브에 올려줘" runs a command the Mac command does not have.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T6, E8, D2: the plugin carries the hub upload and result approval guides under the names the install line used, each following what this Mac's Office prints …"

D3. The plugin opens the install line in a new Terminal window with `open -a Terminal` on a `.command` file it writes, rather than running it itself. No code opens a terminal today: the person runs the install line in their own terminal.   Status: accepted
- Chosen: a `.command` file (mode 700, in a private temporary folder) that runs `curl -fsSL '<hub>/install.sh' | sh`, opened with `open -a Terminal`; a QA-only stand-in command replaces `open` in tests.
- Instead of: running the install line from Claude's shell (its dialogs read /dev/tty, which that shell lacks); AppleScript `do script` (needs the Automation permission prompt).
- Because: E2 and H1 (S1a): the login codes stay in that window, never in the chat.
- You would notice it is wrong if: no Terminal window opens, or macOS asks for an Automation permission.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T3, E2, D3: launch opens one Terminal window that runs the hub's install line from a file only this user reads …", "… T3, E2, E6: in the window (the QA stand-in) the install line runs with the run's settings, and nothing it prints comes back to the conversation"

D4. The install line records its progress in `~/.pazmo/install-status` (the step, done or stopped, a one-line reason) for Claude to read. Today it only prints to the terminal.   Status: accepted
- Chosen: one small file, rewritten at each step, holding only step names, the result and a reason sentence the install line itself writes.
- Instead of: Claude reading the Terminal window (it cannot); logging the whole terminal output (it can hold the pasted login code).
- Because: E3 (the stopped step and its reason), E6 (no code or token in the chat).
- You would notice it is wrong if: Claude names a different step than the one the window stopped at, or the file holds a code or token.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T2, D4: the install line keeps ~/.pazmo/install-status …", "… T2, E3: a step that stops leaves state=stopped …", "… T2, E6: nothing a program printed goes in the record …", "… T2, Unchanged: the window shows what the line without its record shows …"

D5. `~/.pazmo/bin/pazmo-office mac status` prints one line per setup row, a passing row as `<row>: 통과` with nothing after it, a row that waits as `<row>: 아직: <the hub's reason>` (`확인 중` likewise) with the install line on the next line where /mac gives one, then /mac's own version line; the first line names only the hub's address. Today there is no `mac status` on the Mac.   Status: accepted
- Chosen: the hub's row words for 아직 and 확인 중, bare 통과 for a pass, and `officeVersionText` as /mac uses it, so the changing states read "일이 끝나면 새 버전으로 바뀜" or "새 버전으로 바꾸지 못해 다시 시도함(<reason>)", not a new "바뀌는 중".
- Instead of: /mac's pass text (it adds the Mac's name, a host name that often holds the person's name, and the repo names); JSON for Claude to word.
- Because: E2 ("통과" 또는 "아직: <이유>" per row), E9 (the version line), and Success after launch: "Claude 대화에는 허브 주소만 들어갑니다".
- You would notice it is wrong if: Claude's answer to "Office 상태 봐줘" shows the Mac's name, or words a row differently from /mac.
- To reverse: cheap
- Kept true by: tests/team-mac-cli.test.mjs "claude-plugin-installs-office T1, D1: container mac-status says the hub's four setup checks …"

D6. `mac status` turns nothing on: with the Office container off it asks the hub from a container of its own on the Office's data (as `mac disconnect` does); with the Office VM off it does not start the VM and stops with `OFFICE_VM_OFF` ("Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). …"), since only the Office's data holds the Mac token.   Status: accepted
- Chosen: no colima start and no Office start for a status; the hub's rows whenever the Office VM is up.
- Instead of: starting the Office VM to read the token (a status that turns things on, which E6 rules out without the person asking); working the rows out on the Mac (D1).
- Because: E6 (no turning the Office on unasked), E9, D1.
- You would notice it is wrong if: "Office 상태 봐줘" starts the Office VM, or with the VM off Claude shows four rows the hub did not give.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T1: mac status with the Office VM off says so without starting it …"

D7. The step record `~/.pazmo/install-status` is `key=value` lines (mode 600): `hub=`, `time=` (UTC), `state=running|done|stopped`, `step=` (empty before the first step and once done), one `passed=` per step passed, and for a stop `reason=` and `fix=`, a second sentence on how to fix it that the install line writes per stopping point (for example Office 준비 / "Office 이미지를 받지 못했습니다." / "이 Mac에서 ghcr.io에 닿는지(인터넷, 사내 VPN·프록시) 확인하세요."). A run that ends while it still says running (the Terminal window closed, a command that stops the script outside a step) is recorded as stopped there by an EXIT trap. Today nothing is recorded.   Status: accepted
- Chosen: the install line's own fixed words for every value (the hub address and Office commit included, nothing a program printed); `fix` falls back to "터미널 창에 남은 메시지를 확인하세요." where the line knows no more; the stops before the first step (not Apple Silicon, no Office version, no Homebrew) are recorded too, with an empty step.
- Instead of: the reason only, with the plugin's skill holding a fix per reason (the plugin updates with the marketplace and the install line with the hub, so they could disagree, as D2 says); "running" left behind by a closed window (Claude would say the window is still at that step).
- Because: E3 (the stopped step, its reason and how to fix it, then "다시 시작할까요?"), E6 and Success after launch ("Claude 대화에는 허브 주소만 들어갑니다"), and Unchanged (the window's own words stay as they are).
- You would notice it is wrong if: Claude's fix for a stop disagrees with what the Terminal window said, or after a closed window Claude says the install is still running.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T2, E3: a step that stops leaves state=stopped …", "… T2, E3, E4: a run that stops before the first step …", "… T2: the Terminal window closing during a step leaves the record stopped at that step"

D8. The marketplace is the repository root's `.claude-plugin/marketplace.json` (`pazmo-agent-office`), listing one plugin, `pazmo-office` at `plugins/pazmo-office`: a skill (`office-install`) and the sh launcher it runs, with no hooks, MCP servers, agents or commands, and no `version`, so each commit of the plugin folder is a new version. Nothing published the plugin before.   Status: accepted
- Chosen: no `version` in plugin.json or the marketplace entry (Claude Code then takes the commit of the plugin folder); the plugin outside the Office image's build allow list (`.dockerignore`).
- Instead of: a semver `version` (every Mac keeps its cached copy until someone changes the string, however many commits follow); the plugin at the repository root (it would carry the Office's own `skills/`).
- Because: H2 (this public repository, plugin `pazmo-office`), E1's two commands, E6 (the container Office never reads the plugin).
- You would notice it is wrong if: `claude plugin update pazmo-office@pazmo-agent-office` after a change to the plugin says it is already at the latest version. A marketplace other than Anthropic's does not update by itself unless the person turns auto-update on, so a Mac keeps the plugin it installed until then.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T3, E1: the marketplace pazmo-agent-office in this repository lists the plugin pazmo-office, a skill and its launcher only"

D9. What Claude says about the install is the launcher's fixed words, said as they are: E2's sentence with the hub's host; E4's checks in the install line's own order (Apple Silicon, the hub's install line, Homebrew), the Homebrew one with a last line "Homebrew를 설치한 뒤 다시 설치해 달라고 하세요."; and for status the record's step, reason and fix, or mac status's lines. The hub is the one its install line names (`HUB='…'`), from any https address of it (a path is dropped) or its bare host, and an address that gives none is said back as `<scheme>://<host>` only. launch's last line `since=<UTC time>` stays with Claude, and status with it does not read a record from before that launch. The skill pre-approves no command, so Claude Code asks the person before each run of the launcher. Nothing did this before.   Status: accepted
- Chosen: words the plan gives where it gives them, and for what it does not: "새 터미널 창을 열지 못했습니다. Mac의 터미널을 열고 아래 한 줄을 붙여 넣으세요." with the line, "설치가 아직 [<단계>] 단계에 있습니다. 터미널 창에서 이 단계의 안내를 마친 뒤 알려 주세요.", "설치가 첫 단계 전에 멈췄습니다.", "새 터미널 창의 설치가 아직 기록을 남기지 않았습니다. …", "설치는 끝났지만 설치 확인을 받지 못했습니다: <the Mac command's or the Office's own refusal>".
- Instead of: Claude wording the rows, reasons and fixes itself (they could differ from /mac and the window, D2, D7); the address shown back as given (an invite link pasted in its place would be said back with its token, E6); an `allowed-tools` rule that runs the launcher, which opens a window running the hub's script, without a prompt.
- Because: E2, E3, E4, E5 and E6; D5 and D7 (the hub's and the install line's own words).
- You would notice it is wrong if: Claude's words for a stop differ from the record's, a refused address is said back with a path, or after a re-install Claude shows an earlier run's result as this one's.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T3, E4: …" (three tests), "… T3, E2: the hub is the one its install line names …", "… T3, E5: a Mac already connected to the hub is started the same way; a record from before this launch is not read as this run's", "… T3, E3: a stop is said with its step, the reason and fix the install line left, and 다시 시작할까요?"

D10. /mac's "Claude Code로 설치하기" is its own section right under the install line's (above 설치 확인), shown wherever the install line is: three sentences of its own, the two plugin commands in one block with one [복사], the sentence `<hub origin> 허브에 Office 설치해줘` in a second block with its [복사]. Both 복사 are neutral (secondary) buttons, each described by the block it copies. Nothing like it was on /mac before.   Status: accepted
- Chosen: "Mac에서 Claude Code를 쓴다면 위 한 줄 대신 Claude에게 설치를 부탁할 수 있습니다. Claude가 새 터미널 창을 열어 같은 설치를 시작하고, 로그인은 그 창에서 합니다.", "먼저 터미널에서 아래 두 줄로 플러그인을 설치하세요. 처음 한 번이면 됩니다.", "그다음 Claude Code를 새로 시작해 아래 문장을 붙여 넣으세요." (a Claude Code already open when the plugin was installed may not have it yet); the hub address is the hub's own origin, as in its install line; a hub without the install line (사내 인증서) shows no section, since the plugin starts only from `/install.sh` (E4).
- Instead of: a 복사 for each command line (two pastes for one step); the install line's filled 복사 style (three primary actions on one page, design checklist rule 5); three buttons named only 복사 with nothing a screen reader can tell apart; the section only before the setup check passes (the install line stays after it too).
- Because: E1, Unchanged (the line, its 복사 and "이 명령이 하는 일" stay as they are) and the keyboard and screen reader quality bars.
- You would notice it is wrong if: pasting the first block into the Mac's terminal does not leave `pazmo-office` installed, the sentence names another address than the install line's, or a screen reader on /mac cannot tell which 복사 copies the sentence.
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs "claude-plugin-installs-office T4, E1, D10: under the install line and what it does, /mac shows Claude Code로 설치하기 …"

D11. The invite link page's 함께 보낼 말 sits under the link and its "이 값은 다시 보여 주지 않습니다.", above 돌아가기: a line "함께 보낼 말:", then the words to send in a block with its own neutral 복사 (described by that block), copied with the backticks around /mac's sentence; only for an invite (not a password reset link) and only on a hub that gives the install line. Nothing was sent along with an invite link before.   Status: accepted
- Chosen: the words as E7 gives them, backticks included (`초대 링크로 들어온 뒤 Mac의 Claude Code에서 \`<hub origin> 허브에 Office 설치해줘\`라고 하면 설치됩니다.`), the sentence being `officeAsk(hub)`, the one /mac shows (D10); the same words for every invite (no link or code in them).
- Instead of: the sentence without backticks (it runs into 라고: "…설치해줘라고"); Korean quotation marks; the words between the link and "이 값은 다시 보여 주지 않습니다." (that line is about the link); the section on a self-CA hub or on a reset link (the plugin starts only from `/install.sh`, E4; a reset member already has their Mac).
- Because: E7, Unchanged ("받는 사람에게만 전달하세요.", "72시간 동안 한 번만 쓸 수 있습니다." and the link's 복사 stay as they are), and the keyboard and screen reader quality bars (two 복사 a screen reader tells apart).
- You would notice it is wrong if: the copied words name another address than the invitee's /mac sentence, a messenger shows the backticks where it should show code, or a self-CA hub's invite page tells the invitee to ask Claude Code.
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs "claude-plugin-installs-office T5, E7, D11: under the invite link the page shows 함께 보낼 말 …"

D12. The install line, the login refresh and `mac connect` count a guide as the plugin's from what Claude Code itself keeps on the Mac: `~/.claude/plugins/installed_plugins.json` has `pazmo-office@pazmo-agent-office` for this user (scope `user`, `true` in `~/.claude/settings.json`'s `enabledPlugins`) or from the organization (scope `managed`), its installed copy (`installPath`) holds `skills/pazmo-hub-<upload|finish>/SKILL.md`, and neither `~/.claude/remote-settings.json` nor `/Library/Application Support/ClaudeCode/managed-settings.json` turns it off (`false`). Nothing looked for a plugin before.   Status: accepted
- Chosen: that rule, per guide, read by `osascript -l JavaScript` in sh (the Mac of a container Office has no node), only after a plain `grep` finds the plugin's name in the record; a plugin of one project (scope `project` or `local`) does not count, nor one whose copy lacks the guide (an older install), and anything unreadable counts as no plugin, so the guides stay as today. Checked against what `claude plugin install`, `disable`, `uninstall` and `--scope project` write (Claude Code 2.1.346, temporary HOME).
- Instead of: asking `claude plugin list` (the start script at login runs from launchd, where claude may not be on PATH, and would start Claude Code at every login); a marker file the plugin writes (it has no hook to write one, D8); `plutil` (it reads JSON as a property list; JavaScript reads any JSON); counting a plugin installed for one project (the guides would go from every other folder).
- Because: E8 and E6 (no two guides of one name; the plugin's guides wherever Claude Code is used), O1 (a plugin the organization turned on works too), Unchanged (a Mac without the plugin as today).
- You would notice it is wrong if: on a Mac where `claude plugin list` shows pazmo-office enabled for the user, the install line still says "…를 ~/.claude/skills/pazmo-hub-upload에 두었습니다"; or where it is disabled or in one project only, "허브에 올려줘" finds no guide. Claude Code's record is its own file, not a published format: a later shape it cannot read leaves the guides as today.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T6, D12, Unchanged: the install line counts the plugin only as Claude Code keeps it turned on in every folder …"; tests/mac-skill-copy.test.mjs "claude-plugin-installs-office T6, D12: the plugin's guide counts only where Claude Code keeps the plugin turned on in every folder …" (the same cases, tests/claude-plugin-fixture.mjs)

D13. Where the plugin carries a guide, `~/.claude/skills/pazmo-hub-<upload|finish>` that the install line or the start script wrote (its SKILL.md's sha256 is in `.pazmo-managed`) is removed with the sidecar, and the folder when nothing else is in it; the person's (changed, without the sidecar, or reached through a link) is kept and nothing is removed through a link. The window and `~/.pazmo/office-start.log` say one line per guide, and the launcher's `status`, once the install is done, names each guide of the person's left there. Nothing was removed from `~/.claude/skills` before.   Status: accepted
- Chosen: the lines "<안내>는 Claude Code의 pazmo-office 플러그인에 있어 ~/.claude/skills/pazmo-hub-<x>에서 지웠습니다", "<안내>는 Claude Code의 pazmo-office 플러그인에 있습니다", "<안내>: 고친 안내가 ~/.claude/skills에 있어 두 안내가 함께 보입니다: ~/.claude/skills/pazmo-hub-<x>/SKILL.md" (E8's sentence, the path under `~`) and "<안내>는 Claude Code의 pazmo-office 플러그인에 있지만 ~/.claude/skills/pazmo-hub-<x>의 안내를 지우지 못했습니다" (looked at again at the next login look); at login neither the Office image nor the hub is asked for a guide the plugin carries, and a removal is not a line of `~/.pazmo/mac-files.log` (that record is of files written from the image).
- Instead of: leaving our unedited guides beside the plugin's (E6); the full path in the conversation (it holds the Mac's user name; "Claude 대화에는 허브 주소만 들어갑니다"); removing the person's edited guide.
- Because: E8, E6, Unchanged (without the plugin the words and the guides are as today), Operability (the install line run again on a Mac without the plugin puts the guides back).
- You would notice it is wrong if: after a re-install on a Mac with the plugin, `ls ~/.claude/skills` still shows an unedited `pazmo-hub-upload`, an edited guide is gone, or Claude's status names a guide the person never changed.
- To reverse: cheap (turn the plugin off or remove it, then run the install line again)
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T6, E8: on a Mac whose Claude Code has the pazmo-office plugin, 내 Mac 연결 puts no guide …", "… T6, E8: at login, on a Mac whose Claude Code has the plugin, the start script removes the guides …"; tests/mac-skill-copy.test.mjs "… T6, E8: where the plugin carries the guide, mac connect writes none …"; tests/team-mac-cli.test.mjs "… T6, E8: mac connect on a Mac whose Claude Code has the pazmo-office plugin …"; tests/office-plugin-install.test.mjs "… T6, E8: once done, status names a guide of the person's left in ~/.claude/skills …"

D14. The plugin's guides are the skills `pazmo-hub-upload` and `pazmo-hub-finish` (the names of the guides the install line puts in `~/.claude/skills`), beside `office-install`; D8's plugin now holds three skills and the launcher. Each says when to use it in the hub guide's own first sentence (a test keeps them equal), runs `~/.pazmo/bin/pazmo-office team upload|finish --guide` (`pazmo-office …` where the Office runs on the Mac itself) and follows what it prints. Nothing of the kind was in a plugin before.   Status: accepted
- Chosen: `team upload --guide` for the upload guide (a Mac command from before kit plans has it too, and prints the guide of its own version); a refusal's `error` sentence said as it is; without one "이 Mac의 Office 명령이 허브 안내를 주지 못했습니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요."; with no command "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없어 허브 안내를 읽지 못했습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요."; no `allowed-tools`; the plugin's and the marketplace's description add "허브 올리기·결과 승인 안내도 담아, 이 Mac의 Office가 주는 허브의 안내를 따릅니다."
- Instead of: other names (a guide of the same name in `~/.claude/skills` would not read as the same guide, and E6 counts guides by name); `team plan --guide` (a Mac command from before kit plans refuses it); a when-to-use of the plugin's own (it could answer other requests than the hub's guide).
- Because: E8, D2, E6 (the guides never install the kit).
- You would notice it is wrong if: on a Mac with the plugin, "허브에 올려줘" or "결과 승인해줘" is not answered from the plugin's guide, or Claude runs a step the Mac command's `--guide` does not have.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T6, E8, D2: the plugin carries the hub upload and result approval guides …"

D15. `~/.pazmo/bin/pazmo-office mac restart` turns the Office on again: the Office VM when its docker does not answer (`colima start`, as at login), then a running Office container restarts its team Office with its own `mac restart` (a Task under way refuses: `TASK_ACTIVE`, nothing changed) and a stopped one is `docker start`ed; once `status --team` in it says running (5 s apart, 2 minutes at most), it asks the hub's setup check (10 s apart, 12 asks at most) and ends with the hub's `Office 켜짐` row. Today the Mac command has no restart; a person runs the install line again.   Status: accepted
- Chosen: lines "Office VM을 켭니다", "Office를 다시 켭니다" or "Office를 켭니다", then "Office 켜짐: 통과" as mac status words it; a row that has not passed after the last ask follows "Office는 켜졌지만 허브가 아직 켜진 Office를 보지 못했습니다. 몇 분 뒤 Office 상태를 보세요."; refusals `OFFICE_NONE`, `OFFICE_CHANGING` (an Office changing to the hub's version is left to it), `OFFICE_VM_START`, `OFFICE_START`, `OFFICE_RESTART`, `OFFICE_NOT_ON`, and the hub's own (`MAC_REVOKED`, `MAC_NOT_CONNECTED`, `HUB_TOO_OLD` at once, others after the last ask); colima's output on standard error; nothing made, removed or moved, and the start at login untouched.
- Instead of: `docker restart` of the container after `stop --team --hold` (as disconnect stops it: a failed `docker stop` leaves the Office held off for five minutes); the hub's row as soon as the restart returns (a heartbeat from before the restart passes for three minutes, so "통과" would not say the restarted Office came on); no VM start (an Office whose VM is off could not be turned on by chat).
- Because: E9 ("Office를 다시 켜고, 켜진 뒤 "Office 켜짐: 통과""), E6 (only on the person's words; a Task is never cut), D1 and D5 (the hub's own row and words).
- You would notice it is wrong if: "Office 다시 켜줘" says "Office 켜짐: 통과" while /mac shows the Office off a minute later, a Task under way is cut, or a restart makes a new VM or container.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T7, E9, D15: mac restart has an Office that is on restart its team Office …", "… mac restart starts the Office VM and the Office container that are off …", "… T7, E9: mac restart changes nothing under a Task …"

D16. The plugin's Office management is a fourth skill, `office-manage`, with its own launcher `scripts/office-manage.sh status|restart|disconnect`, which runs the Mac command's `mac status|restart|disconnect` and prints what Claude says as it is: the command's standard output, then for a failure its refusal's `error` (else the last line on standard error). Claude asks "이 Mac의 허브 연결과 토큰을 지웁니다. 진행할까요?" once before every disconnect and runs it only on a yes. D8's and D14's plugin now holds four skills and two launchers. Nothing managed the Office from a conversation before.   Status: accepted
- Chosen: after a disconnect the hub took (the Mac command's "이 Mac의 허브 연결을 끊고 Office를 지웠습니다"), "허브 /mac의 내 Mac 표에서 이 Mac이 빠졌습니다."; on a no, "이 Mac 연결을 그대로 두었습니다."; after a status that shows the Office off, Claude may ask "Office를 다시 켤까요?" and restarts only on a yes; a Mac command that answers with its usage (from before mac restart or mac status): "이 Mac의 Office 명령(~/.pazmo/bin/pazmo-office)은 이 요청을 모르는 이전 버전입니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요."; none: "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요."; no `allowed-tools`; restart and disconnect run with the Bash tool's 10-minute timeout; the plugin's and the marketplace's description add "Office 상태 보기, 다시 켜기와 이 Mac의 허브 연결 해제도 대화로 합니다."
- Instead of: the three actions in `office-install.sh` (a person's "don't ask again" for the install launcher would then cover the disconnect too); Claude running `~/.pazmo/bin/pazmo-office` itself and wording its answers (they could differ from /mac and the window, D9); a question asked by the launcher (one more permission prompt only to show a sentence); the Mac command's disconnect line changed to name /mac's table (an earlier Mac command would not say it, and the terminal's words stay as they are).
- Because: E9 (the three requests, the one question, the /mac table), E6 (nothing unasked; no kit, no secret), D9 (the launcher's fixed words), D2 (the Mac command follows the hub's version, the plugin the marketplace).
- You would notice it is wrong if: "Office 상태 봐줘" shows other rows than /mac or adds Claude's own advice, "이 Mac 연결 해제해줘" disconnects without the question, or Claude says the Mac left /mac's table while /mac still lists it.
- To reverse: cheap
- Kept true by: tests/office-plugin-install.test.mjs "claude-plugin-installs-office T7, E9, E6: the plugin's office-manage skill answers 상태, 다시 켜기 and 연결 해제 …", "… T7, E9: status says mac status's four rows …", "… T7, E9: restart says the Mac command's lines …", "… T7, E9: disconnect says what the Mac command did …", "… T7, E9: with this hub's own Mac command, status and restart say its refusals …"

## Flags
