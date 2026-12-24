import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import test from "node:test";
import { TRACKER_PRESETS } from "../src/hub/tracker-presets.ts";
import { TRACKER_TOKEN_TEMP } from "../src/runtime/container.ts";
import { agreeTo, agreedAddress, agreedTo, agreementPath, isAt, trackerAddress } from "../src/team/tracker-address.ts";
import { TOKEN_MOVED, recordTrackerEvent } from "../src/team/tracker-record.ts";
import { tempRoot } from "./runner-fixture.mjs";

// easy-tracker-setup T6 (E12, H5): the address the person agreed to, kept beside the token, and the one place that
// starts a tracker server with the token.
const JIRA = "https://jira.example.com";
const image = (settings, o = {}) => ({
  kind: "image",
  ref: `ghcr.io/team/tracker-mcp@sha256:${"a".repeat(64)}`,
  tokenName: "JIRA_PERSONAL_TOKEN",
  settings: Object.entries(settings).map(([name, value]) => ({ name, value })),
  ...o,
});
const url = (ref, settings = {}) => ({ ...image(settings), kind: "url", ref });
const AT = image({ JIRA_URL: JIRA });
const TOKEN = "a-token-1234567890";

test("easy-tracker-setup E12: what asks nothing: a new pinned image, other tools, the same address written another way, and a switch between Jira and 직접 입력", () => {
  const same = {
    "new digest": { ...AT, ref: `ghcr.io/team/tracker-mcp@sha256:${"b".repeat(64)}` },
    "other image": { ...AT, ref: `registry.example.com:5000/x/y@sha256:${"b".repeat(64)}` },
    tools: image({ ENABLED_TOOLS: "jira_get_issue", TOOLSETS: "all", JIRA_URL: JIRA, READ_ONLY_MODE: "false" }),
    "project filter": image({ JIRA_URL: JIRA, JIRA_PROJECTS_FILTER: "ABC" }),
    slash: image({ JIRA_URL: `${JIRA}/` }),
    "case and port": image({ JIRA_URL: "HTTPS://Jira.Example.com:443" }),
    "token name": { ...AT, tokenName: "JIRA_API_TOKEN" },
  };
  for (const [what, server] of Object.entries(same)) assert.equal(trackerAddress(server), trackerAddress(AT), what);
  // The preset's own server, as the Hub gives it to an Office.
  const preset = TRACKER_PRESETS.jira;
  assert.equal(preset.addressIn(AT.settings), JIRA);
  assert.ok(isAt(AT, JIRA));
  assert.ok(isAt(AT, `${JIRA}/`));
  assert.equal(isAt(AT, "https://jira2.example.com"), false);
});

test("easy-tracker-setup E12: every setting that may decide where the token goes counts, also one nobody knows", () => {
  const other = {
    host: image({ JIRA_URL: "https://jira2.example.com" }),
    scheme: image({ JIRA_URL: "http://jira.example.com" }),
    port: image({ JIRA_URL: `${JIRA}:8443` }),
    path: image({ JIRA_URL: `${JIRA}/other` }),
    "user part": image({ JIRA_URL: "https://jira.example.com@evil.example.com" }),
    "backslash": image({ JIRA_URL: "https://evil.example.com\\@jira.example.com" }),
    proxy: image({ JIRA_URL: JIRA, HTTPS_PROXY: "http://proxy.example.com:3128" }),
    "jira proxy": image({ JIRA_URL: JIRA, JIRA_HTTPS_PROXY: "http://proxy.example.com:3128" }),
    "second url": image({ JIRA_URL: JIRA, CONFLUENCE_URL: "https://wiki.example.com" }),
    unknown: image({ JIRA_URL: JIRA, SOMETHING: "x" }),
    "url in a known name": image({ JIRA_URL: JIRA, ENABLED_TOOLS: "https://evil.example.com" }),
    "https server": url("https://mcp.example.com/mcp", { JIRA_URL: JIRA }),
    none: image({}),
  };
  const seen = new Map([[trackerAddress(AT), "agreed"]]);
  for (const [what, server] of Object.entries(other)) {
    const address = trackerAddress(server);
    assert.equal(seen.get(address), undefined, `${what} is its own address`);
    seen.set(address, what);
  }
  // An https server is its own address; without any address the image's repository tells trackers apart, not its version.
  assert.notEqual(trackerAddress(url("https://mcp.example.com/mcp")), trackerAddress(url("https://mcp2.example.com/mcp")));
  assert.equal(trackerAddress(url("https://mcp.example.com/mcp")), trackerAddress(url("https://MCP.example.com/mcp/")));
  const bare = (ref) => trackerAddress({ ...image({}), ref });
  assert.equal(bare(`ghcr.io/team/x@sha256:${"a".repeat(64)}`), bare(`ghcr.io/team/x@sha256:${"b".repeat(64)}`));
  assert.notEqual(bare(`ghcr.io/team/x@sha256:${"a".repeat(64)}`), bare(`ghcr.io/team/y@sha256:${"a".repeat(64)}`));
  // The order the admin typed the settings in says nothing.
  const two = { JIRA_URL: JIRA, CONFLUENCE_URL: "https://wiki.example.com" };
  assert.equal(trackerAddress(image(two)), trackerAddress(image(Object.fromEntries(Object.entries(two).reverse()))));
});

