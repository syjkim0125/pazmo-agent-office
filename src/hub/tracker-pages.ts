/**
 * tracker-records-kit-plans T1, E1: the 작업 기록 연동 page. Every member sees their own 작업 기록 switch and the team
 * settings; only an admin gets the team form and its [저장] (H7), everyone else reads the same values. No script; every
 * value goes through `esc`. The token is never asked for here (E9): the page names the Mac command that takes it.
 *
 * easy-tracker-setup T1 (E1, E2, E7): the admin picks a 트래커, and only that choice's fields show (radio buttons and
 * CSS, `pages.ts`): a preset asks for its address, 직접 입력 for the fields the page had before. On a preset each project
 * has a form of its own for its key and 덧붙일 규칙, for those who hold the project (H2); everyone else reads it.
 */
import { csrfField, esc, layout, lns, say, teamTime, type Chrome } from "./pages.ts";
import type { Member } from "./store.ts";
import type { ProjectView } from "./story-store.ts";
import { PRESET_LIMITS, TRACKER_PRESETS, type TrackerChoice } from "./tracker-presets.ts";
import { TRACKER_LIMITS as L, TRACKER_LOGIN, projectKeyEditors, type TrackerDirect, type TrackerGuide, type TrackerKeyCheck, type TrackerProject, type TrackerTeam } from "./tracker-store.ts";

/** E1: the grey examples of the empty fields, word for word. */
export const TRACKER_PLACEHOLDERS = {
  server: "예: ghcr.io/어느-팀/tracker-mcp@sha256:… 또는 https://mcp.도구.com/…",
  settings: "예: JIRA_URL=https://jira.example.com",
  tokenName: "예: JIRA_PERSONAL_TOKEN (주소로 붙는 서버는 비워 두면 Authorization 헤더로 넘깁니다)",
  issueUrl: "예: https://jira.example.com/browse/{key}",
  guide: "예) 기획은 프로젝트 ABC의 Story, 레포 몫은 그 Story의 Task로 만들어 주세요. 시작일은 Target start, 끝난 날은 Target end 칸에 적고, 작업 시간은 log work로 남겨 주세요. 상태 이름: 할 일 → 진행 중 → 완료",
} as const;
/** easy-tracker-setup E1, E2: the examples of the fields a preset asks for. */
export const PRESET_PLACEHOLDERS = {
  baseUrl: "예: https://jira.example.com",
  key: "예: ABC",
  rules: "예) 컴포넌트는 Backend로 넣어 주세요.",
} as const;
export const TRACKER_SAVED = "저장했습니다.";

/** What the admin typed, given back with the reason when saving failed (the quality bar's 저장 실패: 입력 유지). */
export type TrackerTyped = { preset: string; baseUrl: string; server: string; settings: string; tokenName: string; issueUrl: string; guides: Record<string, string> };
/** What someone typed for one project, given back the same way. */
export type TrackerProjectTyped = { projectId: string; key: string; rules: string };
export type TrackerPageView = {
  team: TrackerTeam;
  /** What 직접 입력 holds, whichever tracker is picked. */
  guides: Map<string, TrackerGuide>;
  projects: ProjectView[];
  /** Each project's key and 덧붙일 규칙, and the projects whose key this member may set (H2). */
  keys: Map<string, TrackerProject>;
  mayKey: Set<string>;
  /** E11: what the savers' Offices found of the saved keys. */
  checks: Map<string, TrackerKeyCheck>;
  recordsOn: boolean;
  switchedAt: number | null;
};

const settingsText = (team: TrackerDirect) => team.settings.map((s) => `${s.name}=${s.value}`).join("\n");
const empty = '<span class="muted">비어 있음</span>';

/** E1 내 설정: the member's own switch, pressed when on, and what it does. */
function mine(csrf: string, v: TrackerPageView): string {
  const on = v.recordsOn;
  const sw = `<form class="inline" method="post" action="/me/tracker-records">${csrfField(csrf)}<input type="hidden" name="on" value="${on ? "0" : "1"}"><button class="switch" aria-pressed="${on}" aria-describedby="records-what"><span class="track" aria-hidden="true"></span><span>작업 기록 ${on ? "켜짐" : "꺼짐"}</span></button></form>`;
  const what = on
    ? "켜 두었습니다. 내 Office가 내가 시작한 기획과 내가 맡은 레포 몫을 트래커에 내 이름으로 기록합니다."
    : "꺼 두었습니다. 내 이름으로는 트래커에 아무것도 남지 않습니다. 켜면 내 Office가 내가 시작한 기획과 내가 맡은 레포 몫을 트래커에 내 이름으로 기록합니다.";
  const when = v.switchedAt === null ? "" : `<p class="muted">마지막으로 바꾼 때: ${esc(teamTime(v.switchedAt))}</p>`;
  return `<section aria-labelledby="mine-title"><h2 id="mine-title">내 설정</h2><div class="row">${sw}</div><p id="records-what">${say(what)}</p>${when}<p>${lns(
    "트래커 토큰은 허브에 넣지 않습니다.",
    `Mac 터미널에서 <code>${esc(TRACKER_LOGIN)}</code>을 실행해 넣으면 내 Mac의 Office에만 남습니다.`,
  )}</p></section>`;
}

