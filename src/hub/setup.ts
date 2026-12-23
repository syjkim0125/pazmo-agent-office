/**
 * The setup check of a member (Story hub-setup-first): four rows a member must pass before the hub opens its other
 * pages. Pure: the store reads the facts and decides with `setupRows`, the /mac page writes the same rows.
 */

/** The member's newest live Mac as the store reads it; `state` is "off" when its last heartbeat is older than the limit. */
export type SetupMac = {
  id: string;
  name: string;
  state: "working" | "idle" | "limited" | "locked" | "off";
  detail: string | null;
  lastSeen: number | null;
  createdAt: number;
};
export type SetupFacts = {
  mac: SetupMac | null;
  /** Every repo the member owns, and whether that Mac minted a live link to it. */
  repos: { name: string; linked: boolean }[];
  /** The newest Mac paired within this long and not heard from yet is still starting its Office. */
  starting: boolean;
  /** A Mac this member allowed has not taken its answer yet: its terminal is about to connect it (mac-page-one-way E2). */
  pending?: boolean;
  /** The hub's install line: what the 실행기 준비됨 row gives to run when that fixes it. */
  install?: string | null;
};
export type SetupRowState = "pass" | "wait" | "checking";
export type SetupRow = { key: "mac" | "office" | "runners" | "repos" | "tracker"; label: string; state: SetupRowState; text: string; command?: string };
export type SetupView = {
  rows: SetupRow[];
  /** All four rows pass now. */
  ready: boolean;
  /** An admin let this member use the hub without the check. */
  exempt: boolean;
  /** The member passed the check with the Mac they have now (kept while that Mac is off). */
  verified: boolean;
  /** The member may use the hub: exempt, verified, or ready now. */
  passed: boolean;
  /**
   * tracker-records-kit-plans S6, E2: the fifth row 작업 기록 연결됨, only on a hub with a tracker MCP server. It is shown
   * beside the four and never counts in `ready` or `passed` (D18): the hub opens without a tracker token.
   */
  tracker?: SetupRow | null;
};

/** A limited heartbeat's detail: the runners and why (docs/stories/office-in-container.md D8). The team Office in its
 * image says `claude: image|login|ca|network|not_ready` (and `limit`, `billing`); an Office installed the earlier way
 * may still say `codex: …`, `not_ready` or anything else until its Mac runs the install line again (E4). */
const RUNNER_DETAIL = /^([a-z0-9_.-]+(?:, [a-z0-9_.-]+)*): (limit|billing|login|not_ready|image|ca|network)$/;

/** Why a resting Mac's runners are not ready, in the row's words, from its heartbeat detail; `command` is the install
 * line wherever running it again fixes that (E5): it gets the Office image again, logs in to Claude again, and hands
 * the Mac's company certificate to the Office again. */
export function runnerReason(state: "limited" | "locked", detail: string | null, install?: string | null): { text: string; command?: string } {
  if (state === "locked") return { text: "Office가 일을 받지 않는 상태로 켜져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요." };
  const why = runnerProblem(detail);
  if (why.then === "limit") return { text: `${why.text} 한도가 풀리면 통과합니다.` };
  if (why.then === "billing") return { text: why.text };
  if (why.then === "network") return { text: `${why.text} Mac의 네트워크가 연결되면 통과합니다.` };
  return install ? { text: `${why.text} Mac 터미널에서 아래 설치 명령을 다시 실행하세요.`, command: install } : { text: `${why.text} Mac 터미널에서 설치 명령을 다시 실행하세요.` };
}

/** What is wrong with a resting Mac's runners, in one sentence of the 실행기 준비됨 row, from its heartbeat detail. `then`
 * says what makes it pass: running the install line again (`install`), the network, the usage limit or billing. The
 * Task screen's 쉬는 중 line (story-pages `waitText`, office-in-container H6) says the same sentence. */
export function runnerProblem(detail: string | null): { text: string; then: "install" | "network" | "limit" | "billing" } {
  const hit = detail === null ? null : RUNNER_DETAIL.exec(detail);
  const runners = hit ? hit[1] : detail === "not_ready" ? "claude" : null;
  const kind = hit ? hit[2] : detail === "not_ready" ? "not_ready" : null;
  if (runners && kind === "limit") return { text: `${runners} 사용 한도에 걸렸습니다.`, then: "limit" };
  if (runners && kind === "billing") return { text: `${runners} 결제나 요금제 확인이 필요합니다.`, then: "billing" };
  if (runners && kind === "network") return { text: "Claude에 연결하지 못합니다.", then: "network" };
  const install = (text: string) => ({ text, then: "install" as const });
  if (kind === "image") return install("Office 이미지가 없습니다.");
  if (kind === "ca") return install("회사 인증서가 없어 Claude에 연결하지 못합니다.");
  if (runners === "claude" && kind === "login") return install("claude 토큰이 없거나 만료됐습니다.");
  if (runners && kind === "login") return install(`${runners} 로그인이 필요합니다.`);
  if (runners && kind === "not_ready") return install(`${runners} 실행기가 준비되지 않았습니다.`);
  return install(detail ? `실행기가 준비되지 않았습니다(${detail}).` : "실행기가 준비되지 않았습니다.");
}

