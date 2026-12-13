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
- Kept true by: nothing yet (T1)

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

## Flags
