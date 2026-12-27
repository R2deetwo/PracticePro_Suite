import { useEffect } from 'react';
import { resolvePwaSurfaceLive } from '../../../utils/pwaInstall';

/** R76 (2026-11-24): the live canonical origin. practicepro.ng does NOT
 *  resolve (NXDOMAIN) — every og:url the hook wrote pointed at a dead
 *  domain. The static shells (vega.html / atrium.html) and this runtime
 *  swap now both use the deploy origin. Flip this one constant when the
 *  brand domain is bought and pointed. */
const LIVE_ORIGIN = 'https://practice-pro-suite.vercel.app';

/**
 * useProductBranding — per-product document identity (owner direction:
 * "this applies to the logos, favicons, icons, etc").
 *
 * The app is a single SPA with ONE index.html, so by default every route
 * shares the PracticePro company favicon + title. This hook swaps the
 * document's identity while a PRODUCT page is active — favicon (SVG for
 * modern browsers, PNG for Safari), apple-touch-icon, <title>,
 * apple-mobile-web-app-title, theme-color and the og:/twitter: card —
 * and restores the PracticePro company identity on the hub page and on
 * unmount. The company brand always returns; the product brand is an
 * overlay, never a takeover.
 *
 * og:/twitter: metas and the stock title/theme-color tags are edited
 * IN PLACE (a duplicate og:title would be ignored by some scrapers —
 * the first node in the document wins), with their original contents
 * captured on first edit and restored afterwards. The stock favicon and
 * apple-touch-icon links are REMOVED from the head while a product page
 * is active and re-inserted on return (R25): appending the product links
 * after the company icon left the company icon FIRST in the list, and
 * browsers kept showing the PracticePro icon on /vega and /atrium — the
 * owner never saw a product favicon at all.
 */

type ProductBrand = {
    /** <title> + og:title / twitter:title */
    title: string;
    /** meta description + og:description / twitter:description */
    description: string;
    /** Absolute URL of the product page (og:url). */
    url: string;
    /** SVG favicon (Chrome / Edge / Firefox). */
    faviconSvg: string;
    /** PNG favicon fallback (Safari does not use SVG favicons). */
    faviconPng: string;
    /** 180x180 apple-touch-icon. */
    appleTouch: string;
    /** apple-mobile-web-app-title. */
    appleTitle: string;
    /** Browser chrome colour (light scheme). */
    themeColor: string;
    /** 1200x630 social card. */
    ogImage: string;
    ogImageAlt: string;
};

export const PRODUCT_BRANDS: Record<'vega' | 'atrium' | 'komplete' | 'sentry', ProductBrand> = {
    vega: {
        title: 'Vega — Legal Practice OS for Nigerian Law Firms | PracticePro',
        description:
            'Case management, AI-assisted drafting with ALOA, court-rule-aware calendaring and billing for Nigerian law firms — from intake to judgment, in one workspace. A PracticePro product.',
        url: `${LIVE_ORIGIN}/vega`,
        faviconSvg: '/brand/vega/favicon.svg',
        faviconPng: '/brand/vega/favicon-48.png',
        appleTouch: '/brand/vega/apple-touch-icon.png',
        appleTitle: 'Vega',
        themeColor: '#FFFFFF',
        ogImage: `${LIVE_ORIGIN}/assets/landing/og-vega.png`,
        ogImageAlt: 'PracticePro Vega — the legal practice OS for Nigerian law firms',
    },
    atrium: {
        title: 'Atrium — Property Management OS for Nigerian Portfolios | PracticePro',
        description:
            "Rent and service-charge collection, residents' portal, maintenance workflows, Sentry Pass visitor management and revenue intelligence for Nigerian property portfolios — applying the tenancy law of all 36 states and the FCT. A PracticePro product.",
        url: `${LIVE_ORIGIN}/atrium`,
        faviconSvg: '/brand/atrium/favicon.svg',
        faviconPng: '/brand/atrium/favicon-48.png',
        appleTouch: '/brand/atrium/apple-touch-icon.png',
        appleTitle: 'Atrium',
        themeColor: '#059669',
        ogImage: `${LIVE_ORIGIN}/assets/landing/og-atrium.png`,
        ogImageAlt: 'PracticePro Atrium — the property management OS for Nigerian portfolios',
    },
    komplete: {
        // R28: Komplete's own identity for the IN-APP document chrome (owner:
        // "there should be a favicon for complete"). There is no Komplete
        // landing page yet (the /komplet route serves the hub), so this
        // brand is consumed by the app shell, not by a marketing page.
        title: 'Komplete — Legal & Property in One Workspace | PracticePro',
        description:
            'Vega and Atrium on one workspace — matters, drafting, court-rule calendaring, properties, rent and residents — for firms that run both sides of the practice.',
        url: `${LIVE_ORIGIN}/komplet`,
        faviconSvg: '/brand/komplete/favicon.svg',
        faviconPng: '/brand/komplete/favicon-48.png',
        appleTouch: '/brand/komplete/apple-touch-icon.png',
        appleTitle: 'Komplete',
        // WP5/F-005 (2026-12-25): registered Komplete violet (was the
        // gatehouse-dark #0B1220 shared with Sentry).
        themeColor: '#7C3AED',
        ogImage: `${LIVE_ORIGIN}/assets/landing/og-vega.png`,
        ogImageAlt: 'PracticePro Komplete — legal and property in one workspace',
    },
    // SENTRY STANDALONE PHASE 1 (brand record/assets): the third product's
    // identity — the Gatehouse mark, favicon and OG card generated by
    // scripts/generate-sentry-brand-assets.py. Consumed by useSiteChrome on
    // /visitormanagement (the passthrough is retired — the assets exist) and
    // by the standalone admin surface's document identity.
    sentry: {
        title: 'Sentry — Visitor Management & Access Control | PracticePro',
        description:
            'Visitor pre-authorisation, 6-digit access codes and pass IDs, gatehouse verification, entry and exit records for estates and organisations — standalone, with an optional Atrium integration. A PracticePro product.',
        url: `${LIVE_ORIGIN}/visitormanagement`,
        faviconSvg: '/brand/sentry/favicon.svg',
        faviconPng: '/brand/sentry/favicon-48.png',
        appleTouch: '/brand/sentry/apple-touch-icon.png',
        appleTitle: 'Sentry',
        themeColor: '#0B1220',
        ogImage: `${LIVE_ORIGIN}/assets/landing/og-sentry.png`,
        ogImageAlt: 'PracticePro Sentry — visitor management and access control',
    },
};

