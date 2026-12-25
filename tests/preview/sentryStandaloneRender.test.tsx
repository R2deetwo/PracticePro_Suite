/**
 * Sentry standalone productisation Phase 1 — COMPONENT render tests.
 *
 * The founder guardrail: component-level UI tests exist BEFORE the new
 * surfaces ship. There is no Convex backend in the sandbox, so the real app
 * cannot boot — but the COMPONENTS render for real: mock the context hooks
 * + convex/react, render to static markup, and assert on the markup.
 *
 * Covered here (the two NEW surfaces):
 *   • SentryAdminSurface — the standalone admin chrome: Gatehouse dark
 *     header, the organisation name, the four extracted panel sections,
 *     the gatehouse-portal link — and NO Atrium workspace chrome.
 *   • SentryOnboarding — the standalone org+facility journey, step 1
 *     (organisation), in Sentry branding — not the Vega/Atrium wizard copy.
 *
 * The real VmsAccessGate renders (its entitlement query is served by the
 * convex/react mock): entitled → the panels show; that is the same gate the
 * workspace uses, pinned here so a copy can never silently diverge.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

vi.mock('../../src/contexts/AuthContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        currentUser: {
            id: 'user_1',
            firmId: 'firm_1',
            email: 'cso@estate.ng',
            name: 'Adaeze Okafor',
            product: 'sentry',
        },
        bearerToken: 'tok',
        logout: vi.fn(),
    });
    return { useAuth: () => React.useContext(ctx), AuthContext: ctx };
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

vi.mock('../../src/contexts/ProductContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        product: 'sentry',
        isLegal: false,
        isProperty: false,
        isUnified: false,
        isVega: false,
        isAtrium: false,
        isSentry: true,
        hasPropertyFeatures: true,
        hasLegalFeatures: false,
        terminology: { matter: 'Matter', matters: 'Matters', client: 'Contact', clients: 'Contacts', type: 'Practice Area', stage: 'Stage', newMatter: 'New Matter', activeMatters: 'Active Matters' },
        signerContext: null,
        isProductResolved: true,
    });
    return {
        useProduct: () => React.useContext(ctx),
        ProductContext: ctx,
        ProductProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    };
});

vi.mock('../../src/contexts/DataContext', async () => {
    const React = (await import('react')).default;
    const ctx = React.createContext({
        createFirm: vi.fn().mockResolvedValue('firm_1'),
    });
    return { useDataActions: () => React.useContext(ctx), DataContext: ctx };
});

// convex/react: the admin surface mounts getFirmBasicInfo (org name) and the
// gate mounts getVmsAccessState — both carry {firmId, userEmail, sessionToken}.
// Entitled state (vmsEnabled true, productMode not 'legal') renders children.
vi.mock('convex/react', () => ({
    useQuery: (_ref: unknown, args: any) => {
        // 'skip' (a string) is the repo's "not subscribed yet" sentinel —
        // only OBJECT args carry the firm-scoped shape the gate/org queries use.
        if (args && typeof args === 'object' && 'firmId' in args && 'userEmail' in args) {
            return { name: 'Blue Harbour Estates Ltd', vmsEnabled: true, productMode: 'sentry' };
        }
        return null;
    },
    useMutation: () => vi.fn().mockResolvedValue({}),
    useAction: () => vi.fn().mockResolvedValue({}),
    // Phase 5: the privacy panel runs the on-demand export query through
    // the Convex client (useConvex), not a subscription hook.
    useConvex: () => ({ query: vi.fn().mockResolvedValue(null), action: vi.fn().mockResolvedValue({}) }),
}));

// The four workspace panels are STUBBED here — this test pins the standalone
// CHROME and the composition (each section renders its panel), not the
// panels' internals (they carry their own workspace-round coverage).
vi.mock('../../src/components/settings/SentryCsoPanel', () => ({
    SentryCsoPanel: () => <div data-stub="sentry-cso-panel">CSO credentials &amp; estates</div>,
}));
vi.mock('../../src/components/settings/GatehouseAccountsPanel', () => ({
    GatehouseAccountsPanel: () => <div data-stub="gatehouse-accounts-panel">Gatehouse stations</div>,
}));
vi.mock('../../src/components/settings/StaffPassesPanel', () => ({
    StaffPassesPanel: () => <div data-stub="staff-passes-panel">Staff passes</div>,
}));
vi.mock('../../src/components/settings/SentryReportsPanel', () => ({
    SentryReportsPanel: () => <div data-stub="sentry-reports-panel">Reports</div>,
}));
vi.mock('../../src/components/sentry/SentryIncidentsPanel', () => ({
    SentryIncidentsPanel: () => <div data-stub="sentry-incidents-panel">Incidents</div>,
}));

import { SentryAdminSurface } from '../../src/components/sentry/SentryAdminSurface';
import { SentryOnboarding } from '../../src/components/sentry/SentryOnboarding';

describe('SentryAdminSurface (standalone admin extraction, Phase 1)', () => {
    const html = renderToStaticMarkup(<SentryAdminSurface />);

    it('renders the standalone Gatehouse chrome with the organisation name', () => {
        expect(html).toContain('sentry-admin-surface');
        expect(html).toContain('Blue Harbour Estates Ltd');
        expect(html).toContain('Sentry admin — security operations');
        // The product's own mark (the Gatehouse SVG), not the company logo.
        expect(html).toContain('Sentry — a PracticePro product');
    });

    it('composes the four extracted panels behind the SAME VmsAccessGate', () => {
        // entitled (vmsEnabled true) → children render, one section each
        expect(html).toContain('sentry-admin-section-facilities');
        expect(html).toContain('sentry-admin-section-gatehouse');
        expect(html).toContain('sentry-admin-section-staff');
        expect(html).toContain('sentry-admin-section-reports');
        expect(html).toContain('data-stub="sentry-cso-panel"');
        expect(html).toContain('data-stub="gatehouse-accounts-panel"');
        expect(html).toContain('data-stub="staff-passes-panel"');
        expect(html).toContain('data-stub="sentry-reports-panel"');
    });

    it('decoupling round: the incidents workflow renders as an Operations section', () => {
        // Phase 5F (2026-12-24): the incident workflow EXISTS now — its
        // section mounts behind the same gate (the panel's own journey
        // coverage is tests/unit/sentryIncidents.test.ts).
        expect(html).toContain('sentry-admin-section-incidents');
        expect(html).toContain('data-stub="sentry-incidents-panel"');
    });

    it('Phase 2: the host directory and the authorisation panel render as real sections (no Atrium portal context)', () => {
        // The two Phase 2 panels are NOT stubbed — they render for real in
        // their initial (no facility picked) state against the mocked convex.
        expect(html).toContain('sentry-admin-section-directory');
        expect(html).toContain('sentry-admin-section-authorisation');
        expect(html).toContain('sentry-host-directory');
        expect(html).toContain('sentry-visitor-authorisation');
        expect(html).toContain('Hosts — residents &amp; authorised persons');
        expect(html).toContain('Visitor authorisation &amp; walk-ins');
        // the Atrium tenant-portal context these used to depend on is NOT here
        expect(html).not.toContain('TenantPortal');
    });

    it('the chrome carries no raw form element — sign-out is the ui/ Button primitive (ADR-0004)', () => {
        const src = readFileSync(resolve(repoRoot, 'src/components/sentry/SentryAdminSurface.tsx'), 'utf8');
        expect(src).toContain("import { Button } from '../ui'");
        expect(src).not.toMatch(/<button(?=[\s>/])/);
        // the Phase 1 raw sign-out element is gone: this file no longer
        // contributes to the ui-primitives debt baseline.
        expect(src).not.toContain('<button');
    });

    it('links the operations portal and carries no Atrium workspace chrome', () => {
        expect(html).toContain('href="/sentry"');
        // The extraction contract: no workspace shell inside the standalone
        // surface (the Sidebar/BottomNav live in App's MainContent, never here).
        expect(html).not.toMatch(/data-testid="sidebar"/i);
        expect(html).not.toMatch(/class="[^"]*\bbottom-nav\b/i);
    });
});

describe('SentryOnboarding (standalone organisation + facility journey, Phase 1)', () => {
    it('step 1 renders the ORGANISATION step in Sentry branding (no workspace-wizard copy)', () => {
        const html = renderToStaticMarkup(<SentryOnboarding onComplete={() => {}} />);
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

describe('SentryAdminSurface — Part D Action Centre regrouping (2026-12-24 programme brief)', () => {
    const html = renderToStaticMarkup(<SentryAdminSurface />);

    it('Live Operations is the primary landing section and every historical section id survives', () => {
        // the new landing section renders ACTIVE (mounted, not hidden), while
        // the historical sections stay mounted but hidden — old anchors and
        // testids keep working (#sentry-admin-<id> is honoured on load).
        expect(html).toMatch(/data-active="true"[^>]*data-testid="sentry-admin-section-liveops"/);
        for (const id of ['authorisation', 'incidents', 'gatehouse', 'directory', 'staff', 'reports', 'facilities', 'plan', 'usage', 'privacy']) {
            expect(html).toMatch(new RegExp(`data-active="false"[^>]*data-testid="sentry-admin-section-${id}"`));
        }
    });

    it('navigation is grouped into security-operations headings — only groups with implemented capability', () => {
        expect(html).toContain('sentry-admin-nav');
        // the brief's §D.2 groups, adapted: no INFRASTRUCTURE stub groups are
        // rendered because no device/camera capability exists yet (nothing is
        // faked into navigation). SECURITY incidents now EXIST (2026-12-24,
        // Phase 5F) and render as an Operations section — still no
        // automated detection of any kind.
        expect(html).toContain('>Operations</span>');
        expect(html).toContain('>People</span>');
        expect(html).toContain('>Intelligence</span>');
        expect(html).toContain('>Administration</span>');
        expect(html).not.toContain('>Security</span>');
        expect(html).not.toContain('>Infrastructure</span>');
        // the Live Operations chip is first-class navigation
        expect(html).toContain('sentry-admin-nav-liveops');
        expect(html).toContain('Live Operations');
    });

    it('the Live Operations panel renders for real — honest pull language, no fake device state', () => {
        expect(html).toContain('sentry-liveops');
        expect(html).toContain('Refresh live state');
        expect(html).toContain('All estates');
        // point-in-time + audit-logged, not "live streaming" it cannot do
        expect(html).toContain('A point-in-time pull of the current security state');
        // the brief's honesty rule: un-instrumented facts are stated, not faked
        expect(html).toContain('Not instrumented yet');
    });
});
