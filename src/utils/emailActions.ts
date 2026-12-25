/**
 * Email action deep links — the machinery behind the welcome email's
 * "Get Started" step buttons.
 *
 * 2026-09-17 (round 3 of the welcome-email link saga):
 *   - Round 1: links pointed at https://practicepro.ng/... (never registered,
 *     NXDOMAIN) — every button was dead.
 *   - Round 2: links pointed at live Help Center sections
 *     (/help/<sectionId>) — real pages, but "Add your first Property"
 *     promised an ACTION and delivered a help article.
 *   - Round 3 (this file): buttons that promise an action now deep-link
 *     INTO the app with that flow open, e.g. /properties?action=new_property
 *     opens the Properties view with the New Property modal ready.
 *
 * The URL contract:
 *   /properties?action=new_property  → Properties view + New Property modal
 *   /matters?action=new_matter      → Matters view + New Matter modal
 *
 * Authenticated + onboarded users land straight in the flow (App.tsx's
 * MainContent effect consumes the param). Unauthenticated clickers get the
 * URL parked in sessionStorage by the redirect effect and delivered after
 * login (see practicepro_pending_redirect in App.tsx) — the parking
 * allowlist below is deliberately EXACT-MATCH so nothing but these two
 * blessed URLs can plant a post-login redirect.
 */

export interface EmailActionTarget {
  /** The app view (UIContext View id) to navigate to. */
  view: string;
  /** The modal (ModalType) to open once the view is mounted. */
  modal: string;
}

/** Action param values → view + modal. Anything not listed is ignored. */
export const EMAIL_ACTION_TARGETS: Record<string, EmailActionTarget> = {
  new_property: { view: 'properties', modal: 'newProperty' },
  new_matter: { view: 'matters', modal: 'newMatter' },
};

/**
 * Resolve an ?action= param to its target. Returns null for unknown,
 * empty, or hostile values — the caller must treat null as "do nothing".
 */
export function resolveEmailAction(action: string | null | undefined): EmailActionTarget | null {
  if (!action) return null;
  return EMAIL_ACTION_TARGETS[action] ?? null;
}

/**
 * The ONLY non-help URLs allowed to be parked as a pending redirect for
 * unauthenticated clickers. Exact strings — no prefixes, no wildcards, so
 * a crafted link can never inject an arbitrary post-login destination.
 */
export const SAFE_ACTION_REDIRECTS: readonly string[] = [
  '/properties?action=new_property',
  '/matters?action=new_matter',
  // SENTRY DECOUPLING (2026-12-24): a signed-out visitor deep-linking the
  // standalone Sentry console parks the destination and completes the handoff
  // after sign-in — the authentication redirect must PRESERVE Sentry context,
  // not strand the user on the marketing page and then the workspace home.
  // EXACT match only, and the workspace deep-link validator still refuses any
  // query string on it (e.g. a stale /sentry/admin?app=vega is NOT parked).
  '/sentry/admin',
];

// ─── WORKSPACE DEEP-LINK PATTERNS (owner spec 2026-12-13) ─────────────────────
// Internal-staff email CTAs ("Log In") deep-link into the workspace:
//   /tasks/<taskId>?login=<product>  — the assigned task
//   /billing?billingTab=inbox&login= — the Payment Proofs review screen
//   /messaging?login=                — the portal-inbound message inbox
// An unauthenticated clicker has the URL parked by the redirect effect and
// delivered after sign-in. These are APP WORKSPACE views (the user's own
// data) — still validated strictly: the path must match the patterns below,
// the taskId must be a plain id, and the ONLY accepted query params are the
// email CTAs' own (login theme key + the Financials tab key), so a crafted
// link can't smuggle an arbitrary destination or parameter.

/** The Financials tabs an emailed deep link may preselect. */
const SAFE_BILLING_TABS = new Set([
  'overview', 'invoices', 'revenue', 'payments', 'vacancies', 'automations',
  'inbox', 'reconcile', 'reports', 'monitor', 'trust', 'maintenance', 'residents', 'tax',
]);

function isSafeQueryForWorkspacePath(pathname: string, search: string): boolean {
  const query = search.startsWith('?') ? search.slice(1) : search;
  if (!query) return true;
  const params = new URLSearchParams(query);
  for (const key of Array.from(params.keys())) {
    if (key === 'login') {
      const v = params.get(key) || '';
      if (!/^[a-z]{1,10}$/.test(v)) return false;
    } else if (key === 'billingTab' && pathname === '/billing') {
      const v = params.get(key) || '';
      if (!SAFE_BILLING_TABS.has(v)) return false;
    } else if (key === 'tab' && pathname === '/billing') {
      // ATRIUM §2: '?tab=' is the accepted alias of billingTab (BillingView
      // reads both) — emailed invoice links may use either spelling.
      const v = params.get(key) || '';
      if (!SAFE_BILLING_TABS.has(v)) return false;
    } else if (key === 'highlight' && pathname === '/billing') {
      // ATRIUM §2: the exact-row highlight for an emailed invoice link.
      // Validated to a plain record id (uuid-ish / slug) — never a
      // path-shaped payload, script or selector.
      const v = params.get(key) || '';
      if (!/^[-\w:]{1,64}$/.test(v)) return false;
    } else {
      return false; // any other param is not one an email CTA ever carries
    }
  }
  return true;
}

function isSafeWorkspaceDeepLink(pathname: string, search: string): boolean {
  // /tasks and /tasks/<taskId> — taskId is a plain id (uuid-ish), never a
  // traversal or path-shaped payload.
  if (pathname === '/tasks') return isSafeQueryForWorkspacePath(pathname, search);
  if (pathname.startsWith('/tasks/')) {
    const id = pathname.slice('/tasks/'.length);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return false;
    return isSafeQueryForWorkspacePath(pathname, search);
  }
  if (pathname === '/billing' || pathname === '/messaging') {
    return isSafeQueryForWorkspacePath(pathname, search);
  }
  return false;
}

/**
 * Is this path a safe pending-redirect target?
 *   - /help and /help/<section> (the round-2 contract)
 *   - the exact action URLs above
 *   - the workspace deep-link patterns (tasks / billing / messaging) with
 *     strictly-validated query params
 * Anything else must be rejected. Traversal segments (`..`) and duplicate
 * slashes are rejected outright — they can smuggle a non-help destination
 * past the /help prefix check (e.g. "/help/../properties?action=...").
 */
export function isSafePendingRedirectPath(path: string): boolean {
  if (!path || path.includes('..') || path.includes('//')) return false;
  if (path === '/help' || path.startsWith('/help/')) return true;
  if (SAFE_ACTION_REDIRECTS.includes(path)) return true;
  const qIdx = path.indexOf('?');
  const pathname = qIdx === -1 ? path : path.slice(0, qIdx);
  const search = qIdx === -1 ? '' : path.slice(qIdx);
  return isSafeWorkspaceDeepLink(pathname, search);
}