/** The stock index.html values, captured on first edit and restored on
 *  cleanup. Keyed by a stable selector. */
const ORIGINALS = new Map<string, string>();

const MANAGED_ATTR = 'data-pp-brand';

/** The company icon links, stashed off the head while a product identity
 *  is active. R25: while the company link stayed in the head, engines kept
 *  resolving the tab icon to it (first link in document order wins for a
 *  large share of browsers) — the product favicon never showed. */
const STASHED_COMPANY_LINKS: HTMLLinkElement[] = [];

function stashCompanyIconLinks() {
    if (STASHED_COMPANY_LINKS.length > 0) return; // already stashed
    document.head
        .querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]')
        .forEach((el) => {
            if (el.hasAttribute(MANAGED_ATTR)) return;
            STASHED_COMPANY_LINKS.push(el);
            el.remove();
        });
}

function restoreCompanyIconLinks() {
    if (STASHED_COMPANY_LINKS.length === 0) return;
    STASHED_COMPANY_LINKS.forEach((el) => {
        if (!el.isConnected) document.head.appendChild(el);
    });
    STASHED_COMPANY_LINKS.length = 0;
}

/** Metas edited in place (selector → brand key). */
const META_TARGETS: Array<{ find: string; attr: 'content' }> = [
    { find: 'meta[name="description"]', attr: 'content' },
    { find: 'meta[property="og:title"]', attr: 'content' },
    { find: 'meta[property="og:description"]', attr: 'content' },
    { find: 'meta[property="og:image"]', attr: 'content' },
    { find: 'meta[property="og:image:alt"]', attr: 'content' },
    { find: 'meta[name="twitter:title"]', attr: 'content' },
    { find: 'meta[name="twitter:description"]', attr: 'content' },
    { find: 'meta[name="twitter:image"]', attr: 'content' },
    { find: 'meta[name="twitter:image:alt"]', attr: 'content' },
    { find: 'meta[name="apple-mobile-web-app-title"]', attr: 'content' },
    { find: 'meta[name="theme-color"][media="(prefers-color-scheme: light)"]', attr: 'content' },
];

/** Values applied per brand, aligned with META_TARGETS order. */
function metaValues(b: ProductBrand): string[] {
    return [
        b.description,
        b.title,
        b.description,
        b.ogImage,
        b.ogImageAlt,
        b.title,
        b.description,
        b.ogImage,
        b.ogImageAlt,
        b.appleTitle,
        b.themeColor,
    ];
}

const ORIGINAL_TITLE = 'PracticePro Systems — Build Systems That Help Scale Your Business';

/** R41: favicons are aggressively cached by browsers (the owner was still
 *  seeing the retired dark Atrium coin long after R39 replaced it). Every
 *  product favicon now carries the build sha, so each deploy is a fresh
 *  fetch — same trick the landing assets have always used. */
const BUILD_SHA = (import.meta as any).env?.VITE_BUILD_SHA || 'r41';
const cacheBusted = (url: string) => (url.includes('?') ? url : `${url}?v=${BUILD_SHA}`);

