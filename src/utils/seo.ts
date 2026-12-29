/**
 * seo.ts — TRS-13 (2026-12-10): per-route meta, canonical URLs and honest
 * robots directives for the SPA.
 *
 * WHY THIS EXISTS: the whole app shipped ONE static <title>/<description>
 * (the corporate hub's) on every URL, no canonical link and no per-route
 * OG data — a crawler saw identical head metadata for the legal documents,
 * the product pages and a tokenised setup-password screen. This module maps
 * the CURRENT view (UIContext's custom navigation, not react-router <Routes>)
 * to per-route head metadata and applies it with plain DOM writes.
 *
 * Design rules:
 *   - PUBLIC routes get: real <title>, description, canonical URL,
 *     og:/twitter: overrides and `index, follow`.
 *   - EVERYTHING ELSE is auth-gated app surface: it gets `noindex, nofollow`
 *     and NO title/description writes (in-app views manage their own titles,
 *     e.g. DraftPro's document name).
 *   - One constant for the canonical origin (the deploy origin — the brand
 *     domain does not resolve yet, same decision as the R76 og:url fix).
 *   - Pure functions, no deps, so the route table can be unit-tested and the
 *     sitemap generator reuses it (single source of truth for "what is public").
 */

export const SITE_CANONICAL_ORIGIN = 'https://practice-pro-suite.vercel.app';

export interface PublicRouteMeta {
  path: string;
  title: string;
  description: string;
  /** false → emitted with noindex in robots meta and excluded from the sitemap */
  indexable: boolean;
}

/** The canonical public route table. App-internal paths are deliberately NOT
 *  listed — they are noindex by default (auth-gated product surface). */
export const PUBLIC_ROUTES: PublicRouteMeta[] = [
  {
    path: '/',
    title: 'PracticePro Systems — Build Systems That Help Scale Your Business',
    description:
      // AUDIT REMEDIATION P1-10 (2026-12-18): unified with the crawler
      // shell's description (the branding hook restores the SHELL's original
      // metas on the hub, so this table must carry the same text).
      'PracticePro Systems designs, builds and runs systems that help you scale your business — custom software, integrations, customer portals, payments and AI automation. Three products: Vega for law firms, Atrium for property portfolios, and Sentry for the gate. Client builds: Kozy Care. From Lagos, for businesses anywhere.',
    indexable: true,
  },
  {
    path: '/vega',
    // AUDIT REMEDIATION P1-10 (2026-12-18): title/description unified with
    // the crawler shell and the runtime branding swap (both already carried
    // the OS register — this table was the stale straggler).
    title: 'Vega — Legal Practice OS for Nigerian Law Firms | PracticePro',
    description:
      'Case management, AI-assisted drafting with ALOA, court-rule-aware calendaring and billing for Nigerian law firms — from intake to judgment, in one workspace. A PracticePro product.',
    indexable: true,
  },
  {
    path: '/atrium',
    title: 'Atrium — Property Management OS for Nigerian Portfolios | PracticePro',
    description:
      "Rent and service-charge collection, residents' portal, maintenance workflows, Sentry Pass visitor management and revenue intelligence for Nigerian property portfolios — applying the tenancy law of all 36 states and the FCT. A PracticePro product.",
    indexable: true,
  },
  {
    // AUDIT REMEDIATION (2026-12-18): SENTRY becomes the third public
    // product (owner decisions D-S1/D-S3). The marketing landing lives at
    // /visitormanagement — /sentry stays the live gatehouse/CSO operations
    // portal (bookmarkable by estate tablets, never repointed).
    path: '/visitormanagement',
    title: 'Sentry — Visitor Management & Access Control | PracticePro',
    description:
      'Sentry Access handles every gate visit: visitor pre-authorisation, 6-digit access codes and pass IDs, gatehouse verification, entry and exit records, and an offline lookup cache at the gate terminal. Standalone, with an optional Atrium integration.',
    indexable: true,
  },
  {
    // SIMPLIFY S1 (owner decision 2026-12-18, doc 04 §3 action 4): /komplet
    // is de-indexed — Komplete is internal-only, so there is no public
    // landing page to index. The route keeps working with the honest hub
    // redirect (App.tsx), it just no longer appears in search engines or
    // the generated sitemap.
    // AUDIT REMEDIATION P0.4 (2026-12-18, residual #6): the route previously
    // served a Komplete-branded tab title and bespoke-track description to
    // any visitor while rendering the neutral hub — the body and the
    // metadata disagreed. The title/description are now the hub's own
    // neutral wording (still noindex), so a visitor who lands on /komplet
    // sees Komplete nowhere.
    path: '/komplet',
    title: 'PracticePro Systems — Build Systems That Help Scale Your Business',
    description:
      'PracticePro Systems designs, builds and runs systems that help you scale your business — custom software, integrations, customer portals, payments and AI automation. Three products: Vega for law firms, Atrium for property portfolios, and Sentry for the gate. Client builds: Kozy Care. From Lagos, for businesses anywhere.',
    indexable: false,
  },
  {
    path: '/privacy-policy',
    title: 'Privacy Policy | PracticePro Systems',
    description:
      'How PracticePro Systems collects, uses, stores and protects personal data — NDPA-aligned, with role-specific terms and demonstrable consent records.',
    indexable: true,
  },
  {
    path: '/terms-of-service',
    title: 'Terms of Service | PracticePro Systems',
    description:
      'The terms governing use of PracticePro products and services — subscriptions, data ownership, acceptable use and liability.',
    indexable: true,
  },
  {
    path: '/data-processing-agreement',
    title: 'Data Processing Agreement | PracticePro Systems',
    description:
      'The Data Processing Agreement governing PracticePro processing of personal data on behalf of firms and controllers.',
    indexable: true,
  },
  {
    path: '/cookie-policy',
    title: 'Cookie Policy | PracticePro Systems',
    description:
      'What cookies and local storage PracticePro uses, what each one does, and how consent is enforced — including consent-gated analytics.',
    indexable: true,
  },
  {
    path: '/usage-policy',
    title: 'Usage Policy | PracticePro Systems',
    description:
      'The acceptable-use policy for PracticePro products: what the platforms may and may not be used for.',
    indexable: true,
  },
  {
    path: '/portal-terms-of-use',
    title: 'Portal Terms of Use | PracticePro Systems',
    description:
      'The terms of use for PracticePro resident and client portals — access, conduct and data handling for portal users.',
    indexable: true,
  },
  {
    path: '/resources',
    title: 'Resources | PracticePro Systems',
    description: 'Guides, release notes and documentation for the PracticePro platform.',
    indexable: true,
  },
  {
    path: '/vega/resources',
    title: 'Vega Resources | PracticePro Systems',
    description: 'Guides, release notes and documentation for Vega, the legal practice management platform.',
    indexable: true,
  },
  {
    path: '/atrium/resources',
    title: 'Atrium Resources | PracticePro Systems',
    description: 'Guides, release notes and documentation for Atrium, the property management platform.',
    indexable: true,
  },
  {
    path: '/portal/client/login',
    title: "Clients' Portal | Vega",
    description: 'Sign in to the Vega client portal.',
    indexable: false,
  },
  {
    path: '/portal/tenant/login',
    title: "Residents' Portal | Atrium",
    description: 'Sign in to the Atrium residents\' portal.',
    indexable: false,
  },
  {
    // SENTRY PORTAL (CSO brief, 2026-12-15): the standalone gatehouse/CSO
    // portal — linked from the Atrium landing page only. noindex: it is a
    // credential screen, not content.
    // WP3/F-002 (Master Remediation Programme, 2026-12-25): the title was
    // the legacy SentryPass name piped through the Atrium brand ("Portal |
    // Atrium") — an inherited product name plus the WRONG product's brand,
    // on the standalone Sentry product's own portal.
    // Corrected to the approved Sentry identity (PRODUCT_SURFACES.sentry —
    // 'PracticePro Sentry'); the description drops the Atrium-estate
    // framing for the standalone organisation register.
    path: '/sentry',
    title: 'PracticePro Sentry — Sign In',
    description: 'Secure visitor verification and gatehouse operations — sign in with the current shift credentials.',
    indexable: false,
  },
];

