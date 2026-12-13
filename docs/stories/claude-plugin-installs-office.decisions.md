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

D1. The Mac reads its member's four setup checks from the hub with its Mac token (a read-only Mac API beside `/api/mac/repos`), and the Mac command shows the hub's own rows, not rows worked out on the Mac.   Status: proposed
- Chosen: the hub's `setupRows` for the Mac's member, read with the Mac token; nothing written.
- Instead of: working the four checks out from the container's own `mac status` (its idea of "runner ready" and "repos linked" can differ from what /mac shows); asking the person to look at /mac.
- Because: E2 and E9 show "the four checks" by the names and verdicts /mac uses (Unchanged); the Mac token already reads its member's repos (`/api/mac/repos`), so this adds no new kind of access.
- You would notice it is wrong if: Claude says a check passed that /mac shows as 아직, or the reverse.
- To reverse: cheap
- Kept true by: tests/hub-mac-api.test.mjs "claude-plugin-installs-office D1: /api/mac/setup gives the Mac's member the four setup rows in /mac's words and the Office version line, and records nothing"; tests/team-mac-cli.test.mjs "claude-plugin-installs-office T1, D1: container mac-status says the hub's four setup checks …"

D2. The plugin's hub upload and result approval guides are thin: they follow what the Mac command's `--guide` prints, so their steps match the hub's version, as the login refresh of mac-upload-starts-kit-plan keeps the Mac command matched to the hub.   Status: proposed
- Chosen: the plugin skill names when to use it and has Claude read `~/.pazmo/bin/pazmo-office team upload --guide`, `team finish --guide`, `team plan --guide` for the steps.
- Instead of: copying the guide text into the plugin (the plugin updates with the marketplace, the Mac command with the hub: the two could disagree on a command).
- Because: E8, and mac-upload-starts-kit-plan E9 (guides and Mac command follow the hub version, checked by sha256).
- You would notice it is wrong if: on a Mac with the plugin, "허브에 올려줘" runs a command the Mac command does not have.
- To reverse: cheap
- Kept true by: nothing yet (T6)

D3. The plugin opens the install line in a new Terminal window with `open -a Terminal` on a `.command` file it writes, rather than running it itself. No code opens a terminal today: the person runs the install line in their own terminal.   Status: proposed
- Chosen: a `.command` file (mode 700, in a private temporary folder) that runs `curl -fsSL '<hub>/install.sh' | sh`, opened with `open -a Terminal`; a QA-only stand-in command replaces `open` in tests.
- Instead of: running the install line from Claude's shell (its dialogs read /dev/tty, which that shell lacks); AppleScript `do script` (needs the Automation permission prompt).
- Because: E2 and H1 (S1a): the login codes stay in that window, never in the chat.
- You would notice it is wrong if: no Terminal window opens, or macOS asks for an Automation permission.
- To reverse: cheap
- Kept true by: nothing yet (T3)

D4. The install line records its progress in `~/.pazmo/install-status` (the step, done or stopped, a one-line reason) for Claude to read. Today it only prints to the terminal.   Status: proposed
- Chosen: one small file, rewritten at each step, holding only step names, the result and a reason sentence the install line itself writes.
- Instead of: Claude reading the Terminal window (it cannot); logging the whole terminal output (it can hold the pasted login code).
- Because: E3 (the stopped step and its reason), E6 (no code or token in the chat).
- You would notice it is wrong if: Claude names a different step than the one the window stopped at, or the file holds a code or token.
- To reverse: cheap
- Kept true by: nothing yet (T2)

D5. `~/.pazmo/bin/pazmo-office mac status` prints one line per setup row, a passing row as `<row>: 통과` with nothing after it, a row that waits as `<row>: 아직: <the hub's reason>` (`확인 중` likewise) with the install line on the next line where /mac gives one, then /mac's own version line; the first line names only the hub's address. Today there is no `mac status` on the Mac.   Status: proposed
- Chosen: the hub's row words for 아직 and 확인 중, bare 통과 for a pass, and `officeVersionText` as /mac uses it, so the changing states read "일이 끝나면 새 버전으로 바뀜" or "새 버전으로 바꾸지 못해 다시 시도함(<reason>)", not a new "바뀌는 중".
- Instead of: /mac's pass text (it adds the Mac's name, a host name that often holds the person's name, and the repo names); JSON for Claude to word.
- Because: E2 ("통과" 또는 "아직: <이유>" per row), E9 (the version line), and Success after launch: "Claude 대화에는 허브 주소만 들어갑니다".
- You would notice it is wrong if: Claude's answer to "Office 상태 봐줘" shows the Mac's name, or words a row differently from /mac.
- To reverse: cheap
- Kept true by: tests/team-mac-cli.test.mjs "claude-plugin-installs-office T1, D1: container mac-status says the hub's four setup checks …"

D6. `mac status` turns nothing on: with the Office container off it asks the hub from a container of its own on the Office's data (as `mac disconnect` does); with the Office VM off it does not start the VM and stops with `OFFICE_VM_OFF` ("Office가 꺼져 있습니다(Office VM이 꺼져 있어 허브에 설치 확인을 묻지 못했습니다). …"), since only the Office's data holds the Mac token.   Status: proposed
- Chosen: no colima start and no Office start for a status; the hub's rows whenever the Office VM is up.
- Instead of: starting the Office VM to read the token (a status that turns things on, which E6 rules out without the person asking); working the rows out on the Mac (D1).
- Because: E6 (no turning the Office on unasked), E9, D1.
- You would notice it is wrong if: "Office 상태 봐줘" starts the Office VM, or with the VM off Claude shows four rows the hub did not give.
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "claude-plugin-installs-office T1: mac status with the Office VM off says so without starting it …"

## Flags
