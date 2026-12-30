import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  dataRoot,
  liveDataRoot,
  init,
  locate,
  remove,
  OfficeError,
  fail,
  readManifest,
} from "./project.ts";
import type { LiveConfig } from "../runtime/live.ts";
import { up } from "./launcher.ts";
import { FINISH_GUIDE, TEAM_ACTIONS, UPLOAD_GUIDE, teamCommand } from "./team.ts";
import { MAC_ACTIONS, macCommand, macSetupStatus, macWaitingLines } from "./mac.ts";
import { setupRuntime, installedRuntime } from "./runtime-setup.ts";
import { runHub, linkOffice, linkOfficeWithConnection, unlinkOffice } from "./hub.ts";
import { parseListen, parsePublicUrl, recoverAdmin } from "../hub/run.ts";
import { allowPlugin, disallowPlugin, readAllowedPlugins } from "../runners/claude-plugins.ts";
import { inOfficeContainer, prepareContainerCa } from "../runtime/container.ts";
import { assertOfficeContainer, followOfficeLog, replaceContainerCommand, runContainerOffice } from "./container.ts";
import { containerGitAddresses, containerSetupCommand, containerTrackerConnect, containerTrackerKeys, containerTrackerLogin, containerTrackerSwitch, memberGhLogin } from "./container-setup.ts";
import { TRACKER_KEY_ACTIONS, TRACKER_SWITCH_ACTIONS, type TrackerKeyAction, type TrackerSwitchAction } from "../team/tracker-switch.ts";
import { TRACKER_CONNECT_EXIT } from "../team/tracker-token.ts";
import { containerTeamCommand } from "./container-team.ts";
import { PLAN_ACTIONS, PLAN_FLAGS, PLAN_FREE_VALUES, PLAN_OPTIONS } from "../team/kit-plan.ts";
import { macCommandFile, startScriptFile } from "../hub/installer.ts";
import type { PlanAction, PlanOptions } from "../team/kit-plan.ts";

const CONTAINER_ACTIONS: readonly string[] = [
  "run",
  "ca",
  "claude-login",
  "gh-login",
  "mac-link",
  "git-identity",
  "git-addresses",
  "git-authors",
  "replace",
  "disconnect",
  "uninstall",
  "upload",
  "finish",
  "plan",
  "mac-command",
  "start-script",
  "mac-status",
  "mac-waiting",
  "tracker-login",
  "tracker",
];
import {
  dependenciesInstalled,
  start,
  status,
  stop,
  monitor,
  startTeam,
  statusTeam,
  stopTeam,
  NO_TEAM_SCREEN,
  forgetEarlierContainer,
  teamHeld,
  terminateTeam,
} from "./lifecycle.ts";

/** Commands of the legacy engine's operator API, removed with it (D33): named
 * on refusal so a stale script or chat host learns why. */
const REMOVED_COMMANDS = [
  "bridge",
  "operator-key",
  "contracts",
  "contract",
  "verification",
  "delivery",
  "deliver",
  "approval-request",
  "approval-decide",
  "intake-create",
  "intake",
  "intake-answer",
  "intake-cancel",
  "intake-publish",
];

