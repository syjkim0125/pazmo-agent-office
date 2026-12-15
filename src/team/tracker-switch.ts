import { fail, OfficeError } from "../cli/project.ts";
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
 * asked for or printed here: it goes in only with `tracker login`, in the Mac's own terminal.
 */

export type TrackerSwitchAction = "on" | "off" | "status" | "guide";
export const TRACKER_SWITCH_ACTIONS: readonly string[] = ["on", "off", "status", "guide"];

/** E2: what the person hears once the switch is on, and once it is off. */
export const TRACKER_TURNED_ON = "작업 기록을 켰습니다.";
export const TRACKER_TURNED_OFF = "작업 기록을 껐습니다.";
/** The 작업 기록 연동 page's own words: the switch's label, and a hub without a server. */
const ON_LABEL = "작업 기록 켜짐";
const OFF_LABEL = "작업 기록 꺼짐";
const NO_SERVER = "트래커 MCP 서버가 비어 있어 지금은 아무도 기록하지 않습니다. 허브 관리자가 작업 기록 연동 페이지에서 넣으면 기록합니다.";
const OFF_WHAT = "이제 내 이름으로는 트래커에 아무것도 남지 않습니다.";
const NO_GUIDE = "기록 안내 글이 없습니다. 이 프로젝트의 일은 기록하지 않습니다. 허브 관리자에게 작업 기록 연동 페이지에서 넣어 달라고 하세요.";

export type TrackerSwitchDeps = {
  link: () => MacLinkFile | null;
  client: (file: MacLinkFile) => Pick<MacClient, "trackerRecords" | "setTrackerRecords">;
};

const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : undefined;

/** Why the Hub did not answer, in one line that says what to do. */
function hubFailure(error: unknown, hub: string, changing: boolean): OfficeError {
  // hubCall names a body that is not JSON by its status (a page of a Hub that does not have the route).
  const page = error instanceof Error ? /^HUB_BAD_RESPONSE_(\d{3})$/.exec(error.message) : null;
  const status = statusOf(error) ?? (page?.[1] === "404" ? 404 : undefined);
  if ((page || (error instanceof OfficeError && error.code === "HUB_BAD_RESPONSE")) && status !== 404)
    return new OfficeError("HUB_BAD_RESPONSE", `허브(${hub})의 답을 이해하지 못했습니다. 허브의 /mac에서 이 Mac의 Office가 허브와 같은 버전이 되면 다시 실행하세요.`);
  if (status === 401)
    return new OfficeError("MAC_REVOKED", "허브에서 이 Mac 연결이 해제됐습니다. 허브의 /mac에 있는 설치 명령을 Mac 터미널에서 다시 실행하세요.");
  // A Hub from before T9 has no such route (its bare 404), and a Hub without the Story board none of the tracker's.
  if (status === 404)
    return new OfficeError(
      "HUB_TOO_OLD",
      changing
        ? "허브가 아직 Mac에서 작업 기록 켜고 끄기를 모르는 버전입니다. 허브의 작업 기록 연동 페이지에서 바꾸세요."
        : "허브가 아직 Mac에 작업 기록을 알려 주지 않는 버전입니다. 허브의 작업 기록 연동 페이지에서 보세요.",
    );
  if (status !== undefined) {
    const message = error instanceof Error ? printable(error.message).trim() : "";
    const code = typeof (error as { code?: unknown }).code === "string" ? printable((error as { code: string }).code) : `HUB_${status}`;
    return new OfficeError(code, message && !/^HUB_/.test(message) ? message : `허브가 요청을 거절했습니다(${status}).`);
  }
  return new OfficeError(
    "HUB_UNREACHABLE",
    `허브(${hub})에 닿지 않아 ${changing ? "아무것도 바꾸지 않았습니다" : "작업 기록을 읽지 못했습니다"}. 네트워크와 VPN을 확인한 뒤 다시 실행하세요.`,
  );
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
  if (!view.server) return [...lines, NO_SERVER];
  // Off, the token does not matter for this member's records; on, a token that does not work skips them (H4).
  if (view.recordsOn) lines.push(...rowLines(view));
  return lines;
}

/** The projects' 기록 안내 글, or the one `project` names (by id, then by its one exact name). */
function guideLines(view: TrackerRecordsView, project: string | undefined): string[] {
  const names = view.projects.map((p) => p.name).join(", ");
  let shown = view.projects;
  if (project !== undefined) {
    const byName = view.projects.filter((p) => p.name === project);
    const one = view.projects.find((p) => p.id === project) ?? (byName.length === 1 ? byName[0] : null);
    if (!one)
      fail(
        "TRACKER_PROJECT",
        byName.length > 1
          ? `허브에 이름이 ${printable(project)}인 프로젝트가 여럿입니다. --project에 프로젝트 id를 준 뒤 다시 실행하세요.`
          : `허브에 프로젝트 ${printable(project)}가 없습니다(프로젝트: ${names || "없음"}). --project를 고친 뒤 다시 실행하세요.`,
      );
    shown = [one];
  }
  if (!shown.length) return ["허브에 프로젝트가 없습니다."];
  const lines: string[] = [];
  for (const p of shown) {
    if (lines.length) lines.push("");
    if (p.guide === null || p.guide.trim() === "") lines.push(`${p.name}: ${NO_GUIDE}`);
    else lines.push(`${p.name} 기록 안내 글:`, ...p.guide.split("\n"));
  }
  if (!view.server) lines.push("", NO_SERVER);
  return lines;
}

/**
 * `container tracker <action>` (T9): the lines the Mac's `tracker on|off|status|guide` prints. A refusal is an
 * OfficeError (`{"code","error"}` on the error stream): MAC_NOT_CONNECTED, MAC_REVOKED, HUB_TOO_OLD, HUB_UNREACHABLE,
 * HUB_BAD_RESPONSE, TRACKER_PROJECT, or the Hub's own.
 */
export async function trackerSwitch(action: TrackerSwitchAction, o: { project?: string }, d: TrackerSwitchDeps): Promise<string[]> {
  if (o.project !== undefined && action !== "guide") fail("ARGUMENT", "--project는 tracker guide에만 씁니다.");
  const file = d.link();
  if (!file)
    fail("MAC_NOT_CONNECTED", "이 Mac은 아직 허브에 연결되지 않았습니다. 허브의 /mac 화면에 있는 설치 명령을 Mac 터미널에서 실행하세요.");
  const client = d.client(file);
  const changing = action === "on" || action === "off";
  let view: TrackerRecordsView;
  try {
    view = changing ? await client.setTrackerRecords(action === "on") : await client.trackerRecords();
  } catch (error) {
    throw hubFailure(error, file.hub, changing);
  }
  return action === "guide" ? guideLines(view, o.project) : switchLines(action, view);
}

