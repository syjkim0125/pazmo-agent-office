# Concepts

> Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Gates and decisions

### Story
The canonical contract for one request. A Story started on the Team hub, from its web or from the PL's claude on the PL's Mac, is a Kit plan: each repo's part of it runs as a session of the `story` skill of pazmo-story-to-dev, which writes its own plan and final review in its own shape (see that skill); Office does not parse that text.

The single Office's Stories, and Stories put on the hub with `team upload` (run by hand), keep the shape of the plugin's earlier `story-qa` skill: what happens today, after the change and what stays unchanged, the forks the AI decided with its picks, what a human decided, required behaviors (MUST), exclusions (OUT) and the QA scenarios that prove every MUST. Its `Status:` line at the bottom says Draft or Approved. Such a Story is proposed by the PM role (in the single Office) or by the PL with the earlier skill (for `team upload`) and means nothing until a human passes its Gate. Later planning and implementation are bound to the exact approved text, so changing a Story after approval invalidates the approvals that depend on it.

### Blocking decision
An open choice in a Story that changes behavior, who may do what, what happens on failure, or compatibility with other systems, and that has no conventional safe default.

A human must settle it, through a planning question whose answer the Story keeps under Human decides; it is never filled in with an AI pick. A choice that has a safe, easily reversed default is decided by the AI instead and stays listed under the Story's Decisions with its options and the reason for the pick. In payment and system-migration work, how long old and new paths coexist, when to roll back, whether a failure keeps the old behavior or removes the feature, and which source wins when two disagree are blocking unless the requirement or a human already settled them. A blocking decision is part of the Story's content; it is not a Decision waiting in the inbox, although answering one usually happens through a Gate.

### Candidate
A frozen snapshot of proposed project changes that checks, review and a human Gate all judge as one exact subject.

A candidate is never the user's project itself: roles work on isolated copies, and nothing reaches the project until the same candidate has passed its checks and human understanding. Any change produces a new candidate, so evidence gathered on an earlier one no longer counts. A candidate's diff is always taken against the baseline, the snapshot of the project frozen before implementation started; an automatic fix starts from the previous candidate but keeps that baseline, so G4 shows the whole change rather than only the last fix.

### Office metadata area
The one folder Office owns inside each user project for its own records — installation files, published Lead proposals and role-run evidence — kept apart from the project's own content.

It is never part of a Candidate or of a planning role's view of the project, and a role result that touches it is rejected, so anything Office generates in a project belongs there rather than beside the user's files. Documents Office relies on there, such as a published Story, are re-read and checked against their approved bytes, so Office does not delete them on its own.

The area also hides itself from the project's version control, because its files hold machine-local paths and records that must never be committed, and Office does this without editing any file the user tracks. Removing Office keeps that hiding in place for as long as any Office record is left behind.

### Verification round
One attempt to verify a Candidate: every registered check and one independent review each give a verdict on that exact candidate, and only a round whose verdicts are all pass reaches the G4 Gate.

A verdict is pass, fail or unknown. Fail means a defect was found (a check failed, or the review reported findings) and sends the work back to the implementer for one of a small fixed number of automatic fixes, each producing a new candidate and a new round. Unknown means there is no verdict: the process timed out or was interrupted, the review report was missing or unreadable, or the review runner ended without giving one. An unknown verdict stops the round for a person at once and spends no fix. A round also stops for a person when its contract or candidate changes or its deadline passes. A stopped round is never retried automatically: its request becomes a Stopped request.

### Real check
A run of a finished change against the real things it will meet — the real CLIs, hub, Git hosts and VM — done after its automated tests and reviews pass, with what was checked and what was found written into its own dated verification record.

Unlike a Verification round, a real check is not a verdict inside Office's flow: a person, or an agent on their behalf, runs it from outside, and what it finds becomes follow-up work or a fix before the result is merged. It uses throwaway repos, a local hub and test data rather than a shared hub or a real team project, so it can write freely. A stage's real check may be split into rounds, each with its own record.

### Gate
A point where work stops until a human records an understanding or approval answer bound to an exact subject (a Story, a contract or a verified result). A Gate is passed by recorded evidence, never by a model's claim that it was approved.