function captureOriginal(el: Element, key: string) {
    if (!ORIGINALS.has(key)) {
        ORIGINALS.set(key, el.getAttribute('content') || '');
    }
}

function applyProductIdentity(b: ProductBrand) {
    document.title = b.title;
    // In-place metas.
    const values = metaValues(b);
    META_TARGETS.forEach((target, i) => {
        const el = document.head.querySelector(target.find);
        if (!el) return;
        captureOriginal(el, target.find);
        el.setAttribute('content', values[i]);
    });
    // og:url is product-only — create it if the stock head lacks one.
    let ogUrl = document.head.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (!ogUrl) {
        ogUrl = document.createElement('meta');
        ogUrl.setAttribute('property', 'og:url');
        document.head.appendChild(ogUrl);
    }
    if (!ORIGINALS.has('og:url')) ORIGINALS.set('og:url', ogUrl.getAttribute('content') || '');
    ogUrl.setAttribute('content', b.url);
    // Favicon: the company icon links leave the head entirely for the
    // duration (R25) — then the PNG + SVG product links are the ONLY icon
    // links in the document, so every engine resolves the product mark.
    stashCompanyIconLinks();
    const png = ensureLink('icon', 'image/png');
    png.setAttribute('sizes', '48x48');
    png.setAttribute('href', cacheBusted(b.faviconPng));
    const svg = ensureLink('icon', 'image/svg+xml');
    svg.setAttribute('href', cacheBusted(b.faviconSvg));
    const apple = ensureLink('apple-touch-icon');
    apple.setAttribute('sizes', '180x180');
    apple.setAttribute('href', cacheBusted(b.appleTouch));
}

function applyCompanyIdentity() {
    // Product favicon links leave the document entirely; the company icon
    // links return to the head (R25).
    document.head.querySelectorAll(`link[${MANAGED_ATTR}]`).forEach((el) => el.remove());
    restoreCompanyIconLinks();
    document.title = ORIGINAL_TITLE;
    META_TARGETS.forEach((target) => {
        const el = document.head.querySelector(target.find);
        const original = ORIGINALS.get(target.find);
        if (el && original !== undefined) el.setAttribute('content', original);
    });
    const ogUrl = document.head.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    const originalUrl = ORIGINALS.get('og:url');
    if (ogUrl) {
        if (originalUrl) ogUrl.setAttribute('content', originalUrl);
        else ogUrl.remove();
    }
}

function ensureLink(rel: string, type?: string): HTMLLinkElement {
    // Match on rel AND type — the PNG and SVG favicon links both carry
    // rel="icon" and must stay two separate nodes (matching on rel alone
    // made the SVG pass overwrite the PNG's href).
    const sel = `link[rel="${rel}"]${type ? `[type="${type}"]` : ''}[${MANAGED_ATTR}]`;
    let el = document.head.querySelector<HTMLLinkElement>(sel);
    if (!el) {
        el = document.createElement('link');
        el.setAttribute('rel', rel);
        if (type) el.setAttribute('type', type);
        el.setAttribute(MANAGED_ATTR, 'true');
        document.head.appendChild(el);
    }
    return el;
}

/**
 * @param activeProduct the page's product ('vega' | 'atrium')
 * @param productChosen false on the company hub → company identity.
 * @param options.passthrough (2026-12-18 audit remediation) register the
 *        effect but change nothing — the page keeps the identity its
 *        generated static shell served (used by the SENTRY landing page,
 *        which has no dedicated brand assets and must not inherit the hub
 *        title). Unmount is a no-op for the same reason.
 */
export function useProductBranding(
    activeProduct: 'vega' | 'atrium' | 'sentry',
    productChosen: boolean,
    options?: { passthrough?: boolean },
) {
    useEffect(() => {
        if (options?.passthrough) return; // static-shell identity stands
        // SENTRY STANDALONE PHASE 1: 'sentry' now has a REAL brand record
        // (PRODUCT_BRANDS.sentry — the Gatehouse assets); the passthrough
        // this hook used to need is retired by the callers.
        if (productChosen) {
            applyProductIdentity(PRODUCT_BRANDS[activeProduct]);
        } else {
            applyCompanyIdentity();
        }
        // On unmount, always hand the document back to the company brand.
        return () => {
            if (!options?.passthrough) applyCompanyIdentity();
        };
    }, [activeProduct, productChosen, options?.passthrough]);
}

