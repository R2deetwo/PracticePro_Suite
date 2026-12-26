/**
 * Sentry navigation — the product information architecture (IA)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The ONE authoritative registry of the standalone Sentry product's
 * navigation (owner brief §3: "Build a coherent navigation structure around
 * actual implemented functionality. Only expose functionality that is
 * genuinely implemented. Do not create fake pages, fabricated integrations
 * or empty dashboard modules.").
 *
 * EVERY item maps to a real, implemented view over real backend endpoints.
 * The brief's proposed groups, adapted to IMPLEMENTED capability (each
 * adaptation is stated — nothing is faked to fill the structure):
 *
 *   OPERATIONS — Live Operations · Visitor Activity · Access Queue ·
 *                On-Site Register · Gatehouse Stations · Security Incidents
 *                (all implemented; "Gatehouse Stations" doubles as the
 *                brief's ADMINISTRATION "Access Points" — stations ARE the
 *                gates, S-DEC-3: there is no separate access-point table,
 *                so one honest surface beats two duplicate ones).
 *
 *   PEOPLE — Residents and Hosts · Security Personnel · Staff Passes
 *                (the brief's "Visitors" is deliberately not a separate
 *                page: visitor records surface where they are operationally
 *                useful — Visitor Activity, On-Site Register, Access Queue
 *                and the Access History register. "Contractors and
 *                Deliveries" is NOT implemented as a pass category
 *                (passCategory is visitor|staff|walk_in) — no page is
 *                faked. "Credentials" lives inside its management surfaces
 *                (station PINs, CSO rotation, sync secrets).)
 *
 *   INTELLIGENCE — Security Reports · Access History · Visitor Analytics ·
 *                  Incident History
 *                ("Occupancy and Footfall, where supported" — NOT supported:
 *                no occupancy/footfall backend exists, so the item is
 *                absent rather than fabricated.)
 *
 *   ADMINISTRATION — Sites and Estates · Organisation · Plans and
 *                    Subscription · Integrations · Data and Privacy
 *                ("Organisation and Users" / "Roles and Permissions" are
 *                implemented as the Organisation view: the org identity,
 *                entitlement state and the TRUTHFUL access-plane matrix the
 *                server enforces. There is no firm-user directory backend
 *                in the Sentry product today, so no user list is faked.)
 *
 * ROLES: `adminOnly` items are hidden from non-admin firm users
 * (Lawyer/Paralegal). HIDING IS NOT ENFORCEMENT — every mutation those
 * views call is requireAdmin-guarded server-side (convex/sentryIncidents.ts,
 * convex/authHelpers.ts); a non-admin who bypasses the UI is refused by the
 * server, never by the interface alone.
 */
import React from 'react';
import { LiveOperationsHome } from './views/LiveOperationsHome';
import { VisitorActivityView } from './views/VisitorActivityView';
import { OnSiteRegisterView } from './views/OnSiteRegisterView';
import { AccessHistoryView } from './views/AccessHistoryView';
import { VisitorAnalyticsView } from './views/VisitorAnalyticsView';
import { SecurityPersonnelView } from './views/SecurityPersonnelView';
import { IntegrationsView } from './views/IntegrationsView';
import { OrganisationView } from './views/OrganisationView';
import { SentryVisitorAuthorisationPanel } from '../components/sentry/SentryVisitorAuthorisationPanel';
import { SentryIncidentsPanel } from '../components/sentry/SentryIncidentsPanel';
import { SentryHostDirectoryPanel } from '../components/sentry/SentryHostDirectoryPanel';
import { SentryReportsPanel } from '../components/settings/SentryReportsPanel';
import { SentryCsoPanel } from '../components/settings/SentryCsoPanel';
import { GatehouseAccountsPanel } from '../components/settings/GatehouseAccountsPanel';
import { StaffPassesPanel } from '../components/settings/StaffPassesPanel';
import { PlansSubscriptionView } from './views/PlansSubscriptionView';
import { SentryPrivacyPanel } from '../components/sentry/SentryPrivacyPanel';

export type SentryNavGroup = 'Operations' | 'People' | 'Intelligence' | 'Administration';

export interface SentryNavItem {
    /** Stable id — the route segment under the group (e.g. 'live-operations'). */
    id: string;
    label: string;
    hint: string;
    group: SentryNavGroup;
    /** Route path used by the standalone router (relative to the app base). */
    path: string;
    /** The view element. */
    view: () => React.ReactElement;
    /** Hidden from non-admin firm users (server STILL enforces everything). */
    adminOnly?: boolean;
    /** Historical SentryAdminSurface anchor this route honours (#sentry-admin-<id>). */
    legacyAnchor?: string;
}

export const SENTRY_NAV_GROUPS: readonly SentryNavGroup[] = [
    'Operations',
    'People',
    'Intelligence',
    'Administration',
];

