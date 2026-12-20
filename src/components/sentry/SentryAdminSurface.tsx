/**
 * SentryAdminSurface — the STANDALONE Sentry admin console
 * (Sentry standalone productisation Phase 1; brief §14-PH1 "standalone admin
 * surface extraction" + Phase 2 functional completion, brief §14-PH2).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Route: /sentry/admin (App.tsx, firm-session required — never public).
 *
 * This is the Sentry estate admin, extracted from the Atrium workspace
 * shell: the Sentry panels that used to live only inside
 * SecurityAccessView (behind the workspace Sidebar/Settings) render here
 * under SENTRY chrome — the Gatehouse dark header, the product's own mark,
 * the organisation name — with no Atrium nav, no workspace sidebar and no
 * billing/legal surfaces. The panels themselves are REUSED, never copied:
 *   • SentryPlansPanel (Phase 4) — the SELF-SERVE commercial surface: the
 *                             current entitlement state, every published tier
 *                             with its catalogue price, subscribe / paid
 *                             upgrade / free downgrade, cancel at period end
 *                             — the in-app answer to the landing page's
 *                             "start a trial, subscribe in-app" promise
 *   • SentryPrivacyPanel (Phase 5) — the NDPA-aware subject export/erasure
 *                             workflow: look a visitor up, request erasure
 *                             (a HASH in the ledger), apply it (personal data
 *                             removed, passes revoked, gate-log facts kept) or
 *                             refuse with a retention hold
 *   • SentryPlanUsagePanel (Phase 3) — the plan & usage surface: the
 *                             organisation's tier, the four usage counters
 *                             vs their caps, the downgrade flags and the
 *                             retention ceiling — read from the
 *                             server-authoritative usage query (no prices,
 *                             the publication rule holds)
 *   • SentryCsoPanel        — estates, CSO assignments, credential rotation,
 *                             estate onboarding (create estate / roster)
 *   • SentryHostDirectoryPanel (Phase 2) — the standalone host / resident /
 *                             authorised-person directory: add, edit,
 *                             search, deactivate / reactivate — no tenant
 *                             portal needed
 *   • SentryVisitorAuthorisationPanel (Phase 2) — admin pre-authorisation of
 *                             a visitor for a directory host + the estate's
 *                             walk-in gate switch
 *   • GatehouseAccountsPanel — guard stations + PINs, /gatehouse terminal
 *   • StaffPassesPanel      — staff passes + attendance
 *   • SentryReportsPanel    — daily / on-site / historical / security reports
 *
 * Entitlement: the whole body sits behind the SAME VmsAccessGate the
 * workspace uses (exported from SecurityAccessView) — the signup trial
 * grants access; expiry shows the same honest screens. Server enforcement
 * is unchanged (assertVmsEntitlementCore on every mutation the panels call).
 *
 * PHASE 4 note: plans and prices are published and purchasable here — read
 * from the server-authoritative catalogue, never from a literal.
 */
import React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { SentryMark } from '../marketing/brand/ProductMarks';
import { VmsAccessGate } from '../SecurityAccessView';
import { SentryPlanUsagePanel } from './SentryPlanUsagePanel';
import { SentryPlansPanel } from './SentryPlansPanel';
import { SentryPrivacyPanel } from './SentryPrivacyPanel';
import { SentryCsoPanel } from '../settings/SentryCsoPanel';
import { GatehouseAccountsPanel } from '../settings/GatehouseAccountsPanel';
import { StaffPassesPanel } from '../settings/StaffPassesPanel';
import { SentryReportsPanel } from '../settings/SentryReportsPanel';
import { SentryHostDirectoryPanel } from './SentryHostDirectoryPanel';
import { SentryVisitorAuthorisationPanel } from './SentryVisitorAuthorisationPanel';
import { Button } from '../ui';

const SECTIONS = [
    { id: 'plan', label: 'Plans & billing', panel: <SentryPlansPanel /> },
    { id: 'usage', label: 'Plan & usage', panel: <SentryPlanUsagePanel /> },
    { id: 'privacy', label: 'Data requests', panel: <SentryPrivacyPanel /> },
    { id: 'facilities', label: 'Facilities & credentials', panel: <SentryCsoPanel /> },
    { id: 'directory', label: 'Hosts — residents & authorised persons', panel: <SentryHostDirectoryPanel /> },
    { id: 'authorisation', label: 'Visitor authorisation & walk-ins', panel: <SentryVisitorAuthorisationPanel /> },
    { id: 'gatehouse', label: 'Gatehouse stations (gates)', panel: <GatehouseAccountsPanel /> },
    { id: 'staff', label: 'Staff passes', panel: <StaffPassesPanel /> },
    { id: 'reports', label: 'Reports', panel: <SentryReportsPanel /> },
] as const;

export const SentryAdminSurface: React.FC = () => {
    const { currentUser, bearerToken, logout } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    // The organisation name — the firm record (getFirmBasicInfo returns the
    // caller's own firm doc, session-scoped).
    const firm = useQuery(
        api.myFunctions.getFirmBasicInfo,
        firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any;
    const orgName = String(firm?.name || 'Your organisation');

    return (
        <div className="min-h-[100dvh] bg-slate-950" data-testid="sentry-admin-surface">
            {/* ── The Gatehouse chrome — Sentry's own, no Atrium workspace nav ── */}
            <header className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur border-b border-white/10">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center gap-3">
                    <SentryMark className="h-8 w-8 shrink-0" title="Sentry — a PracticePro product" />
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-white leading-tight truncate" data-testid="sentry-admin-org-name">{orgName}</p>
                        <p className="text-2xs text-slate-400 leading-tight">Sentry admin — security operations</p>
                    </div>
                    <nav className="ml-auto flex items-center gap-2" aria-label="Sentry admin">
                        <a
                            href="/sentry"
                            className="px-3 py-1.5 rounded-full text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 border border-white/10 transition-colors"
                            data-testid="sentry-admin-portal-link"
                        >
                            Gatehouse portal
                        </a>
                        {logout && (
                            <Button
                                variant="bare"
                                onClick={() => logout()}
                                className="!px-3 !py-1.5 !text-xs rounded-full font-bold text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
                            >
                                Sign out
                            </Button>
                        )}
                    </nav>
                </div>
            </header>

            <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-10">
                <div className="bg-white rounded-2xl shadow-2xl border border-slate-900/10 overflow-hidden">
                    <VmsAccessGate>
                        <div className="divide-y divide-slate-100">
                            {SECTIONS.map((s) => (
                                <section key={s.id} id={`sentry-admin-${s.id}`} className="p-4 sm:p-6" data-testid={`sentry-admin-section-${s.id}`}>
                                    <h2 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-3">{s.label}</h2>
                                    {s.panel}
                                </section>
                            ))}
                        </div>
                    </VmsAccessGate>
                </div>

                <p className="text-center text-2xs text-slate-500 pb-6">
                    Sentry — visitor management and access control. A PracticePro product.
                </p>
            </main>
        </div>
    );
};

export default SentryAdminSurface;
