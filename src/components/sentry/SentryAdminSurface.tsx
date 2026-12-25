/**
 * SentryAdminSurface — the STANDALONE Sentry admin console
 * (Sentry standalone productisation Phase 1, brief §14-PH1 "standalone admin
 * surface extraction" + Phase 2 functional completion, brief §14-PH2;
 * 2026-12-24 programme brief Part D — Action Centre regrouping).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Route: /sentry/admin (App.tsx, firm-session required — never public).
 *
 * PART D (2026-12-24) — the Action Centre increment: the nine panels used to
 * render as one long vertically-stacked page (exactly what the brief's §D.6
 * tells us to avoid). They are now GROUPED under security-operations
 * headings (brief §D.2, adapted to IMPLEMENTED functionality — no empty
 * groups, no invented pages) with ONE section visible at a time, and
 * LIVE OPERATIONS as the primary landing view (brief §D.3), composed only
 * from the real entitlement-gated report endpoints (SentryLiveOpsPanel).
 *
 *   OPERATIONS       Live Operations · Visitor authorisation & walk-ins ·
 *                    Incidents · Gatehouse stations (gates)
 *   PEOPLE           Hosts — residents & authorised persons · Staff passes
 *   INTELLIGENCE     Reports
 *   ADMINISTRATION   Facilities & credentials · Plans & billing ·
 *                    Plan & usage · Data requests
 *
 * Groups the brief proposes that have NO implemented capability yet are
 * deliberately absent (INFRASTRUCTURE: devices/cameras/integrations) —
 * nothing is faked to populate navigation. SECURITY incidents EXIST as of
 * the 2026-12-24 decoupling round (brief Phase 5F): the human-created
 * incident workflow (report → investigate/escalate → resolve with a
 * mandatory note, assignment admin-only server-side) lives under Operations
 * → Incidents (sentryIncidents.ts + SentryIncidentsPanel) — still no
 * automated detection of any kind.
 *
 * The panels themselves are REUSED, never copied (unchanged composition):
 *   • SentryPlansPanel (Phase 4) — the SELF-SERVE commercial surface
 *   • SentryPrivacyPanel (Phase 5) — the NDPA-aware subject export/erasure
 *                             workflow
 *   • SentryPlanUsagePanel (Phase 3) — the plan & usage surface
 *   • SentryCsoPanel        — estates, CSO assignments, credential rotation,
 *                             estate onboarding (create estate / roster)
 *   • SentryHostDirectoryPanel (Phase 2) — the standalone host / resident /
 *                             authorised-person directory
 *   • SentryVisitorAuthorisationPanel (Phase 2) — admin pre-authorisation +
 *                             the estate's walk-in gate switch
 *   • GatehouseAccountsPanel — guard stations + PINs, /gatehouse terminal
 *   • StaffPassesPanel      — staff passes + attendance
 *   • SentryReportsPanel    — daily / on-site / historical / security reports
 *
 * IA mechanics: every section stays MOUNTED with its historical
 * `sentry-admin-<id>` anchor id and `sentry-admin-section-<id>` testid; the
 * inactive ones are `hidden` (deep links like #sentry-admin-reports keep
 * working and are honoured on load). Nothing is unmounted, so no panel
 * state or query behaviour changes versus the stacked page.
 *
 * Entitlement: the whole body sits behind the SAME VmsAccessGate the
 * workspace uses (exported from SecurityAccessView) — the signup trial
 * grants access; expiry shows the same honest screens. Server enforcement
 * is unchanged (assertVmsEntitlementCore on every mutation the panels call).
 */
