/**
 * pwaInstall.ts — pure logic for the Add-to-Home-Screen install prompt.
 *
 * The interactive half lives in src/hooks/usePwaInstallPrompt.ts and the
 * card in src/components/InstallPromptCard.tsx; everything testable
 * without a DOM lives HERE so the deploy gate can lock it in.
 *
 * OWNER DIRECTION (2026-12-13):
 *   - The prompt is STRICTLY post-sign-in and web-browser-only — never on
 *     the Capacitor APK, never in an already-installed standalone shell,
 *     never for anonymous visitors.
 *   - The card is product-scoped: workspace users get
 *     "Add PracticePro Atrium / Vega / Komplete to Home Screen";
 *     residents and clients get their OWN portal-scoped cards —
 *     "Add Resident Portal to Home Screen" /
 *     "Add Client Portal to Home Screen".
 *   - Copy stays honest: no offline/access claims (there is no service
 *     worker); the subtitle promises one-tap access only.
 */

// ─── Persistence keys + cooldown ────────────────────────────────────────

/** localStorage: epoch-ms timestamp of the last "Not now" dismissal (the
 *  WORKSPACE variants + the legacy fallback for the portal variants). */
export const LS_DISMISSED_AT = 'pp_pwa_install_dismissed_at_v1';
/** Portal-variant keys (CSO brief, Chunk 6.2): dismissal is remembered PER
 *  PORTAL — dismissing on the Residents' Portal never suppresses the
 *  Clients' Portal prompt (and vice versa). Workspace variants keep the
 *  legacy key so existing dismissals survive. */
export const LS_DISMISSED_AT_RESIDENT = 'pp_pwa_install_dismissed_at_resident_v1';
export const LS_DISMISSED_AT_CLIENT = 'pp_pwa_install_dismissed_at_client_v1';
/** localStorage: '1' once the app was installed from THIS browser (appinstalled). */
export const LS_INSTALLED = 'pp_pwa_installed_v1';

/** The dismissal key for a variant (per-portal for the two portals). */
export function dismissedAtKeyFor(variant: InstallVariant | null): string {
  if (variant === 'resident-portal') return LS_DISMISSED_AT_RESIDENT;
  if (variant === 'client-portal') return LS_DISMISSED_AT_CLIENT;
  return LS_DISMISSED_AT;
}

/** Read the dismissal timestamp for a variant — the per-portal keys fall
 *  back to the legacy key so pre-split dismissals keep holding. Pure. */
