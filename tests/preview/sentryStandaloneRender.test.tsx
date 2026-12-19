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
        if (args && 'firmId' in args && 'userEmail' in args) {
            return { name: 'Blue Harbour Estates Ltd', vmsEnabled: true, productMode: 'sentry' };
        }
        return null;
    },
    useMutation: () => vi.fn().mockResolvedValue({}),
    useAction: () => vi.fn().mockResolvedValue({}),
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
