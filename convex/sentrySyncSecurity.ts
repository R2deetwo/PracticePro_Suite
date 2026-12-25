/**
 * sentrySyncSecurity.ts — pure security helpers for the Sentry Access
 * external-integration surface (Sentry Access independence round,
 * 2026-12-20). No Convex functions here — plain functions only (same
 * pattern as addonCatalog.ts), so they unit-test without a fixture ctx.
 *
 * WHY THIS EXISTS (audit 2026-12-20, findings H-4 / S-1 / S-2):
 *   • The inbound sync webhook previously authenticated EVERY estate with
 *     ONE global env secret — a single secret was the only security
 *     boundary between customers. Estates now carry their OWN inbound
 *     sync secret (`sentry_estate_settings.inboundSyncSecret`); the env
 *     secret stays as a legacy fallback for pre-existing integrations.
 *   • Outbound webhook URLs were validated with a regex only — an estate
 *     admin could aim the estate's check-in feed (which carries resident
 *     and visitor PII) at localhost/private network/metadata endpoints.
 *     `assertSafeOutboundWebhookUrl` blocks those hosts at save time AND
 *     at dispatch time (defense in depth — the saved URL can rot into a
 *     re-interpreted hostname, and Convex cannot resolve DNS here, so the
 *     dispatch-time check re-runs the literal-host rules).
 *
 * MODULE BOUNDARY: imports nothing — pinned by tests/unit/sentryPortal.test.ts.
 */

// ─── SSRF guard (S-1) ──────────────────────────────────────────────────────

/** Hosts that must never receive an outbound estate webhook. */
const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "169.254.169.254",
]);

/**
 * True when the hostname points at a loopback / private / link-local /
 * cloud-metadata target. Literal checks only — Convex actions cannot do
 * DNS resolution, so a hostname that RESOLVES to a private address but is
 * not literally private cannot be caught here (documented limitation; the
 * estate admin is the only person who can set this URL and every dispatch
 * is audit-logged with the URL).
 */
export function isPrivateWebhookHost(hostname: string): boolean {
  const host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  // IPv6 loopback / link-local
  const bare = host.replace(/^\[|\]$/g, "");
  if (bare === "::1" || bare === "::" || /^f[cd][0-9a-f]{2}:/i.test(bare)) return true;
  // IPv4 literals in the private / loopback / link-local / CGNAT ranges
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/**
 * Validate an estate's outbound webhook URL. Returns a rejection reason or
 * null when the URL is acceptable.
 */
export function outboundWebhookUrlRejection(url: string): string | null {
  const raw = String(url || "").trim();
  if (!raw) return null; // empty clears the setting
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "Outbound webhook URL is not a valid URL.";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return "Outbound webhook URL must start with https:// (or http:// for local testing).";
  }
  if (isPrivateWebhookHost(parsed.hostname)) {
    return "Outbound webhook URL cannot point at a local, private or metadata address. Use the public hostname of your system.";
  }
  if (parsed.username || parsed.password) {
    return "Outbound webhook URL cannot embed credentials — put them in the path or query of your own endpoint.";
  }
  return null;
}

/** Throw-with-message wrapper for mutation handlers. */
export function assertSafeOutboundWebhookUrl(url: string): void {
  const rejection = outboundWebhookUrlRejection(url);
  if (rejection) throw new Error(rejection);
}

// ─── Per-estate integration secrets (H-4) ──────────────────────────────────

/**
 * Generate an estate's inbound sync secret: 32 crypto-random bytes as hex
 * (256-bit). The secret is returned ONCE to the admin and stored on the
 * estate's settings row — the same trust level as the visitor tokens
 * themselves (the server must be able to compute HMACs with it, so it
 * cannot be hashed; reads are restricted to the admin reveal path).
 */
export function generateEstateSyncSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Shape check used before trusting a stored secret. */
export function looksLikeSyncSecret(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

// ─── Webhook replay window (H-4) ───────────────────────────────────────────

/** Signed requests older/newer than this are rejected as replays. */
export const SYNC_TIMESTAMP_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * True when the X-Sentry-Sync-Timestamp header is within the replay window.
 * Absent timestamp = reject (the new per-estate contract requires it; the
 * legacy global-secret path documented below does not enforce it).
 */
export function isFreshSyncTimestamp(value: string | null, now: number): boolean {
  if (!value) return false;
  const t = Number(value);
  if (!Number.isFinite(t)) return false;
  return Math.abs(now - t) <= SYNC_TIMESTAMP_TOLERANCE_MS;
}