export function readDismissedAtFor(
  variant: InstallVariant | null,
  storage: Pick<Storage, 'getItem'>,
): number | null {
  try {
    const key = dismissedAtKeyFor(variant);
    const raw = storage.getItem(key);
    if (raw === null && (variant === 'resident-portal' || variant === 'client-portal')) {
      const legacy = storage.getItem(LS_DISMISSED_AT);
      const n2 = Number(legacy);
      return legacy !== null && Number.isFinite(n2) ? n2 : null;
    }
    const n = Number(raw);
    return raw !== null && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** 21 days — the middle of the 14–30 day cooldown the spec calls for. */
export const INSTALL_COOLDOWN_MS = 21 * 24 * 60 * 60 * 1000;

/** Has a "Not now" cooldown not yet expired? (Pure — clock injected.) */
export function cooldownActive(nowMs: number, dismissedAtMs: number | null): boolean {
  if (dismissedAtMs === null) return false;
  if (!Number.isFinite(dismissedAtMs)) return false;
  return nowMs - dismissedAtMs < INSTALL_COOLDOWN_MS;
}

// ─── Install variant resolution ─────────────────────────────────────────

export type InstallVariant =
  | 'atrium'
  | 'vega'
  | 'komplete'
  | 'sentry'
  | 'shortlet'
  | 'resident-portal'
  | 'client-portal';

export interface InstallCopy {
  /** Card title (exact owner-approved strings). */
  title: string;
  /** Card subtitle — shared, honest (one-tap access only). */
  subtitle: string;
  /** Manifest the browser should install under this context. */
  manifestUrl: string;
  /** 180px product mark shown in the card tile. */
  markUrl: string;
  markAlt: string;
  /** Primary action label for Chromium-class browsers. */
  installLabel: string;
}

const SUBTITLE = 'Quick one-tap access from your home screen or app drawer.';

export const INSTALL_COPY: Record<InstallVariant, InstallCopy> = {
  atrium: {
    title: 'Add PracticePro Atrium to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/atrium/manifest.webmanifest',
    markUrl: '/brand/atrium/apple-touch-icon.png',
    markAlt: 'Atrium mark',
    installLabel: 'Install',
  },
  vega: {
    title: 'Add PracticePro Vega to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/vega/manifest.webmanifest',
    markUrl: '/brand/vega/apple-touch-icon.png',
    markAlt: 'Vega mark',
    installLabel: 'Install',
  },
  komplete: {
    title: 'Add PracticePro Komplete to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/komplete/manifest.webmanifest',
    markUrl: '/brand/komplete/apple-touch-icon.png',
    markAlt: 'Komplete mark',
    installLabel: 'Install',
  },
  sentry: {
    title: 'Add PracticePro Sentry to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/sentry/manifest.webmanifest',
    markUrl: '/brand/sentry/apple-touch-icon.png',
    markAlt: 'Sentry mark',
    installLabel: 'Install',
  },
  // ATRIUM SHORTLET (ADR-0008 D1): product-scoped installation identity.
  shortlet: {
    title: 'Add Atrium Shortlet to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/shortlet/manifest.webmanifest',
    markUrl: '/brand/shortlet/apple-touch-icon.png',
    markAlt: 'Atrium Shortlet mark',
    installLabel: 'Install',
  },
  'resident-portal': {
    title: 'Add Resident Portal to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/atrium/manifest-resident.webmanifest',
    markUrl: '/brand/atrium/apple-touch-icon.png',
    markAlt: 'Atrium mark',
    installLabel: 'Install',
  },
  'client-portal': {
    title: 'Add Client Portal to Home Screen',
    subtitle: SUBTITLE,
    manifestUrl: '/brand/vega/manifest-client.webmanifest',
    markUrl: '/brand/vega/apple-touch-icon.png',
    markAlt: 'Vega mark',
    installLabel: 'Install',
  },
};

/**
 * Resolve which install variant the CURRENT signed-in user should see.
 *
 * Portal roles win first — a resident of an Atrium estate and a client of
 * a Vega firm get the PORTAL cards regardless of what their owning firm
 * runs (a Komplete firm's tenants are still residents of its properties).
 * Workspace users resolve off ProductContext's canonical product:
 * 'atrium' | 'vega' | 'unified' (unified = Komplete).
 *
 * VEGA TITLE ISOLATION (owner directive §8, 2026-12-27): the optional
 * `surface` refines the WORKSPACE resolution — a unified firm inside the
 * VEGA shell (installed Vega PWA / ?shell=vega / /vega route) installs the
 * VEGA identity, because the card and the manifest must advertise the
 * experience the user is actually in. The Komplete shell (start
 * /?shell=komplete, no surface marker or marker 'komplete') keeps Komplete.
 *
 * Returns null when the context cannot be trusted yet (hydration default
 * or an unresolved role) — the caller must NOT render a card then.
 */
export function resolveInstallVariant(
  role: string | undefined | null,
  product: string | undefined | null,
  isProductResolved: boolean,
  surface?: 'vega' | 'atrium' | 'komplete' | 'sentry' | 'practicepro' | null,
): InstallVariant | null {
  const r = (role ?? '').toLowerCase();
  if (r === 'tenant') return 'resident-portal';
  if (r === 'client') return 'client-portal';
  // Pending accounts are signed in but not approved — the workspace they
  // would install is not one they can use yet. No prompt.
  if (r === 'pending' || r === '') return null;

  if (!isProductResolved) return null;
  const p = (product ?? '').toLowerCase();
  if (p === 'atrium' || p === 'property') return 'atrium';
  if (p === 'vega' || p === 'legal') return 'vega';
  if (p === 'unified' || p === 'komplete') {
    // Surface-aware: the Vega shell never installs Komplete.
    if (surface === 'vega') return 'vega';
    return 'komplete';
  }
  // SENTRY PWA (product-scoped PWA round, 2026-12-22): a STANDALONE Sentry
  // organisation (firm product 'sentry') gets the dedicated Sentry
  // installation card — their workspace IS the Sentry operations surface
  // (the standalone journey routes them to /sentry/admin). An Atrium firm
  // with the vms ADD-ON keeps product 'atrium' and resolves the Atrium
  // card — their Sentry usage lives inside the Atrium workspace, and the
  // add-on is never implied to be a separate installation (a Komplete
  // subscription is likewise never proof of Sentry). The card carries the
  // Sentry manifest (id /sentry-app), never a generic or wrong-product
  // install.
  if (p === 'sentry') return 'sentry';
  // ATRIUM SHORTLET: shortlet-product firms install the Shortlet identity.
  if (p === 'shortlet') return 'shortlet';
  return null;
}

/**
 * PORTAL PWA (CSO brief, Chunk 6.2): the install prompt may ALSO appear
 * for an ANONYMOUS visitor who is ON a portal login route — "when a
 * resident or client visits or logs into Residents' Portal or Clients'
 * Portal… and the portal isn't already running in standalone installed
 * mode". Anonymous visitors on any OTHER path get nothing.
 */
export function resolveInstallVariantForRoute(
  pathname: string,
  role: string | undefined | null,
): InstallVariant | null {
  const r = (role ?? '').toLowerCase();
  if (r === 'tenant' || r === 'client') return null; // signed-in users resolve via resolveInstallVariant
  if (pathname === '/portal/tenant/login') return 'resident-portal';
  if (pathname === '/portal/client/login') return 'client-portal';
  return null;
}

// ─── Platform / environment detection ───────────────────────────────────

/** Already running as an installed PWA (standalone display-mode / iOS)? */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mql = window.matchMedia?.('(display-mode: standalone)');
    if (mql?.matches) return true;
    // iOS Safari pre-13 standalone flag (still honoured for safety).
    if ((window.navigator as any).standalone === true) return true;
    // Minimal-ui also counts as "installed" — no prompt needed there.
    const minimal = window.matchMedia?.('(display-mode: minimal-ui)');
    if (minimal?.matches) return true;
  } catch {
    /* matchMedia unavailable — assume not standalone */
  }
  return false;
}

