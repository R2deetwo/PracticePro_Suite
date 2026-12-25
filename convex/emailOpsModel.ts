/**
 * emailOpsModel — the PURE half of the email ops round (2026-12-23):
 * alias derivation, lane decision, event summarisation, masking. No Convex
 * / _generated imports — unit-testable, same pattern as emailRegistry.ts.
 *
 * The IMPURE half (fetch calls, send orchestration, provider probes) lives
 * in convex/emailOps.ts as internal actions driven by the
 * email-registry-ops workflow with the production deploy key.
 */
import { FUNCTIONAL_ROLES, type FunctionalEmailRole } from "./emailRegistry";
import { wooshMailDomain } from "./woosh";

export interface AliasSpec {
  role: FunctionalEmailRole;
  local: string;
  address: string;
  displayName: string;
}

/** The six functional aliases on the owner's mail domain — derived from the
 *  SINGLE source of truth (emailRegistry FUNCTIONAL_ROLES), never re-listed. */
export function functionalAliasSpecs(mailDomain = wooshMailDomain()): AliasSpec[] {
  return FUNCTIONAL_ROLES.map((r) => ({
    role: r.role,
    local: r.local,
    address: `${r.local}@${mailDomain}`,
    displayName: `PracticePro ${r.label}`,
  }));
}

export type ProvisionPath = "v1-org-key" | "v1-legacy-key" | "legacy-inbox";

/** Which credential lane to try first (pure decision, tested). */
export function decideProvisionPath(opts: {
  orgKeyPresent: boolean;
  legacyKeyPresent: boolean;
  legacyKeyV1Ok?: boolean;
}): ProvisionPath {
  if (opts.orgKeyPresent) return "v1-org-key";
  if (opts.legacyKeyPresent && opts.legacyKeyV1Ok) return "v1-legacy-key";
  return "legacy-inbox";
}

/** Count events by name — no addresses, no metadata, just the tally. */
export function summarizeEventsByName(events: { name?: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of events) {
    const n = String(e?.name || "unknown");
    out[n] = (out[n] || 0) + 1;
  }
  return out;
}

/** Mask the local part of an address that is NOT one of our own operational
 *  surfaces (own aliases + the two operational inboxes stay readable). */
export function maskLocalPart(email: string, ownAddresses: string[] = []): string {
  const raw = String(email || "");
  const at = raw.indexOf("@");
  if (at <= 0) return "***";
  if (ownAddresses.includes(raw.toLowerCase())) return raw;
  return `${raw.slice(0, 1)}***${raw.slice(at)}`;
}

/** Bounded, sanitised preview of a JSON API response body (never echoes a
 *  credential — probes only hit metadata endpoints). */
export function bodyPreview(data: unknown, max = 500): string {
  try {
    const s = typeof data === "string" ? data : JSON.stringify(data);
    return String(s || "").slice(0, max);
  } catch {
    return "<unserializable>";
  }
}
