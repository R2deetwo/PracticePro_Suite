/**
 * Workspace app registry — ONE source of truth for the applications the
 * Modern Workspace can launch.
 *
 * The registry mirrors the navigation gates the Classic Sidebar applies
 * (product features, role permissions, plan entitlements, the ALOA-X
 * opt-in) so the launcher can never expose a module the firm is not
 * entitled to. It is pure data + a pure resolver: no React, no Convex,
 * no side effects — which keeps it trivially testable and lets the
 * Classic Sidebar stay exactly as it is (guardrail 5: no duplication of
 * product components; this is navigation metadata, not a second UI).
 *
 * Round 2 scope: app-level launcher entries. Record-level tabs and
 * cross-app jump actions arrive in Round 3/5.
 */
import type { View } from '../types';

export type WorkspaceAppId =
  | 'dashboard'
  | 'matters'
  | 'documents'
  | 'draftpro'
  | 'research'
  | 'indexer'
  | 'properties'
  | 'residents'
  | 'operations'
  | 'tasks'
  | 'messaging'
  | 'calendar'
  | 'contacts'
  | 'billing'
  | 'reporting'
  | 'archive'
  | 'help'
  | 'settings'
  | 'shortlet';

export type WorkspaceAppGroup = 'main' | 'operations';

export interface WorkspaceApp {
  id: WorkspaceAppId;
  label: string;
  /** Short description shown in the launcher card. */
  description: string;
  /** The view the app opens. Record-level tabs (Round 3) will extend this. */
  view: View;
  group: WorkspaceAppGroup;
  /** Product boundary: legal = Vega/Komplete, property = Atrium/Komplete,
   *  shared = every product. */
  product: 'legal' | 'property' | 'shared' | 'shortlet';
  /** Search keywords (lowercase). */
  keywords: string[];
}

