/**
 * browserPwaHandoff.test.ts — the browser/PWA boundary contract
 * (hijack-fix brief, 2026-12-15).
 *
 * Two owner-reported defects, both now locked in:
 *
 *  1. BROWSER HIJACK — clicking Products → Vega / Atrium on the website
 *     launched the installed PWA's login screen instead of staying in the
 *     browser. Root cause: the product links were window.open(..., '_blank')
 *     new-browsing-context navigations, and EVERY manifest declared
 *     scope "/" — on Android, new-context navigations to URLs inside an
 *     installed WebAPK's scope are handed to the app.
 *  2. SHELL LOGIN LOOP — "Back to website" / "Open website" inside an
 *     installed shell window.open'd an in-scope URL, which landed back in
 *     the same shell and its direct-to-auth login (PwaAuthLanding) — a
 *     perfect loop.
 *
 * The fixes this file pins:
 *   • product links are SAME-TAB router navigations (pushState — no
 *     capture possible);
 *   • the two PORTAL PWAs have narrow scopes (/portal/tenant,
 *     /portal/client) so an installed Residents'/Clients' Portal can
 *     never capture website links — only its own portal prefix;
 *   • openMainSiteExternal carries the ?web=1 marker (the shell renders
 *     MARKETING for a marked URL instead of the login) and, on Android
 *     standalone, hands the URL to the real Chrome browser via an
 *     intent:// with a package pin + browser_fallback_url;
 *   • the workspace "Open website" handoff is SURFACE-AWARE (a Vega shell
 *     opens the Vega site, not Atrium's).
 *
 * Plus the Security & Access Architecture reorder (same brief): the four
 * actionable accordions come FIRST; the explanatory/reference tail sits
 * below them.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
    isWebsiteEscapeRequest,
    surfaceWebsitePath,
    websiteUrlForShell,
    WEBSITE_ESCAPE_PARAM,
    resolvePwaSurface,
} from "../../src/utils/pwaInstall";

const repoRoot = existsSync(join("convex", "visitorManagement.ts")) ? process.cwd() : join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf-8");

// ─── Part 1a: product links stay in the browser tab ─────────────────────

describe("browser→PWA hijack fix — product links stay in the browser", () => {
    it("the website's product-selection surfaces navigate IN THIS TAB (no window.open)", () => {
        for (const surface of [
            "src/sites/hub/index.tsx",
            "src/sites/atrium/index.tsx",
            "src/sites/vega/index.tsx",
        ]) {
            const src = read(surface);
            // AUDIT REMEDIATION (2026-12-18, D-S3): three products — the
            // ternary gained the /visitormanagement leg. Same-tab rule
            // unchanged (no window.open to a PWA-scope URL).
            expect(src).toContain("navigate(p === 'vega' ? '/vega' : p === 'atrium' ? '/atrium' : '/visitormanagement')");
            expect(src).not.toContain("window.open(p === 'vega'");
            expect(src).not.toContain("window.open(p === 'atrium'");
        }
    });

    it("the hub final-CTA pathway strip rides the same in-tab handler", () => {
        const cta = read("src/sites/hub/sections/HubFinalCTASection.tsx");
        expect(cta).toContain("onOpenProduct('atrium')");
        expect(cta).toContain("onOpenProduct('vega')");
        expect(cta).not.toContain("window.open(");
    });

    it("the work cards' same-origin product CTAs are in-tab (cross-origin stays external)", () => {
        const work = read("src/sites/hub/sections/OurWorkSection.tsx");
        expect(work).toContain("label: 'Explore Vega', href: '/vega', external: false");
        expect(work).toContain("label: 'Explore Atrium', href: '/atrium', external: false");
        // Kozy Care and Woosh are other origins — _blank is correct there.
        expect(work).toContain("label: 'Visit kozycare.ng', href: 'https://kozycare.ng', external: true");
        expect(work).toContain("label: 'Visit woosh.dpdns.org', href: 'https://woosh.dpdns.org', external: true");
    });

    it("the PORTAL PWAs own ONLY their portal prefix — an installed Residents'/Clients' Portal can never capture website links", () => {
        const resident = JSON.parse(read("public/brand/atrium/manifest-resident.webmanifest"));
        const client = JSON.parse(read("public/brand/vega/manifest-client.webmanifest"));
        expect(resident.scope).toBe("/portal/tenant");
        expect(client.scope).toBe("/portal/client");
        // start_url stays the portal's own login screen (deep links to
        // /portal/<kind>/<token> remain in scope for WhatsApp invites).
        expect(resident.start_url).toBe("/portal/tenant/login");
        expect(client.start_url).toBe("/portal/client/login");
    });

    it("the WORKSPACE PWAs keep the whole-origin scope their SPA needs, with ?shell= start_urls", () => {
        // The workspace app serves every view from root paths (/matters,
        // /properties, …), so its shells cannot narrow scope without
        // escaping to the browser on internal navigation. The hijack is
        // prevented at the LINK level instead (same-tab navigations).
        for (const [file, startUrl] of [
            ["public/brand/atrium/manifest.webmanifest", "/atrium?shell=atrium"],
            ["public/brand/vega/manifest.webmanifest", "/vega?shell=vega"],
            ["public/brand/komplete/manifest.webmanifest", "/?shell=komplete"],
        ] as const) {
            const m = JSON.parse(read(file));
            expect(m.scope).toBe("/");
            expect(m.start_url).toBe(startUrl);
        }
    });
});

// ─── Part 1b: the shell→browser handoff can never loop ──────────────────

describe("browser→PWA hijack fix — the website handoff escapes the shell", () => {
    it("App.tsx honours the ?web=1 marker: a marked URL renders marketing, not the direct-to-auth login", () => {
        const app = read("src/components/App.tsx");
        // The standalone branch keeps its pinned shape and gains the marker exception.
        expect(app).toMatch(/isNativePlatform\(\) && isStandaloneDisplay\(\) && !isWebsiteEscapeRequest\(location\.search\)/);
        expect(app).toContain("import { isStandaloneDisplay, isWebsiteEscapeRequest }");
    });

    it("the ?web=1 marker is detected exactly (pure)", () => {
        expect(isWebsiteEscapeRequest("?web=1")).toBe(true);
        expect(isWebsiteEscapeRequest("?a=b&web=1&c=d")).toBe(true);
        expect(isWebsiteEscapeRequest("?web=0")).toBe(false);
        expect(isWebsiteEscapeRequest("?website=1")).toBe(false);
        expect(isWebsiteEscapeRequest("")).toBe(false);
        expect(isWebsiteEscapeRequest("?")).toBe(false);
        expect(WEBSITE_ESCAPE_PARAM).toBe("web");
    });

    it("websiteUrlForShell appends the marker (and merges with an existing query)", () => {
        // Node has no window — the relative fallback still carries the marker.
        expect(websiteUrlForShell("/atrium")).toBe("/atrium?web=1");
        expect(websiteUrlForShell("atrium")).toBe("/atrium?web=1");
        expect(websiteUrlForShell("/vega?x=2")).toBe("/vega?x=2&web=1");
    });

    it("each workspace shell opens ITS OWN product page (surface-aware)", () => {
        expect(surfaceWebsitePath("vega")).toBe("/vega");
        expect(surfaceWebsitePath("atrium")).toBe("/atrium");
        expect(surfaceWebsitePath("komplete")).toBe("/");
        // resolvePwaSurface still resolves the shell the same way.
        expect(resolvePwaSurface("/vega", "?shell=vega")).toBe("vega");
        expect(resolvePwaSurface("/atrium", "")).toBe("atrium");
        expect(resolvePwaSurface("/", "?shell=komplete")).toBe("komplete");
    });

    it("openMainSiteExternal carries the Android intent escape (real browser) + window.open fallback", () => {
        const pwa = read("src/utils/pwaInstall.ts");
        // The Android escape: intent:// pinned to the Chrome package with a
        // browser_fallback_url — the package pin is what stops the WebAPK
        // (which also matches the https intent) from re-capturing the URL.
        expect(pwa).toContain("intent://");
        expect(pwa).toContain("package=com.android.chrome");
        expect(pwa).toContain("S.browser_fallback_url=");
        // Non-Android shells: the window.open path survives (pinned upstream).
        expect(pwa).toContain("noopener,noreferrer");
    });

    it("every in-shell website handoff goes through the marked, hardened escape", () => {
        expect(read("src/components/PwaAuthLanding.tsx"))
            .toContain("openMainSiteExternal(websiteUrlForShell(surfaceWebsitePath(surface)))");
        expect(read("src/components/portal/TenantPortalLogin.tsx"))
            .toContain("openMainSiteExternal(websiteUrlForShell('/atrium'))");
        expect(read("src/components/portal/ClientPortalLogin.tsx"))
            .toContain("openMainSiteExternal(websiteUrlForShell('/vega'))");
        // SENTRY PRODUCT BOUNDARY (2026-12-26): the portal no longer escapes
        // to any other product's shell — its signed-out destination is the
        // product's OWN admin console (an in-product route), so the hardened
        // escape is deliberately ABSENT here and the /atrium link is gone.
        const portal = read("src/components/sentry/SentryPortal.tsx");
        expect(portal).not.toContain("openMainSiteExternal");
        expect(portal).not.toContain('href="/atrium"');
        expect(portal).toContain('href="/sentry/admin"');
    });

    it("the standalone shell still opens direct-to-auth by default (never marketing)", () => {
        // The unified-pass contract stands: without the marker, an installed
        // PWA without a session lands on its OWN login screen — which is
        // also what an explicit "Open in App" launch should show.
        const app = read("src/components/App.tsx");
        expect(app).toContain("PwaAuthLanding");
        expect(app).toContain("isNativePlatform() && isStandaloneDisplay()");
    });
});

// ─── Part 2: Security & Access — Settings = config, Help = architecture ──
//
// (Owner brief 2026-12-15, second pass — supersedes the earlier
// "controls first, reference at the bottom" reorder: the reference tail
// now lives in the HELP CENTER, not on the Settings page at all.)

describe("Security & Access — Settings keeps the controls, Help owns the architecture", () => {
    const sav = read("src/components/SecurityAccessView.tsx");
    const help = read("src/components/HelpView.tsx");

    it("the four actionable accordions stay in Settings as collapsible DisclosureGroups", () => {
        expect(sav).toContain('title="Sentry Reports"');
        expect(sav).toContain('title="Gatehouse Stations"');
        expect(sav).toContain('title="Staff Passes"');
        expect(sav).toContain('title="SentryPass Portal — CSO & Rotating Gatehouse Credentials"');
        // Each mounts its live panel inside the accordion.
        expect(sav).toContain("<SentryReportsPanel />");
        expect(sav).toContain("<GatehouseAccountsPanel />");
        expect(sav).toContain("<StaffPassesPanel />");
        expect(sav).toContain("<SentryCsoPanel />");
    });

    it("the architecture reference moved OUT of Settings — one concise HelpLinkRow remains", () => {
        // Settings = actionable config ONLY (owner brief 2026-12-15).
        for (const gone of [
            "Security Pillars",
            "How to Ship This Feature",
            "Privacy & Data Protection",
            "Platform Architecture",
            "expand on demand",
            "tap to expand",
            "tap a section to configure",
        ]) {
            expect(sav).not.toContain(gone);
        }
        // The single concise cross-link deep-links into the Help section.
        expect(sav).toContain("<HelpLinkRow");
        expect(sav).toContain("navigateTo('help', null, { activeSection: 'security-architecture' })");
    });

    it("Help Center carries the architecture article as the LAST topic", () => {
        // SECTIONS metadata: security-architecture is the final entry.
        // S2 (2026-12-18): the catalogue was hoisted to module level
        // (`buildHelpSections`, same file, same order) so Settings can derive
        // a live guide count — the anchor names changed, the contract did not.
        const start = help.indexOf("const buildHelpSections");
        expect(start).toBeGreaterThan(-1);
        const sectionsBlock = help.slice(start, help.indexOf("\n];", start));
        const ids = [...sectionsBlock.matchAll(/\{ id: '([a-z-]+)'/g)].map((m) => m[1]);
        expect(ids[ids.length - 1]).toBe("security-architecture");
        expect(ids[0]).toBe("getting-started");
        // The article renders as the last AccordionItem, property-gated.
        expect(help).toContain('id="security-architecture"');
        expect(help.indexOf('id="apk-updates"')).toBeLessThan(help.indexOf('id="security-architecture"'));
        // The reference content lives in Help now — customer-facing workflow
        // prose only. The private backend architecture is NOT documented here.
        expect(help).toContain("How visitor passes work");
        expect(help).toContain("Turning visitor access on");
        expect(help).toContain("Privacy &amp; Data Protection");
        expect(help).not.toContain("Security Pillars");
        expect(help).not.toContain("Platform Architecture");
        expect(help).not.toContain("Backend Security");
        expect(help).not.toContain("Product Shipping");
        expect(help).not.toContain("crypto-secure");
        // …with a concise cross-link back to the Settings controls.
        expect(help).toContain("settingsTargetId: 'security-access'");
    });

    it("the Help topic card is LAST on the page and styled like the other topic cards", () => {
        // The old full-width dark gradient card is retired…
        expect(help).not.toContain("dark:from-black dark:to-zinc-950 text-white p-6");
        // …replaced by a consistently-styled card AFTER the article list
        // (the accordion card closes before it, so every core topic leads).
        const cardIdx = help.indexOf("handleCardClick('security-architecture')");
        const accordionClose = help.lastIndexOf("</Accordion>");
        expect(cardIdx).toBeGreaterThan(-1);
        expect(cardIdx).toBeGreaterThan(accordionClose);
        expect(help).toContain('variant="bare"');
    });

    it("no verbose filler labels anywhere in the split", () => {
        expect(sav).not.toContain("expand on demand");
        expect(help).not.toContain("Expand on demand");
        expect(help).not.toContain("tap to expand");
    });

    it("the panels no longer duplicate the accordion titles as internal headers", () => {
        // The accordion header carries the title; the panel bodies keep
        // their controls, status chips and descriptions — no double titles.
        expect(read("src/components/settings/SentryReportsPanel.tsx")).not.toContain("<h2");
        expect(read("src/components/settings/GatehouseAccountsPanel.tsx")).not.toContain("Gatehouse Stations</h3>");
        expect(read("src/components/settings/StaffPassesPanel.tsx")).not.toContain("Staff Passes — quiet time-tracking");
        expect(read("src/components/settings/SentryCsoPanel.tsx")).not.toContain("SentryPass Portal — CSO &amp; Rotating Gatehouse Credentials");
        // The live status chip and the issue controls survive.
        expect(read("src/components/settings/GatehouseAccountsPanel.tsx")).toContain("gate terminal LOCKED");
        expect(read("src/components/settings/StaffPassesPanel.tsx")).toContain("issueStaffPass");
        expect(read("src/components/settings/SentryCsoPanel.tsx")).toContain("Cycle / Revoke Credentials Now");
    });
});
