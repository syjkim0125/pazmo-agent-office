# QA environment

Production is never used for QA. Here "production" is the company's deployed team Hub (OpenShift) and the real Offices
people work in, including the check Hub on this Mac (port 18444) and its Offices: QA uses copies of their data, never the
running ones.

- Environment: local (this Mac, Apple Silicon, Node 24.19 or later 24.x first on PATH; the default `node` may be 22)
- Start:
  - Tests: `npm ci` in a fresh worktree, then `npm test` and `npm run typecheck`. Run one full `npm test` at a time on
    this Mac; ready = the process exits, with `ℹ pass`/`ℹ fail` counts in its output.
  - Hub: `node bin/pazmo-office.mjs hub --host 127.0.0.1 --port <port> --data-dir <empty or copied folder>`; ready =
    `curl -sk https://127.0.0.1:<port>/` answers (401 before sign-in). This Hub uses its own CA, says "이 허브는 사내
    인증서를 써서 설치 한 줄을 쓸 수 없습니다" on `/mac`, and never holds anyone at `/mac`.
  - Hub in router mode (serves the one-line install; the Mac setup check of hub-setup-first only applies here):
    `PAZMO_HUB_PUBLIC_URL=https://hub.example.test PAZMO_HUB_LISTEN=127.0.0.1:<free port> PAZMO_HUB_DATA_DIR=<copy folder>
    node bin/pazmo-hub.mjs` (Node 24). It listens on plain HTTP. A fresh empty data folder also works: its first start
    prints an admin invite link. Ready = `curl -s -H 'Host: hub.example.test' http://127.0.0.1:<port>/` answers.
  - Browser access to a router-mode Hub: the copy refuses a POST whose Origin is not its public URL and expects its own
    Host, so a browser never opens the copy's port directly. The QA script starts a small local forwarding proxy in
    front of it (a few lines of Node's `http` module): it listens on another free `127.0.0.1` port, forwards every
    request to the copy, sets `Host: hub.example.test` and, when the browser sent an `Origin` header, replaces it with
    `https://hub.example.test`; responses pass through unchanged (the copy's redirects are relative paths such as
    `/mac`). Ready = `curl -s http://127.0.0.1:<proxy port>/` answers the same as the copy. The proxy stops with the
    script.
- Stop: Office `node bin/pazmo-office.mjs stop --project <git project>` (or `stop --team --data-dir <folder>`); Hub: end
  its process (`pkill -f "pazmo-office.mjs hub --host 127.0.0.1 --port <port>"`; a router-mode Hub: end the `node
  bin/pazmo-hub.mjs` process it started, and the forwarding proxy process if one was started).
- Base URL:
  - `https://127.0.0.1:<port>` (the Hub's own CA: `<data-dir>/team-hub/tls/ca.pem`; browsers and curl need
    `-k`/ignore-HTTPS-errors for a copy).
  - Router mode, scripts: `http://127.0.0.1:<port>`. Send `Host: hub.example.test` on every request and `Origin:
    https://hub.example.test` on every POST. Cookies are marked Secure: keep them in a cookie jar sent over the HTTP
    connection (curl does).
  - Router mode, browser (Playwright, Chromium): `http://127.0.0.1:<proxy port>`, the forwarding proxy above. Chromium
    treats 127.0.0.1 as a secure context, so the copy's Secure cookies are kept.
- Login: the first admin and invites as `docs/LOCAL-PREVIEW.md` describes (mail and password). Never a real person's
  account on the company Hub.
  - An invite or password-reset link is `GET /invite/<token>` then `POST /invite/<token>` with the Hub's own Origin and
    the fields `email` (when the page asks), `password`, `password2` (the password confirmation, labelled "비밀번호
    확인"), `label`; the answer sets the session cookie.
  - Links on a copy: the admin's browser session mints them (team page: invite with name, email and repo checkboxes;
    per member a password-reset link), or, for a copy only, `node bin/pazmo-hub.mjs recover-admin` with
    `PAZMO_HUB_DATA_DIR` and `PAZMO_HUB_PUBLIC_URL` set prints an admin reset link. A reset link made with
    `HubStore.createPasswordReset` and accepted (`acceptInvite`) also works on a copy.
  - An existing member signs in with `POST /login` (`email`, `password`); logout is `POST /logout`. "내 로그인" is `GET
    /account`; its POSTs are `/account/logout-others` and `/account/devices/<id>/logout`.
  - A member who has a session but no password yet (a member of a copy made before mail sign-in) is sent to
    `/account/setup` first and sees "메일과 비밀번호를 정해주세요"; set them there on the copy.
- Test data: a copy of the check Hub's data made with `VACUUM INTO` into a scratch folder, served on another port; the
  copy may pair a Mac and link repos. Stories #1 (be + fe) and #7 (be) are there.
  - Each QA script run needs a fresh copy: make a new `VACUUM INTO` copy (new scratch folder) and start a new
    router-mode Hub on it for every run; never rerun a script against a copy an earlier run used.
  - Mac setup check (hub-setup-first): run the copy in router mode. On it, the admin invites a test member and QA signs
    in as that member. The "Mac connected · Office running · runner ready" states are made by pairing a test Mac with
    the copy Hub and then sending status reports (heartbeat) with that Mac's token. This is test data on the copy only;
    no real user sees it.
  - Mac API: every `/api/mac/*` request (`start`, `token`, `heartbeat`, `link`, `repos`) carries the header
    `X-Pazmo-Hub-Protocol: 4`, in addition to `Host` (and `Origin` on a POST); without it the Hub answers 426
    `PROTOCOL_MISMATCH`.
  - Pairing a test Mac (copy only): `POST /api/mac/start` JSON `{"name":"<mac name>"}` → `deviceCode`, `userCode`,
    `approveUrl`; the member opens `GET /mac/approve?code=<userCode>` and sends `POST /mac/approve` with the field `code`
    (and the csrf from the page); then `POST /api/mac/token` JSON `{"deviceCode":"…"}` → `{"state":"approved",
    "macToken":"…","macId":"…"}`. Pairing a new Mac for a member retires that member's earlier Mac; to use an existing
    member's Mac, pair a new test Mac for that member this way.
  - Pairing rate limit: the copy allows about 10 Mac pairings per 10 minutes; after that `POST /api/mac/start` answers
    429 `RATE_LIMITED`. A script that pairs more Macs than that spreads them over time or uses a fresh copy.
  - Status report: `POST /api/mac/heartbeat` with `Authorization: Bearer <macToken>` and JSON
    `{"state":"idle"|"working"|"limited"|"locked","detail":<string|null>,"until":null}`. "Office 켜짐" = a heartbeat
    within the last 180 seconds; after 180 s without one the Mac counts as off. "실행기 준비됨" passes for `idle` or
    `working`. Details that mean not ready: `"claude: not_ready"` and `"claude: login"` (claude login), `"claude:
    limit"`; company plugin `"claude: plugin-unlisted team-plugin@org-market"` (not on the allowed list: the row shows
    the allow command) and `"claude: plugin-refused team-plugin@org-market"` (cannot be allowed).
  - Repo link from a Mac: `POST /api/mac/link` with the Bearer token and JSON `{"repoId":"<repo id>"}` (the member must
    own the repo); `GET /api/mac/repos` lists the repos the member owns, with ids.
  - Repos: register `app-be` on `/repos` (`POST /repos` with `name` and `remote`; the remote must be a full URL such as
    `https://example.test/team/app-be.git`) or use a repo the copy already has; the registering member becomes its
    owner; owners are added with `POST /repos/<repoId>/owners` (field `member`).
  - Plans: ids come from the board page or `POST /projects/<projectId>/plans`. For a redirect check any `/plans/<id>` of
    the copy, or a made-up id, works: the setup check answers before the route is looked up.
  - Office in a container (office-in-container): the Hub is a router-mode copy started so that a Mac can pair with it,
    and the version the Hub announces is changed with a test setting. "A Mac without Office" and "a Mac installed the
    current way" are made in a separate user home and a separate Colima profile, so this Mac's real Office and its
    login auto-start are never touched. The claude login uses a test team account's token; an expired token is made by
    revoking a test token. The install and the move on a real teammate Mac are checked by a person at the final review.
- External services:
  - GitHub test repos `syjkim0125/pazmo-story-test-be` and `syjkim0125/pazmo-story-test-fe` through the person's `gh`
    login. Writing to them (merging into `main`, making or merging into `dev`) needs the person's allowance each time.
  - Colima VM and the codex/claude CLIs for live Offices.
- Needs a person: `oc login --web` and the company Hub deploy, GitHub and Claude/codex logins and their 2FA, any write
  to the test repos' `main` or `dev`, and approving Office Decisions (G1, G3, G4, questions).
  - A real Mac running the install line against the company Hub (hub-setup-first E7: run the allow command and pass
    within minutes; E11: the real clone after the install line): the person checks it after the merge and redeploy, at
    the final review.
- Organization-managed Claude plugins: a non-builtin plugin the organization turns on stops every claude run of Office
  (`CLAUDE_PLUGIN_UNEXPECTED`) until the person allows it on that Mac. The stop reason gives the allow command with
  the node and `bin/pazmo-office.mjs` of the Office that printed it (and `--data-dir <folder>` when that Office runs on
  another data folder), so it runs as printed. `runner plugins --review` finds the plugins this Mac's claude loads and,
  on a terminal, asks which to allow (the Hub's install line runs it before `mac connect`); `runner plugins` lists,
  `runner disallow-plugin` removes. A skill-only plugin passes; one whose folder or marketplace entry adds hooks, MCP
  servers, agents or commands never does.

- QA scripts: `qa/<slug>.sh`, run from the repository root with `BASE_URL=<base URL> bash qa/<slug>.sh` (a script that
  only runs commands ignores `BASE_URL`); Node 24 first on PATH.
- Browser test runner: none in the repository (a scripted browser check uses Playwright from `npx` with a scratch script,
  as `docs/verification/2026-11-20-dev-pr.md` did; against a router-mode Hub it opens the forwarding proxy's URL).

## Integration (dev)

- Auto-merge: off   <!-- the human sets "on"; an agent never turns it on -->
- Integration branch: none (this repository has no dev environment)
- Production branch: main
- Dev base URL: none
- Dev runs the merged commit when: not applicable
- Dev QA in CI: none
- Dev login and test data: not applicable