export const WORKSPACE_APPS: readonly WorkspaceApp[] = [
  {
    id: 'dashboard',
    label: 'Home',
    description: 'Firm overview, activity and priorities',
    view: 'dashboard',
    group: 'main',
    product: 'shared',
    keywords: ['home', 'dashboard', 'overview', 'activity'],
  },
  {
    id: 'matters',
    label: 'Matters',
    description: 'Legal matters and proceedings',
    view: 'matters',
    group: 'main',
    product: 'legal',
    keywords: ['matters', 'cases', 'litigation', 'proceedings'],
  },
  {
    id: 'documents',
    label: 'Documents',
    description: 'Document management and drafts',
    view: 'documents',
    group: 'main',
    product: 'legal',
    keywords: ['documents', 'files', 'drafts', 'uploads'],
  },
  {
    // DRAFTPRO IN-TAB (2026-12): DraftPro is a first-class workspace app so
    // it opens as a tab in the Modern tab strip instead of a browser window.
    // The editor view is otherwise untouched — this is navigation metadata
    // only (no second UI, no duplicated editor).
    id: 'draftpro',
    label: 'DraftPro',
    description: 'Draft documents in the word processor',
    view: 'editor',
    group: 'main',
    product: 'shared',
    keywords: ['draftpro', 'draft', 'drafting', 'editor', 'word processor'],
  },
  {
    id: 'properties',
    label: 'Properties',
    description: 'Estates, units and leases',
    view: 'properties',
    group: 'main',
    product: 'property',
    keywords: ['properties', 'estates', 'units', 'leases'],
  },
  {
    // D2 RESIDENTS AS A LENS (owner decision 2026-12-18, doc 04 §2): a
    // property-filtered view of the firm's resident roster — NOT a new
    // data model. The directory derives every row from the tenancy ledger
    // server-side (staff-gated) and surfaces the same ResidentProfilePanel
    // as everywhere else. Atrium/Komplete only.
    id: 'residents',
    label: 'Residents',
    description: 'The resident roster — tenancies, balances and profiles',
    view: 'residents',
    group: 'main',
    product: 'property',
    keywords: ['residents', 'tenants', 'tenancies', 'roster', 'leases'],
  },
  {
    // ATRIUM SHORTLET (ADR-0008 D1): the operator command centre as a
    // first-class workspace app. Shortlet firms only.
    id: 'shortlet',
    label: 'Shortlet Ops',
    description: 'Bookings, availability, guests, housekeeping and owner reporting',
    view: 'shortlet',
    group: 'main',
    product: 'shortlet',
    keywords: ['shortlet', 'bookings', 'availability', 'guests', 'housekeeping', 'turnover'],
  },
  {
    id: 'messaging',
    // Owner polish round (2026-12-16): the user-facing label is now
    // "Conversations". The app id, the view and the route stay 'messaging'
    // (internal compatibility), and the keyword list still carries
    // 'messages' so searching for the old name lands here cleanly.
    label: 'Conversations',
    description: 'Team and client conversations',
    view: 'messaging',
    group: 'main',
    product: 'shared',
    keywords: ['messages', 'conversations', 'chat', 'inbox', 'whatsapp'],
  },
  {
    id: 'contacts',
    label: 'Clients',
    description: 'Clients and relationships',
    view: 'contacts',
    group: 'main',
    product: 'shared',
    keywords: ['contacts', 'clients', 'people', 'relationships'],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    description: 'Assignments and follow-ups',
    view: 'tasks',
    group: 'main',
    product: 'shared',
    keywords: ['tasks', 'todos', 'assignments'],
  },
  {
    id: 'calendar',
    label: 'Calendar',
    description: 'Hearings, deadlines and events',
    view: 'calendar',
    group: 'main',
    product: 'shared',
    keywords: ['calendar', 'events', 'hearings', 'deadlines'],
  },
  {
    // TRAY-ORDER CONSISTENCY (owner request 2026-12-18: "can we just have
    // some consistency?"): the launcher's flat list follows the sidebar's
    // MAIN MENU → MY WORK → OPERATIONS order, so the tray and the rail
    // always agree. No groups are drawn inside the tray (owner: "no need
    // to separate them inside the app tray") — the order IS the grouping.
    id: 'operations',
    label: 'Operations',
    description: 'Estate operations cadence',
    view: 'operations',
    group: 'main',
    product: 'property',
    keywords: ['operations', 'cadence', 'estate', 'maintenance'],
  },
  {
    id: 'billing',
    label: 'Financials',
    description: 'Billing, invoices and payments',
    view: 'billing',
    group: 'operations',
    product: 'shared',
    keywords: ['financials', 'billing', 'invoices', 'payments', 'rent'],
  },
  {
    id: 'reporting',
    label: 'Analytics',
    description: 'Reports and practice analytics',
    view: 'reporting',
    group: 'operations',
    product: 'shared',
    keywords: ['analytics', 'reports', 'reporting'],
  },
  {
    // SIMPLIFY S3 (owner decision 2026-12-18, doc 04 §1 [D1]): Research is
    // DEMOTED from the primary menu — the workspace, its three tabs and
    // all data are untouched; it stays reachable via the contextual entries
    // (DraftPro "Send to Research", ALOA research chips, /analyzer deep
    // link, ⌘K palette) plus the secondary "Knowledge & Research" entry.
    // Registered after the primary surfaces so the launcher lists it with
    // the secondary ones, and moved to the operations group.
    id: 'research',
    label: 'Research',
    description: 'Case law, practice notes and analysis',
    view: 'research',
    group: 'operations',
    product: 'legal',
    keywords: ['research', 'case law', 'notes', 'analyzer', 'knowledge'],
  },
  {
    // SIMPLIFY S3: ALOA-X demoted alongside Research (same rationale,
    // same guards: high tier + explicit opt-in, unchanged).
    id: 'indexer',
    label: 'ALOA-X',
    description: 'AI workspace index',
    view: 'indexer',
    group: 'operations',
    product: 'legal',
    keywords: ['aloa', 'indexer', 'ai'],
  },
  {
    id: 'archive',
    label: 'Archive',
    description: 'Closed and archived records',
    view: 'archive',
    group: 'operations',
    product: 'shared',
    keywords: ['archive', 'closed', 'archived'],
  },
  {
    id: 'help',
    label: 'Help',
    description: 'Help center and guidance',
    view: 'help',
    group: 'operations',
    product: 'shared',
    keywords: ['help', 'support', 'guides'],
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Firm, team and workspace settings',
    view: 'settings',
    group: 'operations',
    product: 'shared',
    keywords: ['settings', 'firm', 'team', 'preferences'],
  },
];