const DIRECT = "직접 입력";
const labelOf = (choice: TrackerChoice) => (choice === "direct" ? DIRECT : TRACKER_PRESETS[choice].label);

/** The admin's form: the typed values when saving failed, the stored ones otherwise. */
function teamForm(csrf: string, v: TrackerPageView, typed: TrackerTyped | undefined): string {
  const value = typed ?? {
    preset: v.team.preset,
    baseUrl: v.team.baseUrl,
    server: v.team.direct.server,
    settings: settingsText(v.team.direct),
    tokenName: v.team.direct.tokenName,
    issueUrl: v.team.direct.issueUrl,
    guides: Object.fromEntries([...v.guides].map(([id, g]) => [id, g.guide])),
  };
  const P = TRACKER_PLACEHOLDERS;
  const guides = v.projects.length
    ? `<fieldset><legend>프로젝트마다 기록 안내 글</legend><p class="muted" id="guide-hint">${say(`기록용 claude가 이 글대로 트래커에 기록합니다. 어느 프로젝트의 이슈로, 어느 칸에, 어떤 상태 이름으로 남길지 적어주세요. 프로젝트마다 ${L.guide}자 이하입니다.`)}</p>${v.projects
        .map((p) => `<label>${esc(p.name)} 기록 안내 글<textarea class="fit long" name="guide-${esc(p.id)}" rows="4" maxlength="${L.guide}" placeholder="${esc(P.guide)}" aria-describedby="guide-hint">${esc(value.guides[p.id] ?? "")}</textarea></label>`)
        .join("")}</fieldset>`
    : `<p class="muted">${say("아직 프로젝트가 없습니다. 프로젝트를 만들면 여기서 프로젝트마다 기록 안내 글을 넣습니다.")}</p>`;
  const pick = value.preset === "direct" || !Object.hasOwn(TRACKER_PRESETS, value.preset) ? "direct" : value.preset;
  const choice = (id: string, label: string, what: string) =>
    `<label class="choice"><input type="radio" name="preset" value="${id}"${pick === id ? " checked" : ""}><span><b>${label}</b><span class="muted">${esc(what)}</span></span></label>`;
  const choices = `<fieldset class="choices"><legend>트래커</legend>${choice("jira", TRACKER_PRESETS.jira.label, "주소만 넣습니다. 개인 토큰을 쓰는 Jira(Data Center)입니다.")}${choice("direct", DIRECT, "다른 트래커를 쓰거나 설정을 직접 정할 때 고릅니다.")}</fieldset>`;
  const address = `<div class="pick pick-preset"><label>Jira 주소<input name="baseUrl" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(PRESET_PLACEHOLDERS.baseUrl)}" aria-describedby="base-hint" value="${esc(value.baseUrl)}"></label><p class="muted" id="base-hint">${say("비우면 모든 기록이 멈추고 일은 그대로 돕니다.")}</p></div>`;
  return `<form class="trackerform" method="post" action="/tracker">${csrfField(csrf)}${choices}${address}<div class="pick pick-direct"><label>트래커 MCP 서버<textarea class="fit" name="server" rows="2" maxlength="${L.server}" placeholder="${esc(P.server)}" aria-describedby="server-hint" spellcheck="false" autocapitalize="off">${esc(value.server)}</textarea></label><p class="muted" id="server-hint">${say("sha256 다이제스트로 고정한 컨테이너 이미지나 https:// 주소 하나입니다. 비우면 모든 기록이 멈추고 일은 그대로 돕니다.")}</p><label>서버 설정 <span class="muted">(비밀이 아닌 값, 한 줄에 하나)</span><textarea class="fit" name="settings" rows="3" placeholder="${esc(P.settings)}" aria-describedby="settings-hint" spellcheck="false" autocapitalize="off">${esc(value.settings)}</textarea></label><p class="muted" id="settings-hint">${say("이름=값 형식입니다. 토큰·비밀번호는 넣지 마세요. 각자 Mac에서 넣습니다.")}</p><label>토큰을 넘길 이름<textarea class="fit" name="tokenName" rows="2" maxlength="${L.tokenName}" placeholder="${esc(P.tokenName)}" spellcheck="false" autocapitalize="off">${esc(value.tokenName)}</textarea></label><label>이슈 주소<textarea class="fit" name="issueUrl" rows="2" maxlength="${L.issueUrl}" placeholder="${esc(P.issueUrl)}" aria-describedby="issue-url-hint" spellcheck="false" autocapitalize="off">${esc(value.issueUrl)}</textarea></label><p class="muted" id="issue-url-hint">${say("이슈 키가 들어갈 자리를 {key}로 적은 https:// 주소입니다. 적으면 기획 화면의 트래커 키가 그 이슈로 가는 링크가 되고, 비워 두면 키만 보입니다.")}</p>${guides}</div><button>저장</button></form>`;
}

