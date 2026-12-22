/**
 * woosh.ts — client for the Woosh disposable-inbox API (woosh.dpdns.org)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * UNIFIED PASS (2026-12-15): Woosh is our own receive-only disposable email
 * service with a JSON API over HTTPS (https://woosh.dpdns.org/api-docs):
 *
 *   POST /api/inbox            {"localPart"?, "ttl"}  → {address, token, ttlMinutes}
 *   GET  /api/inbox/:address   ?wait_for=&since=      → {messages: [...]}
 *   GET  /api/message/:id                             → {codes[], links[], bodyText…}
 *   DELETE /api/inbox/:address                        → empty the inbox
 *   GET  /api/health                                  → {domain}
 *
 * Authentication: the scoped `X-API-Key` header (WOOSH_API_KEY env var,
 * minted in the Woosh Developers console). A scoped key OWNS the inboxes
 * it creates — it can later list/read/empty them with the key alone, so
 * this client never persists the per-inbox bearer token.
 *
 * The API is receive-only (it can never send email) — outbound credential
 * emails still ride Brevo via communications.sendEmailCore; Woosh is the
 * receiving/verification side: it proves delivery and extracts OTP/verification
 * codes server-side (`codes[]` on every message read).
 *
 * WHY ACTIONS: Convex mutations are synchronous + no-fetch; every Woosh
 * call is an httpAction-free `action` (fetch is legal there only).
 */

/** Base URL — configurable for test rigs, defaulting to the live service. */
export function wooshBaseUrl(): string {
  return (process.env.WOOSH_BASE_URL || "https://woosh.dpdns.org").replace(/\/+$/, "");
}

/**
 * The Woosh MAIL domain — the single home of the `woosh.dpdns.org` literal
 * (central email architecture, 2026-12-22). Gatehouse identities and any
 * future Woosh-routed mail display addresses derive from here instead of
 * repeating the literal (WOOSH_MAIL_DOMAIN env override for test rigs).
 * The dispatch action still confirms the final address from POST /api/inbox.
 */
export function wooshMailDomain(): string {
  return (process.env.WOOSH_MAIL_DOMAIN || "woosh.dpdns.org").replace(/^@+/, "");
}

/** True when the deployment carries a Woosh scoped API key. */
export function wooshConfigured(): boolean {
  return typeof process.env.WOOSH_API_KEY === "string" && process.env.WOOSH_API_KEY.length > 0;
}

export interface WooshInbox {
  address: string;
  token?: string;
  ttlMinutes?: number;
}

export interface WooshMessageSummary {
  id: string;
  from?: string;
  subject?: string;
  receivedAt?: number;
  codes?: string[];
  links?: string[];
  /** Full-decision body text (present on message reads; summaries omit it). */
  bodyText?: string;
}

/** Estate name → safe, lowercase inbox local-part slug ("Palm Grove!" → "palm-grove"). */
export function estateSlugify(name: string): string {
  return (name || "estate")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "estate";
}

/**
 * Create an inbox (optionally with a custom localPart — custom-name inboxes
 * are public-by-name, so callers MUST append an unguessable random suffix).
 * TTL is the message lifetime in minutes: 60 | 720 | 1440 | 4320.
 */
export async function createWooshInbox(
  localPart: string,
  ttlMinutes: 60 | 720 | 1440 | 4320 = 4320,
): Promise<WooshInbox> {
  const apiKey = process.env.WOOSH_API_KEY;
  if (!apiKey) throw new Error("WOOSH_API_KEY_NOT_SET");
  const res = await fetch(`${wooshBaseUrl()}/api/inbox`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ localPart, ttl: ttlMinutes }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Woosh inbox creation failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const data: any = await res.json();
  if (!data?.address) throw new Error("Woosh inbox creation returned no address");
  return { address: data.address, token: data.token, ttlMinutes: data.ttlMinutes };
}

/**
 * List an inbox's messages (the scoped key owns the inboxes it created, so
 * key-auth works without the per-inbox bearer token). `waitForSeconds`
 * rides the API's long-poll (max 25s) so a caller can block until the mail
 * lands instead of looping.
 */
export async function listWooshMessages(
  address: string,
  waitForSeconds = 0,
): Promise<WooshMessageSummary[]> {
  const apiKey = process.env.WOOSH_API_KEY;
  if (!apiKey) throw new Error("WOOSH_API_KEY_NOT_SET");
  const wait = Math.max(0, Math.min(25, Math.floor(waitForSeconds)));
  const url = `${wooshBaseUrl()}/api/inbox/${encodeURIComponent(address)}${wait ? `?wait_for=${wait}` : ""}`;
  const res = await fetch(url, { headers: { "X-API-Key": apiKey } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Woosh inbox read failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const data: any = await res.json();
  return Array.isArray(data?.messages) ? data.messages : [];
}

/** Read one message in full — includes the server-extracted `codes[]` + `links[]`. */
export async function readWooshMessage(messageId: string): Promise<WooshMessageSummary> {
  const apiKey = process.env.WOOSH_API_KEY;
  if (!apiKey) throw new Error("WOOSH_API_KEY_NOT_SET");
  const res = await fetch(`${wooshBaseUrl()}/api/message/${encodeURIComponent(messageId)}`, {
    headers: { "X-API-Key": apiKey },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Woosh message read failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return (await res.json()) as WooshMessageSummary;
}

/** Empty an inbox (used on credential rotation so stale mail can't linger). */
export async function clearWooshInbox(address: string): Promise<void> {
  const apiKey = process.env.WOOSH_API_KEY;
  if (!apiKey) return; // not configured — nothing we created, nothing to clear
  try {
    await fetch(`${wooshBaseUrl()}/api/inbox/${encodeURIComponent(address)}`, {
      method: "DELETE",
      headers: { "X-API-Key": apiKey },
    });
  } catch {
    /* best-effort: inbox mail auto-expires on its TTL anyway */
  }
}

/**
 * The "auto-complete the email OTP" leg: wait up to `waitForSeconds` for a
 * message, then return the extracted verification codes. Woosh extracts
 * OTP-shaped tokens server-side, so most flows need no regex of their own;
 * the fallback picks 4-8 digit runs out of the subject/bodyText.
 */
export async function waitForWooshCode(
  address: string,
  waitForSeconds = 20,
): Promise<{ messageId: string; codes: string[]; subject?: string } | null> {
  const messages = await listWooshMessages(address, waitForSeconds);
  const latest = messages[messages.length - 1];
  if (!latest) return null;
  const full = latest.codes?.length ? latest : await readWooshMessage(latest.id);
  const codes = (full.codes?.length ? full.codes : extractCodeFallback(String(latest.subject || "")));
  return { messageId: full.id ?? latest.id, codes, subject: latest.subject };
}

/** Fallback extractor — 4-8 digit standalone runs (never prices/decimals). */
export function extractCodeFallback(text: string): string[] {
  const matches = text.match(/\b\d{4,8}\b/g) ?? [];
  return matches.filter((m) => !m.includes("."));
}