/** Product/entitlement inputs the resolver needs — supplied by the shell. */
export interface AppVisibilityInput {
    /** ATRIUM SHORTLET (ADR-0008): shortlet-product firm. */
    isShortlet?: boolean;
  isLegal: boolean;
  hasPropertyFeatures: boolean;
  canViewBilling: boolean;
  canViewArchive: boolean;
  /** The Financials money hub entitlement (C-A, 2026-12-18): Vega-only firms
   *  on Growth+ open it; only Core (Free) locks. Property-capable firms never
   *  lock — Financials is their operational revenue hub. */
  canUseFinancials: boolean;
  canUseReportGenerator: boolean;
  /** ALOA-X is a high-tier, explicitly enabled nav item. */
  isHighTier: boolean;
  showAloaX: boolean;
}

export interface ResolvedWorkspaceApp extends WorkspaceApp {
  /** Present but requires an upgrade (classic lock behaviour). */
  locked: boolean;
  /** Hidden entirely — the firm/role cannot see this app at all. */
  hidden: boolean;
}

/**
 * Resolve the launcher list for a firm. Pure and order-preserving: the
 * registry order is the launcher order.
 */
export function resolveWorkspaceApps(input: AppVisibilityInput): ResolvedWorkspaceApp[] {
  return WORKSPACE_APPS.map((app) => {
    let hidden = false;
    let locked = false;

    if (app.product === 'legal' && !input.isLegal) hidden = true;
    if (app.product === 'property' && !input.hasPropertyFeatures) hidden = true;
    // ATRIUM SHORTLET: shortlet apps are visible ONLY to shortlet firms, and
    // the shared apps stay visible to shortlet firms (they are product-neutral).
    if (app.product === 'shortlet' && input.isShortlet !== true) hidden = true;

    switch (app.id) {
      case 'indexer':
        if (!input.isHighTier || !input.showAloaX) hidden = true;
        break;
      case 'billing':
        if (!input.canViewBilling) hidden = true;
        // C-A (2026-12-18): the Financials entitlement carries the property
        // rule itself — same lock as the Sidebar and BottomNav.
        else if (!input.canUseFinancials) locked = true;
        break;
      case 'reporting':
        if (!input.canViewBilling) hidden = true;
        else if (!input.canUseReportGenerator) locked = true;
        break;
      case 'archive':
        if (!input.canViewArchive) hidden = true;
        break;
      default:
        break;
    }

    return { ...app, locked, hidden };
  });
}

/** Find the app that owns a view (detail views map to their parent app). */
export function appForView(view: View): WorkspaceApp | undefined {
  const map: Partial<Record<View, WorkspaceAppId>> = {
    dashboard: 'dashboard',
    matters: 'matters',
    matterDetail: 'matters',
    documents: 'documents',
    editor: 'draftpro',
    documentDetail: 'documents',
    research: 'research',
    notes: 'research',
    analyzer: 'research',
    indexer: 'indexer',
    properties: 'properties',
    propertyDetail: 'properties',
    residents: 'residents',
    operations: 'operations',
    tasks: 'tasks',
    messaging: 'messaging',
    calendar: 'calendar',
    contacts: 'contacts',
    contactDetail: 'contacts',
    billing: 'billing',
    invoiceDetail: 'billing',
    receiptDetail: 'billing',
    reporting: 'reporting',
    archive: 'archive',
    help: 'help',
    settings: 'settings',
  };
  const id = map[view];
  return id ? WORKSPACE_APPS.find((app) => app.id === id) : undefined;
}

/** Case-insensitive search used by the launcher. */
export function searchWorkspaceApps(apps: ResolvedWorkspaceApp[], query: string): ResolvedWorkspaceApp[] {
  const q = query.trim().toLowerCase();
  if (!q) return apps;
  return apps.filter(
    (app) =>
      app.label.toLowerCase().includes(q) ||
      app.description.toLowerCase().includes(q) ||
      app.keywords.some((k) => k.includes(q))
  );
}
