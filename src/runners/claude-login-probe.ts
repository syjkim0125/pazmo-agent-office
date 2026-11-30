import { readClaudeUntil } from "./claude-plugin-review.ts";

/**
 * What one short claude turn against the real API says about the member's login and the way to the API
 * (docs/stories/office-in-container.md, E5): `ok` once the API answered; `login` when it refused the token (missing,
 * expired or revoked); `ca` when the connection failed on a certificate nobody trusts (a TLS-inspecting network without
 * the company certificate); `limit` and `billing` for the account's own refusals; `network` for any other way the API
 * was not reached; `not_ready` when the claude never reached its init.
 */
export type ClaudeReach = "ok" | "login" | "ca" | "network" | "limit" | "billing" | "not_ready";

/** The cheapest model the subscription offers: the turn is one short reply. */
export const PROBE_MODEL = "haiku";
/** claude retries a connection it lost several times before it gives up. */
export const PROBE_TIMEOUT_MS = 90000;

/** The kinds claude puts on the reply it makes up when the API refuses a turn (CLI 2.1.280), as `ClaudeReach`. */
const REFUSALS: Record<string, ClaudeReach> = {
  authentication_failed: "login",
  rate_limit: "limit",
  billing_error: "billing",
};
const CERTIFICATE_WORDS = /certificate|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/i;
const text = (content: unknown) =>
  Array.isArray(content) ? content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("") : "";

/**
 * What one event of a claude stream (after its init) says, or undefined while it says nothing yet. A refused turn is
 * claude's made-up reply with an `error` kind (`authentication_failed`, ...; its `api_error` is `tls_untrusted_ca` for
 * a certificate nobody trusts); an answered turn is a reply without one, or a result that is not an error.
 */
export function claudeReachOf(event: unknown): Exclude<ClaudeReach, "not_ready"> | undefined {
  const e = event as { type?: unknown; error?: unknown; api_error?: unknown; is_error?: unknown; result?: unknown; message?: { content?: unknown } } | null;
  if (e?.type === "assistant") {
    if (typeof e.error !== "string") return "ok";
    const refused = REFUSALS[e.error];
    if (refused) return refused as Exclude<ClaudeReach, "not_ready">;
    if (typeof e.api_error === "string" && e.api_error.startsWith("tls_")) return "ca";
    return CERTIFICATE_WORDS.test(text(e.message?.content)) ? "ca" : "network";
  }
  if (e?.type === "result") {
    if (e.is_error === false) return "ok";
    return typeof e.result === "string" && CERTIFICATE_WORDS.test(e.result) ? "ca" : "network";
  }
  return undefined;
}

/**
 * Starts `binary` the way Office starts a role's claude (its profile, the member's token and the company certificate
 * in the Office image) with the cheapest model and a one-word prompt, and reads it up to the API's first answer; the
 * claude is then stopped. A refusal costs nothing; an answered turn is one short reply on the member's subscription.
 */
export async function probeClaudeLogin(
  binary: string,
  home: string,
  o: { timeoutMs?: number; abort?: AbortSignal } = {},
): Promise<ClaudeReach> {
  let sawInit = false;
  const reach = await readClaudeUntil(
    binary,
    home,
    (event) => {
      const e = event as { type?: unknown; subtype?: unknown } | null;
      if (e?.type === "system" && e.subtype === "init") {
        sawInit = true;
        return undefined;
      }
      return sawInit ? claudeReachOf(event) : undefined;
    },
    { timeoutMs: o.timeoutMs ?? PROBE_TIMEOUT_MS, trapSignals: false, abort: o.abort, model: PROBE_MODEL },
  );
  return reach ?? (sawInit ? "network" : "not_ready");
}
