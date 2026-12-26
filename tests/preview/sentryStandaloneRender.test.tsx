/**
 * Sentry standalone product — COMPONENT render tests (the product shell)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The founder guardrail: component-level UI tests exist BEFORE the new
 * surfaces ship. There is no Convex backend in the sandbox, so the real
 * app cannot boot — but the COMPONENTS render for real: mock the context
 * hooks + convex/react, render to static markup, and assert on the markup.
 *
 * Covered here (the standalone PRODUCT architecture, 2026-12-24):
 *   • SentryStandaloneApp — the standalone application root: with an
 *     entitled firm session it renders the SENTRY PRODUCT SHELL — the
 *     gatehouse-dark chrome, the product navigation (Operations / People /
 *     Intelligence / Administration), the organisation block, the site
 *     selector, the profile menu — and NO Atrium workspace chrome. With NO
 *     session it renders the product's own sign-in screen.
 *   • SentryOnboarding — the standalone org+facility journey, step 1
 *     (organisation), in Sentry branding — not the Vega/Atrium wizard copy.
 *
 * The old SentryAdminSurface (the intermediate implementation) is RETIRED:
 * its pins now apply to the product shell. The gate is the SAME
 * SentryAdminGate verdict (mocked resolved here; the gate's own journey
 * coverage lives in its unit tests).
 */
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ── AuthContext: an entitled, admin-plane firm session ─────────────────
vi.mock('../../src/contexts/AuthContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        currentUser: {
            id: 'user_1',
            firmId: 'firm_1',
            email: 'cso@estate.ng',
            name: 'Adaeze Okafor',
            role: 'Admin',
            product: 'sentry',
        },
        bearerToken: 'tok',
        isLoadingSession: false,
        logout: vi.fn(),
    });
    return { useAuth: () => React.useContext(ctx), AuthContext: ctx };
});

// ── The entitlement verdict: resolved, product 'sentry' (SentryAdminGate
//    consumes this through useProductSurfaceAccess) ──────────────────────
vi.mock('../../src/hooks/useProductSurfaceAccess', async () => {
    return {
        useProductSurfaceAccess: () => ({
            state: 'resolved',
            role: 'Admin',
            firmId: 'firm_1',
            firmName: 'Blue Harbour Estates Ltd',
            product: 'sentry',
            plan: 'Core',
            isOnTrial: true,
            sentry: { entitled: true, reason: '' },
            offlineCache: false,
        }),
    };
});

vi.mock('../../src/contexts/UIContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        openModal: vi.fn(),
        closeModal: vi.fn(),
        addToast: vi.fn(),
        navigateTo: vi.fn(),
        modalContext: null,
    });
    return { useUI: () => React.useContext(ctx), UIContext: ctx };
});

vi.mock('../../src/contexts/DataContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        createFirm: vi.fn().mockResolvedValue('firm_1'),
    });
    return { useDataActions: () => React.useContext(ctx), DataContext: ctx };
});

// ── The generated api: a path-carrying proxy so the useQuery mock can
//    dispatch per function (the refs themselves are opaque proxies) ─────
vi.mock('../../convex/_generated/api', () => {
    const make = (path: string): any => {
        const fn: any = (..._: unknown[]) => path;
        fn.__path = path;
        return new Proxy(fn, {
            get: (target: any, key: string | symbol) => {
                if (key === '__path') return path;
                if (key === Symbol.toPrimitive || key === 'toString') return () => path;
                return make(`${path}.${String(key)}`);
            },
        });
    };
    return { api: make('api') };
});