export async function main(args: string[]): Promise<void> {
  try {
    // In the Office image every command trusts the Mac's company certificate, as the programs it starts do (D1).
    if (inOfficeContainer())
      try {
        prepareContainerCa();
      } catch (error) {
        console.error(`회사 인증서를 쓸 수 없습니다: ${error instanceof Error ? error.message : String(error)}`);
      }
    const command = args.shift();
    if (command === "--help" || command === "help" || !command) {
      console.log(
        "pazmo-office <up|setup-runtime|monitor|hub|hub-link|hub-unlink|team|mac|init|doctor|start|status|stop|remove> --project PATH [--data-dir PATH] [--apply|--dry-run] [--port N]\nOffice: up [--project PATH] [--no-open] (what ./office runs: checks the dependencies, VM and runner login, then opens the Office) or start --project PATH [--live] [--port N]; the Office has Tasks, task detail, Decisions and Agents on 127.0.0.1 (--lean is accepted and means the same)\nSetup: setup-runtime [--data-dir PATH] [--apply]\nLive startup: start --live --project PATH [--data-dir PATH] (optional paired --controller/--executor overrides)\nClaude plugins this Mac allows Office's claude runner to load (beside builtin ones; skills and descriptions only): runner plugins [--data-dir PATH]; runner allow-plugin <name@marketplace> [--data-dir PATH]; runner disallow-plugin <name@marketplace> [--data-dir PATH] (a running Office uses the list from its next run)\nTeam Office repos: team add --project PATH [--data-dir PATH]; team remove --project PATH [--data-dir PATH]; team list [--data-dir PATH] (a registered repo cannot be started as a single Office)\nTeam Office settings: team pause|resume|status [--data-dir PATH]; team cap <1-100|off> [--data-dir PATH] (daily cap on new Story Tasks, default 5; works while the Office is stopped)\nTeam Office: start --team [--live] [--port N] [--data-dir PATH] or up --team [--data-dir PATH] (one Office for every registered repo; no --project, not combinable with --lean; Story Tasks are claimed and run only with --live or up --team); status --team; stop --team [--hold] (--hold, in the Office image: no start of the team Office until the container stops, for replacing or removing it); no screen yet: monitor --team is unsupported\nTeam Office failed Task: team rerun --memo \"<text>\" [--data-dir PATH] (writes the request with the memo, also while the Office is stopped; a live team Office, started with --live or up --team, runs the Task again)\nTeam Hub upload: team upload --story <Story.md> --tasks <tasks.json> [--project <Hub project name or id>] [--data-dir PATH] (run by hand on the PL's connected Mac: checks the Story, in the older story-qa shape only (a kit 0.5 Story starts as a kit plan: the Hub web's 새 Story or team plan start), is approved (Status: Approved) and the Task file, uploads the Story, makes feature/story-<N>/base in each repo and opens it; run again to resume; the PL's claude never runs it for \"허브에 올려줘\", which starts a kit plan); team upload --guide (prints the PL's claude guide pazmo-hub-upload, whose last section is this command's Task file format and error codes)\nTeam result sign-off: team finish --story <N> [--data-dir PATH] (on the PL's connected Mac: shows the Story check result and the record template, then with the PL's record posts the sign-off; the team Office merges each repo); team finish --guide\nTeam kit plans: team plan start --title <title> --text <file|-> [--project <Hub project name or id>] [--direct] [--issue <existing tracker issue key>]; team plan projects; team plan status; team plan answer --share <shareId> --turn <turn> --text <file|->; team plan approve --share <shareId> --turn <turn> --hash <plan hash>; team plan review --share <shareId> --turn <turn> --verdict accept|fix|redirect [--text <file|->]; each also [--data-dir PATH] (on the PL's connected Mac: start begins a kit plan on the Hub from what the PL wants done (--text - reads it on stdin) in the one project whose repos are all the PL's, or --project, and prints its address, with --issue under that existing tracker issue (no new Story in the tracker; the PL's 작업 기록 on and a tracker server on the Hub); projects lists the projects the PL may start one in; status shows the PL's plans and what waits on the PL; answer, approve and review send the PL's answer, 계획 승인 and final review call for the turn status showed; what the PL's claude runs for \"허브에 올려줘\" and the PL's words in that conversation); team plan --guide (prints the same guide as team upload --guide)\nTeam Hub admin recovery: hub recover-admin [--data-dir PATH] [--url https://<hub>] (prints a one-time password reset link for the Hub's admin; the Hub may keep running)\nThis Mac and the team Hub: mac connect --hub <https hub> [--name <Mac name>] [--data-dir PATH] (what the Hub's install line runs: pairs this Mac through the browser, clones, registers and links the repos you own, and starts the team Office at login); mac status|disconnect|restart [--data-dir PATH] (disconnect keeps the clones and the registry)\nOffice image: container run [--data-dir PATH] (the image's main process: keeps the team Office on while the container runs); container ca (the Mac's company certificates, PEM on stdin); container claude-login (the member's claude token through claude setup-token, kept in the data volume); container gh-login --hub <https hub> (gh's browser-code login to the Git hosts of the repos this Mac's member owns there, once this Mac is connected; --host <git host> for one host); container mac-link --hub <https hub> (the Mac connection of the Office the earlier install line ran on this Mac, mac-link.json on stdin); container git-identity (the commit author the Mac's git lacks, from the gh account: its name and GitHub noreply address); container git-addresses (the GitHub addresses of this Mac's member's repos, one a line, which the install line asks the Mac's git about); container git-authors (the Mac's git name and email at each of them, three lines an address on stdin, kept in the Office's git) — what the Hub's install line runs in the Office container; container replace --from <container id> --to <commit> (what the team Office starts beside itself on its VM to run the Hub's version); container disconnect|uninstall (what the Mac's ~/.pazmo/bin/pazmo-office mac disconnect|uninstall runs on the data volume once the Office container stopped: the Hub connection ends (disconnect only), and the member's claude and GitHub logins and the commit author are removed); container upload [--project <Hub project name or id>] and container finish --story <N> --record <the Mac's record path> (what the Mac's ~/.pazmo/bin/pazmo-office team upload|finish runs in the Office container: team upload on the Story and Task files, and team finish with the PL's sign-off record, given on stdin); container plan <start|projects|status|answer|approve|review> [its team plan options but --text and --data-dir] (what the Mac's ~/.pazmo/bin/pazmo-office team plan runs in the Office container: team plan with the PL's words on stdin); container mac-command --name <the Office's name on the Mac> --launchctl <launchctl> and container start-script --name <name> --launchctl <launchctl> --hub <https hub> (print the Mac's ~/.pazmo/bin/pazmo-office or ~/.pazmo/office-start.sh as this image's install line writes them: what that start script puts in place at login, when the hub's /mac-files.sha256 gives the same sha256); container mac-status (what the Mac's ~/.pazmo/bin/pazmo-office mac status runs on the Office's data: the hub's four setup checks for this Mac's member (and 작업 기록 연결됨 on a hub with a tracker server) and the Office version line, as /mac shows them, in lines a person reads); container mac-waiting (what the Mac's ~/.pazmo/bin/pazmo-office mac waiting runs in the Office container: what waits on this Mac's member on the hub, as their board's 확인할 것 lists it, in lines a person reads, none when nothing waits); container tracker-login (what the Mac's ~/.pazmo/bin/pazmo-office tracker login runs in the Office container: the member's tracker token on stdin into the data volume, checked through the recording run, the result told to the hub and printed, never the token); container tracker on|off|status|guide [--project <Hub project name or id>] (what the Mac's ~/.pazmo/bin/pazmo-office tracker on|off|status|guide runs in the Office container: turns this Mac's member's own 작업 기록 on or off, says it, or prints the projects' 기록 안내 글, over this Mac's hub connection); container tracker projects and container tracker key --project <Hub project name or id> --key <tracker project key> (what the Mac's ~/.pazmo/bin/pazmo-office tracker projects|key runs in the Office container: lists the projects' keys as JSON, or saves one as this Mac's member)",
      );
      return;
    }
    if (REMOVED_COMMANDS.includes(command))
      fail(
        "COMMAND_REMOVED",
        `${command} was removed with the chat bridge and the legacy engine (D33). Use the Office screen (./office); see docs/CHAT-CONTROL.md.`,
      );
    if (command === "--version") {
      console.log("0.1.0-alpha.1");
      return;
    }
    if (
      ![
        "up",
        "setup-runtime",
        "monitor",
        "hub",
        "hub-link",
        "hub-unlink",
        "team",
        "mac",
        "container",
        "runner",
        "init",
        "doctor",
        "start",
        "status",
        "stop",
        "remove",
      ].includes(command)
    )
      fail("ARGUMENT", "Unknown command.");
    // `hub recover-admin` (M5) prints a password reset link for the hub's admin instead of starting a hub.
    const hubAction = command === "hub" && args[0] === "recover-admin" ? args.shift() : undefined;
    // `team` takes its action before the flags: team add|remove|list|pause|resume|cap|status|rerun|upload|finish|plan.
    const teamAction = command === "team" ? args.shift() : undefined;
    if (command === "team" && !TEAM_ACTIONS.includes(teamAction ?? ""))
      fail(
        "ARGUMENT",
        "team needs an action: add, remove, list, pause, resume, cap, status, rerun, upload, finish or plan.",
      );
    // `mac` takes its action before the flags too: mac connect|status|disconnect|restart.
    const macAction = command === "mac" ? args.shift() : undefined;
    if (command === "mac" && !MAC_ACTIONS.includes(macAction ?? ""))
      fail("ARGUMENT", "mac needs an action: connect, status, disconnect or restart.");
    // `runner` takes its action, and allow-plugin/disallow-plugin their plugin, before the flags.
    const runnerAction = command === "runner" ? args.shift() : undefined;
    // `container` takes its action before the flags: container run|ca|claude-login|gh-login|mac-link|git-identity|git-addresses|git-authors|replace|disconnect|uninstall|upload|finish|plan|mac-command|start-script|mac-status|mac-waiting|tracker-login|tracker.
    const containerAction = command === "container" ? args.shift() : undefined;
    if (command === "container" && !CONTAINER_ACTIONS.includes(containerAction ?? ""))
      fail("ARGUMENT", "container needs an action: run, ca, claude-login, gh-login, mac-link, git-identity, git-addresses, git-authors, replace, disconnect, uninstall, upload, finish, plan, mac-command, start-script, mac-status, mac-waiting, tracker-login or tracker.");
    // `container tracker` takes its own before the flags: on|off|status|guide|setup|projects|key (tracker-records-kit-plans T9).
    const trackerAction = containerAction === "tracker" ? args.shift() : undefined;
    if (containerAction === "tracker" && !TRACKER_SWITCH_ACTIONS.includes(trackerAction ?? ""))
      fail("ARGUMENT", "container tracker needs an action: on, off, status, guide, setup, projects or key.");
    // `team plan` and `container plan` take theirs before the flags too: start|projects|status|answer|approve|review
    // (`team plan --guide` takes none).
    const planned = teamAction === "plan" || containerAction === "plan";
    const planAction = planned && args[0] !== undefined && !args[0].startsWith("--") ? args.shift() : undefined;
    if (planAction !== undefined && !PLAN_ACTIONS.includes(planAction))
      fail("ARGUMENT", "team plan needs an action: start, projects, status, answer, approve or review (see team plan --guide).");
    if (command === "runner" && !["plugins", "allow-plugin", "disallow-plugin"].includes(runnerAction ?? ""))
      fail("ARGUMENT", "runner needs an action: plugins, allow-plugin or disallow-plugin.");
    const pluginSource =
      runnerAction === "allow-plugin" || runnerAction === "disallow-plugin" ? args.shift() : undefined;
    if (runnerAction && runnerAction !== "plugins" && (pluginSource === undefined || pluginSource.startsWith("--")))
      fail("ARGUMENT", `runner ${runnerAction} needs a plugin: name@marketplace as claude's init names it.`);
    // `team cap` also takes its value, N or off, before the flags.
    const teamValue =
      teamAction === "cap" && args[0] !== undefined && !args[0].startsWith("--")
        ? args.shift()
        : undefined;
    const options: Record<string, string | boolean> = {};
    while (args.length) {
      const flag = args.shift()!;
      if (
        ![
          "--no-open",
          "--project",
          "--data-dir",
          "--apply",
          "--dry-run",
          "--port",
          "--live",
          "--claw",
          "--lean",
          "--team",
          "--controller",
          "--executor",
          "--codex-runtime",
          "--host",
          "--name",
          "--hub",
          "--code",
          "--fingerprint",
          "--connect",
          "--public-url",
          "--listen",
          "--memo",
          "--story",
          "--tasks",
          "--guide",
          "--url",
          "--from",
          "--to",
          "--record",
          "--hold",
          "--launchctl",
          "--on",
          "--address",
          "--key",
          ...PLAN_FLAGS,
        ].includes(flag) ||
        flag in options
      )
        fail("ARGUMENT", `Unknown or repeated option: ${flag}`);
      if (
        flag === "--no-open" ||
        flag === "--apply" ||
        flag === "--dry-run" ||
        flag === "--live" ||
        flag === "--claw" ||
        flag === "--lean" ||
        flag === "--team" ||
        flag === "--guide" ||
        flag === "--hold" ||
        flag === "--on" ||
        flag === "--direct"
      )
        options[flag] = true;
      else {
        const value = args.shift();
        // A plan's title or project may itself start with "--" (PLAN_FREE_VALUES); elsewhere such a value is a flag
        // given where the value belongs.
        if (!value || (value.startsWith("--") && !(planned && PLAN_FREE_VALUES.includes(flag))))
          fail("ARGUMENT", `Missing value: ${flag}`);
        options[flag] = value;
      }
    }
    // The Claw Office was removed (D33): say so before any other check.
    if (options["--claw"])
      fail(
        "CLAW_REMOVED",
        "The Claw Office was removed. Start the Office with ./office (or start).",
      );
    if (options["--apply"] && options["--dry-run"])
      fail("ARGUMENT", "Choose either apply or dry-run.");
    if (
      (options["--apply"] || options["--dry-run"]) &&
      !["init", "remove", "setup-runtime"].includes(command)
    )
      fail(
        "ARGUMENT",
        "Apply and dry-run are only supported by init, remove and setup-runtime.",
      );
    if (options["--port"] !== undefined && !["start", "up", "hub"].includes(command))
      fail("ARGUMENT", "Port is only supported by start, up and hub.");
    const codexRuntime = options["--codex-runtime"] as "installed" | "pinned" | undefined;
    if (codexRuntime !== undefined && !["start", "up"].includes(command))
      fail("ARGUMENT", "--codex-runtime is only supported by start and up.");
    if (codexRuntime !== undefined && !["installed", "pinned"].includes(codexRuntime))
      fail("ARGUMENT", "--codex-runtime must be installed or pinned.");
    if (options["--lean"] && !["start", "up"].includes(command))
      fail("ARGUMENT", "--lean is only supported by start and up.");
    // The team Office runs every registered repo: it names no project and has
    // its own engine.
    if (options["--team"]) {
      if (!["start", "up", "status", "stop", "monitor"].includes(command))
        fail("ARGUMENT", "--team is only supported by start, up, status, stop and monitor.");
      if (options["--project"] !== undefined)
        fail("ARGUMENT", "--team runs every registered repo; omit --project (see team add).");
      if (options["--lean"])
        fail("ARGUMENT", "--team cannot be combined with --lean.");
    }
    if (
      ["--live", "--controller", "--executor"].some(
        (key) => options[key] !== undefined,
      ) &&
      command !== "start"
    )
      fail("ARGUMENT", "Live runtime options are only supported by start.");
    if (
      (options["--controller"] || options["--executor"]) &&
      !options["--live"]
    )
      fail("ARGUMENT", "Use --live with both qualified runtime binaries.");
    const allowed: Record<string, string[]> = {
      "--host": ["hub", "container gh-login"],
      "--name": ["hub", "mac connect", "container mac-command", "container start-script"],
      "--launchctl": ["container mac-command", "container start-script"],
      "--public-url": ["hub"],
      "--listen": ["hub"],
      "--hub": ["hub-link", "mac connect", "container mac-link", "container gh-login", "container start-script"],
      "--code": ["hub-link"],
      "--fingerprint": ["hub-link"],
      "--connect": ["hub-link"],
      "--from": ["container replace"],
      "--to": ["container replace"],
      "--record": ["container finish"],
      "--on": ["container tracker-login"],
      "--address": ["container tracker-login"],
      "--key": ["container tracker"],
    };
    // A mac action is named with its command: --hub is mac connect's, not mac status's.
    const named = macAction !== undefined ? `mac ${macAction}` : containerAction !== undefined ? `container ${containerAction}` : command;
    for (const [flag, commands] of Object.entries(allowed))
      if (options[flag] !== undefined && !commands.includes(named))
        fail("ARGUMENT", `${flag} is not supported by ${named}.`);
    if (options["--memo"] !== undefined && teamAction !== "rerun")
      fail("ARGUMENT", "--memo is only supported by team rerun.");
    if (options["--tasks"] !== undefined && teamAction !== "upload")
      fail("ARGUMENT", "--tasks is only supported by team upload.");
    if (options["--story"] !== undefined && teamAction !== "upload" && teamAction !== "finish" && named !== "container finish")
      fail("ARGUMENT", "--story is only supported by team upload and team finish.");
    if (options["--guide"] !== undefined && teamAction !== "upload" && teamAction !== "finish" && teamAction !== "plan")
      fail("ARGUMENT", "--guide is only supported by team upload, team finish and team plan.");
    for (const flag of PLAN_FLAGS)
      if (options[flag] !== undefined && !planned) fail("ARGUMENT", `${flag} is only supported by team plan.`);
    // Each plan action takes its own options; `team plan` also --data-dir and --text, `container plan` neither (the
    // PL's words come on standard input).
    let plan: { action: PlanAction; options: PlanOptions; text?: string } | undefined;
    if (planned && !options["--guide"]) {
      if (planAction === undefined)
        return fail("ARGUMENT", "team plan needs an action: start, projects, status, answer, approve or review (see team plan --guide).");
      const own = PLAN_OPTIONS[planAction as PlanAction];
      const takes = [...own.values, ...own.switches, ...(teamAction === "plan" ? ["--data-dir", ...(own.text ? ["--text"] : [])] : [])];
      const other = Object.keys(options).find((flag) => !takes.includes(flag));
      if (other !== undefined) fail("ARGUMENT", `${other} is not supported by ${command} plan ${planAction}.`);
      const value = (flag: string) => (typeof options[flag] === "string" ? (options[flag] as string) : undefined);
      plan = {
        action: planAction as PlanAction,
        options: {
          title: value("--title"),
          project: value("--project"),
          direct: options["--direct"] === true,
          issue: value("--issue"),
          share: value("--share"),
          turn: value("--turn"),
          hash: value("--hash"),
          verdict: value("--verdict"),
        },
        ...(value("--text") !== undefined ? { text: value("--text") } : {}),
      };
    }
    const required = (flag: string): string => {
      const value = options[flag];
      if (typeof value !== "string")
        return fail("ARGUMENT", `${flag} is required.`);
      return value;
    };
    // `stop --team --hold`: a stop for replacing or removing the Office container (stopTeam).
    if (options["--hold"] && !(command === "stop" && options["--team"]))
      fail("ARGUMENT", "--hold is only supported by stop --team.");
    if (options["--no-open"] && command !== "up")
      fail("ARGUMENT", "--no-open is only supported by up.");
    if (command === "up") {
      const rawPort = options["--port"];
      if (
        rawPort !== undefined &&
        (typeof rawPort !== "string" ||
          !/^\d+$/.test(rawPort) ||
          Number(rawPort) > 65535)
      )
        fail("ARGUMENT", "Port must be an integer from 0 to 65535.");
      console.log(
        JSON.stringify(
          await up({
            project: options["--project"] as string | undefined,
            dataDir: options["--data-dir"] as string | undefined,
            port: rawPort === undefined ? undefined : Number(rawPort),
            open: !options["--no-open"],
            ...(options["--team"] ? { engine: "team" as const } : {}),
            ...(codexRuntime ? { codexRuntime } : {}),
          }),
        ),
      );
      return;
    }
    if (command === "runner") {
      if (Object.keys(options).some((flag) => flag !== "--data-dir"))
        fail("ARGUMENT", "runner takes only --data-dir.");
      const root = dataRoot(options["--data-dir"] as string | undefined);
      const plugins =
        runnerAction === "allow-plugin"
          ? allowPlugin(root, pluginSource!)
          : runnerAction === "disallow-plugin"
            ? disallowPlugin(root, pluginSource!)
            : readAllowedPlugins(root);
      console.log(JSON.stringify({ plugins }));
      return;
    }
    if (command === "team") {
      // The guide is the skill file as it is, not JSON: claude reads it. "허브에 올려줘" and the PL's kit plans share
      // the upload's guide.
      if (options["--guide"]) {
        if (planAction !== undefined) fail("ARGUMENT", "team plan --guide takes no action.");
        process.stdout.write(readFileSync(teamAction === "finish" ? FINISH_GUIDE : UPLOAD_GUIDE, "utf8"));
        return;
      }
      console.log(
        JSON.stringify(
          await teamCommand(teamAction!, {
            project: options["--project"] as string | undefined,
            dataDir: options["--data-dir"] as string | undefined,
            value: teamValue,
            memo: options["--memo"] as string | undefined,
            story: options["--story"] as string | undefined,
            tasks: options["--tasks"] as string | undefined,
            ...(plan ? { plan } : {}),
          }),
        ),
      );
      return;
    }
    if (command === "container" && containerAction === "replace") {
      if (Object.keys(options).some((flag) => flag !== "--from" && flag !== "--to"))
        fail("ARGUMENT", "container replace takes only --from and --to.");
      console.log(JSON.stringify(await replaceContainerCommand(required("--from"), required("--to"))));
      return;
    }
    // The Mac's own files as this image's install line writes them, for the Mac's start script at login
    // (mac-upload-starts-kit-plan S5, E9): printed as they are, not JSON. The start script carries the hub its install
    // line came from (T7): --hub, which the start script gives.
    if (command === "container" && containerAction === "mac-command") {
      if (Object.keys(options).some((flag) => flag !== "--name" && flag !== "--launchctl"))
        fail("ARGUMENT", "container mac-command takes only --name and --launchctl.");
      process.stdout.write(macCommandFile({ name: required("--name"), launchctl: required("--launchctl") }));
      return;
    }
    if (command === "container" && containerAction === "start-script") {
      if (Object.keys(options).some((flag) => flag !== "--name" && flag !== "--launchctl" && flag !== "--hub"))
        fail("ARGUMENT", "container start-script takes only --name, --launchctl and --hub.");
      process.stdout.write(startScriptFile({ name: required("--name"), launchctl: required("--launchctl"), hub: required("--hub") }));
      return;
    }
    // The Mac's `mac status` (claude-plugin-installs-office T1, D1): the Hub's setup check for this Mac's member, as
    // lines a person reads, not JSON.
    if (command === "container" && containerAction === "mac-status") {
      if (Object.keys(options).length) fail("ARGUMENT", "container mac-status takes no option.");
      assertOfficeContainer();
      process.stdout.write(await macSetupStatus({}));
      return;
    }
    // office-commits-per-github-account: what the install line asks this Mac's git about, one address a line.
    if (command === "container" && containerAction === "git-addresses") {
      if (Object.keys(options).length) fail("ARGUMENT", "container git-addresses takes no option.");
      for (const address of await containerGitAddresses()) console.log(address);
      return;
    }
    // my-turn-on-hub E2: the Mac's `mac waiting`, what the plugin's new-conversation hook says; lines a person reads,
    // none when nothing waits.
    if (command === "container" && containerAction === "mac-waiting") {
      if (Object.keys(options).length) fail("ARGUMENT", "container mac-waiting takes no option.");
      assertOfficeContainer();
      process.stdout.write(await macWaitingLines({}));
      return;
    }
    // tracker-records-kit-plans T5: the Mac's `tracker login`, the token on stdin; lines a person reads, never the token.
    if (command === "container" && containerAction === "tracker-login") {
      if (Object.keys(options).some((flag) => flag !== "--on" && flag !== "--address") || (options["--address"] !== undefined && !options["--on"]))
        fail("ARGUMENT", "container tracker-login takes only --on, and --address <url> with it.");
      // easy-tracker-setup T4: a person who said yes to the Mac's question; how it ended is the exit status the Mac reads.
      if (options["--on"]) {
        const end = await containerTrackerConnect(typeof options["--address"] === "string" ? { address: options["--address"] } : {});
        if (end.lines.length) process.stdout.write(`${end.lines.join("\n")}\n`);
        process.exitCode = TRACKER_CONNECT_EXIT[end.state];
        return;
      }
      const login = await containerTrackerLogin();
      process.stdout.write(`${login.lines.join("\n")}\n`);
      if (!login.ok) process.exitCode = 1;
      return;
    }
    // easy-tracker-setup T5: the Mac's `tracker projects|key`, which the person's claude runs.
    if (command === "container" && containerAction === "tracker" && TRACKER_KEY_ACTIONS.includes(trackerAction!)) {
      if (Object.keys(options).some((flag) => flag !== "--project" && flag !== "--key"))
        fail("ARGUMENT", "container tracker projects takes no option, and key only --project and --key.");
      const value = (flag: string) => (typeof options[flag] === "string" ? (options[flag] as string) : undefined);
      const lines = await containerTrackerKeys(trackerAction as TrackerKeyAction, { project: value("--project"), key: value("--key") });
      process.stdout.write(`${lines.join("\n")}\n`);
      return;
    }
    // tracker-records-kit-plans T9: the Mac's `tracker on|off|status|guide`; lines a person reads, not JSON.
    if (command === "container" && containerAction === "tracker") {
      if (Object.keys(options).some((flag) => flag !== "--project") || (options["--project"] !== undefined && trackerAction !== "guide"))
        fail("ARGUMENT", "container tracker takes only --project, and only with guide.");
      const lines = await containerTrackerSwitch(trackerAction as TrackerSwitchAction, {
        ...(typeof options["--project"] === "string" ? { project: options["--project"] } : {}),
      });
      process.stdout.write(`${lines.join("\n")}\n`);
      return;
    }
    if (command === "container" && containerAction === "plan") {
      console.log(JSON.stringify(await containerTeamCommand("plan", { plan })));
      return;
    }
    if (command === "container" && (containerAction === "upload" || containerAction === "finish")) {
      const flags = containerAction === "upload" ? ["--project"] : ["--story", "--record"];
      if (Object.keys(options).some((flag) => !flags.includes(flag)))
        fail("ARGUMENT", `container ${containerAction} takes only ${flags.join(" and ")}.`);
      console.log(
        JSON.stringify(
          await containerTeamCommand(containerAction, {
            project: options["--project"] as string | undefined,
            story: options["--story"] as string | undefined,
            record: options["--record"] as string | undefined,
          }),
        ),
      );
      return;
    }
    if (command === "container" && containerAction !== "run") {
      const only = containerAction === "gh-login" ? ["--hub", "--host"] : containerAction === "mac-link" ? ["--hub"] : [];
      if (Object.keys(options).some((flag) => !only.includes(flag)) || Object.keys(options).length > 1)
        fail("ARGUMENT", `container ${containerAction} takes ${only.length ? `only ${only.join(" or ")}` : "no option"}.`);
      console.log(
        JSON.stringify(
          await containerSetupCommand(containerAction!, {
            host: options["--host"] as string | undefined,
            hub: options["--hub"] as string | undefined,
          }),
        ),
      );
      return;
    }
    if (command === "container") {
      if (Object.keys(options).some((flag) => flag !== "--data-dir"))
        fail("ARGUMENT", "container run takes only --data-dir.");
      assertOfficeContainer();
      const root = dataRoot(options["--data-dir"] as string | undefined);
      const dataDir = options["--data-dir"] as string | undefined;
      forgetEarlierContainer(root);
      const stopping = new AbortController();
      for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => stopping.abort());
      // The Office's own log lines on the container's output (docker logs) too, until its stop has been logged.
      const followed = new AbortController();
      const following = followOfficeLog({ root, write: (chunk) => process.stdout.write(chunk) }, followed.signal);
      await runContainerOffice(
        {
          up: () => up({ engine: "team", open: false, dataDir }),
          status: () => statusTeam(root),
          stop: () => terminateTeam(root),
          held: () => teamHeld(root),
        },
        stopping.signal,
      );
      followed.abort();
      await following;
      return;
    }
    if (command === "mac") {
      if (options["--project"] !== undefined)
        fail("ARGUMENT", "mac works on this Mac's data folder and the repos it owns on the Hub; omit --project.");
      const hub = macAction === "connect" ? required("--hub") : undefined;
      // The Office image restarts its own team Office for a changed repo set, as a Mac does, and is connected by the
      // install line running mac connect in it.
      if ((macAction === "restart" || macAction === "connect") && inOfficeContainer()) assertOfficeContainer();
      else if ((macAction === "connect" || macAction === "restart") && (process.platform !== "darwin" || process.arch !== "arm64"))
        fail("PLATFORM", "mac connect와 mac restart는 Apple Silicon macOS에서만 실행됩니다.");
      console.log(
        JSON.stringify(
          await macCommand(
            macAction!,
            {
              ...(hub !== undefined ? { hub } : {}),
              ...(typeof options["--name"] === "string" ? { name: options["--name"] } : {}),
              dataDir: options["--data-dir"] as string | undefined,
            },
            // In the image, a Git host of the member's repos gh is not logged in to is logged in to as GitHub 로그인
            // does it, right after pairing (D25).
            macAction === "connect" && inOfficeContainer() ? { ghLogin: memberGhLogin() } : {},
          ),
        ),
      );
      return;
    }
    if (options["--url"] !== undefined && hubAction !== "recover-admin")
      fail("ARGUMENT", "--url is only for hub recover-admin.");
    if (command === "hub" && hubAction === "recover-admin") {
      const extra = Object.keys(options).filter((k) => k !== "--data-dir" && k !== "--url");
      if (extra.length) fail("ARGUMENT", `hub recover-admin takes only --data-dir and --url, not ${extra[0]}.`);
      const url = options["--url"] as string | undefined;
      if (url !== undefined && !/^https:\/\/[^\s/?#]+$/.test(url)) fail("ARGUMENT", "--url은 https://<호스트>[:포트] 형식이어야 합니다.");
      console.log(JSON.stringify(recoverAdmin({ dataDir: options["--data-dir"] as string | undefined, url })));
      return;
    }
    if (command === "hub") {
      if (options["--project"]) fail("ARGUMENT", "hub serves the whole team; omit --project.");
      const publicUrl = options["--public-url"];
      if (publicUrl !== undefined) {
        if (options["--host"] !== undefined || options["--name"] !== undefined || options["--port"] !== undefined)
          fail("ARGUMENT", "--public-url은 --host·--name·--port와 함께 쓸 수 없습니다.");
        if (typeof options["--listen"] !== "string")
          fail("ARGUMENT", "--public-url에는 --listen <IP>:<포트>가 필요합니다.");
        const listen = parseListen(options["--listen"]);
        console.log(JSON.stringify(await runHub({
          mode: "proxy",
          publicUrl: parsePublicUrl(publicUrl as string).origin,
          listenHost: listen.host,
          listenPort: listen.port,
          dataDir: options["--data-dir"] as string | undefined,
        })));
        return;
      }
      if (options["--listen"] !== undefined)
        fail("ARGUMENT", "--listen은 --public-url과 함께만 쓸 수 있습니다.");
      const rawPort = options["--port"] ?? "8443";
      if (typeof rawPort !== "string" || !/^\d+$/.test(rawPort) || Number(rawPort) > 65535)
        fail("ARGUMENT", "Port must be an integer from 0 to 65535.");
      console.log(JSON.stringify(await runHub({
        mode: "lan",
        host: required("--host"),
        name: options["--name"] as string | undefined,
        port: Number(rawPort),
        dataDir: options["--data-dir"] as string | undefined,
      })));
      return;
    }
    if (command === "setup-runtime") {
      if (options["--project"])
        fail(
          "ARGUMENT",
          "setup-runtime prepares the shared runtime; omit --project.",
        );
      console.log(
        JSON.stringify(
          await setupRuntime(
            options["--data-dir"] as string | undefined,
            options["--apply"] === true,
          ),
        ),
      );
      return;
    }
    /** start's port; `fallback` when none is given. */
    const startPort = (fallback: string): number => {
      const rawPort = options["--port"] ?? fallback;
      if (
        typeof rawPort !== "string" ||
        !/^\d+$/.test(rawPort) ||
        Number(rawPort) > 65535
      )
        fail("ARGUMENT", "Port must be an integer from 0 to 65535.");
      return Number(rawPort);
    };
    /** start --live's runtime: the paired overrides, or the installed one. */
    const startLive = (): LiveConfig | undefined => {
      if (!options["--live"]) return undefined;
      const binaries =
        options["--controller"] || options["--executor"]
          ? {
              controller: required("--controller"),
              binary: required("--executor"),
            }
          : installedRuntime(options["--data-dir"] as string | undefined);
      return {
        controller: binaries.controller,
        binary: binaries.binary,
        authHome: join(homedir(), ".codex"),
        socket: join(homedir(), ".colima/pazmo-office/docker.sock"),
        userHome: homedir(),
        searchPath: process.env.PATH ?? "",
        ...liveDataRoot(options["--data-dir"] as string | undefined),
        ...(codexRuntime ? { codexRuntime } : {}),
      };
    };
    if (options["--team"]) {
      // monitor needs nothing else: there is no team screen to open.
      if (command === "monitor") fail(...NO_TEAM_SCREEN);
      const root = dataRoot(options["--data-dir"] as string | undefined);
      console.log(
        JSON.stringify(
          command === "status"
            ? await statusTeam(root)
            : command === "stop"
              ? await stopTeam(root, { hold: options["--hold"] === true })
              : // No page to bookmark: any free port unless one is given.
                await startTeam(root, startPort("0"), startLive()),
        ),
      );
      return;
    }
    if (typeof options["--project"] !== "string")
      fail("ARGUMENT", "--project is required.");
    const p = locate(
      options["--project"],
      options["--data-dir"] as string | undefined,
    );
    const apply = options["--apply"] === true;
    let result: unknown;
    if (command === "monitor") result = await monitor(p);
    else if (command === "hub-link" && options["--connect"] !== undefined) {
      if (options["--hub"] !== undefined || options["--code"] !== undefined || options["--fingerprint"] !== undefined)
        fail("ARGUMENT", "--connect는 --hub·--code·--fingerprint와 함께 쓸 수 없습니다.");
      result = await linkOfficeWithConnection(p, required("--connect"));
    } else if (command === "hub-link")
      result = await linkOffice(p, required("--hub"), required("--code"), (options["--fingerprint"] as string | undefined) ?? null);
    else if (command === "hub-unlink") result = unlinkOffice(p);
    else if (command === "init") result = init(p, apply);
    else if (command === "remove") {
      if (apply && (await status(p)).status !== "stopped")
        fail(
          "RUNNING",
          "Stop or recover the Office before removing project metadata.",
        );
      result = remove(p, apply);
    } else if (command === "doctor") {
      readManifest(p);
      result = {
        node: process.version,
        initialized: true,
        dependencies: dependenciesInstalled(),
        execution: "locked",
        reason:
          "Doctor checks installation only. Use start --live and runtime readiness for model execution.",
      };
    } else if (command === "status") result = await status(p);
    else if (command === "stop") result = await stop(p);
    else
      result = await start(p, startPort("8790"), startLive());
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      JSON.stringify({
        code: error instanceof OfficeError ? error.code : "FAILED",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  }
}