// ─── PWA shell routing (Unified Builder Pass Chunk 1, 2026-12-15) ────────

/**
 * True when running inside an APP SHELL — an installed standalone PWA or
 * the Capacitor APK. Auth surfaces inside a shell must never navigate to
 * the marketing site in-shell (Chunk 2: external browser instead).
 */
export function isAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if ((window as any).Capacitor?.isNativePlatform?.()) return true;
  } catch {
    /* not Capacitor */
  }
  return isStandaloneDisplay();
}

/**
 * Open a MAIN-SITE / MARKETING url from a login/auth screen (Chunk 2.2):
 * inside an app shell the link must open in the EXTERNAL browser
 * (window.open + noopener/noreferrer hands the URL to the OS browser),
 * never trap the user on a marketing landing page inside the PWA shell.
 * In a regular browser tab this simply opens a new tab.
 *
 * HIJACK FIX (2026-12-15): window.open alone is NOT enough on Android —
 * a NEW-BROWSING-CONTEXT navigation to a URL inside an installed PWA's
 * scope is handed to the PWA itself, so the "Open website" button looped
 * straight back into this same login shell. The escape is now two-layered:
 *
 *   1. ANDROID STANDALONE — hand the URL to the real browser with an
 *      intent:// navigation pinned to the Chrome package (the browser the
 *      WebAPK itself runs in; the WebAPK also matches the https intent,
 *      so the package pin is what keeps the loop out) with
 *      S.browser_fallback_url covering every failure path.
 *   2. EVERYWHERE ELSE — window.open; when that is blocked, an in-tab
 *      navigation. Callers pass the URL through websiteUrlForShell() so
 *      even a captured landing renders the MARKETING page (the ?web=1
 *      marker) instead of the shell's login screen — no login loop on
 *      any platform, worst case is marketing in an app window.
 */
