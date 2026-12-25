/**
 * emailRegistry — THE one authoritative configuration layer for PracticePro's
 * functional email identities (owner brief 2026-12-22: "central email
 * architecture and Woosh integration").
 *
 * WHY THIS EXISTS: before this module, two personal Gmail inboxes were the
 * company's entire published contact surface (support + data protection),
 * the Brevo sender fallback was a hardcoded personal address duplicated in
 * two independent sender implementations, and legal/privacy pages each
 * hardcoded their own mailto. No component may hardcode functional
 * addresses any more — every surface reads them from here (server) or from
 * src/config/functionalContacts.ts (client mirror, drift-pinned by test).
 *
 * THE RULES (pinned by tests/unit/emailRegistry.test.ts):
 *   1. Six functional roles — support, billing, legal, dpo, security,
 *      noreply — each resolvable to { address, configured }.
 *   2. An identity is CONFIGURED only when its env override is set
 *      (EMAIL_<ROLE>_ADDRESS). Otherwise it resolves to the domain default
 *      (support@EMAIL_CONTACT_DOMAIN …) and callers must treat it as
 *      UNPROVISIONED: surface a configuration warning, never silently
 *      fabricate deliverability.
 *   3. replyToForRole() returns an address ONLY for configured identities —
 *      an unprovisioned alias is never used as a reply-to (Brevo would
 *      bounce replies into the void).
 *   4. The SENDER stays the Brevo-verified identity (BREVO_SENDER_EMAIL).
 *      The legacy personal address is retained as a FLAGGED legacy bridge
 *      so unconfigured deployments keep delivering — the single home of
 *      that literal is this file; retire it by setting BREVO_SENDER_EMAIL.
 *   5. ownerNotifyAddress() is the internal operational recipient for
 *      platform alerts (founder signup notifications, VMS access requests).
 *      It is NOT a public contact and defaults to the legacy founder inbox.
 *   6. Environment-specific: every value resolves per-deployment from env
 *      (dev/staging/production carry their own).
 *
 * PURE MODULE: no Convex / _generated imports. Unit tests pass a stub env;
 * the Convex runtime passes process.env.
 */

export type FunctionalEmailRole =
  | "support"
  | "billing"
  | "legal"
  | "dpo"
  | "security"
  | "noreply";

/**
 * The existing company domain — the owner's delegated `dpdns.org` zone with
 * WORKING mail infrastructure (owner direction 2026-12-23). Domain-default
 * aliases (support@…, billing@… ) resolve here and are treated as
 * UNPROVISIONED until an env override pins a real mailbox: they are never
 * rendered on a public surface (renderableAddress) and never used as a
 * reply-to (replyToForRole). Provisioning is a platform-owner action on the
 * owner's own mail infrastructure — zero budget, no new domain.
 *
 * REJECTED — NON-EXISTENT DOMAIN: `practicepro.ng` (NXDOMAIN, verified
 * 2026-12-22). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. It must
 * never return as a default, contact surface or register item (guarded by
 * tests/unit/hardcodedEmailGuard.test.ts).
 */
export const DEFAULT_CONTACT_DOMAIN = "woosh.dpdns.org";

/**
 * The legacy personal-Gmail bridge — the ONLY home of this literal in the
 * codebase besides the preserved founder-AUTH identity lists (authorization
 * is identity, not contact publication — see the 2026-12-22 email audit §2.1).
 * Retire by setting BREVO_SENDER_EMAIL + the EMAIL_* overrides.
 */
export const LEGACY_SENDER_ADDRESS = "practiceprosystems@gmail.com";
/** Legacy data-protection alias (was the published privacy contact). */
export const LEGACY_DPO_ADDRESS = "practiceproindex@gmail.com";

export interface RoleSpec {
  role: FunctionalEmailRole;
  local: string;
  label: string;
  purpose: string;
  envVar: string;
}

export const FUNCTIONAL_ROLES: readonly RoleSpec[] = [
  { role: "support", local: "support", label: "Support", purpose: "Customer support and general enquiries", envVar: "EMAIL_SUPPORT_ADDRESS" },
  { role: "billing", local: "billing", label: "Billing", purpose: "Subscriptions, invoices and payment correspondence", envVar: "EMAIL_BILLING_ADDRESS" },
  { role: "legal", local: "legal", label: "Legal", purpose: "Legal notices and contractual correspondence", envVar: "EMAIL_LEGAL_ADDRESS" },
  { role: "dpo", local: "dpo", label: "Data protection", purpose: "Privacy and data-protection enquiries (privacy contact route)", envVar: "EMAIL_DPO_ADDRESS" },
  { role: "security", local: "security", label: "Security", purpose: "Security reports and incident notifications", envVar: "EMAIL_SECURITY_ADDRESS" },
  { role: "noreply", local: "noreply", label: "No-reply", purpose: "Automated transactional messages", envVar: "EMAIL_NOREPLY_ADDRESS" },
];