const text = (t: string) => (t ? `<div class="kittext">${esc(t)}</div>` : empty);

/** Everyone else: the same values, read only, with no [저장]. */
function teamRead(v: TrackerPageView): string {
  const only = `<p class="muted">팀 설정은 허브 관리자만 바꿀 수 있습니다.</p>`;
  const tracker = `<dt>트래커</dt><dd>${esc(labelOf(v.team.preset))}</dd>`;
  if (v.team.preset !== "direct") return `${only}<dl class="readonly">${tracker}<dt>${esc(labelOf(v.team.preset))} 주소</dt><dd>${text(v.team.baseUrl)}</dd></dl>`;
  const guides = v.projects.length
    ? v.projects.map((p) => `<dt>${esc(p.name)} 기록 안내 글</dt><dd>${text(v.guides.get(p.id)?.guide ?? "")}</dd>`).join("")
    : `<dt>프로젝트마다 기록 안내 글</dt><dd>${empty}</dd>`;
  return `${only}<dl class="readonly">${tracker}<dt>트래커 MCP 서버</dt><dd>${text(v.team.server)}</dd><dt>서버 설정</dt><dd>${text(settingsText(v.team))}</dd><dt>토큰을 넘길 이름</dt><dd>${text(v.team.tokenName)}</dd><dt>이슈 주소</dt><dd>${text(v.team.issueUrl)}</dd>${guides}</dl>`;
}

const lastSaved = (by: { name: string } | null, at: number | null) => (by && at !== null ? `<p class="muted wrap">마지막 저장: ${esc(by.name)} · ${esc(teamTime(at))}</p>` : "");
const noteOf = (error: string | undefined, saved: boolean, id = "") =>
  error ? `<p class="alert" role="alert"${id ? ` id="${id}"` : ""}>${say(error)}</p>` : saved ? `<p class="saved" role="status"><b>${TRACKER_SAVED}</b></p>` : "";

/** E11, word for word: what is known of the saved `key`. The name is the tracker's, escaped where it is shown. */
export const keyCheckText = (key: string, c: TrackerKeyCheck) =>
  c.state === "found" ? `확인됨: ${c.name}` : c.state === "missing" ? `이 Jira에 ${key} 프로젝트가 없거나 볼 권한이 없습니다.` : "아직 확인하지 않았습니다.";

