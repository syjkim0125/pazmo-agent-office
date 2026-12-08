# Decisions: kit 기획의 남은 여섯 곳 다듬기

<!--
Entry format:
D1. <the decision in one line>                               Status: accepted   <!- - later: accepted | changed - ->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. A turn's earlier kit messages travel as a new optional `before` list beside `message` in `kit-share-report`, and the Hub keeps each as its own kit message row, in order, before the last one     Status: accepted
- Chosen: `before: string[]` (the main thread's messages with words before the last, in order, verbatim); `message` stays the last one, which the stage reading (F6 report as the final review) keeps using. The Hub stores request, then each `before`, then `message`, all `kind: kit`, and records a `kit_messages` event `{turn, count}`. An older Office sends no `before` (the box shows the last message only, as today); an older Hub ignores `before` (same). A `before` without `message` is refused.
- Instead of: replacing `message` with one joined text (one box entry, and the F6 review text would carry the 작은 작업 line); a `messages` list replacing `message` (an older Hub would refuse the report as missing its message).
- Because: E1 shows the 작은 작업 line and the report as the kit wrote them, in order, and the link stays compatible both ways during a rollout.
- You would notice it is wrong if: a small-work share's box shows only the report, or shows the 작은 작업 line inside the final review text.
- To reverse: cheap (rows already stored stay as separate kit messages)
- Kept true by: tests/hub-kit-plan-store.test.mjs "S1a, E1", tests/hub-kit-plan-pages.test.mjs "S1a, E1", tests/team-kit-lane.test.mjs "S1a, E1", tests/team-kit-session.test.mjs "S1a, E1"

D2. At most 200 earlier messages and 128 KiB of them per turn reach the Hub; past that the Office sends the first ones that fit and leaves the rest out     Status: accepted
- Chosen: `KIT_PLAN_LIMITS.kitBeforeMax` 200 and `kitBeforeBytes` 131072; the Office keeps whole messages from the first and stops at the first one that does not fit (no gap in what the box shows); the Office log says how many were left out. The last message is always sent.
- Instead of: keeping the latest ones (would drop the 작은 작업 line, which comes first); raising the Hub's 1 MiB link body limit.
- Because: a report already may carry a 128 KiB message, a 128 KiB request and 256 KiB plan and review files inside the 1 MiB link body; E1's line is the turn's first words.
- You would notice it is wrong if: a long turn's box stops partway through the kit's narration and jumps to its report (the Office log line "left out past the Hub's limits" says it happened).
- To reverse: cheap
- Kept true by: tests/team-kit-lane.test.mjs "kitReport and kitBefore", tests/hub-kit-plan-store.test.mjs "S1a, E1"

D3. The Office image carries gitleaks 8.30.1 and opengrep 1.31.0 (linux arm64 only) at `/usr/local/lib/pazmo-office/scan-engines/linux-arm64/`, and before each kit turn the Office makes the session home's `.pazmo/bin/linux-arm64` a link to that folder     Status: accepted
- Chosen: the versions, release files (`gitleaks_8.30.1_linux_arm64.tar.gz`, `opengrep_manylinux_aarch64`) and sha256 that the published @pazmo/cli 0.1.3 pins, downloaded and checked in a build stage as gh is, written with the version stamps that scanner compares (`VERSION`, `opengrep.VERSION`). Published 0.1.3 looks only in `$HOME/.pazmo/bin/<platform>/` (its vendored folder is off for a published version) and has no setting for another folder; the kit container's HOME is the session home, so the link goes there. The Office removes a link or file the kit left in place of `.pazmo` or `.pazmo/bin` instead of following it, and leaves the rest of `.pazmo` (the scanner's config, cache, company rules) to the kit. An image without the folder still runs the turn.
- Instead of: copying the engines into each share's session home (tens of MB per share on the data volume); a separate read-only mount at `/kit-session/.pazmo/bin` (needs the engines on the data volume first); adding GitHub release hosts to the allow-list (S3a, declined).
- Because: E3 needs the secret scan and the code weakness check to run, and E8 forbids a download and a new address.
- You would notice it is wrong if: a kit final review's "확인하지 못한 것" names the secret scan, the code scan or an engine download, or the scanner line says `ran, partial`.
- To reverse: cheap (the image grows by the two engines; removing the stage and the link puts it back)
- Kept true by: tests/team-kit-session.test.mjs "S3b, S7, E3, E8", tests/office-image.test.mjs "S3b, S7, E3", scripts/check-office-image.mjs (engine stamps, gitleaks version, opengrep sha256 in the built image)

