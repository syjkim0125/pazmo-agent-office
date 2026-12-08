# Decisions: kit 기획의 남은 여섯 곳 다듬기

<!--
Entry format:
D1. <the decision in one line>                               Status: proposed   <!- - later: accepted | changed - ->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. A turn's earlier kit messages travel as a new optional `before` list beside `message` in `kit-share-report`, and the Hub keeps each as its own kit message row, in order, before the last one     Status: proposed
- Chosen: `before: string[]` (the main thread's messages with words before the last, in order, verbatim); `message` stays the last one, which the stage reading (F6 report as the final review) keeps using. The Hub stores request, then each `before`, then `message`, all `kind: kit`, and records a `kit_messages` event `{turn, count}`. An older Office sends no `before` (the box shows the last message only, as today); an older Hub ignores `before` (same). A `before` without `message` is refused.
- Instead of: replacing `message` with one joined text (one box entry, and the F6 review text would carry the 작은 작업 line); a `messages` list replacing `message` (an older Hub would refuse the report as missing its message).
- Because: E1 shows the 작은 작업 line and the report as the kit wrote them, in order, and the link stays compatible both ways during a rollout.
- You would notice it is wrong if: a small-work share's box shows only the report, or shows the 작은 작업 line inside the final review text.
- To reverse: cheap (rows already stored stay as separate kit messages)
- Kept true by: tests/hub-kit-plan-store.test.mjs "S1a, E1", tests/hub-kit-plan-pages.test.mjs "S1a, E1", tests/team-kit-lane.test.mjs "S1a, E1", tests/team-kit-session.test.mjs "S1a, E1"

D2. At most 200 earlier messages and 128 KiB of them per turn reach the Hub; past that the Office sends the first ones that fit and leaves the rest out     Status: proposed
- Chosen: `KIT_PLAN_LIMITS.kitBeforeMax` 200 and `kitBeforeBytes` 131072; the Office keeps whole messages from the first and stops at the first one that does not fit (no gap in what the box shows); the Office log says how many were left out. The last message is always sent.
- Instead of: keeping the latest ones (would drop the 작은 작업 line, which comes first); raising the Hub's 1 MiB link body limit.
- Because: a report already may carry a 128 KiB message, a 128 KiB request and 256 KiB plan and review files inside the 1 MiB link body; E1's line is the turn's first words.
- You would notice it is wrong if: a long turn's box stops partway through the kit's narration and jumps to its report (the Office log line "left out past the Hub's limits" says it happened).
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "kitReport and kitBefore", tests/hub-kit-plan-store.test.mjs "S1a, E1"

D3. The Office image carries gitleaks 8.30.1 and opengrep 1.31.0 (linux arm64 only) at `/usr/local/lib/pazmo-office/scan-engines/linux-arm64/`, and before each kit turn the Office makes the session home's `.pazmo/bin/linux-arm64` a link to that folder     Status: proposed
- Chosen: the versions, release files (`gitleaks_8.30.1_linux_arm64.tar.gz`, `opengrep_manylinux_aarch64`) and sha256 that the published @pazmo/cli 0.1.3 pins, downloaded and checked in a build stage as gh is, written with the version stamps that scanner compares (`VERSION`, `opengrep.VERSION`). Published 0.1.3 looks only in `$HOME/.pazmo/bin/<platform>/` (its vendored folder is off for a published version) and has no setting for another folder; the kit container's HOME is the session home, so the link goes there. The Office removes a link or file the kit left in place of `.pazmo` or `.pazmo/bin` instead of following it, and leaves the rest of `.pazmo` (the scanner's config, cache, company rules) to the kit. An image without the folder still runs the turn.
- Instead of: copying the engines into each share's session home (tens of MB per share on the data volume); a separate read-only mount at `/kit-session/.pazmo/bin` (needs the engines on the data volume first); adding GitHub release hosts to the allow-list (S3a, declined).
- Because: E3 needs the secret scan and the code weakness check to run, and E8 forbids a download and a new address.
- You would notice it is wrong if: a kit final review's "확인하지 못한 것" names the secret scan, the code scan or an engine download, or the scanner line says `ran, partial`.
- To reverse: cheap (the image grows by the two engines; removing the stage and the link puts it back)
- Kept true by: tests/team-kit-session.test.mjs "S3b, S7, E3, E8", tests/office-image.test.mjs "S3b, S7, E3", scripts/check-office-image.mjs (engine stamps, gitleaks version, opengrep sha256 in the built image)

D4. The kit container's `/tmp` lets programs run (`exec` on its tmpfs; Docker's tmpfs default is `noexec`)     Status: proposed
- Chosen: `--tmpfs /tmp:rw,exec,nosuid,nodev,...`. @pazmo/cli 0.1.3 copies gitleaks into a folder under the temp folder and runs it from there, and gives opengrep a temp folder under it too.
- Instead of: pointing the kit's TMPDIR at the session home (claude's and npm's temp files would stay on the data volume between turns).
- Because: E3; without it gitleaks is found but cannot start, and the secret scan is still "확인하지 못한 것". The kit can already run what it writes in its work copy and session home, so this opens nothing new.
- You would notice it is wrong if: the scanner line says the secret scan failed while the engines are in the image (scripts/check-office-image.mjs passes).
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs "S3b, S7, E3, E8"