import React, { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { SentryMark } from '../marketing/brand/ProductMarks';
import { VmsAccessGate } from '../SecurityAccessView';
import { SentryLiveOpsPanel } from './SentryLiveOpsPanel';
import { SentryPlanUsagePanel } from './SentryPlanUsagePanel';
import { SentryPlansPanel } from './SentryPlansPanel';
import { SentryPrivacyPanel } from './SentryPrivacyPanel';
import { SentryCsoPanel } from '../settings/SentryCsoPanel';
import { GatehouseAccountsPanel } from '../settings/GatehouseAccountsPanel';
import { StaffPassesPanel } from '../settings/StaffPassesPanel';
import { SentryReportsPanel } from '../settings/SentryReportsPanel';
import { SentryHostDirectoryPanel } from './SentryHostDirectoryPanel';
import { SentryVisitorAuthorisationPanel } from './SentryVisitorAuthorisationPanel';
import { SentryIncidentsPanel } from './SentryIncidentsPanel';
import { Button } from '../ui';

const SECTION_GROUPS = ['Operations', 'People', 'Intelligence', 'Administration'] as const;

const SECTIONS = [
    { id: 'liveops', label: 'Live Operations', hint: 'The current security picture, pulled on demand', group: 'Operations', panel: <SentryLiveOpsPanel /> },
    { id: 'authorisation', label: 'Visitor authorisation & walk-ins', hint: 'Pre-authorise a visitor; the estate walk-in switch', group: 'Operations', panel: <SentryVisitorAuthorisationPanel /> },
    { id: 'incidents', label: 'Incidents', hint: 'Report, assign, escalate and resolve security incidents', group: 'Operations', panel: <SentryIncidentsPanel /> },
    { id: 'gatehouse', label: 'Gatehouse stations (gates)', hint: 'Guard stations, PINs, the /gatehouse terminal', group: 'Operations', panel: <GatehouseAccountsPanel /> },
    { id: 'directory', label: 'Hosts — residents & authorised persons', hint: 'The standalone directory: add, edit, search, deactivate', group: 'People', panel: <SentryHostDirectoryPanel /> },
    { id: 'staff', label: 'Staff passes', hint: 'Worker passes and attendance', group: 'People', panel: <StaffPassesPanel /> },
    { id: 'reports', label: 'Reports', hint: 'Daily / on-site / historical / security', group: 'Intelligence', panel: <SentryReportsPanel /> },
    { id: 'facilities', label: 'Facilities & credentials', hint: 'Estates, CSO rotation, sync credentials, estate onboarding', group: 'Administration', panel: <SentryCsoPanel /> },
    { id: 'plan', label: 'Plans & billing', hint: 'Tiers, subscribe, upgrade, cancel', group: 'Administration', panel: <SentryPlansPanel /> },
    { id: 'usage', label: 'Plan & usage', hint: 'Usage counters vs caps, downgrade flags', group: 'Administration', panel: <SentryPlanUsagePanel /> },
    { id: 'privacy', label: 'Data requests', hint: 'NDPA subject export / erasure', group: 'Administration', panel: <SentryPrivacyPanel /> },
] as const;

// SENTRY STANDALONE (2026-12-24, brief §7): the SELF-SERVE commercial
// surfaces mount OUTSIDE the entitlement gate — an org whose trial expired
// must always be able to reach Plans & billing to resubscribe (a gate
// wrapped around the paywall would be a dead end), and the non-blocking
// trial countdown lives under Plans & billing. Every OPERATIONAL section
// (live ops, authorisation, incidents, gatehouse, directory, staff,
// reports, facilities, privacy) stays behind the SAME VmsAccessGate the
// workspace uses.
const COMMERCIAL_SECTION_IDS: readonly string[] = ['plan', 'usage'];
const isCommercialSection = (id: string): boolean => COMMERCIAL_SECTION_IDS.includes(id);

const DEFAULT_SECTION = 'liveops';

export const SentryAdminSurface: React.FC = () => {
    const { currentUser, bearerToken, logout } = useAuth();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const [active, setActive] = useState<string>(DEFAULT_SECTION);

    // SENTRY DECOUPLING (2026-12-24): the console owns its tab identity. The
    // workspace title effect now skips Sentry-owned routes (see App.tsx), so
    // without this the tab would keep the last workspace title (or the bare
    // index.html default after a launcher handoff) — never the product's.
    useEffect(() => {
        const previous = document.title;
        document.title = 'Sentry Admin — security operations | PracticePro';
        return () => { document.title = previous; };
    }, []);

    // Old deep links (#sentry-admin-<id>) still land on their section.
    useEffect(() => {
        const m = window.location.hash.match(/^#sentry-admin-([a-z]+)$/);
        if (m && SECTIONS.some((s) => s.id === m[1])) setActive(m[1]);
    }, []);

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
                {/* ── Grouped section navigation (brief Part D §2) — one row per
                    group, horizontally scrollable on small screens ── */}
                <nav
                    className="max-w-6xl mx-auto px-4 sm:px-6 pb-3 space-y-1.5 overflow-x-auto"
                    aria-label="Sentry admin sections"
                    data-testid="sentry-admin-nav"
                >
                    {SECTION_GROUPS.map((group) => (
                        <div key={group} className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                            <span className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-500 w-28 shrink-0">{group}</span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                                {SECTIONS.filter((s) => s.group === group).map((s) => (
                                    <Button
                                        key={s.id}
                                        type="button"
                                        size="sm"
                                        variant="dark"
                                        title={s.hint}
                                        aria-pressed={active === s.id}
                                        aria-controls={`sentry-admin-${s.id}`}
                                        onClick={() => setActive(s.id)}
                                        data-testid={`sentry-admin-nav-${s.id}`}
                                        className={`!rounded-full !px-2.5 !py-1 !text-2xs whitespace-nowrap !shadow-none ${
                                            active === s.id
                                                ? '!bg-white !text-slate-950 border !border-white hover:!bg-slate-100'
                                                : '!bg-slate-900 !text-slate-300 border !border-white/10 hover:!bg-slate-800 hover:!text-white'
                                        }`}
                                    >
                                        {s.label}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    ))}
                </nav>
            </header>

            <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
                {/* ── SELF-SERVE COMMERCIAL SECTIONS — gate-INDEPENDENT ──
                    Plans & billing + Plan & usage always render (one
                    section visible at a time, same as the operational
                    ones): the trial countdown is non-blocking, and the
                    renewal screen's subscribe action always has a live
                    target (an org that cannot pay can never recover
                    access — a gate around the paywall is a dead end). */}
                {SECTIONS.filter((s) => isCommercialSection(s.id)).map((s) => (
                    <section
                        key={s.id}
                        id={`sentry-admin-${s.id}`}
                        hidden={active !== s.id}
                        data-active={active === s.id}
                        className="bg-white rounded-2xl shadow-2xl border border-slate-900/10 overflow-hidden p-4 sm:p-6"
                        data-testid={`sentry-admin-section-${s.id}`}
                    >
                        <h2 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-3">{s.label}</h2>
                        {s.panel}
                    </section>
                ))}

                {/* ── OPERATIONAL SECTIONS — behind the entitlement gate ──
                    The gate shows the SENTRY-specific renewal screen (never
                    the Vega legal-only card, never an Atrium paywall) when
                    the organisation's trial/plan is not active. */}
                <VmsAccessGate>
                    {SECTIONS.filter((s) => !isCommercialSection(s.id)).map((s) => (
                        <section
                            key={s.id}
                            id={`sentry-admin-${s.id}`}
                            hidden={active !== s.id}
                            data-active={active === s.id}
                            className="bg-white rounded-2xl shadow-2xl border border-slate-900/10 overflow-hidden p-4 sm:p-6"
                            data-testid={`sentry-admin-section-${s.id}`}
                        >
                            <h2 className="text-2xs uppercase tracking-[0.14em] font-bold text-slate-400 mb-3">{s.label}</h2>
                            {s.panel}
                        </section>
                    ))}
                </VmsAccessGate>

                <p className="text-center text-2xs text-slate-500 pb-6">
                    Sentry — visitor management and access control. A PracticePro product.
                </p>
            </main>
        </div>
    );
};

export default SentryAdminSurface;