/** The four rows, each passing only when the one before it does (a later row says what it waits for). */
export function setupRows(f: SetupFacts): SetupRow[] {
  // The allowed Mac takes the place of one that is off or resting; one that works stays the one shown until then.
  const connecting = !!f.pending && f.mac?.state !== "working" && f.mac?.state !== "idle";
  const mac = connecting ? null : f.mac;
  const macRow: SetupRow = mac
    ? { key: "mac", label: "Mac 연결됨", state: "pass", text: `Mac 연결됨: ${mac.name}` }
    : connecting
      ? { key: "mac", label: "Mac 연결됨", state: "checking", text: "허용했습니다. Mac 터미널이 이어서 연결하는 중입니다." }
      : { key: "mac", label: "Mac 연결됨", state: "wait", text: "연결된 Mac이 없습니다. 위의 한 줄을 Mac 터미널에서 실행하고 이 Mac을 허용하세요." };
  const on = !!mac && mac.state !== "off";
  const officeRow: SetupRow = !mac
    ? { key: "office", label: "Office 켜짐", state: connecting ? "checking" : "wait", text: "Mac을 연결하면 확인합니다." }
    : on
      ? { key: "office", label: "Office 켜짐", state: "pass", text: "Office 켜짐" }
      : mac.lastSeen === null && f.starting
        ? { key: "office", label: "Office 켜짐", state: "checking", text: "Office가 켜지기를 기다리는 중입니다." }
        : { key: "office", label: "Office 켜짐", state: "wait", text: "Office가 꺼져 있습니다. Mac 터미널에서 설치 명령을 다시 실행하세요." };
  const earlier = (key: SetupRow["key"], label: string): SetupRow =>
    officeRow.state === "checking"
      ? { key, label, state: "checking", text: "Office가 켜지면 확인합니다." }
      : { key, label, state: "wait", text: mac ? "Office가 켜지면 확인합니다." : "Mac을 연결하면 확인합니다." };
  let runnersRow: SetupRow;
  if (!mac || mac.state === "off") runnersRow = earlier("runners", "실행기 준비됨");
  else if (mac.state === "idle" || mac.state === "working") runnersRow = { key: "runners", label: "실행기 준비됨", state: "pass", text: "실행기 준비됨" };
  else {
    const why = runnerReason(mac.state, mac.detail, f.install);
    runnersRow = { key: "runners", label: "실행기 준비됨", state: "wait", text: why.text, ...(why.command ? { command: why.command } : {}) };
  }
  const names = (list: { name: string }[]) => list.map((r) => r.name).join(", ");
  const missing = f.repos.filter((r) => !r.linked);
  const reposRow: SetupRow =
    f.repos.length === 0
      ? { key: "repos", label: "담당 레포 연결됨", state: "pass", text: "담당 레포 없음" }
      : !on || !mac
        ? { ...earlier("repos", "담당 레포 연결됨"), text: `${earlier("repos", "").text} 담당 레포: ${names(f.repos)}` }
        : missing.length === 0
          ? { key: "repos", label: "담당 레포 연결됨", state: "pass", text: `담당 레포 연결됨(${names(f.repos)})` }
          : { key: "repos", label: "담당 레포 연결됨", state: "wait", text: `아직 연결되지 않은 레포: ${names(missing)}. Office가 레포를 내려받는 중이면 곧 바뀝니다.` };
  return [macRow, officeRow, runnersRow, reposRow];
}

/** The Mac command that puts a member's tracker token in their Office (tracker-store TRACKER_LOGIN; kept here so the
 * setup rows import nothing of the store). */
export const TRACKER_LOGIN_COMMAND = "~/.pazmo/bin/pazmo-office tracker login";
/** What the Hub last heard of the member's tracker token from their Office (tracker-store `token`). */
export type SetupTrackerToken = { state: "unknown" | "ok" | "refused" | "missing" | "moved"; user: string | null };
/** easy-tracker-setup E12: the Hub's tracker is at another address than the one the member agreed to for their token. */
export const TRACKER_MOVED = "허브의 트래커 주소가 바뀌었습니다. 이어서 기록하려면 터미널에서 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.";
/** The row while the member's Office looks at their token. */
export const TRACKER_CHECKING = "Office가 트래커 토큰을 확인하는 중입니다.";

/**
 * tracker-records-kit-plans S6, E2 (T5): the row 작업 기록 연결됨, for a hub with a tracker MCP server, after the four
 * rows it is shown with. It says what the member's Office last found of its token (the Office checks it at `tracker
 * login`, when the hub's tracker settings change and every few hours), whatever the Office's state now: the token
 * stays in the Office's data. Until an Office has said, it waits on the Mac and the Office as a later row does.
 */
export function trackerRow(token: SetupTrackerToken, rows: SetupRow[]): SetupRow {
  const label = "작업 기록 연결됨";
  const key = "tracker" as const;
  if (token.state === "ok") return { key, label, state: "pass", text: `${label}: ${token.user ?? ""}`.trimEnd() };
  if (token.state === "refused")
    return { key, label, state: "wait", text: "트래커가 이 토큰을 받지 않습니다. 다시 넣으세요.", command: TRACKER_LOGIN_COMMAND };
  if (token.state === "missing")
    return { key, label, state: "wait", text: "이 Mac의 Office에 트래커 토큰이 없습니다. 넣으세요.", command: TRACKER_LOGIN_COMMAND };
  // The sentence names its command itself, so the row has none beside it.
  if (token.state === "moved") return { key, label, state: "wait", text: TRACKER_MOVED };
  const mac = rows.find((r) => r.key === "mac");
  const office = rows.find((r) => r.key === "office");
  if (mac?.state !== "pass") return { key, label, state: mac?.state === "checking" ? "checking" : "wait", text: "Mac을 연결하면 확인합니다." };
  if (office?.state === "pass") return { key, label, state: "checking", text: TRACKER_CHECKING };
  return { key, label, state: office?.state === "checking" ? "checking" : "wait", text: "Office가 켜지면 확인합니다." };
}
