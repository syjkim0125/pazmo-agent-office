import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// What Claude Code keeps on a Mac about the pazmo-office plugin (claude-plugin-installs-office T6, D12), in the shape
// `claude plugin install pazmo-office@pazmo-agent-office` (Claude Code 2.1) writes it under a HOME: the installed copy
// under ~/.claude/plugins/cache, its record in ~/.claude/plugins/installed_plugins.json and its switch in
// ~/.claude/settings.json; an organization's plugin is a record of scope "managed", and its settings come down to
// ~/.claude/remote-settings.json. The install line, the start script at login and `mac connect` read these.

export const OFFICE_PLUGIN = "pazmo-office@pazmo-agent-office";
export const GUIDES = ["pazmo-hub-upload", "pazmo-hub-finish"];

const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const json = (path, value) => put(path, `${JSON.stringify(value, null, 2)}\n`);

/** The installed copy's folder, as Claude Code names it. */
export const pluginCopy = (home) => join(home, ".claude", "plugins", "cache", "pazmo-agent-office", "pazmo-office", "3faef6895dec");

/**
 * The plugin installed under `home`. `scope`: user, managed or project. `enabled`: this user's switch in settings.json
 * (true unless given; undefined: no settings.json). `guides`: the guide skills the installed copy holds. `remote`: the organization's switch
 * (undefined: none). `installPath`: the record's path, when not the copy's own.
 */
export function claudePlugin(home, options = {}) {
  const { scope = "user", guides = GUIDES, remote, installPath } = options;
  const enabled = "enabled" in options ? options.enabled : true;
  const copy = pluginCopy(home);
  put(join(copy, "skills", "office-install", "SKILL.md"), "---\nname: office-install\ndescription: test\n---\n");
  for (const guide of guides) put(join(copy, "skills", guide, "SKILL.md"), `---\nname: ${guide}\ndescription: the plugin's\n---\n`);
  json(join(home, ".claude", "plugins", "installed_plugins.json"), {
    version: 2,
    plugins: {
      "eli5@claude-community": [{ scope: "user", installPath: join(home, ".claude", "plugins", "cache", "claude-community", "eli5", "1.0.0"), version: "1.0.0" }],
      [OFFICE_PLUGIN]: [
        {
          scope,
          installPath: installPath ?? copy,
          version: "3faef6895dec",
          installedAt: "2026-12-14T01:49:03.976Z",
          lastUpdated: "2026-12-14T01:49:03.976Z",
          gitCommitSha: "3faef6895dec9b94a15a31bc8c8943e606d05c0a",
          ...(scope === "project" ? { projectPath: join(home, "work", "app-be") } : {}),
        },
      ],
    },
  });
  if (enabled !== undefined) json(join(home, ".claude", "settings.json"), { enabledPlugins: { "eli5@claude-community": true, [OFFICE_PLUGIN]: enabled }, theme: null });
  if (remote !== undefined) json(join(home, ".claude", "remote-settings.json"), { enabledPlugins: { [OFFICE_PLUGIN]: remote } });
}

/**
 * The cases of the rule, each with which guides count as the plugin's: the plugin turned on for this user in every
 * folder, or by the organization, with its copy holding the guide. Anything else leaves the guides as they were.
 */
export const PLUGIN_CASES = [
  { what: "installed for this user and turned on", setup: (h) => claudePlugin(h), counts: GUIDES },
  { what: "turned on by the organization (scope managed)", setup: (h) => claudePlugin(h, { scope: "managed", enabled: undefined, remote: true }), counts: GUIDES },
  { what: "an organization's record without settings of its own here", setup: (h) => claudePlugin(h, { scope: "managed", enabled: undefined }), counts: GUIDES },
  { what: "an installed copy that holds only the upload guide", setup: (h) => claudePlugin(h, { guides: ["pazmo-hub-upload"] }), counts: ["pazmo-hub-upload"] },
  { what: "turned off by this user", setup: (h) => claudePlugin(h, { enabled: false }), counts: [] },
  { what: "not switched on in settings.json", setup: (h) => claudePlugin(h, { enabled: undefined }), counts: [] },
  { what: "turned off by the organization", setup: (h) => claudePlugin(h, { remote: false }), counts: [] },
  { what: "the organization's, turned off by it", setup: (h) => claudePlugin(h, { scope: "managed", enabled: undefined, remote: false }), counts: [] },
  { what: "installed for one project only", setup: (h) => claudePlugin(h, { scope: "project", enabled: undefined }), counts: [] },
  { what: "an installed copy from before the guides", setup: (h) => claudePlugin(h, { guides: [] }), counts: [] },
  { what: "a record whose path is not absolute", setup: (h) => claudePlugin(h, { installPath: "plugins/cache/pazmo-office" }), counts: [] },
  {
    what: "a record Claude Code was writing (not JSON)",
    setup: (h) => {
      claudePlugin(h);
      put(join(h, ".claude", "plugins", "installed_plugins.json"), `{"version":2,"plugins":{"${OFFICE_PLUGIN}":[{"scope":"user","installPath":"${pluginCopy(h)}"`);
    },
    counts: [],
  },
  { what: "no Claude Code here", setup: () => {}, counts: [] },
];