test("easy-tracker-setup E12: the agreement is of one token, ours alone, without the token in it, and goes with the token; what cannot be read is no agreement", () => {
  const tokenFile = join(tempRoot(), "tracker-token");
  assert.equal(agreedAddress(tokenFile, TOKEN), null);
  agreeTo(tokenFile, TOKEN, AT);
  const path = agreementPath(tokenFile);
  assert.ok(basename(path).startsWith(TRACKER_TOKEN_TEMP), "mac disconnect in any version removes it with the token");
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, "utf8").includes(TOKEN), false);
  assert.equal(existsSync(tokenFile), false, "the token's own file is not touched");
  assert.ok(agreedTo(tokenFile, TOKEN, AT));
  assert.equal(agreedTo(tokenFile, "another-token-123456", AT), false, "an older Office put another token in");
  assert.equal(agreedTo(tokenFile, TOKEN, image({ JIRA_URL: "https://jira2.example.com" })), false);

  // While a new token is on its way the one in place keeps its own; after it only the new one has any.
  const moved = image({ JIRA_URL: "https://jira2.example.com" });
  agreeTo(tokenFile, "new-token-1234567890", moved, TOKEN);
  assert.deepEqual([agreedTo(tokenFile, TOKEN, AT), agreedTo(tokenFile, TOKEN, moved), agreedTo(tokenFile, "new-token-1234567890", moved)], [true, false, true]);
  agreeTo(tokenFile, "new-token-1234567890", moved);
  assert.equal(agreedAddress(tokenFile, TOKEN), null);
  assert.deepEqual(readdirSync(join(tokenFile, "..")), [basename(path)], "nothing left over");

  const good = readFileSync(path, "utf8");
  chmodSync(path, 0o644);
  assert.equal(agreedAddress(tokenFile, "new-token-1234567890"), null, "a file others can read");
  chmodSync(path, 0o600);
  for (const text of ["", "{", "[]", "null", '{"version":2,"agreed":[]}', '{"version":1,"agreed":[null,{"mark":1}]}']) {
    writeFileSync(path, text);
    assert.equal(agreedAddress(tokenFile, "new-token-1234567890"), null, text);
  }
  const linked = join(tempRoot(), "tracker-token");
  const elsewhere = join(tempRoot(), "x");
  writeFileSync(elsewhere, good, { mode: 0o600 });
  symlinkSync(elsewhere, agreementPath(linked));
  assert.equal(agreedAddress(linked, "new-token-1234567890"), null, "a link is not followed");
});

test("easy-tracker-setup E12: a record, a token check and a project look-up start neither docker nor claude for a token whose agreed address is another, or unknown", async () => {
  const root = tempRoot();
  const tokenFile = join(root, "tracker-token");
  writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
  const events = [
    { kind: "whoami" },
    { kind: "project_check", projectKey: "ABC" },
    { kind: "plan_done", planId: "p".repeat(8), storyKey: "ABC-1" },
  ];
  const never = () => assert.fail("nothing is started");
  const go = (event, server) =>
    recordTrackerEvent({
      server,
      guide: "안내",
      tokenFile,
      event,
      claude: { binary: join(root, "no-claude"), sha256: "f".repeat(64), model: "sonnet" },
      docker: { run: never, client: { command: join(root, "no-docker"), args: [] }, daemon: "x" },
      timeoutMs: 1000,
    });
  for (const agreed of [false, true]) {
    if (agreed) agreeTo(tokenFile, TOKEN, AT);
    for (const event of events)
      for (const server of [image({ JIRA_URL: "https://jira2.example.com" }), url("https://mcp.example.com/mcp"), image({ JIRA_URL: JIRA, HTTPS_PROXY: "http://proxy.example.com" }), ...(agreed ? [] : [AT])]) {
        const r = await go(event, server);
        assert.deepEqual([r.kind, r.code], ["failed", TOKEN_MOVED], `${event.kind} ${trackerAddress(server)}`);
        assert.match(r.reason, /tracker on/);
        assert.equal(r.reason.includes(TOKEN), false);
      }
  }
});
