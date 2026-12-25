/**
 * productPolicy — THE AUTHORITATIVE CANONICAL PRODUCT-RESOLUTION POLICY
 * (Master Remediation Programme WP1/WP2, 2026-12-25; audit findings F-001 + F-003).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ONE module owns the rules every ingestion + resolution path must follow.
 * Before this module the policy was scattered as inline `|| "unified"`
 * defaults in createFirm (myFunctions.ts), resolveProductSurfaceAccess
 * (sessions.ts), normalizeProduct (entitlements.ts) and the signup parse
 * chain — every one of them fail-OPEN to Komplete. The 2026-12-24 live audit
 * demonstrated the consequences (an Atrium demo organisation resolving as
 * Komplete) and the owner's master brief mandates fail-closed resolution:
 *
 *   1. Public self-service products are an explicit ALLOWLIST:
 *      Vega ('legal'), Atrium ('property'), Sentry ('sentry').
 *      Komplete ('unified') and every unauthorised legacy alias are rejected
 *      at the backend trust boundary — client-side hiding is NOT sufficient.
 *   2. Komplete remains FOUNDER-CONTROLLED. The only authorised paths are
 *      (a) createFirm called by a Founder-role caller, and (b) the founder
 *      console plan change (updateFirmAdminSettings) on an existing
 *      organisation. Existing founder-provisioned Komplete organisations
 *      keep working — nothing here migrates or converts persisted rows.
 *   3. Missing/empty/unknown product values NEVER silently become Komplete.
 *      Ingestion requires a valid product (fail closed). Read-path
 *      resolvers map unknown values to null (unresolved) and the callers
 *      own their fail-closed behaviour (ProductSurfaceGate →
 *      PWA_PRODUCT_UNRESOLVED; entitlement helpers return not-capable).
 *   4. A customer's product is NEVER inferred from the existence of
 *      property records or a historical subscription plan. Only trusted
 *      organisation + membership records decide identity.
 *
 * This module is the single tested source. The read-path alias mirrors
 * (productSurfaces.ts FIRM_PRODUCT_ALIASES, entitlements.ts PRODUCT_ALIASES,
 * tierLimits.ts SERVER_PRODUCT_ALIASES) MUST agree with ALIAS_TO_CANONICAL —
 * that agreement is pinned by tests/unit/productPolicy.test.ts.
 */

// ─── Canonical stored vocabulary ─────────────────────────────────────────────

/**
 * The values the backend stores on firms.product / users.product. Legacy
 * spellings ('vega', 'atrium', 'komplete') persist in historical rows and
 * keep resolving on READ via ALIAS_TO_CANONICAL below — they are never
 * written again (ingestion canonicalises before insert).
 */
export type CanonicalStoredProduct =
  | 'legal'    // Vega
  | 'property' // Atrium
  | 'unified'  // Komplete (internal/founder-provisioned identity)
  | 'sentry'   // Sentry standalone
  | 'shortlet';// Atrium Shortlet (ADR-0008 D1; not publicly offered)

/**
 * The public self-service allowlist. Anything outside this set is rejected
 * at the signup / organisation-provisioning trust boundary.
 */
export const PUBLIC_SELF_SERVICE_PRODUCTS: readonly CanonicalStoredProduct[] = [
  'legal',
  'property',
  'sentry',
];

/**
 * Every product spelling the ingestion boundary has ever accepted, mapped
 * to the canonical stored value. 'komplete' and 'unified' map to 'unified'
 * ONLY so the FOUNDER-authorised path can recognise them — for public
 * callers canonicalizeIngestProduct refuses them (reason
 * 'komplete_not_self_service').
 */
const ALIAS_TO_CANONICAL: Record<string, CanonicalStoredProduct> = {
  vega: 'legal',
  legal: 'legal',
  atrium: 'property',
  property: 'property',
  unified: 'unified',
  komplete: 'unified',
  sentry: 'sentry',
  shortlet: 'shortlet',
};

export type IngestProductResult =
  | { ok: true; product: CanonicalStoredProduct; wasKomplete: boolean }
  | { ok: false; reason: 'missing' | 'unknown' | 'komplete_not_self_service'; raw: string };

/**
 * Canonicalise a client-supplied product at the INGESTION boundary
 * (startSignup, createFirm). Pure + tested.
 *
 * @param raw the client-supplied product string (any case/whitespace)
 * @param opts.allowKomplete set TRUE only for the founder-authorised
 *        provisioning path (createFirm with a verified Founder caller).
 */
export function canonicalizeIngestProduct(
  raw: unknown,
  opts?: { allowKomplete?: boolean },
): IngestProductResult {
  const rawStr = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  if (!rawStr) return { ok: false, reason: 'missing', raw: rawStr };
  const canonical = ALIAS_TO_CANONICAL[rawStr];
  if (!canonical) return { ok: false, reason: 'unknown', raw: rawStr };
  if (canonical === 'unified' && !opts?.allowKomplete) {
    // WP1/F-001: Komplete is not a public self-service product. The alias
    // recognition exists ONLY so the founder-authorised path can pass.
    return { ok: false, reason: 'komplete_not_self_service', raw: rawStr };
  }
  return { ok: true, product: canonical, wasKomplete: canonical === 'unified' };
}

/**
 * Read-path canonicalisation for stored/legacy values (the mirror of the
 * alias tables above). Absent/unknown → null — the caller owns the
 * fail-closed behaviour; this module never guesses a product.
 */
export function canonicalStoredProduct(raw?: string | null): CanonicalStoredProduct | null {
  if (!raw) return null;
  return ALIAS_TO_CANONICAL[String(raw).toLowerCase().trim()] ?? null;
}

// ── PRODUCT CAPABILITY POLICY (ATRIUM §7 — server-side product isolation) ──
//
// The ONE policy source for "which product may touch which data plane".
// Pure, tested, and consumed by the data-plane fences (getFirmData table
// stripping, the generic-CRUD product gate). Mirrors the capability matrix
// already encoded in convex/search.ts — kept in lockstep by tests.
//
//   legal-capable   : Vega + Komplete (matters, legal notes, research…)
//   property-capable: Atrium + Komplete + Sentry + Shortlet (estates,
//                     units, tenancies, service charges, ledger…)
//
// UNKNOWN products are fail-closed (no capability) — a firm with a corrupt
// product field gets an empty legal plane, never the wrong one.

/** True when the firm's product may read/write the VEGA legal data plane. */
export function isLegalCapableProduct(raw?: string | null): boolean {
  const rawStr = String(raw ?? '').toLowerCase().trim();
  // ABSENT product = a LEGACY firm created before products existed (§7.2:
  // existing accounts keep working — they are grandfathered combined
  // workspaces). It is NOT the same as an unknown value: a corrupt/garbled
  // string fails CLOSED.
  if (!rawStr) return true;
  const p = canonicalStoredProduct(rawStr);
  if (!p) return false;
  return p === 'legal' || p === 'unified';
}

/** True when the firm's product may read/write the ATRIUM property data plane. */
export function isPropertyCapableProduct(raw?: string | null): boolean {
  const rawStr = String(raw ?? '').toLowerCase().trim();
  if (!rawStr) return true; // legacy firm — both planes (see above)
  const p = canonicalStoredProduct(rawStr);
  if (!p) return false;
  return p === 'property' || p === 'unified' || p === 'sentry' || p === 'shortlet';
}
