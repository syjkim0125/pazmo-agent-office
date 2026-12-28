# QA environment

Production is never used for QA. Here "production" is the company's deployed team Hub (OpenShift) and the real Offices
people work in, including the check Hub on this Mac (port 18444) and its Offices: QA uses copies of their data, never the
running ones. The QA Hub of office-in-container (below) is a separate QA-only deployment, not the company Hub.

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
  - QA Hub (office-in-container): a QA-only Hub, separate from the company Hub, deployed in the same OpenShift project
    from the branch under test, behind the real router and certificate, so the install line and Mac pairing work as
    they do for real. It is deployed (OpenShift app `pazmo-hub-qa`, its own data volume). This repository is public, so
    its address is not written here: `<QA 허브>` is the host in `~/.pazmo-probe/qa-hub-url` on this Mac, and its first
    admin invite link is in `~/.pazmo-probe/qa-hub-admin-invite` (mode 600, used once). The claude test token is the
    one-line file `~/.pazmo-probe/claude-token` (mode 600; never print it). The Office commit it
    announces is the Hub container's environment variable `PAZMO_OFFICE_COMMIT` (a 40-character commit): change it and
    restart the Hub. Ready = `curl -s https://<QA 허브>/` answers. The person does only `oc login --web`; the agent
    does every other `oc` step (the deploy, changing `PAZMO_OFFICE_COMMIT` and restarting, reading the first admin
    invite link, checking the Hub's data).
  - Test Office images (office-in-container): each test home has its own test Colima VM (profile = the
    `PAZMO_QA_NAME` value, under `$HOME/.colima` of that home) with a temporary registry inside it at `localhost:5000`.
    Run once per test home, before its install line: `node scripts/qa-office-images.mjs --home <test home> [--name
    pazmo-qa] --ca ~/.pazmo-probe/corp-ca.pem` (usage on the file's first lines). It pushes the images of commit A
    (HEAD) and commit B (HEAD^) as `localhost:5000/pazmo-office:<40-character commit>`; the company certificate PEM
    `~/.pazmo-probe/corp-ca.pem` is passed only as a build secret. The install line and the Office pull from it with
    `PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office`.
- Stop: Office `node bin/pazmo-office.mjs stop --project <git project>` (or `stop --team --data-dir <folder>`); Hub: end
  its process (`pkill -f "pazmo-office.mjs hub --host 127.0.0.1 --port <port>"`; a router-mode Hub: end the `node
  bin/pazmo-hub.mjs` process it started, and the forwarding proxy process if one was started). A test container Office:
  remove the `pazmo-qa` container and the `pazmo-qa-data` volume in that test home's Colima VM, or delete that test
  home's VM; never this Mac's real Office VM. When QA ends, delete every test home with its VM.
- Base URL:
  - `https://127.0.0.1:<port>` (the Hub's own CA: `<data-dir>/team-hub/tls/ca.pem`; browsers and curl need
    `-k`/ignore-HTTPS-errors for a copy).
  - Router mode, scripts: `http://127.0.0.1:<port>`. Send `Host: hub.example.test` on every request and `Origin:
    https://hub.example.test` on every POST. Cookies are marked Secure: keep them in a cookie jar sent over the HTTP
    connection (curl does).
  - Router mode, browser (Playwright, Chromium): `http://127.0.0.1:<proxy port>`, the forwarding proxy above. Chromium
    treats 127.0.0.1 as a secure context, so the copy's Secure cookies are kept.
  - QA Hub (office-in-container): `https://<QA 허브>`, scripts and browser alike, with no Host override and no proxy.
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
  - QA Hub (office-in-container): its admin invites the test members (a PL who owns the GitHub test repo
    `syjkim0125/pazmo-story-test-be`, and other test members for scenarios that pair a Mac by the API).
    The test members' passwords live only in a run's `QA_SECRETS` folder (outside the repository). When they are gone:
    `oc exec deploy/pazmo-hub-qa -- node bin/pazmo-hub.mjs recover-admin` prints an admin reset link (keep it in a mode
    600 file, never print it); the admin sets a new password there and mints the PL's reset link with `POST
    /members/<member id>/password-reset` (csrf from `/members`).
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
  - Office in a container (office-in-container), answered by the person on 2026-12-01:
    - Hub: the QA Hub above. It is shared and kept between runs, so scenarios that change its data run one at a time.
      The announced version is changed with `PAZMO_OFFICE_COMMIT` on the Hub container and a Hub restart (done by the
      agent with `oc`). The Office reads the Hub's version on every heartbeat (60 s); its retry wait is shortened with
      `PAZMO_QA_UPDATE_RETRY_SECONDS=60`.
    - Images: the two test images (commits A = HEAD and B = HEAD^, tags `<repository>:<40-character commit>`) in the
      test home's VM registry, made by `scripts/qa-office-images.mjs` once per test home, pulled with
      `PAZMO_QA_IMAGE_REPOSITORY=localhost:5000/pazmo-office`.
    - Kept apart from this Mac's real Office: a separate short home (for example `HOME=/tmp/pq`), `PAZMO_QA_NAME=pazmo-qa`
      (the Colima profile, container, volume and auto-start names begin with `pazmo-qa`; every test home has its own VM
      under its `$HOME/.colima`, so VM and registry are per home), and `PAZMO_QA_LAUNCHCTL=<repository>/scripts/
      qa-fake-launchctl` (it never reaches launchd; it appends its arguments to `$HOME/launchctl.log` and answers
      `print` only between a `bootstrap` and a `bootout` of that label). The real auto-start after a reboot (E6) is
      checked by a person at the final review.
    - Names: Office container `pazmo-office` (in QA, the `PAZMO_QA_NAME` value), data volume `<name>-data` (the claude
      token is `/home/node/.pazmo-office/claude-oauth-token` in it), Office log `docker logs <container>` (on the test
      VM's docker), login auto-start log `~/.pazmo/office-start.log`.
    - Changing a running Office's QA settings (`PAZMO_QA_NO_COMPANY_CA=1`, `PAZMO_QA_FAILING_CLAUDE=1` on or off): remove
      the container (`docker rm -f <name>`) and run the install line again with that value exported, or without it.
    - claude login: `PAZMO_QA_CLAUDE_TOKEN_FILE=~/.pazmo-probe/claude-token` (the real home of this Mac's user; one line,
      the person's subscription token) skips the browser step. An expired or revoked token is stood in for by a made-up
      token (in the volume's token file; it shows the same login-needed state). Keep real claude calls to a few.
    - GitHub login: the github.com test repo `syjkim0125/pazmo-story-test-be` is owned by the test member;
      `PAZMO_QA_GH_TOKEN_FILE=~/.pazmo-probe/gh-token` (this Mac's github.com `gh` token, file mode 600, made by the
      person; QA never writes or prints it) skips the browser code.
    - QA Hub test data: `node scripts/qa-hub-data.mjs task --kind plain|sandbox …` (a test Task; a Task that tries the
      sandbox) and `node scripts/qa-hub-data.mjs awaiting-approval …` (waiting for result approval). Usage is on the
      file's first lines; the last line is `RESULT: OK` or `RESULT: FAILED — <reason>`.
    - "A Mac installed the current way" (E4): not made in QA (the person's decision, 2026-12-02: the earlier Office's
      claude in a test home could not find this Mac's keychain claude login and stopped with `LOGIN_REQUIRED`). A
      person runs the new install line on a real Mac installed the current way at the final review, both while its
      earlier Office works and after it finishes. `scripts/qa-earlier-office.mjs` is not used. Never use the earlier
      code's `mac connect` on this Mac: it runs the person's real earlier Office and `com.pazmo.office`.
    - Company certificate: this Mac's network as it is (it TLS-inspects api.anthropic.com and ghcr.io); the PEM is
      `~/.pazmo-probe/corp-ca.pem`. No company certificate (E5) is made with `PAZMO_QA_NO_COMPANY_CA=1`.
    - Stops (E7): `PAZMO_QA_FAILING_CLAUDE=1` makes a test fake claude fail the planning step and the Task on purpose
      (no API call; the runner-ready check still makes one real haiku call).
    - Runner-ready text when the image is missing: `Office 이미지가 없습니다.` and the fix command (the install line).
    - Sandbox: a Task of the test repo on the QA Hub that tries network access and a write outside the repo; both must
      be blocked. The sandbox image has no curl and its `/tmp` is a writable tmpfs by design, so the network try uses a
      program the sandbox has (for example `node -e "fetch('https://example.com')"` or bash's `/dev/tcp`) and must fail
      for lack of network, and the write goes to a read-only path outside the repo and outside `/tmp` (for example
      `/etc/qa-sandbox-write` or `/qa-sandbox-write`) and must fail as read-only; the file must not appear in the Office
      container, the test VM or the Mac (person's decision H10, 2026-12-02).
    - Subscription usage: the Office checks claude init on every run and blocks the run when `apiKeySource` is not
      `none`, so a planning step or Task whose claude run finishes shows no API key was used. The usage screen is
      checked by a person at the final review, for the times QA ran.
    - PL upload and approval: this Mac's claude, run in the test home with the test token in `CLAUDE_CODE_OAUTH_TOKEN`
      (read from the token file), called without a conversation as `claude -p "<prompt>" --permission-mode acceptEdits
      --add-dir ~/.pazmo/approvals --allowedTools 'Bash(~/.pazmo/bin/pazmo-office:*)'` (the prompt comes first,
      because `--allowedTools` takes every word after it; the allowed tool lets it run `~/.pazmo/bin/pazmo-office`;
      `--add-dir` lets it write the approval record; the PL's answer to its question is sent with
      `claude -p --continue` and the same flags), with the name of the QA Hub project that holds the test repo written before the
      question in the prompt (person's decision, 2026-12-02). The Story to upload is an approved test Story in a
      working folder of the test repo; the waiting-for-result-approval state is test data on the QA Hub. The Hub's
      result is checked by reading the words shown at that time on the QA Hub's Story board and that Story's screen.
      For this, QA may delete the leftover branches `feature/story-7/base` and `feature/story-10/base` of
      `syjkim0125/pazmo-story-test-be`, and the result approval may merge into that repo's `main` (a personal test
      repo; the person's allowance, 2026-12-02).
    - Without the QA Hub (office-commits-per-github-account): the real install line also runs against a router-mode Hub of
      this checkout. The test VM is started first with `--dns-host hub.example.test=192.168.5.2` (this Mac's 127.0.0.1 as
      the VM sees it; never a `.com` test name, or the VM answers no other `.com` name), a NAT rule in the VM sends port
      443 there to a local TLS server in front of the Hub, and a `security` on the install line's PATH adds that server's
      throwaway certificate to the ones it reads. The same server can stand in for a company GitHub
      (`github.example.test`: the API answers gh asks for, and `git http-backend`), so pushes stay on this Mac. All of it
      is in `qa/office-commits-per-github-account.run.sh`. Building the two images takes about 10 GB of disk for a while.
- External services:
  - GitHub test repos `syjkim0125/pazmo-story-test-be` and `syjkim0125/pazmo-story-test-fe` through the person's `gh`
    login. Writing to them (merging into `main`, making or merging into `dev`) needs the person's allowance each time;
    the office-in-container PL approval scenario has it for `syjkim0125/pazmo-story-test-be` (above).
  - Colima VM and the codex/claude CLIs for live Offices.
  - office-in-container: the QA Hub on OpenShift, the test VM's temporary registry, the claude test token file and the
    `gh` token file above; api.anthropic.com and ghcr.io through this Mac's TLS-inspecting network.
- Needs a person: `oc login --web` and the company Hub deploy, GitHub and Claude/codex logins and their 2FA, any write
  to the test repos' `main` or `dev` (except the allowance above), and approving Office Decisions (G1, G3, G4,
  questions).
  - A real Mac running the install line against the company Hub (hub-setup-first E7: run the allow command and pass
    within minutes; E11: the real clone after the install line): the person checks it after the merge and redeploy, at
    the final review.
  - office-in-container: only `oc login --web` for the QA Hub (the agent does the deploy and the other `oc` steps); the
    reboot and automatic restart (E6), moving a real Mac installed the current way with the new install line (E4), and
    the claude usage screen for the times QA ran, at the final review.
- Organization-managed Claude plugins: a non-builtin plugin the organization turns on stops every claude run of Office
  (`CLAUDE_PLUGIN_UNEXPECTED`) until the person allows it on that Mac. The stop reason gives the allow command with
  the node and `bin/pazmo-office.mjs` of the Office that printed it (and `--data-dir <folder>` when that Office runs on
  another data folder), so it runs as printed. `runner plugins` lists the allowed ones and `runner disallow-plugin`
  removes one. The Office in the container uses the image's claude with no personal `~/.claude`, so the install line
  has no plugin step (office-in-container); the check on every claude run stays. A skill-only plugin passes; one whose folder or marketplace entry adds hooks, MCP
  servers, agents or commands never does.

- QA scripts: `qa/<slug>.sh`, run from the repository root with `BASE_URL=<base URL> bash qa/<slug>.sh` (a script that
  only runs commands ignores `BASE_URL`); Node 24 first on PATH.
- Browser test runner: none in the repository (a scripted browser check uses Playwright from `npx` with a scratch script,
  as `docs/verification/2026-11-20-dev-pr.md` did; against a router-mode Hub it opens the forwarding proxy's URL).
- Browser: the Claude desktop app's built-in browser pane works against a router-mode Hub through a forwarding proxy
  that also sends one test member's session (`bash qa/container-office-followups.run.sh --serve` prints its address), so
  no password is typed; its viewport can be set to 320 px. Text alone does not grow with the root font size here (the
  pages use px), so 200 % text is checked with page zoom (`document.documentElement.style.zoom = "2"`).

## Integration (dev)

- Auto-merge: off   <!-- the human sets "on"; an agent never turns it on -->
- Integration branch: none (this repository has no dev environment)
- Production branch: main
- Dev base URL: none
- Dev runs the merged commit when: not applicable
- Dev QA in CI: none
- Dev login and test data: not applicable