D5. A later @pazmo/cli that pins other engine versions finds no engine: its stamps do not match, it tries to download, the allow-list refuses, and the kit's review says the scan was partial; the image's pins move only together with the kit's scanner version     Status: proposed
- Chosen: no fallback and no allow-list change (E8, H2). The kit names the exact scanner version in its story skill (`npx -y @pazmo/cli@0.1.3`), so a new scanner reaches a kit session only with a new kit version; that change updates `GITLEAKS_*`/`OPENGREP_*` in deploy/office/Dockerfile and the pins asserted in tests/office-image.test.mjs from the new package, and the Hub's image follows (all at once, as the plan's release). Keeping several engine versions side by side is not possible: the scanner reads one stamp per platform folder.
- Instead of: letting the scanner download from GitHub (S3a, declined); keeping the old engines with a stamp rewritten to the new version (the scanner would run an engine it did not pin).
- Because: E8; a scan that did not run stays visible in the review rather than being hidden.
- You would notice it is wrong if: after a kit update, kit final reviews list the secret scan or the code scan under "확인하지 못한 것" again.
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs "S3b, S7, E3" (fails when the Dockerfile pins change without the test's 0.1.3 values); nothing checks the kit's scanner version against the image

D6. The repo split no longer checks a line's language (changes hub-story-runs-on-kit D24's "Korean request, Korean lines; otherwise no Hangul"): any line, in any language, reaches the PL's split form as the AI wrote it; the prompt and the split role still ask for the request's language     Status: proposed
- Chosen: `acceptRepoSplit` (src/runners/repo-split.ts) drops the Hangul test; repos outside the plan, a repo twice, no repo, an empty, multi-line or over-long line and extra keys are still refused. The prompt moves "written in the language of the request" out of the "Office rejects the whole response" limits into its own sentence. assets/roles/split.md is unchanged (its pin too).
- Instead of: refusing only a line with no word in the request's language (a Korean line naming an English API would pass, an all-English one would still stop the split); taking the line but marking it on the split form (a new line on the form the plan does not show).
- Because: E4; the PL reads and can change every line before 이대로 시작, so a line in the other language costs a word change, while a refusal costs a whole new split turn.
- You would notice it is wrong if: a Korean request's split stops with "AI의 답을 읽지 못했습니다" and `text: not in the language of the request`, or split proposals often come in English (the prompt's request no longer reaching the AI).
- To reverse: cheap
- Kept true by: tests/team-kit-splitter.test.mjs "S4, E4" (both), "the split's output is checked strictly"

D7. A share that waits on the Office while the same executor's Office holds a live lease on another plan's share of the same repo says "같은 담당자의 다른 기획 「<제목>」 레포 몫이 끝나면 시작합니다." to every member, the title linking to that plan's page; a share already started says "…끝나면 이어서 합니다."     Status: proposed
- Chosen: the line replaces "담당 <이름>의 Office가 가져가기를 기다립니다" while the other share's lease is live (its turn, its wait on the PL, or its merge); the title is that plan's as its PL typed it, escaped. Every viewer sees the title: the board lists every project's kit plans to every member and `/plans/<id>` opens for every member, so no viewer is kept from the other plan. Without a live lease there (the Mac off, the plan cancelled), the box says what it said before.
- Instead of: the title only to the PL of the other plan (every member can already open it from the board); naming the other plan without a link (the PL has to find it on the board to see why it takes long).
- Because: E5; a share already started can wait this way too (after the PL's 다시 하기, or once the Office is back and takes the older plan's share first), and "시작합니다" would be wrong for it.
- You would notice it is wrong if: a box waiting behind another plan still says "가져가기를 기다립니다(보통 1분 안)" for more than a minute, or the line stays after the other plan was cancelled or its Office went off.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "S5a, E5", tests/hub-kit-plan-pages.test.mjs "S5a, E5"

## Flags

F1. (T3) The published Office image now ships the opengrep binary (LGPL-2.1) and gitleaks (MIT) unmodified. The image's notices (THIRD_PARTY_NOTICES.md) name none of the programs it already ships either (gh, the codex exec-server, the docker client, Claude Code), so nothing tells an image user their licenses or where opengrep's source is.
- Options: (a) leave it as the image does for gh and codex today; (b) add a section to THIRD_PARTY_NOTICES.md naming each program the image ships, its version, license and source link (opengrep: its v1.31.0 release source); (c) also copy the license files into the image next to the engines.
- Blocks: nothing built here; it decides whether the release (merge, then the Hub's image) carries a notice for the new binaries.