export const SENTRY_NAV: readonly SentryNavItem[] = [
    // ── OPERATIONS ────────────────────────────────────────────────────────
    {
        id: 'live-operations',
        label: 'Live Operations',
        hint: 'The current security picture — on-site, expected, denied, incidents',
        group: 'Operations',
        path: '/operations/live',
        view: () => <LiveOperationsHome />,
        legacyAnchor: 'liveops',
    },
    {
        id: 'visitor-activity',
        label: 'Visitor Activity',
        hint: "Today's pass movements and arrivals",
        group: 'Operations',
        path: '/operations/activity',
        view: () => <VisitorActivityView />,
        legacyAnchor: 'activity',
    },
    {
        id: 'access-queue',
        label: 'Access Queue',
        hint: 'Pre-authorise visitors; the estate walk-in switch',
        group: 'Operations',
        path: '/operations/queue',
        view: () => <SentryVisitorAuthorisationPanel />,
        legacyAnchor: 'authorisation',
    },
    {
        id: 'on-site',
        label: 'On-Site Register',
        hint: 'Everyone checked in and not yet checked out',
        group: 'Operations',
        path: '/operations/on-site',
        view: () => <OnSiteRegisterView />,
        legacyAnchor: 'on-site',
    },
    {
        id: 'stations',
        label: 'Gatehouse Stations',
        hint: 'Guard stations, PINs, the /gatehouse terminal — the gates',
        group: 'Operations',
        path: '/operations/stations',
        view: () => <GatehouseAccountsPanel />,
        legacyAnchor: 'gatehouse',
    },
    {
        id: 'incidents',
        label: 'Security Incidents',
        hint: 'Report, assign, escalate and resolve security incidents',
        group: 'Operations',
        path: '/operations/incidents',
        view: () => <SentryIncidentsPanel />,
        legacyAnchor: 'incidents',
    },
    // ── PEOPLE ────────────────────────────────────────────────────────────
    {
        id: 'hosts',
        label: 'Residents and Hosts',
        hint: 'The standalone directory: add, edit, search, deactivate',
        group: 'People',
        path: '/people/hosts',
        view: () => <SentryHostDirectoryPanel />,
        legacyAnchor: 'directory',
    },
    {
        id: 'personnel',
        label: 'Security Personnel',
        hint: 'The CSO roster, shift rotation and gatehouse officers',
        group: 'People',
        path: '/people/personnel',
        view: () => <SecurityPersonnelView />,
    },
    {
        id: 'staff-passes',
        label: 'Staff Passes',
        hint: 'Worker passes and attendance',
        group: 'People',
        path: '/people/staff-passes',
        view: () => <StaffPassesPanel />,
        legacyAnchor: 'staff',
    },
    // ── INTELLIGENCE ──────────────────────────────────────────────────────
    {
        id: 'reports',
        label: 'Security Reports',
        hint: 'Daily / on-site / historical / security reports',
        group: 'Intelligence',
        path: '/intelligence/reports',
        view: () => <SentryReportsPanel />,
        legacyAnchor: 'reports',
    },
    {
        id: 'access-history',
        label: 'Access History',
        hint: 'The historical pass register — search every recorded visit',
        group: 'Intelligence',
        path: '/intelligence/history',
        view: () => <AccessHistoryView />,
    },
    {
        id: 'analytics',
        label: 'Visitor Analytics',
        hint: 'Real aggregate counts across the report endpoints',
        group: 'Intelligence',
        path: '/intelligence/analytics',
        view: () => <VisitorAnalyticsView />,
    },
    {
        id: 'incident-history',
        label: 'Incident History',
        hint: 'The resolved-and-reopened incident record',
        group: 'Intelligence',
        path: '/intelligence/incident-history',
        view: () => <SentryIncidentsPanel defaultStatus="resolved" historyLens />,
    },
    // ── ADMINISTRATION (admin-only surface; server still enforces) ───────
    {
        id: 'estates',
        label: 'Sites and Estates',
        hint: 'Estates, CSO rotation, credentials, estate onboarding',
        group: 'Administration',
        path: '/administration/estates',
        view: () => <SentryCsoPanel />,
        adminOnly: true,
        legacyAnchor: 'facilities',
    },
    {
        id: 'organisation',
        label: 'Organisation',
        hint: 'Organisation identity, entitlement and access planes',
        group: 'Administration',
        path: '/administration/organisation',
        view: () => <OrganisationView />,
        adminOnly: true,
    },
    {
        id: 'plans',
        label: 'Plans and Subscription',
        hint: 'Tiers, subscribe, upgrade, cancel — and usage vs caps',
        group: 'Administration',
        path: '/administration/plans',
        view: () => <PlansSubscriptionView />,
        adminOnly: true,
        legacyAnchor: 'plan',
    },
    {
        id: 'integrations',
        label: 'Integrations',
        hint: 'External sync webhooks and Atrium connectivity — as built',
        group: 'Administration',
        path: '/administration/integrations',
        view: () => <IntegrationsView />,
        adminOnly: true,
    },
    {
        id: 'privacy',
        label: 'Data and Privacy',
        hint: 'NDPA subject export / erasure',
        group: 'Administration',
        path: '/administration/privacy',
        view: () => <SentryPrivacyPanel />,
        adminOnly: true,
        legacyAnchor: 'privacy',
    },
];

export const SENTRY_HOME_PATH = '/operations/live';

/** Find a nav item by its route path. */
export function sentryNavItemForPath(path: string): SentryNavItem | undefined {
    return SENTRY_NAV.find((n) => n.path === path);
}

/** Map a historical #sentry-admin-<id> anchor onto the new IA (or null). */
export function sentryNavItemForLegacyAnchor(anchor: string): SentryNavItem | undefined {
    return SENTRY_NAV.find((n) => n.legacyAnchor === anchor);
}

/** Ordered nav items for one group (Administration first-filtered by role). */
export function sentryNavForGroup(group: SentryNavGroup, isAdmin: boolean): SentryNavItem[] {
    return SENTRY_NAV.filter((n) => n.group === group && (isAdmin || !n.adminOnly));
}