export function openMainSiteExternal(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    // Android standalone shells only (a plain browser tab window.opens fine).
    const nav = window.navigator as any;
    const androidStandalone =
      isStandaloneDisplay() &&
      !nav?.Capacitor?.isNativePlatform?.() &&
      /android/i.test(nav?.userAgent || '');
    if (androidStandalone) {
      const u = new URL(url, window.location.origin);
      window.location.href =
        `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;` +
        `package=com.android.chrome;` +
        `S.browser_fallback_url=${encodeURIComponent(u.href)};end`;
      return;
    }
  } catch {
    /* intent construction failed — fall through to window.open */
  }
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  // Popup-blocked (rare — this runs from a click handler): fall back to an
  // in-tab navigation so the link is never a dead button.
  if (!opened) {
    try {
      window.location.href = url;
    } catch {
      /* never crash on a link */
    }
  }
}

// ─── In-shell website handoff (hijack fix, 2026-12-15) ──────────────────

/** The query marker an in-shell "Open website" handoff carries. App.tsx
 *  honours it by rendering the MARKETING page inside the shell instead of
 *  the direct-to-auth login — the one sanctioned way a standalone shell
 *  shows the website, so the handoff can never loop back into a login. */
export const WEBSITE_ESCAPE_PARAM = 'web';

/** Same-origin product/marketing page URL carrying the ?web=1 marker. */
export function websiteUrlForShell(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  const withMarker = `${clean}${clean.includes('?') ? '&' : '?'}${WEBSITE_ESCAPE_PARAM}=1`;
  try {
    return new URL(withMarker, window.location.origin).href;
  } catch {
    return withMarker;
  }
}

/** True when the CURRENT navigation explicitly asked for the website from
 *  inside a shell (?web=1) — the standalone router must NOT intercept it
 *  with the direct-to-auth landing. */
export function isWebsiteEscapeRequest(search: string): boolean {
  try {
    return new URLSearchParams(search).get(WEBSITE_ESCAPE_PARAM) === '1';
  } catch {
    return false;
  }
}

/** The marketing page a workspace surface's "Open website" should show —
 *  its OWN product page (a Vega shell shows the Vega site, not Atrium's).
 *  The Sentry surface's hand-off goes to the company hub (Sentry has no
 *  separate marketing site — /sentry is the operations portal itself). */
export function surfaceWebsitePath(surface: PwaSurface): '/vega' | '/atrium' | '/' {
  if (surface === 'vega') return '/vega';
  if (surface === 'atrium') return '/atrium';
  return '/';
}

/** The workspace surface an installed PWA belongs to. `practicepro` is the
 *  NEUTRAL pre-auth surface (SIMPLIFY S1, doc 04 §3 action 5): an installed
 *  shell with no signal about which product it belongs to can no longer
 *  advertise the internal-only Komplete brand before login — it shows the
 *  suite brand instead. Explicit signals (?shell=komplete, a cached unified
 *  user) still resolve to `komplete` — in-app Komplete identity is
 *  unchanged for existing unified tenants (D3). */
export type PwaSurface = 'atrium' | 'vega' | 'komplete' | 'sentry' | 'practicepro';

/**
 * Resolve which workspace surface the standalone shell should authenticate
 * against (Chunk 1: direct-to-auth routing, never marketing). Source order:
 *   1. the `?shell=` marker carried by the workspace manifests' start_url
 *      (/atrium?shell=atrium, /vega?shell=vega, /?shell=komplete);
 *   2. the route itself (/atrium, /vega — pre-install links still work);
 *   3. the last signed-in user's cached product (an expired session still
 *      knows which workspace this shell was for);
 *   4. the neutral PracticePro surface (SIMPLIFY S1: was the Komplete hub —
 *      a pre-auth shell must not advertise the internal-only brand).
 */