These Gates belong to the single Office and to Stories put on the hub with `team upload` (G1 is the approved `Status:` line there, G4 the PL's result approval). A Kit plan has none of them: the kit asks for its own plan approval and final review, which the PL answers on the hub web or from their claude (see Repo share).

- **G1** — approval of scope. For a new request it approves the PM's Story before the Lead plans against it; for an execution contract it approves the plan before implementation starts.
- **G3** — an extra approval required only for high-risk work, over a separate decision document, before execution.
- **G4** — the understanding gate before a verified result is delivered or merged: the human shows they understand the changed behavior, an invariant or failure path, and the limits of the evidence.

### Decision
A pending human answer that Office shows in its Decisions inbox: a Gate approval, answers to role questions, or a planning recovery request. Its display text is a readable projection; the answer is bound to the underlying subject, never to the text shown, and the complete subject stays available for inspection.

A Decision is identified to the human by its task and gate, not by its inbox entry: when its Approval challenge expires, Office replaces the entry with a new one, and an unsent answer may follow it to any replacement for the same task and gate as text, but is never submitted automatically; the human re-reads before submitting.

### Change summary
Three plain lines that say what a verified result is: its task, the files it changed with added and removed line counts, and how its checks and review ended. They stand above the evidence in every G4 Decision and go to the hub in a team Story task's report.

The summary is derived only from the stored evidence of that exact Candidate, never written by a model, so it cannot disagree with the evidence printed beneath it. When a task's diff evidence cannot be read, its report falls back to the task title and a file count. Korean documents call it the 3줄 요약.

### Approval challenge
The one-time authority a Gate Decision carries: a human answer is accepted only against a live challenge for that exact subject.

A challenge is consumed by the first answer, belongs to the Office session that issued it, and expires after a short fixed time. An expired or foreign challenge rejects the answer without recording it; Office issues a fresh challenge for the same subject rather than extending the old one, so a stale answer can never be replayed into a later approval.

### Planning recovery
A human-requested resumption of a planning role (PM or Lead) after its closed response was rejected as structurally invalid, or after its Runner failed before returning any plan (for example, a sign-in failure).
*Avoid:* retry, reset

Recovery is not an approval of scope or results, and it does not reset the failed attempt: the rejected run and its failure record are preserved, and a successor run is linked to it. Each request has small fixed recovery budgets, kept separately for rejected responses and for Runner failures, so a transient Runner problem does not use up the recoveries meant for fixing a response; successor runs do not refill either budget, and a recovery is meant to follow a recorded failure cause rather than a guess. It is only offered once the planning process is confirmed closed.

### Stopped request
A request that no longer moves by itself: none of its work is running, no Decision is open for it, and Office has recorded that it will not start the step again without a human. A failed run, a result verification could not judge, a step held after a restart, and planning that stopped with no Planning recovery on offer all leave a request stopped. It is shown as stopped, together with the reason Office recorded.
*Avoid:* stuck, failed

A stopped request never resumes on its own; the human cancels it or makes a Rerun of it. A request waiting on an open Decision, including a Planning recovery, is not stopped.

### Rerun
Replacing a Stopped request with a new request whose content the human confirms (by default the same), after which the stopped request is cancelled and the two stay linked.
*Avoid:* retry, restart, resume

A rerun starts over from planning, so G1 is asked again; it is not a Planning recovery and carries nothing over from the stopped work. A request is rerun at most once and only while it is still stopped. The stopped request is cancelled only after the new request was accepted, so a refused rerun changes nothing.

## Runners

### Runner
The user's own installed and logged-in AI command-line tool (codex or claude) that answers a role's model calls, chosen per role and remembered across restarts.
*Avoid:* provider, controller (when meaning the user's choice)

A runner uses the user's own subscription login where the tool keeps it; Office never copies or reads the login, and never falls back to another runner or an API key. Only its model calls happen on the user's machine: every file or command action it requests runs in the disposable, network-less execution container. A runner that would carry the user's personal tool settings or instructions into a role run is blocked instead of used. Roles the user has not chosen use a logged-in runner by default.

### Runner qualification
The credential-free check a runner must pass, for an exact binary and model, before it may serve any role.

It drives the runner against a scripted local model so that its tool actions provably run in the execution container, never on the host, and that no personal configuration leaks in. Only passing results are remembered, and any change to the runner's binary, the chosen model, the execution container's tool or Office's own boundary code requires qualifying again. Qualification is evidence about the boundary, not about the quality of the model's work, and it is no Gate.

### Agent
A named worker in the lean Office that a human assigns a task to, carrying a work runner and a review runner.
*Avoid:* role agent, employee (the removed Claw Office's per-role characters)

The workflow stages (plan, design, build, review, G4) run inside the agent's task as its progress, not as separate role characters. An agent with an open task, and the last agent, cannot be deleted. A task whose agent was deleted, or that the engine created without one, uses the oldest remaining agent's runners.

### Work runner
An agent's runner choice (CLI, model, effort) for the plan, design and build stages of its tasks.

### Review runner
An agent's runner choice for the review stage, including the G4 evaluation, so that a different model can check the work.

A review runner that ends without a report (an API error or refusal, for example) gives the review an unknown verdict in its Verification round, never a fail.

### Runner account problem
A run that ended because the person's Runner account cannot run now (a usage limit, billing or credits, or a login that no longer holds), as the runner tool itself reports it, rather than because the work failed.
*Avoid:* rate limit (only one of the three kinds)

Only the runner tool's own signal counts, never words that appear in a model's message. A Team Office does not spend one of a Claim's limited retries on it. It waits until the runner's reset time, or a fixed interval when none is given, and then runs the same work again. After a longer cap it reports the task failed with the runner's own words. A retry that the work itself uses up ends the wait.

## Hosting

### Managed mode
The state in which the original Claw office app ran inside Office as Office's screen and data store. Retired with the Claw Office (D33): the lean Office has no original app to lock.
*Avoid:* Pazmo mode

## Team hub

### Team hub
The invite-only, intranet-hosted board where teammates see the repo list, post requests and follow progress. It is a bulletin board and post office: it stores people, repos, requests, progress snapshots and answers, for team Stories the projects, task graphs, Claims and results, and for Kit plans the repo splits, the kit's and the PL's messages and the accepted Kit versions, but never runs a model and holds no login, repository contents or deliverables.
*Avoid:* team server, shared Office

The hub is not a second Office. Each person's Office keeps its own `127.0.0.1` boundary and only reaches out to the hub; a compromised hub can forge a requester's answers but cannot deliver anything, because delivery needs the assignee's local G4.

### Repo owner
A teammate who may accept requests for a registered repo and connect their own Office to it. The person who registers a repo is its first owner; owners or the admin add and remove owners. Anyone may post a request, but only an owner takes it.

### Assignment
An owner's explicit acceptance of one hub request, binding it to that owner's Office, PC and login, made on the hub page (the Office Inbox went with the Claw Office, D33). There is no automatic assignment. An owner may instead decline an open request with an optional reason; that closes it for every owner and the requester sees the decline and reason. The requester answers the questions and the scope Gate (G1) on the hub; the assignee answers the task Gates and G4 in their own Office. An assignee can release the request and the requester can cancel it.

### Office link
The one-owner, one-repo pairing between an Office and the hub. The member copies a single-use, member-level connection string from the hub's start page and runs `hub-link --connect` with it (the Office's top-bar dialog went with the Claw Office, D33); the hub finds the repo by the Office's git origin and, if no repo has that origin, registers it with that member as owner. A repo someone else owns refuses the link and leaves the string usable. With a fingerprint (LAN hub) the Office trusts only that hub CA; without one (OpenShift hub) it verifies the public certificate through system trust. The stored token can only read that owner's accepted requests for that repo, upload their progress and receive answers and cancellations, plus — from hub protocol 2 — list repos, create requests in the owner's name and read, answer and cancel the Outgoing requests sent from this repo's Office, and list, accept and decline the repo's open incoming requests. From hub protocol 3 it also reads the team Story board, takes Claims on that repo's ready tasks and reports their results; a Story's PL may use any of their links for the Story's own actions.
*Avoid:* login, sync account

Since the per-person Mac connection (D41) a link can also be minted by the member's paired Mac, which links every repo it registers; a link made from a connection string has no Mac behind it. Actions that stand in for the person's own approval, such as uploading a locally approved Story and recording its base commits (D42), starting a Kit plan from the PL's claude, and the PL's kit answers, plan approvals and final reviews sent from there, accept only a link minted by the member's current Mac. A hub that cannot pair Macs (one serving its own CA) therefore cannot take those actions at all.

A link is outbound and polled; the hub never opens a connection into an Office. Re-pairing moves the link to another Office and revokes the first, whose in-flight local work the hub can no longer reach.

### Outgoing request
No Office screen sends these since D33 (the team Story board replaces them); the term remains for the hub and the engine code that still records them.

A hub request a person sends from their own linked Office (a Tasks card or the chat) to another repo, recorded in that Office with the hub request ID, the local task if any, the target repo and when it was sent. The Office shows its status on the card and lists the other side's PM questions, scope Gate (G1) and planning retry in its own Decisions; those answers travel through the Office link as the requester's hub answers.
*Avoid:* handoff, delegation, cross-repo task

Sending is always a person's act; the original task keeps running. If an owner of the target repo declines it instead of accepting, the request is closed and the sender's card shows it as declined with the owner's optional reason; a decline is not a cancellation by the sender. From Decisions the Office can approve or cancel the request — "rejecting" means cancelling, there is no send-back-for-revision — and a card can cancel it while it is waiting or in progress; cancelling is the hub's own cancel, so the assignee's Office stops. The Office never sees the other repo's diff, task Gates, G4 or delivery. Scope is (member, origin repo): the same person's requests sent from another repo's Office or from the hub page are not listed.

### Hub snapshot
No Office uploads these since D33, because no Office runs accepted hub requests any more.

The single bounded summary an Office uploads for an accepted request: status, title, pending questions and scope Decisions, role conversation, the candidate diff, a short report and the runners used. The hub keeps only the latest one, so a reconnect simply sends it again.
*Avoid:* event log, sync

A snapshot is what leaves the owner's machine, so it is the unit to reason about for privacy. It never carries login information, the whole repository, delivered files or the raw G4 evidence.

### PL
The member who starts a team Story and answers for it. For a Kit plan, the PL starts it on the hub web or by asking their claude on their current Mac, confirms the repo split (except for a plan started from the Mac), and alone answers every Repo share's kit questions, plan approvals and final reviews, on the hub web or through that claude. The claude sends only what the PL said. For a Story put up with `team upload`, the PL splits it into a task graph, approves it before it reaches the hub, runs its Story-level verification and answers its G4; only the PL opens, extends or completes such a Story. To recover when the PL is gone, a hub admin may also cancel a Kit plan, or release or cancel a Story's tasks or cancel the Story.

### Kit plan
A team Story started since the hub runs on the kit (pazmo-story-to-dev), on the hub web's New Story page or from the PL's claude on the PL's current Mac ("허브에 올려줘"): the PL's words, the repo split, and one Repo share per repo, run in the split's order. It records the kit version and commit the hub ran when it started, and all its shares run on that kit, even after the hub takes a newer one. It also records where it started: the web, or the Mac and that Mac's name (the board card says Mac 기획 instead of 웹 기획).

The PL's own Office proposes the split (which repos, one line of work each, their order); for a plan started on the web the PL removes, adds or reorders repos and starts. A plan started from the Mac starts its first share as soon as the split arrives, as proposed, unless the split names a repo the PL no longer owns; then it waits for the PL like a web plan. For a plan started from the Mac, the request is what the PL's claude wrote from the conversation, and the same request sent again answers the first plan instead of starting a second one, unless that plan was cancelled. With "run it myself" (직접 수행) every share runs on the PL's own Office. A Kit plan has no tasks and no Story base; it shows in the board's planning column while it runs, and ends when every share is accepted or when the PL cancels it. The hub's earlier web planning (PM questions, G1, Task split) no longer starts; its unfinished plans stopped when the hub moved to Kit plans.

### Repo share
One repo's part of a Kit plan: one kit `/story` session in that repo, run turn by turn on its executor Office. The executor is picked when the share can start (the first share when the PL starts the plan, a later one when the share before it is accepted) and keeps the share until it ends, unless it leaves the repo or the team: of the repo's owners other than the PL (the PL when no one else owns it, and only the PL with run it myself), one whose Mac is on with the repo connected, holding the fewest unfinished shares of that repo, ties going to the one given a share of it longest ago. An owner holds at most 3 unfinished shares of a repo; when every owner is full or off, the share waits until one can take it. An Office holding several shares still runs one kit turn or merge at a time, the oldest plan's first. The session runs in a container with only that repo's working copy and the earlier shares' accepted commits read-only, no GitHub login, and network only to the Claude API, the npm registry and the repo's Git host.
*Avoid:* task, Claim (the executor holds a lease on a share, not a Claim)

The hub shows the kit's messages as written; the executor Office learns the stage (talking, plan awaiting approval, building, final review) from the kit's files, never from its words. The PL answers on the hub web or through their claude on their current Mac (the hub shows which Mac); a final review is answered accept, accept with fixes, or wrong direction. On accept, the executor Office pushes the share's branch and merges it into the repo's base branch through a PR, outside the kit session, and the next share starts. When the merge conflicts with a Story merged first, the same kit session merges the base branch, resolves, rechecks and writes its final review again, and the PL answers it again; after two such fixes a further conflict fails the merge, naming the files. Other merge refusals fail the merge with GitHub's reason.

### Kit version
The pazmo-story-to-dev release the hub starts new Kit plans on. The hub looks for a new version on its own, uses one only after a compatibility check of the kit's files passes, and otherwise keeps the current one and says why it refused the newer. Offices get the kit from the hub; nothing is installed into a member's own claude.

### Team Office
The one Office a member runs for several of their repos at once: it takes and holds team Story Claims for those repos while each repo keeps its own data and its own Office link.
*Avoid:* multi-repo Office

A repo registered with a Team Office cannot also run in a single Office, and two clones of the same origin cannot both be registered, because the hub keeps one link per member and repo. The Team Office keeps a local record of its open Claim and takes no new Claim while that record is open. It drops the record when the hub answers that the task is no longer this member's or that it does not know the task, and records it again from the hub inbox while the hub still says it is this member's. A member can pause automatic claiming or cap it per day; a Claim the member picks or reruns on the hub web is held back by neither and does not count toward the cap. A repo holding the open Claim cannot be removed while its folder exists.

### Claim
A member's Office's hold on one ready work task of a team Story, identified by its own claim ID: the Team Office takes it automatically for a repo the member owns, or the member picks the task on the hub web and the hub takes it for them, for their Team Office to take over. The Story's verification task is the exception: only the PL claims it, explicitly. A member has at most one open Claim at a time.
*Avoid:* assignment (that is the accept-based request flow), lease

Every report about the task must carry the current claim ID. After the PL releases or cancels the task, or after a rerun issues a new ID, the old ID is refused, so a returning Office learns the task is no longer its own. The one exception is a merged report from the Claim that last held the Merge lock (see Merge lock). A failed task stays its member's open Claim until they rerun it or the PL releases or cancels it. When an Office stops sending heartbeats its Claim is shown as held, but it is never released automatically.

### Reachable repo
A repo whose work the member's Team Office is taking now, as the hub judges it without contacting the Office: the member's Office link to it was used within the last few claim ticks, and the member's Office does not report running locked (holding Claims without running them).
*Avoid:* linked repo (a valid Office link alone does not make a repo reachable)

The hub web offers picking a ready task, or rerunning a failed one, only in a reachable repo, and refuses the action elsewhere, because a Claim the Office never reads would block the member in every repo until the PL releases it. While a Team Office holds no Claim, it reads the hub inbox through every ready repo's link on each claim tick. A repo that is not ready (its GitHub login failed, or its link is held by another Office) and an Office that is off leave no fresh use, so they are not reachable, though use from just before an Office restart can still count for a short while. While the member holds a Claim, the Office reads only that Claim's repo, so the member's other repos count as busy, not as unreachable.

### Merge lock
The per-Story, per-repo turn that one Claim holds while it brings the latest Story base into its task branch, re-verifies and merges the result into the Story base.

It is never released by time. It ends when the task is merged or fails, when its own Claim gives it up to retry, or when the PL releases or cancels the task. The hub remembers which Claim last held it only so that a merge which already landed before a PL release still counts when it is reported late; a Claim that gave the lock up itself, by unlocking or reporting failure, has given that standing up too.

### Story base
The per-repo integration branch of one team Story, cut from the project's base branch, into which finished task branches merge automatically. A person tests it and merges it into the project's main line; Office never writes the main line.
