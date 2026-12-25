/**
 * functionalContacts — the CLIENT mirror of convex/emailRegistry.ts.
 *
 * The server registry is the authority for SENDING (sender, reply-to,
 * delivery policy); this mirror is the authority for DISPLAY: public pages,
 * legal corpus, settings surfaces and error fallbacks read functional
 * addresses from here instead of hardcoding personal mailboxes (2026-12-22
 * owner brief — "no component should independently hardcode these functional
 * email addresses").
 *
 * WHY A MIRROR: the server reads Convex runtime env (EMAIL_*), the client
 * reads Vite build env (VITE_EMAIL_*). They are pinned together by
 * tests/unit/emailRegistry.test.ts (registry drift check), which fails CI if
 * the two role tables diverge.
 *
 * These addresses are PUBLIC by nature — no secret ever lives here. Where an
 * identity is not yet provisioned, the founder Settings → Environment panel
 * (fed by debug_env:getEnvStatus from the server registry) carries the
 * configuration warning; display falls back to the REAL operational mailbox
 * (the flagged legacy bridge) rather than a fictitious domain-default
 * address — an address at a domain is not proof a mailbox exists.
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
 * WORKING mail infrastructure (owner direction 2026-12-23; MUST mirror
 * convex/emailRegistry.ts DEFAULT_CONTACT_DOMAIN — drift-pinned by test).
 * A domain-default alias is an UNPROVISIONED name, never a verified mailbox:
 * public display falls back to the real operational inbox instead.
 *
 * REJECTED — NON-EXISTENT DOMAIN: `practicepro.ng` (NXDOMAIN, verified
 * 2026-12-22). NOT A PRACTICEPRO REQUIREMENT. DO NOT PROVISION. Guarded by
 * tests/unit/hardcodedEmailGuard.test.ts.
 */
export const DEFAULT_CONTACT_DOMAIN = "woosh.dpdns.org";

/**
 * Legacy personal inboxes — retained ONLY as flagged constants for the
 * founder admin panel (which shows whether the legacy bridge is still in
 * use) and the repo-wide hardcoded-address guard test. Never render these
 * as public contacts.
 */
export const LEGACY_SENDER_ADDRESS = "practiceprosystems@gmail.com";
export const LEGACY_DPO_ADDRESS = "practiceproindex@gmail.com";

export interface RoleSpec {
  role: FunctionalEmailRole;
  local: string;
  label: string;
  purpose: string;
  viteEnvVar: string;
}

/** MUST mirror convex/emailRegistry.ts FUNCTIONAL_ROLES (drift-pinned). */
export const FUNCTIONAL_ROLES: readonly RoleSpec[] = [
  { role: "support", local: "support", label: "Support", purpose: "Customer support and general enquiries", viteEnvVar: "VITE_EMAIL_SUPPORT_ADDRESS" },
  { role: "billing", local: "billing", label: "Billing", purpose: "Subscriptions, invoices and payment correspondence", viteEnvVar: "VITE_EMAIL_BILLING_ADDRESS" },
  { role: "legal", local: "legal", label: "Legal", purpose: "Legal notices and contractual correspondence", viteEnvVar: "VITE_EMAIL_LEGAL_ADDRESS" },
  { role: "dpo", local: "dpo", label: "Data protection", purpose: "Privacy and data-protection enquiries (privacy contact route)", viteEnvVar: "VITE_EMAIL_DPO_ADDRESS" },
  { role: "security", local: "security", label: "Security", purpose: "Security reports and incident notifications", viteEnvVar: "VITE_EMAIL_SECURITY_ADDRESS" },
  { role: "noreply", local: "noreply", label: "No-reply", purpose: "Automated transactional messages", viteEnvVar: "VITE_EMAIL_NOREPLY_ADDRESS" },
];

/** Vite build-time env (undefined in plain node — tests pass overrides in). */
function viteEnv(): Record<string, string | undefined> {
  try {
    const meta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return meta && typeof meta === "object" ? meta : {};
  } catch {
    return {};
  }
}

export function roleSpec(role: FunctionalEmailRole): RoleSpec {
  const spec = FUNCTIONAL_ROLES.find((r) => r.role === role);
  if (!spec) throw new Error(`Unknown functional email role: ${role}`);
  return spec;
}

export function contactDomain(env?: Record<string, string | undefined>): string {
  const e = env ?? viteEnv();
  const raw = String(e.VITE_EMAIL_CONTACT_DOMAIN || DEFAULT_CONTACT_DOMAIN).trim();
  return raw.replace(/^@+/, "") || DEFAULT_CONTACT_DOMAIN;
}

/**
 * DISPLAY fallback per role — the REAL operational mailbox for a role whose
 * alias is not yet provisioned. The production reality (verified 2026-12-22,
 * reaffirmed 2026-12-23): the old default domain `practicepro.ng` is
 * REJECTED — NON-EXISTENT (NXDOMAIN), so a domain-default address like
 * `support@practicepro.ng` is undeliverable — and the 2026-11-24 owner
 * direction explicitly bans fictitious addresses on contact surfaces ("the
 * practicepro.ng addresses were fictitious — every contact surface now
 * carries the real inboxes"). An unprovisioned identity therefore renders
 * the flagged legacy bridge (the owner's real inboxes), exactly as the
 * SERVER registry keeps unconfigured deployments DELIVERING via the same
 * bridge. Provision the alias on the owner's existing dpdns.org
 * infrastructure + set the VITE_EMAIL_*_ADDRESS override and the surface
 * moves off the bridge with no code change.
 */
const LEGACY_DISPLAY_FALLBACK: Record<FunctionalEmailRole, string> = {
  support: LEGACY_SENDER_ADDRESS,
  billing: LEGACY_SENDER_ADDRESS,
  legal: LEGACY_SENDER_ADDRESS,
  dpo: LEGACY_DPO_ADDRESS,
  security: LEGACY_SENDER_ADDRESS,
  noreply: LEGACY_SENDER_ADDRESS,
};

export interface FunctionalContact {
  role: FunctionalEmailRole;
  label: string;
  purpose: string;
  address: string;
  /** true only when the build-time override names a provisioned mailbox. */
  configured: boolean;
}

/** Resolve one functional identity for display (never renders a fictitious address). */
export function functionalContact(
  role: FunctionalEmailRole,
  env?: Record<string, string | undefined>,
): FunctionalContact {
  const spec = roleSpec(role);
  const e = env ?? viteEnv();
  const override = String(e[spec.viteEnvVar] || "").trim();
  if (override) {
    return { role, label: spec.label, purpose: spec.purpose, address: override, configured: true };
  }
  return {
    role,
    label: spec.label,
    purpose: spec.purpose,
    address: LEGACY_DISPLAY_FALLBACK[spec.role],
    configured: false,
  };
}

/** Shorthand for the two most common display roles. */
export function supportAddress(env?: Record<string, string | undefined>): string {
  return functionalContact("support", env).address;
}
export function dpoAddress(env?: Record<string, string | undefined>): string {
  return functionalContact("dpo", env).address;
}
export function billingAddress(env?: Record<string, string | undefined>): string {
  return functionalContact("billing", env).address;
}
export function securityAddress(env?: Record<string, string | undefined>): string {
  return functionalContact("security", env).address;
}