D4. The kit container's `/tmp` lets programs run (`exec` on its tmpfs; Docker's tmpfs default is `noexec`)     Status: accepted
- Chosen: `--tmpfs /tmp:rw,exec,nosuid,nodev,...`. @pazmo/cli 0.1.3 copies gitleaks into a folder under the temp folder and runs it from there, and gives opengrep a temp folder under it too.
- Instead of: pointing the kit's TMPDIR at the session home (claude's and npm's temp files would stay on the data volume between turns).
- Because: E3; without it gitleaks is found but cannot start, and the secret scan is still "확인하지 못한 것". The kit can already run what it writes in its work copy and session home, so this opens nothing new.
- You would notice it is wrong if: the scanner line says the secret scan failed while the engines are in the image (scripts/check-office-image.mjs passes).
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs "S3b, S7, E3, E8"

D5. A later @pazmo/cli that pins other engine versions finds no engine: its stamps do not match, it tries to download, the allow-list refuses, and the kit's review says the scan was partial; the image's pins move only together with the kit's scanner version     Status: accepted
- Chosen: no fallback and no allow-list change (E8, H2). The kit names the exact scanner version in its story skill (`npx -y @pazmo/cli@0.1.3`), so a new scanner reaches a kit session only with a new kit version; that change updates `GITLEAKS_*`/`OPENGREP_*` in deploy/office/Dockerfile and the pins asserted in tests/office-image.test.mjs from the new package, and the Hub's image follows (all at once, as the plan's release). Keeping several engine versions side by side is not possible: the scanner reads one stamp per platform folder.
- Instead of: letting the scanner download from GitHub (S3a, declined); keeping the old engines with a stamp rewritten to the new version (the scanner would run an engine it did not pin).
- Because: E8; a scan that did not run stays visible in the review rather than being hidden.
- You would notice it is wrong if: after a kit update, kit final reviews list the secret scan or the code scan under "확인하지 못한 것" again.
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs "S3b, S7, E3" (fails when the Dockerfile pins change without the test's 0.1.3 values); nothing checks the kit's scanner version against the image

D6. The repo split no longer checks a line's language (changes hub-story-runs-on-kit D24's "Korean request, Korean lines; otherwise no Hangul"): any line, in any language, reaches the PL's split form as the AI wrote it; the prompt and the split role still ask for the request's language     Status: accepted
- Chosen: `acceptRepoSplit` (src/runners/repo-split.ts) drops the Hangul test; repos outside the plan, a repo twice, no repo, an empty, multi-line or over-long line and extra keys are still refused. The prompt moves "written in the language of the request" out of the "Office rejects the whole response" limits into its own sentence. assets/roles/split.md is unchanged (its pin too).
- Instead of: refusing only a line with no word in the request's language (a Korean line naming an English API would pass, an all-English one would still stop the split); taking the line but marking it on the split form (a new line on the form the plan does not show).
- Because: E4; the PL reads and can change every line before 이대로 시작, so a line in the other language costs a word change, while a refusal costs a whole new split turn.
- You would notice it is wrong if: a Korean request's split stops with "AI의 답을 읽지 못했습니다" and `text: not in the language of the request`, or split proposals often come in English (the prompt's request no longer reaching the AI).
- To reverse: cheap
- Kept true by: tests/team-kit-splitter.test.mjs "S4, E4" (both), "the split's output is checked strictly"

D7. A share that waits on the Office while the same executor's Office holds a live lease on another plan's share of the same repo says "같은 담당자의 다른 기획 「<제목>」 레포 몫이 끝나면 시작합니다." to every member, the title linking to that plan's page; a share already started says "…끝나면 이어서 합니다."     Status: accepted
- Chosen: the line replaces "담당 <이름>의 Office가 가져가기를 기다립니다" while the other share's lease is live (its turn, its wait on the PL, or its merge); the title is that plan's as its PL typed it, escaped. Every viewer sees the title: the board lists every project's kit plans to every member and `/plans/<id>` opens for every member, so no viewer is kept from the other plan. Without a live lease there (the Mac off, the plan cancelled), the box says what it said before.
- Instead of: the title only to the PL of the other plan (every member can already open it from the board); naming the other plan without a link (the PL has to find it on the board to see why it takes long).
- Because: E5; a share already started can wait this way too (after the PL's 다시 하기, or once the Office is back and takes the older plan's share first), and "시작합니다" would be wrong for it.
- You would notice it is wrong if: a box waiting behind another plan still says "가져가기를 기다립니다(보통 1분 안)" for more than a minute, or the line stays after the other plan was cancelled or its Office went off.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "S5a, E5", tests/hub-kit-plan-pages.test.mjs "S5a, E5"