export type EnvLike = Record<string, string | undefined>;

function envOf(env?: EnvLike): EnvLike {
  if (env) return env;
  return (typeof process !== "undefined" ? (process.env as EnvLike) : {}) as EnvLike;
}

export function roleSpec(role: FunctionalEmailRole): RoleSpec {
  const spec = FUNCTIONAL_ROLES.find((r) => r.role === role);
  if (!spec) throw new Error(`Unknown functional email role: ${role}`);
  return spec;
}

/** The configured contact domain for this environment. */
export function contactDomain(env?: EnvLike): string {
  const raw = String(envOf(env).EMAIL_CONTACT_DOMAIN || DEFAULT_CONTACT_DOMAIN).trim();
  return raw.replace(/^@+/, "") || DEFAULT_CONTACT_DOMAIN;
}

export interface FunctionalAddress {
  role: FunctionalEmailRole;
  label: string;
  purpose: string;
  address: string;
  /** true only when the env override names a deliberately provisioned mailbox. */
  configured: boolean;
  source: "env" | "domain-default";
}

/** Resolve one functional identity for this environment. */
export function functionalAddress(role: FunctionalEmailRole, env?: EnvLike): FunctionalAddress {
  const spec = roleSpec(role);
  const e = envOf(env);
  const override = String(e[spec.envVar] || "").trim();
  if (override) {
    return { role, label: spec.label, purpose: spec.purpose, address: override, configured: true, source: "env" };
  }
  return {
    role,
    label: spec.label,
    purpose: spec.purpose,
    address: `${spec.local}@${contactDomain(e)}`,
    configured: false,
    source: "domain-default",
  };
}

/** The whole registry snapshot for one environment (admin UI + tests). */
export function resolveEmailRegistry(env?: EnvLike): {
  domain: string;
  roles: FunctionalAddress[];
  sender: ReturnType<typeof senderIdentity>;
  ownerNotify: { address: string; configured: boolean };
  provider: ReturnType<typeof emailProvider>;
  warnings: string[];
} {
  const e = envOf(env);
  const roles = FUNCTIONAL_ROLES.map((r) => functionalAddress(r.role, e));
  const sender = senderIdentity(e);
  const ownerNotify = {
    address: ownerNotifyAddress(e),
    configured: !!String(e.EMAIL_OWNER_NOTIFY_ADDRESS || "").trim(),
  };
  return {
    domain: contactDomain(e),
    roles,
    sender,
    ownerNotify,
    provider: emailProvider(e),
    warnings: registryWarnings(e),
  };
}

export interface SenderIdentity {
  email: string;
  name: string;
  /** true when the legacy personal bridge is in use (BREVO_SENDER_EMAIL unset). */
  legacy: boolean;
  source: "env" | "legacy";
}

/** The FROM identity for outbound transactional email. The sender must be a
 *  Brevo-VERIFIED address: the env value wins; the legacy bridge keeps
 *  unconfigured deployments delivering (flagged, never silent). */
export function senderIdentity(env?: EnvLike): SenderIdentity {
  const configured = String(envOf(env).BREVO_SENDER_EMAIL || "").trim();
  if (configured) {
    return { email: configured, name: "PracticePro Systems", legacy: false, source: "env" };
  }
  return { email: LEGACY_SENDER_ADDRESS, name: "PracticePro Systems", legacy: true, source: "legacy" };
}

/** Internal operational recipient for platform alerts (NOT a public contact). */
export function ownerNotifyAddress(env?: EnvLike): string {
  const override = String(envOf(env).EMAIL_OWNER_NOTIFY_ADDRESS || "").trim();
  return override || LEGACY_SENDER_ADDRESS;
}

/**
 * Reply-to for a role — null unless that identity is CONFIGURED. Omitting
 * reply-to makes Brevo default replies to the verified sender, which is the
 * safe behaviour; a bounce-bound unprovisioned alias is not.
 */
export function replyToForRole(role: FunctionalEmailRole, env?: EnvLike): string | null {
  const resolved = functionalAddress(role, envOf(env));
  return resolved.configured ? resolved.address : null;
}