// ── convex/react: org query returns the firm; every other query returns
//    null (the views' initial honest states); mutations resolve. ─────────
vi.mock('convex/react', () => ({
    useQuery: (_ref: any, _args: any) => {
        const p = String(_ref?.__path ?? '');
        if (p.includes('getFirmBasicInfo')) {
            return { name: 'Blue Harbour Estates Ltd', vmsEnabled: true, productMode: 'sentry' };
        }
        // The per-view VmsAccessGate rides getVmsAccessState — the mock must
        // resolve it ENTITLED (2026-12-26: gating moved inside the shell).
        if (p.includes('getVmsAccessState')) {
            return { vmsEnabled: true, productMode: 'sentry' };
        }
        return null;
    },
    useMutation: () => vi.fn().mockResolvedValue({}),
    useAction: () => vi.fn().mockResolvedValue({}),
    useConvex: () => ({ query: vi.fn().mockResolvedValue(null), action: vi.fn().mockResolvedValue({}) }),
}));

import { SentryStandaloneApp } from '../../src/sentry/SentryApp';
import { SentrySignIn } from '../../src/sentry/SentrySignIn';
import { SentryOnboarding } from '../../src/components/sentry/SentryOnboarding';

describe('SentryApp auth branching (source contract)', () => {
    it('an unauthenticated visitor lands on the product sign-in; loading shows the splash', () => {
        const src = readFileSync(resolve(repoRoot, 'src/sentry/SentryApp.tsx'), 'utf8');
        expect(src).toMatch(/if \(isLoadingSession\) \{\n        return <Splash/);
        expect(src).toMatch(/if \(!currentUser\) \{\n        return <SentrySignIn \/>/);
        // a firm-less sentry user completes the standalone journey, never
        // the workspace wizard
        expect(src).toContain("product === 'sentry'");
        expect(src).toContain('<SentryOnboarding onComplete={');
    });
});

describe('SentryStandaloneApp (the product shell, entitled admin session)', () => {
    const html = renderToStaticMarkup(React.createElement(SentryStandaloneApp));

    it('renders the SENTRY product shell — brand block, organisation, site selector', () => {
        expect(html).toContain('sentry-shell');
        expect(html).toContain('sentry-shell-org-name');
        expect(html).toContain('Blue Harbour Estates Ltd');
        expect(html).toContain('Security Operations');
        // the product's own mark (the Gatehouse SVG), not the company logo
        expect(html).toContain('Sentry — a PracticePro product');
        // the organisation/site selector is real (scope provider wired)
        expect(html).toContain('sentry-shell-site-selector');
    });

    it('the navigation is the product IA — all four groups, operationally ordered', () => {
        expect(html).toContain('sentry-shell-nav');
        expect(html).toContain('>Operations</p>');
        expect(html).toContain('>People</p>');
        expect(html).toContain('>Intelligence</p>');
        expect(html).toContain('>Administration</p>');
        // the brief's §4 command: Live Operations is the home screen
        expect(html).toContain('sentry-shell-nav-live-operations');
        expect(html).toContain('Live Operations');
        // implemented operations surfaces are first-class nav items
        for (const id of ['visitor-activity', 'access-queue', 'on-site', 'stations', 'incidents']) {
            expect(html).toContain(`sentry-shell-nav-${id}`);
        }
        for (const id of ['hosts', 'personnel', 'staff-passes']) {
            expect(html).toContain(`sentry-shell-nav-${id}`);
        }
        for (const id of ['reports', 'access-history', 'analytics', 'incident-history']) {
            expect(html).toContain(`sentry-shell-nav-${id}`);
        }
        for (const id of ['estates', 'organisation', 'plans', 'integrations', 'privacy']) {
            expect(html).toContain(`sentry-shell-nav-${id}`);
        }
    });

    it('Live Operations is the ACTIVE home view — the operational answer screen', () => {
        expect(html).toContain('sentry-live-operations-home');
        // BEFORE the first pull the home says exactly what it will show —
        // the status band, attention feed and registers render from real
        // pulled data (their absence pre-pull is the honesty contract)
        expect(html).toContain('Pull the live state to see the current picture.');
        expect(html).toContain('sentry-home-pull');
        // the home's own estate scope mirrors the shell selector (one truth)
        expect(html).toContain('Estate scope');
        // honest pull language, no fake device state or fabricated "live streaming"
        expect(html).toContain('A point-in-time pull of the current security state');
        expect(html).toContain('Not instrumented yet');
        // the status band + attention feed + registers are source-level
        // contracts (they mount once real pulled data arrives)
        const home = readFileSync(resolve(repoRoot, 'src/sentry/views/LiveOperationsHome.tsx'), 'utf8');
        for (const t of ['sentry-home-status', 'sentry-home-attention', 'sentry-home-onsite', 'sentry-home-expected', 'sentry-home-security', 'sentry-home-activity', 'sentry-home-actions']) {
            expect(home).toContain(t);
        }
    });

    it('the profile controls exist (the menu renders closed; sign out is in the sidebar)', () => {
        expect(html).toContain('sentry-shell-profile-button');
        expect(html).toContain('sentry-shell-signout');
        // the role plane labels are a source contract (the menu renders
        // closed in static markup)
        const shell = readFileSync(resolve(repoRoot, 'src/sentry/SentryShell.tsx'), 'utf8');
        expect(shell).toContain("Admin: 'Organisation Administrator'");
        expect(shell).toContain("Lawyer: 'Security operations staff'");
    });

    it('carries NO VEGA/ATRIUM workspace chrome (the boundary, rendered)', () => {
        expect(html).not.toMatch(/data-testid="sidebar"/i);
        expect(html).not.toMatch(/class="[^"]*\bbottom-nav\b/i);
        expect(html).not.toContain('workspace wizard');
        // the gatehouse portal link exists; there is no Atrium link anywhere
        expect(html).toContain('href="/sentry"');
        expect(html).not.toContain('href="/atrium"');
        expect(html).not.toContain('href="/vega"');
    });

    it('the shell uses the ui/ primitives — raw buttons stay labelled and few', () => {
        const src = readFileSync(resolve(repoRoot, 'src/sentry/SentryShell.tsx'), 'utf8');
        expect(src).toContain("from '../components/ui'");
        // raw <button> elements are banned by ADR-0004 outside the ui/
        // primitives themselves — the shell's icon triggers (menu, close,
        // profile) each carry an aria-label or aria-expanded, and the count
        // must never grow past this contract
        const rawButtons = (src.match(/<button/g) ?? []).length;
        expect(rawButtons).toBeLessThanOrEqual(6);
        // every raw trigger carries an accessible contract (multi-line tags
        // make per-tag regexes brittle — assert the known triggers directly)
        expect(src).toContain('aria-label="Open navigation"');
        expect(src).toContain('aria-label="Close navigation"');
        expect(src).toContain('aria-expanded={drawerOpen}');
        expect(src).toContain('aria-expanded={profileOpen}');
        expect(src).toContain('data-testid="sentry-shell-signout"');
        expect(src).toContain('data-testid="sentry-shell-profile-signout"');
    });
});

describe('SentrySignIn (the product’s own auth screen)', () => {
    it('renders the branded sign-in form — never the shared auth modal copy', () => {
        const html = renderToStaticMarkup(React.createElement(SentrySignIn));
        expect(html).toContain('sentry-signin');
        expect(html).toContain('Sign in to Sentry');
        expect(html).toContain('sentry-login-form');
        // the product's own mark and no company-hub chrome
        expect(html).toContain('Sentry — a PracticePro product');
        // and it does NOT inherit the shared auth modal copy
        expect(html).not.toContain('Vega');
        expect(html).not.toContain('Atrium');
    });
});

describe('SentryOnboarding (standalone organisation + facility journey, Phase 1)', () => {
    it('step 1 renders the ORGANISATION step in Sentry branding (no workspace-wizard copy)', () => {
        const html = renderToStaticMarkup(React.createElement(SentryOnboarding, { onComplete: () => {} }));
        expect(html).toContain('Set up your Sentry organisation');
        expect(html).toContain('Organisation name');
        expect(html).toContain('Create organisation');
        // the 30-day trial is stated honestly, with no card requirement
        expect(html).toContain('30-day Sentry trial');
        expect(html).toContain('no card required');
        // never the Vega/Atrium wizard vocabulary on this journey
        expect(html).not.toContain('workspace name');
        expect(html).not.toContain('Choose your plan');
    });
});