/** upsert-or-remove helper for a <meta> tag selected by name/property. */
function setMeta(attr: 'name' | 'property', key: string, content: string | null) {
  const selector = `meta[${attr}="${key}"]`;
  let el = document.head.querySelector(selector) as HTMLMetaElement | null;
  if (content === null) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(url: string | null) {
  let el = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (url === null) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', url);
}

export interface SeoRoute {
  pathname: string;
  /** UIContext's mapped view — used only to detect app-internal surface. */
  view: string;
}

/**
 * Apply per-route head metadata. Safe to call on every navigation.
 * - Public route → real title/description/canonical/OG/Twitter + index,follow
 * - App-internal → noindex,nofollow; title/description left untouched
 */
export function applyRouteSeo({ pathname, view }: SeoRoute): void {
  const route = PUBLIC_ROUTES.find((r) => r.path === pathname);

  if (!route) {
    // App-internal (auth-gated) surface — keep crawlers out, leave the
    // document alone otherwise (in-app views own their titles).
    setMeta('name', 'robots', 'noindex, nofollow');
    setCanonical(null);
    return;
  }

  const url = `${SITE_CANONICAL_ORIGIN}${pathname === '/' ? '/' : pathname}`;
  document.title = route.title;
  setMeta('name', 'description', route.description);
  setMeta('name', 'robots', route.indexable ? 'index, follow' : 'noindex, nofollow');
  setCanonical(url);
  setMeta('property', 'og:title', route.title);
  setMeta('property', 'og:description', route.description);
  setMeta('property', 'og:url', url);
  setMeta('name', 'twitter:title', route.title);
  setMeta('name', 'twitter:description', route.description);
}
