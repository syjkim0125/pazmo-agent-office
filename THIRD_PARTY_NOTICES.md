# Third-party notices and provenance

This file records source attribution. It does not replace any upstream LICENSE or NOTICE file.

## Claw-Empire

- Source: https://github.com/GreenSheep01201/claw-empire
- Release: `v2.0.4`, commit `5c928b24ffa55b403fe7c5521d4ac3ac49516137`.
- Location: `vendor/claw-empire/` until 2026-10-30, when it was removed from the tree (D33, `docs/understanding/lean-office-default-decision.md`). Earlier versions include it; the current tree and package do not. Original tree verified in local-only import commit `8e25d7c5ea42d03e202d1599338f3a76d61d05fe`. Published source removes built-in Google OAuth defaults; see `upstream/CHANGES.md` and the original/published trees in the lock file.
- License: Apache-2.0. Retain the original license, applicable NOTICE, original notices and modification attribution.
- README image: until D33 the READMEs showed upstream `Sample_Img/Office.png` at this commit as a labeled reference; it is no longer shown.

## AI Workflow Kit

- Source: https://github.com/syjkim0125/ai-workflow-kit
- Commit: `ea0f2a2e10872ef85b379afc1ee25835f446a763`.
- Copyright: `Copyright (c) 2026 JongKun Kim`.
- License: MIT. Nothing from it is in the current tree or package; the versions that carried its files keep the full text in `licenses/ai-workflow-kit-MIT.txt` (and `upstream/ai-workflow-kit-LICENSE`).
- Exact copies: `templates/ai-workflow/STORY.md` and `TASK.md`, which `init` copied into each project, until 2026-11-24, when Office began writing and reading Stories in the story-qa shape of pazmo-story-to-dev ([Story](docs/stories/story-format-story-qa.md)) and they were removed from the tree with their source manifest; versions up to commit `a7651ea` keep them with `upstream/ai-workflow-kit.lock.json`.
- Workflow tooling: `.ai-workflow/bin/` and `.ai-workflow/graph/` from official npm 5.0.3 were vendored for Office's role runs until 2026-11-20, when Office began running its roles on its own records and they were removed from the tree; versions up to commit `f3d975d` keep them with `upstream/kit.lock.json`.
- The rest of the installation (the `.agents/skills/workflow/` skill with its bundled Pstack guidance, `.ai-workflow/config.json` and the routing in `AGENTS.md`) was this repository's development process and was removed on 2026-11-20; versions up to commit `b6407d7` keep it with its notices.
- The existing upstream repository/package is not modified and is not a required runtime dependency.

## Programs in the Office image

The team Office image (`deploy/office/Dockerfile`, `ghcr.io/syjkim0125/pazmo-office:<commit>`) carries these programs, unmodified, at these versions. Their license texts are in `licenses/office-image/` and, inside the image, in `/usr/local/share/licenses/pazmo-office/`. The Debian packages of the base image keep their own notices in `/usr/share/doc/*/copyright`.

| Program | Version | License | Source of that version | In the image |
|---|---|---|---|---|
| Node.js (base image `node:24.19.0-bookworm-slim`), with its bundled npm and corepack | 24.19.0 | MIT; its LICENSE also carries the licenses of the bundled dependencies, npm and corepack among them | https://github.com/nodejs/node/tree/v24.19.0 | `/usr/local/bin/node`; `nodejs-24.19.0-LICENSE` |
| Yarn (installed by the base image) | 1.22.22 | BSD-2-Clause | https://github.com/yarnpkg/yarn/tree/v1.22.22 | `/opt/yarn-v1.22.22`; `yarn-1.22.22-LICENSE` |
| Docker CLI (from `docker:29.5.2-cli`) | 29.5.2 | Apache-2.0 | https://github.com/docker/cli/tree/v29.5.2 | `/usr/local/bin/docker`; `docker-cli-29.5.2-LICENSE`, `docker-cli-29.5.2-NOTICE` |
| GitHub CLI (gh) | 2.105.0 | MIT | https://github.com/cli/cli/tree/v2.105.0 | `/usr/local/bin/gh`; `gh-2.105.0-LICENSE` |
| Codex `codex-exec-server` | 0.154.0 | Apache-2.0 | https://github.com/openai/codex/tree/rust-v0.154.0 | `/usr/local/lib/pazmo-office/codex-exec-server`; `codex-0.154.0-LICENSE`, `codex-0.154.0-NOTICE` |
| Claude Code (`@anthropic-ai/claude-code`) | 2.1.280 | Proprietary: © Anthropic PBC, use subject to Anthropic's legal agreements (the package's own `LICENSE.md`) | https://www.npmjs.com/package/@anthropic-ai/claude-code/v/2.1.280 | global npm package; `claude-code-2.1.280-LICENSE.md` |
| gitleaks | 8.30.1 | MIT | https://github.com/gitleaks/gitleaks/tree/v8.30.1 | `/usr/local/lib/pazmo-office/scan-engines/linux-arm64/gitleaks`; `gitleaks-8.30.1-LICENSE` |
| opengrep | 1.31.0 | LGPL-2.1 | https://github.com/opengrep/opengrep/tree/v1.31.0 | `/usr/local/lib/pazmo-office/scan-engines/linux-arm64/opengrep`; `opengrep-1.31.0-LICENSE`, `opengrep-1.31.0-SOURCE.txt` |

gitleaks and opengrep are the engines of the pazmo-story-to-dev kit's scanner (`@pazmo/cli`), placed in the image so a kit session scans without downloading them; they run as separate programs and are not linked into Pazmo code. When a version in the Dockerfile changes, update this table and the license files with it.

## Optional skills and components

The controller's pinned `assets/codex/gpt-5.5.json` contains the unchanged
GPT-5.5 model entry extracted from OpenAI Codex `rust-v0.155.1`,
`codex-rs/models-manager/models.json`. Source:
https://github.com/openai/codex/tree/rust-v0.155.1. License: Apache-2.0;
the original license and notice are retained at `assets/codex/LICENSE` and
`assets/codex/NOTICE`. Only the selected
entry and JSON formatting were changed. The Codex CLI is not redistributed; the
Office image carries Codex's separate `codex-exec-server` binary (see "Programs in the
Office image" above).
The catalog describes client tool behavior; it does not guarantee account
entitlement, model availability, or the model actually served.

Compound Engineering, Superpowers, PM Skills, Impeccable, Vercel/HashiCorp skills and Trail of Bits are selected design inputs, not included installed dependencies in this pack. Before redistributing any of their code or skill text, record exact ref, files, license and notices. Do not imply endorsement.

`tools/playwright-mcp` and `tools/ppt_team_agent` were separate pinned Git submodules of Claw-Empire; their gitlinks were removed with it in D33. They never copied their contents into this repository.

Open Office and Pixel Agents are public UX/README references only. Their code, artwork and logos have not been included in this handoff pack.