/**
 * useAppProductIdentity — the IN-APP document identity (R28, owner
 * direction: "now I'm inside the app and I'm not seeing Atrium, I'm
 * seeing the Practice Pro favicon — there's still some mix-up there").
 *
 * The marketing pages swap identity via useSiteChrome; the APP never
 * did, so every logged-in surface carried the company favicon whatever
 * product the firm runs. This hook closes that gap: while the user is
 * inside the workspace, the tab carries THEIR product —
 *   'vega'    → the Seal (Warm Chambers)
 *   'atrium'  → the Coin of the House
 *   'unified' → the Komplete Twin Coins (Komplete gets its own mark)
 * — and the title reads "<Product> — … | PracticePro". On unmount the
 * company identity is restored (same contract as the marketing hook),
 * so logging out lands back on the PracticePro company brand.
 *
 * Resolves from the ProductContext (the firm/user record), refined by the
 * window's PWA SURFACE marker (the manifest start-URL identity — the same
 * signal every surface resolver consumes). Feature/product logic still reads
 * ProductContext only (APP_UI_SEPARATION.md guardrail #4); the surface
 * decision is purely document identity. Rendered only for signed-in,
 * non-portal users; portals keep the company identity.
 */
export type InAppProduct = 'vega' | 'atrium' | 'unified' | 'legal' | 'property' | 'sentry' | 'shortlet';

/**
 * The in-app document brand — SURFACE-AWARE (owner directive §8,
 * "PracticePro Vega title isolation", 2026-12-27).
 *
 * THE RULE: legal and matters sessions display Vega, NEVER Komplete.
 *   • product vega/legal (alias)           → Vega
 *   • product atrium/property (alias)      → Atrium
 *   • product sentry                       → Sentry
 *   • product unified ON THE VEGA SURFACE  → Vega (a legal & matters session:
 *       the unified firm entered through the installed Vega PWA, ?shell=vega
 *       or the /vega route — the tab is the VEGA experience)
 *   • product unified otherwise            → Komplete (the Komplete shell's
 *       own identity — start /?shell=komplete — is unchanged)
 *   • product shortlet on the vega surface → Vega (the shortlet workspace is
 *       a property/legal session inside the Vega shell, never Komplete)
 *
 * The surface parameter is the shell identity carried by the manifest start
 * URL (the SAME signal resolvePwaSurface already consumes). Pure + testable.
 */
export function resolveInAppBrand(
    product: InAppProduct,
    surface?: 'vega' | 'atrium' | 'komplete' | 'sentry' | 'practicepro' | null,
): ProductBrand {
    const p = product === 'legal' ? 'vega' : product === 'property' ? 'atrium' : product;
    if (p === 'sentry') return PRODUCT_BRANDS.sentry;
    if (surface === 'vega' && (p === 'unified' || p === 'shortlet')) return PRODUCT_BRANDS.vega;
    return p === 'vega' ? PRODUCT_BRANDS.vega
        : p === 'atrium' ? PRODUCT_BRANDS.atrium
        : PRODUCT_BRANDS.komplete;
}

/** The product word for the in-app view title ("<Product> — <View> |
 *  PracticePro"). Same surface-aware rule as resolveInAppBrand. */
export function resolveInAppProductName(
    product: InAppProduct,
    surface?: 'vega' | 'atrium' | 'komplete' | 'sentry' | 'practicepro' | null,
): string {
    const p = product === 'legal' ? 'vega' : product === 'property' ? 'atrium' : product;
    if (p === 'sentry') return 'Sentry';
    if (surface === 'vega' && (p === 'unified' || p === 'shortlet')) return 'Vega';
    return p === 'vega' ? 'Vega'
        : p === 'atrium' ? 'Atrium'
        : p === 'unified' ? 'Komplete'
        : 'PracticePro';
}

export function useAppProductIdentity(product: 'vega' | 'atrium' | 'unified' | 'legal' | 'property' | 'sentry' | 'shortlet', active: boolean) {
    useEffect(() => {
        if (!active) return;
        // VEGA TITLE ISOLATION (owner directive §8, 2026-12-27): "Legal and
        // matters sessions must display PracticePro Vega — never PracticePro
        // Komplete." The IDENTITY is resolved surface-aware: a unified firm
        // that entered through the VEGA shell (installed Vega PWA,
        // ?shell=vega, /vega route) is IN a legal & matters session and wears
        // the Vega brand; Komplete branding remains the identity of the
        // Komplete shell itself (surface 'komplete', start /?shell=komplete).
        // The surface is the shell identity signal carried by the manifest
        // start URL (the same signal every PWA surface resolver already
        // uses) — feature/product logic still reads ProductContext.
        let surface: 'vega' | 'atrium' | 'komplete' | 'sentry' | 'practicepro' = 'practicepro';
        try {
            surface = resolvePwaSurfaceLive(window.location.pathname, window.location.search, product);
        } catch { /* no window — keep the neutral surface */ }
        const brand = resolveInAppBrand(product, surface);
        applyProductIdentity(brand);
        return () => applyCompanyIdentity();
    }, [product, active]);
}
