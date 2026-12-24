import { fail, OfficeError } from "../cli/project.ts";
import { TRACKER_CHECKING, TRACKER_MOVED } from "../hub/setup.ts";
import { printable } from "../runtime/hub-link.ts";
import type { MacClient, MacLinkFile, TrackerRecordsView } from "./mac.ts";

/**
 * tracker-records-kit-plans T9 (S7, E2): the member's 작업 기록 from the Mac, for the person or their claude.
 *
 * `~/.pazmo/bin/pazmo-office tracker on|off|status|guide [--project <name or id>]` on the Mac runs `container tracker
 * <action>` in the Office container, which asks the Hub over this Mac's connection (the Mac token in mac-link.json):
 * `on` and `off` turn the member's own switch, the same one as the 작업 기록 연동 page's 내 설정; `status` says it;
 * `guide` prints a project's 기록 안내 글 (every project's without --project), read only. The lines are what the person
 * (or their claude, word for word) reads; the first line of `on` is E2's `작업 기록을 켰습니다.`. No token is read,
 * asked for or printed here: it goes in only with `tracker login` and `tracker on`, from the Mac.
 *
 * easy-tracker-setup T4 (E3~E5, E8): `setup` is for the Mac's own command, not a person: what `tracker on` and the install
 * line need to know before they ask, as `name=value` lines (`setupLines`). It changes nothing.
 *
 * easy-tracker-setup T5 (E10, S1): `projects` and `key --project <name or id> --key <KEY>` are for the person's claude:
 * the projects' keys, as JSON, and a [저장] of one of them as this Mac's member (`trackerKeys`). The Hub decides who may;
 * asking the person first is the claude guide's rule.
 *
 * easy-tracker-setup T6 (E12): whether the token may still go to the Hub's address is this Office's to know (`tokenAgreed`),
 * so `status`, `on` and `setup` say it right after the admin's change, before the Hub has heard it from the Office.
 */

export type TrackerSwitchAction = "on" | "off" | "status" | "guide" | "setup";
export type TrackerKeyAction = "projects" | "key";
export const TRACKER_KEY_ACTIONS: readonly string[] = ["projects", "key"];
export const TRACKER_SWITCH_ACTIONS: readonly string[] = ["on", "off", "status", "guide", "setup", ...TRACKER_KEY_ACTIONS];

/** E2: what the person hears once the switch is on, and once it is off. */
export const TRACKER_TURNED_ON = "작업 기록을 켰습니다.";
export const TRACKER_TURNED_OFF = "작업 기록을 껐습니다.";
/** The 작업 기록 연동 page's own words: the switch's label, and a hub without a server. */
const ON_LABEL = "작업 기록 켜짐";
const OFF_LABEL = "작업 기록 꺼짐";
/** Why nobody records on this Hub, as its page begins it: 직접 입력 without a server, or a picked tracker without its address (E14). */
const noServer = (view: Pick<TrackerRecordsView, "emptyAddress">) =>
  `${view.emptyAddress ? `${view.emptyAddress} 주소가` : "트래커 MCP 서버가"} 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다.`;
const OFF_WHAT = "이제 내 이름으로는 트래커에 아무것도 남지 않습니다.";
const NO_GUIDE = "기록 안내 글이 없습니다. 이 프로젝트의 일은 기록하지 않습니다. 작업 기록 연동 페이지에서 Jira 프로젝트 키(직접 입력이면 기록 안내 글)를 넣어야 합니다.";

export type TrackerSwitchDeps = {
  link: () => MacLinkFile | null;
  client: (file: MacLinkFile) => Pick<MacClient, "trackerRecords" | "setTrackerRecords">;
  /** Whether this Office holds a tracker token, for `setup`; it is not read out. */
  tokenInPlace?: () => boolean;
  /** Whether that token may go to the Hub's tracker as it is now (src/team/tracker-token.ts); null when nobody can say. */
  tokenAgreed?: (file: MacLinkFile) => Promise<boolean | null>;
};

const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : undefined;

/** What a failure says of the request it ended: to a Hub that does not know it, and to one that gave no answer. */
type Asked = { old: string; unreachable: string };
const askedSwitch = (hub: string, changing: boolean): Asked => ({
  old: changing
    ? "허브가 아직 Mac에서 작업 기록 켜고 끄기를 모르는 버전입니다. 허브의 작업 기록 연동 페이지에서 바꾸세요."
    : "허브가 아직 Mac에 작업 기록을 알려 주지 않는 버전입니다. 허브의 작업 기록 연동 페이지에서 보세요.",
  unreachable: `허브(${hub})에 닿지 않아 ${changing ? "아무것도 바꾸지 않았습니다" : "작업 기록을 읽지 못했습니다"}. 네트워크와 VPN을 확인한 뒤 다시 실행하세요.`,
});
const KEYS_OLD =
  "허브가 아직 Mac에서 프로젝트 키를 보고 바꾸는 일을 모르는 버전입니다. 허브의 작업 기록 연동 페이지에서 바꾸세요. 거기에 Jira 프로젝트 키 칸이 없으면 허브 관리자에게 알리세요.";