export function resolvePwaSurface(
  pathname: string,
  search: string,
  cachedProduct?: string | null,
  persistedSurface?: PwaSurface | null,
): PwaSurface {
  try {
    const shell = new URLSearchParams(search).get('shell');
    if (shell === 'atrium' || shell === 'vega' || shell === 'komplete') return shell;
  } catch {
    /* unparseable search — fall through */
  }
  // PRODUCT-SCOPED PWA ROUND (2026-12-22, Phase 3): the surface marker
  // resolved at START time is persisted per window (sessionStorage) so it
  // survives ordinary client-side navigation — Komplete's start_url is
  // `/?shell=komplete`, and the marker leaves the URL on the first in-app
  // navigation. A persisted marker is written ONLY from the start-URL
  // marker (the manifest's own identity signal), so it outranks the route:
  // an in-shell navigation to /atrium inside an installed Vega PWA must
  // not rebrand the shell.
  if (
    persistedSurface === 'atrium' || persistedSurface === 'vega' ||
    persistedSurface === 'komplete' || persistedSurface === 'sentry'
  ) {
    return persistedSurface;
  }
  if (pathname === '/atrium' || pathname.startsWith('/atrium/')) return 'atrium';
  if (pathname === '/vega' || pathname.startsWith('/vega/')) return 'vega';
  const p = (cachedProduct ?? '').toLowerCase();
  if (p === 'atrium' || p === 'property') return 'atrium';
  if (p === 'vega' || p === 'legal') return 'vega';
  // D3 (owner decision 2026-12-18): a cached UNIFIED user's shell keeps its
  // Komplete identity even with an expired session — in-app Komplete
  // branding is unchanged for existing unified tenants.
  if (p === 'unified' || p === 'komplete') return 'komplete';
  return 'practicepro';
}

// ─── Surface persistence (Phase 3: identity survives navigation) ────────

/**
 * sessionStorage key carrying THIS WINDOW's resolved PWA surface. Per-window
 * by design (sessionStorage): the identity is the browsing context the
 * installed shell launched with — a browser tab sharing the origin keeps
 * its own (absent) marker, and closing the shell forgets it.
 */
export const PWA_SURFACE_SESSION_KEY = 'practicepro_pwa_surface';

/**
 * The strong surface signals carried by manifest start URLs:
 *   ?shell=vega | ?shell=atrium | ?shell=komplete | ?app=sentry
 * (the Sentry PWA's marker lives on the dedicated /sentry workflow routes).
 * NOTE the narrower return type than PwaSurface: a marker is always a
 * CONCRETE product surface — the neutral 'practicepro' surface is the
 * absence of a marker, never a marker itself.
 */
export type SurfaceMarker = 'vega' | 'atrium' | 'komplete' | 'sentry';

export function surfaceMarkerFromSearch(search: string): SurfaceMarker | null {
  try {
    const params = new URLSearchParams(search);
    const shell = params.get('shell');
    if (shell === 'atrium' || shell === 'vega' || shell === 'komplete') return shell;
    const app = params.get('app');
    if (app === 'sentry') return 'sentry';
  } catch {
    /* unparseable search */
  }
  return null;
}

/** True when the CURRENT navigation carries the Sentry PWA marker. */
export function isSentrySurfaceContext(search: string): boolean {
  return surfaceMarkerFromSearch(search) === 'sentry';
}

/** Read this window's persisted surface (sessionStorage; never throws). */
export function readPersistedSurface(): SurfaceMarker | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(PWA_SURFACE_SESSION_KEY);
    if (raw === 'atrium' || raw === 'vega' || raw === 'komplete' || raw === 'sentry') return raw;
    return null;
  } catch {
    return null;
  }
}

/**
 * Persist a surface marker for this window. ONLY the strong start-URL
 * marker may write it (callers pass source === 'marker'); the cached-user
 * fallback and the route fallback are heuristics and must never overwrite
 * the manifest-derived identity.
 */
export function persistSurfaceMarker(surface: SurfaceMarker, source: 'marker' | 'route'): void {
  if (source !== 'marker') return;
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(PWA_SURFACE_SESSION_KEY, surface);
  } catch {
    /* private mode — the marker is best-effort */
  }
}

/**
 * LIVE surface resolution for the running shell: the pure resolver plus
 * this window's persisted marker, with the marker write-back. Order:
 *   1. the start-URL marker (?shell= / ?app=sentry) — also persisted;
 *   2. the persisted marker (survives navigation; Komplete loses its
 *      ?shell=komplete query on the first in-app navigation);
 *   3. the route itself (pre-install links);
 *   4. the last signed-in user's cached product;
 *   5. the neutral PracticePro surface.
 */