/** E2: every project's key, a form for those who hold the project (H2) and read only for everyone else. */
function projectKeys(csrf: string, v: TrackerPageView, o: { saved?: string; error?: string; typed?: TrackerProjectTyped }): string {
  const one = (p: ProjectView) => {
    const id = esc(p.id);
    const stored = v.keys.get(p.id);
    const last = lastSaved(stored?.updatedBy ?? null, stored?.updatedAt ?? null);
    const check = v.checks.get(p.id);
    if (!v.mayKey.has(p.id))
      return `<div class="trackerproject" role="group" id="project-${id}" aria-labelledby="project-name-${id}"><h3 class="wrap" id="project-name-${id}">${esc(p.name)}</h3><dl class="readonly"><dt>Jira 프로젝트 키</dt><dd>${text(stored?.key ?? "")}</dd>${stored && check ? `<dd class="keycheck ${check.state}">${esc(keyCheckText(stored.key, check))}</dd>` : ""}<dt>덧붙일 규칙</dt><dd>${text(stored?.rules ?? "")}</dd></dl>${last}<p class="muted wrap">${esc(projectKeyEditors(p.createdBy.name))}</p></div>`;
    const typed = o.typed?.projectId === p.id ? o.typed : undefined;
    const error = typed ? o.error : undefined;
    const value = typed ?? { key: stored?.key ?? "", rules: stored?.rules ?? "" };
    // Only beside the key it is about: a refused key as typed was never looked up.
    const checked = stored && check && value.key === stored.key ? `<p class="keycheck ${check.state}" id="key-check-${id}">${esc(keyCheckText(stored.key, check))}</p>` : "";
    return `<div class="trackerproject" role="group" id="project-${id}" aria-labelledby="project-name-${id}"><h3 class="wrap" id="project-name-${id}">${esc(p.name)}</h3>${noteOf(error, o.saved === p.id, `project-error-${id}`)}<form method="post" action="/tracker/project#project-${id}">${csrfField(csrf)}<input type="hidden" name="project" value="${id}"><div class="keyrow"><label>Jira 프로젝트 키<input name="key" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${esc(PRESET_PLACEHOLDERS.key)}" aria-describedby="${error ? `project-error-${id} ` : ""}key-hint${checked ? ` key-check-${id}` : ""}" value="${esc(value.key)}"></label>${checked}</div><label>덧붙일 규칙 (선택)<textarea class="fit" name="rules" rows="2" maxlength="${PRESET_LIMITS.rules}" placeholder="${esc(PRESET_PLACEHOLDERS.rules)}" aria-describedby="${error ? `project-error-${id} ` : ""}rules-hint">
${esc(value.rules)}</textarea></label><button>저장</button></form>${last}</div>`;
  };
  const hints = `<p class="muted" id="key-hint">${say("프로젝트의 기획과 레포 몫은 이 키의 Jira 프로젝트에 남습니다. 이슈 번호가 ABC-12라면 키는 ABC입니다. 키를 비워 두면 그 프로젝트의 일은 기록하지 않습니다.")}</p><p class="muted" id="rules-hint">${say(`덧붙일 규칙에는 이 프로젝트에서만 다르게 할 일을 적습니다. 비워 두어도 됩니다. ${PRESET_LIMITS.rules}자 이하입니다.`)}</p>`;
  return `<section aria-labelledby="keys-title"><h2 id="keys-title">프로젝트마다 Jira 프로젝트 키</h2>${v.projects.length ? `${hints}${v.projects.map(one).join("")}` : `<p class="muted">${say("아직 프로젝트가 없습니다. 프로젝트를 만들면 여기서 프로젝트마다 Jira 프로젝트 키를 넣습니다.")}</p>`}</section>`;
}

/**
 * E1: `saved` after the admin's [저장]; `error` and `typed` when it was refused (the reason, and the form as typed). The
 * same for one project's [저장] in `project` (E2): `saved` names the project.
 */
export function trackerPage(
  me: Member,
  csrf: string,
  v: TrackerPageView,
  o: { saved?: boolean; error?: string; typed?: TrackerTyped; project?: { saved?: string; error?: string; typed?: TrackerProjectTyped } },
  chrome: Chrome = {},
) {
  const preset = v.team.preset !== "direct";
  const off = v.team.server === "" ? `<p>${say(`${preset ? "Jira 주소가" : "트래커 MCP 서버가"} 비어 있어 지금은 아무도 기록하지 않습니다.`)}</p>` : "";
  const last = lastSaved(v.team.updatedBy, v.team.updatedAt);
  const note = noteOf(o.error, o.saved === true);
  const team = `<section aria-labelledby="team-title"><h2 id="team-title">팀 설정</h2>${note}${off}${me.admin ? teamForm(csrf, v, o.typed) : teamRead(v)}${last}</section>`;
  const how = preset
    ? "관리자가 Jira 주소를 넣고, 프로젝트를 맡은 사람이 Jira 프로젝트 키를 넣습니다."
    : "기록은 관리자가 정한 트래커 MCP 서버를 쓰는 기록용 claude가 프로젝트의 기록 안내 글대로 합니다.";
  const head = `<section><h1>작업 기록 연동</h1><p>${say(`작업 기록을 켠 사람의 Office가 kit 기획과 레포 몫을 팀이 쓰는 트래커에 기록합니다. ${how}`)}</p></section>`;
  return layout("작업 기록 연동", me, `${head}${mine(csrf, v)}${team}${preset ? projectKeys(csrf, v, o.project ?? {}) : ""}`, chrome);
}