/** Why the Hub did not answer, in one line that says what to do. */
function hubFailure(error: unknown, hub: string, asked: Asked): OfficeError {
  // hubCall names a body that is not JSON by its status (a page of a Hub that does not have the route).
  const page = error instanceof Error ? /^HUB_BAD_RESPONSE_(\d{3})$/.exec(error.message) : null;
  const status = statusOf(error) ?? (page?.[1] === "404" ? 404 : undefined);
  if ((page || (error instanceof OfficeError && error.code === "HUB_BAD_RESPONSE")) && status !== 404)
    return new OfficeError("HUB_BAD_RESPONSE", `허브(${hub})의 답을 이해하지 못했습니다. 허브의 /mac에서 이 Mac의 Office가 허브와 같은 버전이 되면 다시 실행하세요.`);
  if (status === 401)
    return new OfficeError("MAC_REVOKED", "허브에서 이 Mac 연결이 해제됐습니다. 허브의 /mac에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요.");
  // A Hub from before T9 has no such route (its bare 404), and a Hub without the Story board none of the tracker's.
  if (status === 404)
    return new OfficeError("HUB_TOO_OLD", asked.old);
  if (status !== undefined) {
    const message = error instanceof Error ? printable(error.message).trim() : "";
    const code = typeof (error as { code?: unknown }).code === "string" ? printable((error as { code: string }).code) : `HUB_${status}`;
    return new OfficeError(code, message && !/^HUB_/.test(message) ? message : `허브가 요청을 거절했습니다(${status}).`);
  }
  return new OfficeError("HUB_UNREACHABLE", asked.unreachable);
}

/** The 작업 기록 연결됨 row as `mac status` says it (a pass is the row's own text, else `아직` and the command). */
function rowLines(view: TrackerRecordsView): string[] {
  const row = view.tracker;
  if (!row) return [];
  if (row.state === "pass") return [row.text];
  return [`${row.label}: ${row.state === "checking" ? "확인 중" : "아직"}: ${row.text}`, ...(row.command ? [`  ${row.command}`] : [])];
}

/** What the person reads after on, off or status. */
function switchLines(action: "on" | "off" | "status", view: TrackerRecordsView): string[] {
  if (action === "off") return [TRACKER_TURNED_OFF, OFF_WHAT];
  const lines = [action === "on" ? TRACKER_TURNED_ON : view.recordsOn ? ON_LABEL : OFF_LABEL];
  if (!view.server) return [...lines, noServer(view)];
  // Off, the token does not matter for this member's records; on, a token that does not work skips them (H4).
  if (view.recordsOn) lines.push(...rowLines(view));
  return lines;
}

/**
 * What the Mac's command reads before it asks (src/hub/installer.ts `tracker_told`). `state` is
 * - `none`: the Hub has no tracker; `connected`: the member's token works (작업 기록 연결됨);
 * - `waiting`: the switch is on and this Office holds a token that nobody could check yet (the tracker did not answer):
 *   the Office checks it by itself, so there is nothing to ask;
 * - `open`: there is something to ask, also of a token that worked until the Hub's address changed (E12). Then, for a tracker the Hub picked by name, its `label`, its `address`, that
 *   address as the question shows it (`host`) and the page where a person makes a token (`page`).
 * Each value is one line without a control character (`parseConnection`, `parseRow`).
 */
function setupLines(view: TrackerRecordsView, tokenInPlace: boolean): string[] {
  const on = `switch=${view.recordsOn ? "on" : "off"}`;
  if (!view.server) return ["state=none", on];
  if (view.tracker?.state === "pass") return ["state=connected", on, `row=${view.tracker.text}`];
  // The row of a token the tracker refused, or of none, says the command that puts one in.
  if (view.recordsOn && tokenInPlace && !view.tracker?.command && view.tracker?.text !== TRACKER_MOVED) return ["state=waiting", on];
  const c = view.connection;
  return ["state=open", on, ...(c ? [`label=${c.label}`, `address=${c.address}`, `host=${c.address.replace(/^https:\/\//, "")}`, `page=${c.tokenPage}`] : [])];
}

/**
 * E12: the view with what this Office knows of its own token: one that may not go to the Hub's address is said so whatever
 * the Hub still shows, and one that may again (the address came back) is being checked, not waiting for an answer.
 */
function withAgreement(view: TrackerRecordsView, agreed: boolean | null): TrackerRecordsView {
  if (!view.tracker || agreed === null || agreed === (view.tracker.text !== TRACKER_MOVED)) return view;
  const { key, label } = view.tracker;
  return { ...view, tracker: agreed ? { key, label, state: "checking", text: TRACKER_CHECKING } : { key, label, state: "wait", text: TRACKER_MOVED } };
}