export function resolvePwaSurfaceLive(
  pathname: string,
  search: string,
  cachedProduct?: string | null,
): PwaSurface {
  const marker = surfaceMarkerFromSearch(search);
  if (marker) {
    persistSurfaceMarker(marker, 'marker');
    return marker;
  }
  return resolvePwaSurface(pathname, search, cachedProduct, readPersistedSurface());
}

/**
 * iOS / iPadOS browser (all engines are WebKit; beforeinstallprompt never
 * fires) — these get the Share → Add to Home Screen hint instead of a
 * native prompt button.
 */
export function isIOSWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iphone|ipod/i.test(ua)) return true;
  // iPadOS 13+ masquerades as desktop Safari — the touch-point probe is
  // the standard tell.
  if (/ipad/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

/** Desktop Safari (16.4+ supports Add to Dock; no beforeinstallprompt). */
export function isDesktopSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (isIOSWebKit()) return false;
  const isSafari = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(ua);
  return isSafari;
}

export type InstallPlatform =
  /** Chromium-class: beforeinstallprompt fires; native install UI. */
  | 'chromium'
  /** iOS/iPadOS: manual Share → Add to Home Screen hint. */
  | 'ios'
  /** Desktop Safari: File → Add to Dock hint. */
  | 'safari-desktop'
  /** No install path (e.g. Firefox desktop) — suppress cleanly. */
  | 'unsupported';

export function classifyInstallPlatform(hasDeferredPrompt: boolean): InstallPlatform {
  if (isIOSWebKit()) return 'ios';
  if (hasDeferredPrompt) return 'chromium';
  if (isDesktopSafari()) return 'safari-desktop';
  return 'unsupported';
}

// ─── Manifest href management ───────────────────────────────────────────

// LOGO-SWAP LOOP FIX (2026-12-15, owner direction): manifest hrefs are now
// STABLE, query-free URLs. The old `?v=${BUILD_SHA}` cache-buster churned
// every <link rel="manifest"> href on every deploy, forcing Chrome to
// re-evaluate the manifest and pair that with the root↔variant identity
// flip into the recurring "App update available → Review logo and name
// updates" dialog. Freshness is guaranteed by headers instead: vercel.json
// serves the catch-all (which includes every *.webmanifest) with
// no-cache/no-store, so browsers always revalidate the tiny JSON while the
// URL — the identity an installed PWA is recorded under — never changes.
//
// The second half of the fix lives in the variant manifests themselves:
// each workspace product manifest now carries a DISTINCT app id
// (/atrium, /vega, /komplete vs the root app's "/"), so a product manifest
// can never be interpreted as an identity UPDATE of the root PracticePro
// install — the same pattern the portal manifests already use.

/** Stable manifest href for a variant (never varies across deploys). */
export function manifestHrefFor(variant: InstallVariant): string {
  return INSTALL_COPY[variant].manifestUrl;
}

/** The default (company) manifest href — the exact URL index.html ships. */
export function defaultManifestHref(): string {
  return '/manifest.webmanifest';
}

/** Point <link rel="manifest"> at `href`; create the link if absent. */
export function setManifestLink(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'manifest');
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== href) link.setAttribute('href', href);
}

// ─── Portal PWA (CSO brief, Chunk 6): installed-app names ────────────────

/** The home-screen/dock label for a variant (apple-mobile-web-app-title).
 *  Portal installs get their OWN names — the installed Residents' Portal
 *  is not the PracticePro app. */
export function appleTitleFor(variant: InstallVariant): string {
  switch (variant) {
    case 'resident-portal': return "Residents' Portal";
    case 'client-portal': return "Clients' Portal";
    case 'atrium': return 'Atrium';
    case 'shortlet': return 'Atrium Shortlet';
    case 'vega': return 'Vega';
    case 'komplete': return 'Komplete';
    case 'sentry': return 'Sentry';
  }
}

/** Set meta[name=apple-mobile-web-app-title] (the iOS home-screen label). */
export function setAppleTitle(title: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', 'apple-mobile-web-app-title');
    document.head.appendChild(el);
  }
  if (el.getAttribute('content') !== title) el.setAttribute('content', title);
}

/** The shipped default (index.html). */
export const DEFAULT_APPLE_TITLE = 'PracticePro';
