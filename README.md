<div align="center">

# Pazmo Agent Office

### Publish the work. Let each Office pick it up.

**People define the problem, design the solution and make decisions. AI agents implement and verify the Tasks.**

![Stage](https://img.shields.io/badge/stage-local_alpha-orange)

**English** · [한국어](README_ko.md)

[Why](#why-we-are-building-this) · [How it works](#how-it-works) · [Current status](#current-status) · [Run locally](#run-locally) · [Roadmap](#roadmap)

</div>

**Organization:** Checkout Engineering · **Created by:** 김종건

Pazmo Agent Office is a team collaboration environment built on [pazmo-story-to-dev](https://github.com/syjkim0125/pazmo-story-to-dev) (the kit). A PL starts a Story on a shared Hub, on the Hub web or by saying "허브에 올려줘" (put it on the Hub) to claude on their own Mac; each repository's part of it runs as one session of the kit's `/story` skill on the Office of that repository's owner, and the PL answers every session on the Hub web or in that claude conversation.

> **Local alpha, under active development.** Running Hub Stories as one kit session per repository is new and has not yet been run end to end on real Macs, and neither has starting and answering them from claude on the PL's Mac. [docs/STATUS.md](docs/STATUS.md) says what each change verified and what it left open; the [current status](#current-status) table below is a snapshot from 2026-10-30.

## Why we are building this

AI coding tools help individual developers, but a team still needs a common way to divide work, manage dependencies and see where decisions are needed. While applying Agile, DDD and SDD, we encountered four recurring problems:

| Problem | What the team experiences |
|---|---|
| Individual AI workflows | Each developer runs agents separately, making coordination and progress sharing difficult. |
| Design competes with implementation time | Discussing requirements and refining the design leaves less time to build. |
| Inconsistent collaboration | Story writing, Task breakdown and AI usage differ between teammates. |
| Limited visibility | Parallel agent work is hard to follow, including where it is blocked or needs a decision. |

Our goal is to give people more time for requirements, domain design and acceptance criteria, while agents handle clearly defined implementation and verification work.

## How it works

The kit's `/story` skill decides how one piece of work in one repository is sized, planned, built, checked and reviewed (see the skill; Office does not restate or parse it). The Hub and the Offices connect those sessions to the team: which repositories a Story touches, whose Office runs each part, and the PL who answers them.

| Part | Responsibility |
|---|---|
| **People / PL** | Start the Story (on the Hub web, or from claude on their Mac), confirm the repository split (a Story started from the Mac skips this), answer the kit's questions, approve its plans and answer its final reviews (on the Hub web or in that claude conversation). |
| **Kit (pazmo-story-to-dev)** | The `/story` session of one repository's part: it asks, writes the plan, builds, runs its QA and security review, and writes the final review. The Hub picks up a new kit version by itself once it passes a compatibility check. |
| **Hub** | Store shared projects, Stories, the kit sessions' messages and progress. The Hub does not execute code. |
| **Agent Office** | Run on each teammate's Mac (in its own container) and run the kit sessions of the repositories its person owns; push and merge an accepted part outside the kit session. |
| **Kit session** | Runs in a container with only that repository's working copy, earlier repositories' accepted commits read-only, no GitHub token, and network access only to the Claude API, the npm registry and the repository's Git host. |

```mermaid
flowchart TB
    PL["PL: Story, answers and approvals on the Hub web or from claude on the Mac"]
    Hub["Hub: Stories, repository split, kit messages"]
    A["PL's Office: proposes the repository split"]
    B["Backend owner's Office: kit session for app-be"]
    C["Frontend owner's Office: kit session for app-fe"]
    PL --> Hub
    A -->|Split proposal| Hub
    B -->|Kit messages, then merge| Hub
    C -->|Kit messages, then merge| Hub
```

### A Story from start to merge

| Step | What happens | Owner |
|---|---|---|
| 1. Start | Write what you want on the project's **새 Story** (New Story) page, or talk the work through with claude on your Mac and say "허브에 올려줘" (put it on the Hub): claude writes what the conversation settled as the request and starts the Story at once. With **직접 수행** (run it myself) every part runs on the PL's own Office. | PL |
| 2. Repository split | The PL's Office proposes the repositories, one line of work for each and their order; the PL removes, adds or reorders them and starts. A Story started from the Mac starts as proposed, without this step. | PL's Office + PL |
| 3. One kit session per repository | When the part can start, it goes to one of the repository's owners whose Mac is on with the repository connected: the one holding the fewest unfinished parts of that repository (at most 3 each), in turn when they hold the same. That owner's Office runs the part's `/story` session, one kit turn at a time across its parts; the first request carries the whole Story and the earlier repositories' accepted results. | Owner's Office |
| 4. Questions and plan | The PL answers the kit on the Hub web or in the claude conversation on their Mac. Medium and large work waits for the PL's **계획 승인** (plan approval) before any commit; small work goes straight on. | PL |
| 5. Build and check | The kit builds, runs its QA and security review in the container and commits. | Kit session |
| 6. Final review | The PL answers the kit's final review, on the Hub web or in the conversation: accept, accept with fixes, or wrong direction. | PL |
| 7. Merge, next repository | On accept, the Office that ran the part pushes its branch, opens a PR into the repository's base branch and merges it with the person's Git login; the next repository's part starts. If the merge conflicts with a Story merged first, the same kit session merges the base branch, rechecks and writes its final review again for the PL; after two such fixes it stops with the files. | Owner's Office |

The PL's checkpoints are each part's plan (unless it is small) and its final review. Parts run one repository after another, so a later part sees the earlier parts' accepted code.

From the Mac, claude sends only what the PL said, and the Hub takes it only from the PL's currently connected Mac; the Story's plan page on the Hub shows which Mac it came from. The kit is never installed on the Mac. What claude does is in its guide, `skills/pazmo-hub-upload/SKILL.md`.

Stories written in the earlier `story-qa` shape can still be put on the Hub by running `team upload` by hand (its reference is the last section of `skills/pazmo-hub-upload/SKILL.md`; "허브에 올려줘" always starts a kit Story). They run the earlier way: Tasks with dependencies, a Story base branch per repository that each Office's finished Tasks merge into, Story verification and the PL's result approval. The branches and recovery below are that path.

### Branches and recovery

```text
main / master
└── feature/story-111/base         ← Task results collect here
    ├── feature/story-111/task-112
    ├── feature/story-111/task-113
    └── feature/story-111/task-116 ← Feedback on the same Story

Story base → main/master: a person tests and merges
```

In this design, Office writes only within `feature/story-<N>/*`. It does not write to main/master or unrelated branches, or force-push. Merges for the same Story and repository run one at a time.

| Situation | Intended behavior |
|---|---|
| A laptop closes or an Office disconnects | Keep the claimed Task on hold; the PL releases it or cancels it after checking. |
| The retry limit is exceeded | Notify the assignee and PL; the assignee records the cause before rerunning. |
| A teammate wants to limit usage | Pause new pickups or set a daily Task limit; an in-progress Task finishes. |

The Hub backend already implements claim limits, hold detection and merge locks. Office-side recovery, usage controls and Git automation are follow-up work.

## Current status

As of **2026-10-30**, on `main`:

| Area | Implemented and verified | Remaining work |
|---|---|---|
| Local execution | PM, Lead, Developer and Reviewer workflows using installed codex or claude CLIs; real tasks reached human G4 and delivery on one Mac. | Other people's PCs and longer-term operation. |
| Minimal Office (default) | Tasks, task detail, Decisions and Agents; separate work/review runner settings; a real task completed on 2026-10-27. Made the default on 2026-10-30, when the Claw-based Office and its source were removed (D33). | Team Hub UI; a real task through the new default in app-be. |
| Existing team Hub | Hub server with invites, repositories and owners. Sending, accepting and cancelling requests was checked with two Offices on one Mac; those Office screens went with the Claw-based Office (D33). | Replacing manual handoffs with automatic Story Task pickup; cross-PC validation. |
| Hub Story board, phase 1 | Project/Story/Task storage, graph validation, exclusive claims, holds, merge locks and result reporting. | End-to-end use from Office; live validation with two Offices and two test repositories. |
| One Office, several repositories | Target design agreed. | Repository engines, Task execution mode, PL flow and Project → Story → Task Kanban screens. |
| Story branch integration | Branch rules and review/verification requirements agreed. | Automated branch creation, push, PRs, revalidation and merge into Story base. |
| Distribution | Source-based local startup on Apple Silicon macOS. | Publishing and installation-testing `@pazmo/agent-office` on npm. |

Since 2026-10-30 (D33) the default launcher opens the minimal Office, and the earlier Claw-based Office, its source and the chat bridge are removed. The new Hub Story-board backend has automated test coverage, but writes through its new API on the deployed Hub remain unverified. The backend alone does not yet provide the complete team workflow.

See [status and next steps](docs/STATUS.md), [the team Story design](docs/understanding/team-story-board-decision.md), [Hub verification](docs/verification/2026-10-22-team-story-board-hub.md) [minimal Office verification](docs/verification/2026-10-21-lean-office-phase1.md) and [default switch verification](docs/verification/2026-10-30-lean-office-default.md).

## Join a team Hub

If your team already runs a Hub, install its Office on your Mac by pasting one prompt into Claude Code: [Claude Code로 팀 Office 설치하기](docs/INSTALL-WITH-CLAUDE.md) (in Korean). It also covers what the Hub admin sets up first.

## Run locally

Live execution currently supports **Apple Silicon macOS**. Prepare Node **24.19+ within 24.x**, Git, Python 3, Colima, Docker and at least one installed, logged-in codex or Claude Code CLI. Follow the [setup and login guide](docs/LOCAL-PREVIEW.md) first.

From this repository, select an existing Git project outside the Office installation folder:

```bash
./office --project /absolute/path/to/project
```

`--lean` from older commands is still accepted and starts the same Office; `--claw` was removed. Use `./office --team` for the team Office. See the [Office guide](docs/LOCAL-PREVIEW.md#새-office) and [team Hub guide](docs/LOCAL-PREVIEW.md#팀-허브).

### Updating from a Claw version

1. Before pulling: finish or cancel the Claw Office's running tasks and any team hub requests you accepted, then stop that Office (`node bin/pazmo-office.mjs stop --project /absolute/path/to/project`). The same command still stops it after pulling.
2. After pulling: run `./office` once (`./office --team` for the team Office). The first run installs the root dependency (`ws`), so it needs the npm registry, and the runners are qualified once more before the first role runs. An Office that is already running gets the dependency through this run too.
3. If several Offices run from one checkout (per project, or the team Office), update while no task is running: the install briefly removes `node_modules`, so another Office's claude jobs can fail meanwhile.
4. The leftover `vendor/` folder (the old install and build) can be deleted. The old task data (`claw/`) is kept as it is; the new Office does not read it.

Agent Office is not yet published on npm. The pazmo-story-to-dev plugin linked here is a separate project.

## What this enables

We are building and validating this collaboration model. These are intended benefits; team productivity and time savings have not yet been measured.

- **Team productivity:** connect individual AI use through shared Stories, Tasks and dependencies.
- **More time for design:** delegate repeatable implementation work so people can focus on requirements, domain modeling and acceptance criteria.
- **Visible progress:** bring Task status, agent activity, results and decisions into one workflow.
- **Consistent development:** share the same Story shape and workflow across teammates.

Early exploration included character-based agent visualization and manual Task delivery. The current direction prioritizes Kanban, shared Stories and automatic Task execution.

## Roadmap

The next stages build on the kit: QA that starts the app on the teammate's Mac (a kit session's QA now runs in its Office's container, and what it cannot start stays under the review's unchecked items) and running the single-person Office on the kit.

Checkout work also includes night/weekend incidents and issues that must be handed to other domains. A future extension would connect **NOC, existing Teams incident alerts and MCP** to collect and analyze incident information and create response Tasks in Agent Office. This integration is not implemented yet.

The goal is an environment where opening Office lets an agent pick up shared work, while people focus on design, decisions and final verification.

## Links

- [pazmo-story-to-dev (`/story`) — GitHub](https://github.com/syjkim0125/pazmo-story-to-dev)
- [Agent Office — GitHub](https://github.com/syjkim0125/pazmo-agent-office)
- [Shared concepts](CONCEPTS.md) · [Story contract](docs/understanding/pazmo-agent-office-contract.md) · [Current status](docs/STATUS.md)

## Contributing and license

Keep changes small, connect them to Story acceptance criteria and record verification evidence. Distinguish automated checks from live workflow checks, and keep the documentation clear about what is implemented.

Original Pazmo code and documentation use [PolyForm Shield 1.0.0](LICENSE): any purpose is allowed, including use inside a company, except providing a product that competes with Pazmo, even for free. Versions published up to 2026-10-30 (commit `610169e`) were MIT. Third-party files in the repository (the Codex model entry in `assets/codex`) are **Apache-2.0**, with their license and notice retained. Claw-Empire code (Apache-2.0), where the project started, is only in versions before its removal on 2026-10-30; its provenance and notices stay on record. Pazmo is source-available, not OSI open source. See [license boundaries](LICENSING.md) and [third-party notices](THIRD_PARTY_NOTICES.md).