/** The one project `named` names: by id, then by its one exact name; else a refusal with those to pick from. */
function projectNamed<P extends { id: string; name: string }>(projects: P[], named: string): P {
  const byName = projects.filter((p) => p.name === named);
  const one = projects.find((p) => p.id === named) ?? (byName.length === 1 ? byName[0] : null);
  return (
    one ??
    fail(
      "TRACKER_PROJECT",
      byName.length > 1
        ? `허브에 이름이 ${printable(named)}인 프로젝트가 여럿입니다(id: ${byName.map((p) => p.id).join(", ")}). --project에 프로젝트 id를 준 뒤 다시 실행하세요.`
        : `허브에 프로젝트 ${printable(named)}가 없습니다(프로젝트: ${projects.map((p) => p.name).join(", ") || "없음"}). --project를 고친 뒤 다시 실행하세요.`,
    )
  );
}

/** The projects' 기록 안내 글, or the one `project` names. */
function guideLines(view: TrackerRecordsView, project: string | undefined): string[] {
  const shown = project === undefined ? view.projects : [projectNamed(view.projects, project)];
  if (!shown.length) return ["허브에 프로젝트가 없습니다."];
  const lines: string[] = [];
  for (const p of shown) {
    if (lines.length) lines.push("");
    if (p.guide === null || p.guide.trim() === "") lines.push(`${p.name}: ${NO_GUIDE}`);
    else lines.push(`${p.name} 기록 안내 글:`, ...p.guide.split("\n"));
  }
  if (!view.server) lines.push("", noServer(view));
  return lines;
}

const linked = (d: { link: () => MacLinkFile | null }): MacLinkFile =>
  d.link() ?? fail("MAC_NOT_CONNECTED", "이 Mac은 아직 허브에 연결되지 않았습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요.");

/**
 * `container tracker <action>` (T9): the lines the Mac's `tracker on|off|status|guide` prints. A refusal is an
 * OfficeError (`{"code","error"}` on the error stream): MAC_NOT_CONNECTED, MAC_REVOKED, HUB_TOO_OLD, HUB_UNREACHABLE,
 * HUB_BAD_RESPONSE, TRACKER_PROJECT, or the Hub's own.
 */
export async function trackerSwitch(action: TrackerSwitchAction, o: { project?: string }, d: TrackerSwitchDeps): Promise<string[]> {
  if (o.project !== undefined && action !== "guide") fail("ARGUMENT", "--project는 tracker guide에만 씁니다.");
  const file = linked(d);
  const client = d.client(file);
  const changing = action === "on" || action === "off";
  let view: TrackerRecordsView;
  try {
    view = changing ? await client.setTrackerRecords(action === "on") : await client.trackerRecords();
  } catch (error) {
    throw hubFailure(error, file.hub, askedSwitch(file.hub, changing));
  }
  if (view.server && (action === "status" || action === "on" || action === "setup")) view = withAgreement(view, (await d.tokenAgreed?.(file)) ?? null);
  if (action === "setup") return setupLines(view, d.tokenInPlace?.() ?? false);
  return action === "guide" ? guideLines(view, o.project) : switchLines(action, view);
}

export type TrackerKeysDeps = {
  link: () => MacLinkFile | null;
  client: (file: MacLinkFile) => Pick<MacClient, "trackerKeys" | "saveTrackerKey">;
};

/**
 * `container tracker projects|key` (easy-tracker-setup T5, E10). `projects` prints one line of JSON: `off` (why keys are
 * not used now, else null) and each project's id, name, key ("" for none), check, may and editors, as the 작업 기록 연동
 * page shows them to this member. `key` saves one and prints E10's line. Its refusals, before anything is saved:
 * TRACKER_NO_KEYS (직접 입력, or no address yet), TRACKER_PROJECT, FORBIDDEN (it names who can), the Hub's own INVALID.
 */
export async function trackerKeys(action: TrackerKeyAction, o: { project?: string; key?: string }, d: TrackerKeysDeps): Promise<string[]> {
  if (action === "projects" ? o.project !== undefined || o.key !== undefined : !o.project || !o.key)
    fail("ARGUMENT", action === "projects" ? "tracker projects takes no option." : "tracker key needs --project <name or id> and --key <project key>.");
  const file = linked(d);
  const client = d.client(file);
  const asked = async <T>(run: Promise<T>, unreachable: string): Promise<T> => {
    try {
      return await run;
    } catch (error) {
      throw hubFailure(error, file.hub, { old: KEYS_OLD, unreachable });
    }
  };
  const view = await asked(
    client.trackerKeys(),
    `허브(${file.hub})에 닿지 않아 ${action === "key" ? "아무것도 바꾸지 않았습니다" : "프로젝트 키를 읽지 못했습니다"}. 네트워크와 VPN을 확인한 뒤 다시 실행하세요.`,
  );
  if (action === "projects") return [JSON.stringify(view)];
  if (view.off !== null) fail("TRACKER_NO_KEYS", view.off);
  const project = projectNamed(view.projects, o.project!);
  if (!project.may) fail("FORBIDDEN", project.editors ?? "이 프로젝트의 키를 바꿀 수 없습니다.");
  const key = await asked(
    client.saveTrackerKey(project.id, o.key!),
    `허브(${file.hub})의 답을 받지 못했습니다. 저장됐는지는 ~/.pazmo/bin/pazmo-office tracker projects 로 보세요.`,
  );
  return [`저장했습니다: ${project.name} → ${key}`];
}