/**
 * The RENDERABLE address for a role — what may appear on a PUBLIC surface
 * (email footers, breach notices, the crawler User-Agent). Same semantics
 * as the client mirror's display fallback: a CONFIGURED override wins; an
 * unprovisioned role falls back to the REAL operational mailbox (the
 * flagged legacy bridge), because the old default domain `practicepro.ng`
 * is REJECTED — NON-EXISTENT (NXDOMAIN, verified 2026-12-22) — and the
 * 2026-11-24 owner direction bans fictitious addresses on contact
 * surfaces. An address at a domain is NOT proof a mailbox exists: only a
 * deliberately provisioned env override counts as configured. Domain-
 * defaults stay visible ONLY in the founder diagnostics panel
 * (resolveEmailRegistry), where they carry their configuration warnings.
 */
export function renderableAddress(role: FunctionalEmailRole, env?: EnvLike): string {
  const resolved = functionalAddress(role, envOf(env));
  if (resolved.configured) return resolved.address;
  return role === "dpo" ? LEGACY_DPO_ADDRESS : LEGACY_SENDER_ADDRESS;
}

export type EmailProvider = "brevo" | "woosh";

/**
 * The outbound provider seam. "brevo" (default) is the live adapter;
 * "woosh" routes through the Woosh Workspaces v1 outbound adapter
 * (convex/wooshMailAdapter.ts — the v1 contract is PUBLISHED and implemented
 * as of 2026-12-24; see docs/WOOSH_INTEGRATION_CONTRACT.md).
 *
 * wooshOutboundReady is TRUE only when the provider is selected AND the
 * adapter connection exists (WOOSH_MAIL_API_KEY + WOOSH_MAIL_ORG_ID — the
 * same condition as wooshMailConfigured(), mirrored here without an import
 * cycle; drift-pinned by tests/unit/emailRegistry.test.ts). Selecting woosh
 * without the connection yields honest per-send failures, never fabricated
 * successes.
 */
export function emailProvider(env?: EnvLike): { provider: EmailProvider; wooshOutboundReady: boolean } {
  const e = envOf(env);
  const raw = String(e.EMAIL_PROVIDER || "brevo").trim().toLowerCase();
  if (raw === "woosh") {
    const ready = Boolean(String(e.WOOSH_MAIL_API_KEY || "").trim() && String(e.WOOSH_MAIL_ORG_ID || "").trim());
    return { provider: "woosh", wooshOutboundReady: ready };
  }
  return { provider: "brevo", wooshOutboundReady: false };
}

// ─── Retry policy (pure — shared by every provider call path) ────────────────
// Bounded, only for transient conditions; 4xx rejections (bad address, auth,
// quota-shape errors) must fail immediately and visibly.

export const EMAIL_RETRY = {
  maxAttempts: 3,
  backoffMs: [500, 2000] as const,
} as const;

/** Transient HTTP statuses worth one more attempt. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);

export function isRetryableDeliveryStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

/** True when a thrown fetch/network error should be retried (pure shape). */
export function isRetryableDeliveryError(error: unknown): boolean {
  return error instanceof Error;
}

/** Configuration warnings for the founder Settings panel (no secrets). */
export function registryWarnings(env?: EnvLike): string[] {
  const e = envOf(env);
  const out: string[] = [];
  const sender = senderIdentity(e);
  if (sender.legacy) {
    out.push("Sender identity uses the legacy personal-address bridge — set BREVO_SENDER_EMAIL (a Brevo-verified domain sender) to retire it.");
  }
  for (const spec of FUNCTIONAL_ROLES) {
    if (!String(e[spec.envVar] || "").trim()) {
      out.push(`${spec.label} (${spec.local}@${contactDomain(e)}) is an UNPROVISIONED alias on the domain default — not a verified mailbox. Display falls back to the real operational inbox; set ${spec.envVar} when the mailbox/alias is provisioned.`);
    }
  }
  if (emailProvider(e).provider === "woosh") {
    const ready = emailProvider(e).wooshOutboundReady;
    if (!ready) {
      out.push("EMAIL_PROVIDER=woosh is set but WOOSH_MAIL_API_KEY / WOOSH_MAIL_ORG_ID are not configured — sends will fail honestly (not_configured) until the adapter is connected.");
    } else {
      out.push("EMAIL_PROVIDER=woosh is set: transactional email now routes through the Woosh Workspaces v1 outbound adapter. The sender identity must be an org-owned identity (WOOSH_MAIL_SENDER_IDENTITY or the role's alias provisioned as an org identity) — un-owned senders are refused, never spoofed.");
    }
  }
  return out;
}