D8. A share under way (시작 대기 to 최종 리뷰, in a running plan) whose executor no longer owns its repo or left the team is taken, at the next lease call of the successor's Office on its link for that repo (`kit-share-next`, or the heartbeat of a lease it keeps there), as a fresh session: turn up, `starting`, cause `start`, the old lease ended, its plan and final review files, 계획 승인 and review call cleared; the conversation keeps every word said and gets the Hub's line "담당이 바뀌어 <이름> Office에서 처음부터 다시 시작합니다." (shown as 허브 · 담당 변경)     Status: accepted
- Chosen: the reassignment happens in the Hub's lease calls, both `kit-share-next` and the heartbeat (an Office whose lease on another plan's share of the repo waits on its PL only beats, possibly for days, and the share taken over would otherwise never restart nor say it waits behind that plan, D7), not when the admin changes owners; until then the view already names the successor as 실행 Office, says the share waits on the Office (the pill asks nothing of the PL), the box says the same line as a status, and the PL's 보내기, 계획 승인 and final review calls are refused (STATE) and not drawn, since they would go to a session that is ending; the board asks nothing of the PL meanwhile. A share no Office had leased yet (never started) only changes its executor (event `executor_changed`), with no line and no new turn. A failed share moves after the PL's 다시 하기; an accepted share keeps its executor for its merge (F2). The previous executor's PL answers and 계획 승인 stay as their message rows ("PL … · 계획 승인 · 승인"); the old plan and review texts are no longer on the page. Event `restarted` {repo, from, to} per start-over (Success after launch); `session_started` counts the new session again.
- Instead of: reassigning in the owner-change and member-revoke routes (three entry points in HubStore that do not know kit plans, and the plan says "다음 리스 때"); keeping the old plan, final review and 계획 승인 on the share (the next share's first request, the merge PR body and the record line would name a plan the new session never wrote); a new column for the handover (a schema change; the events table already counts it).
- Because: E6, E7, Scope S6c, O3 (no handover of the old session).
- You would notice it is wrong if: after an owner change the box still names the old 담당 as 실행 Office, the PL can still press 계획 승인 on the old plan, or the new owner's Office starts without the line in the conversation.
- To reverse: cheap (rows stay; restarted shares keep their new executor)
- Kept true by: tests/hub-kit-plan-store.test.mjs "S6c, E6", "S6c, E6, S5a", "S6c, E7"; tests/hub-kit-plan-pages.test.mjs "S6c, E6, E7"

D9. The first request of a restarted share is exactly the first request of a share that never started (`kitFirstRequest`: the kit command with the share's line, the whole Story, each earlier accepted share): nothing of the old session, and none of the PL's earlier answers or 계획 승인     Status: accepted
- Chosen: the new Office's session folder has no started session, so its first turn sends the first request; the PL answers the kit's questions again on the page, where the earlier answers stay readable above the Hub's line.
- Instead of: adding the PL's earlier answers to the first request (they answered questions of a session the new kit never had; O3 keeps the old conversation behind); adding a note that this is a restart (the kit has nothing to do with it).
- Because: O3 ("새 담당자는 처음부터 다시 시작한다"), E6 ("기준 브랜치에서 처음부터").
- You would notice it is wrong if: the restarted session's first kit message refers to the old session's plan or answers.
- To reverse: cheap
- Kept true by: tests/team-kit-session.test.mjs "S6c, E6" (first request again), tests/hub-kit-plan-store.test.mjs "S6c, E6" (input null, cause start)

D10. The old executor's Office stops using the share: a 401 from the Hub on that share (its link revoked when the member left the repo or the team) is the lease-lost path, as NOT_YOURS and KIT_GONE are; before pushing an accepted branch the Office confirms its lease; `KitShareRecord.restarts` (count of `restarted` events) makes an Office's session folder from another count be made again; a restarted share's branch is `<kit branch>-<id8>-r<restarts>`     Status: accepted
- Chosen: on 401 the Office stops the share's job (no report, no push, no merge) and forgets the lease; it keeps the session folder (a 401 is not a cancel; if the member is made owner again with no one having taken the share, the same session goes on). A heartbeat right before the accepted push that answers lost (CUT or 401) means no push; a Hub that only did not answer does not stop the push (D31's order stays). The old Mac's folder of a share now run elsewhere stays on disk until that share comes back there (made again) or that Mac's Office is reinstalled. Rollout: an older Hub sends no `restarts` (0: as today); an older Office as the old executor does not stop on 401 and may push `<kit branch>-<id8>` after a 수락 turn, which a newer new executor's `-r1` branch never meets, and its report is refused; an older Office as the new executor ignores `restarts`, which matters only when the share comes back to a Mac that still has its old folder (A to B to A): that Office would go on with the old session.
- Instead of: dropping the session folder on 401 (a re-pair after a replaced Mac also starts with a 401 on the old link; the folder may be wanted); no pre-push check (a turn that ends between the owner change and the next heartbeat would push the old session's branch); the same branch name (the old Office's push would make the new executor's push fail, non-forced, D31).
- Because: E6 (the new Office starts from the base branch), the task's rule that the old Office must not push or merge the share later, rollout compatibility.
- You would notice it is wrong if: GitHub gets a branch from the old executor after the owner change, or a restarted share's merge fails because its branch already exists.
- To reverse: cheap (branch names of shares restarted so far stay as pushed)
- Kept true by: tests/team-kit-lane.test.mjs "S6c: the Hub no longer takes this Office's link", "S6c: an accepted turn of a share the Hub no longer gives this Office", "kitBranchName"; tests/team-kit-session.test.mjs "S6c, E6"

D11. The successor of a share whose executor left is D14 over the repo's owners now, counting only owners still on the team: 직접 수행 keeps the PL while the PL owns the repo, otherwise (or when not 직접 수행) the owner other than the PL first by name, then the PL if the PL owns it; with none, the box says "이 레포를 맡은 사람이 없습니다. 관리자가 담당을 정하면 이어집니다." and names the executor who left     Status: accepted
- Chosen: as above. A 직접 수행 plan whose PL no longer owns the repo goes to the repo's owner (the PL's Office can no longer reach that repo). An executor who still owns the repo keeps the share even when D14 would now pick someone else (D14: fixed until the share ends). An executor made owner again before anyone took the share keeps it and goes on with its own session (D10).
- Instead of: E7 for a 직접 수행 plan whose PL left the repo (it would wait for the PL to be made owner again while an owner is there); the PL as successor whenever no other owner exists, as D14's split rule does (the PL may not own the repo any more).
- Because: E6 ("지금 담당자(D14 규칙)"), E7.
- You would notice it is wrong if: the box names as 실행 Office someone who does not own the repo, or says no one owns it while an owner is listed on the repo.
- To reverse: cheap
- Kept true by: tests/hub-kit-plan-store.test.mjs "S6c, E6", "S6c, E7"

## Flags

F1. (T3) The published Office image now ships the opengrep binary (LGPL-2.1) and gitleaks (MIT) unmodified. The image's notices (THIRD_PARTY_NOTICES.md) name none of the programs it already ships either (gh, the codex exec-server, the docker client, Claude Code), so nothing tells an image user their licenses or where opengrep's source is.
- Options: (a) leave it as the image does for gh and codex today; (b) add a section to THIRD_PARTY_NOTICES.md naming each program the image ships, its version, license and source link (opengrep: its v1.31.0 release source); (c) also copy the license files into the image next to the engines.
- Blocks: nothing built here; it decides whether the release (merge, then the Hub's image) carries a notice for the new binaries.

F2. (T6) An accepted share whose merge is still to do (or failed, waiting for 다시 하기) when its executor leaves the repo or the team is never merged: only that executor's Office merges it (D7), its link no longer works, and the box keeps saying "실행 Office가 머지하고 있습니다" (or the retry does nothing). This was so before this work (merge flow, kept Unchanged); D8 does not move accepted shares, since the merge needs the old Office's work copy only when the branch was not pushed yet.
- Options: (a) leave it: an admin makes the member owner again, or someone merges the PR by hand; (b) the repo's owner now merges it: their Office opens or finds the PR of the already-pushed branch and merges it, and says the merge failed when the branch was never pushed; (c) the Hub marks such a merge failed with a reason telling the PL to merge the PR by hand.
- Blocks: nothing of E6/E7; it decides what an accepted share's box says after its executor left.
