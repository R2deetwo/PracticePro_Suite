
import React, { useMemo, useState, useEffect } from 'react';
import { Matter, Task, Invoice, CalendarEvent, CustomEventType, TimeEntry, Expense, InvoiceStatus, AppMode, User, UserRole, FirmActivity, Contact, Document, View, ModalType, FirmDetails, SubscriptionPlan } from '../types';
import TasksWidget from './dashboard/TasksWidget';
import RecentMattersWidget from './dashboard/FocusMatterWidget';
import AttentionCentre from './dashboard/AttentionCentre';
import { buildAttentionFeed, type AttentionItem, type AttentionFeed, type AttentionGroup } from '../utils/attentionCentre';
import { canSeeAssignedRecord, isFirmWideRole } from '../utils/workloadScope';
import { derivePriorityActions, deriveBuckets, type OverviewQueryResult } from '../components/atrium/estateOps/overviewModel';
import { usePermissions } from '../hooks/usePermissions';
import { useMutation, useQuery } from 'convex/react';
import { currentPeriodStarts } from '../utils/operationsCadence';
import { lagosToday } from '../utils/lagosDate';
import StatsWidget from './dashboard/StatsWidget';
import CalendarWidget from './dashboard/CalendarWidget';
import RecentPropertiesWidget from './dashboard/RecentPropertiesWidget';
import { useUI } from '../contexts/UIContext';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import { toEpochMs } from '../services/offline/syncPolicy';
import { useCoreState } from '../contexts/CoreContext';
import { useMatterState } from '../contexts/MatterContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useFinanceState } from '../contexts/FinanceContext';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { api } from '../../convex/_generated/api';
import { checklistProgressPct } from './GettingStartedChecklist';
import { LockClosedIcon } from '../constants';
import { Skeleton } from './ui/Skeleton';
// MEMBER WELCOME (2026-12-10): the two member-welcome buttons ride the
// ui/Button primitive per ADR-0004 (the raw-element count is ratcheted).
import { Button } from './ui/Button';
import { computeAtriumVirtualEvents } from '../utils/calendarUtils';
import {
    activeMattersCount as activeMattersCountOf,
    overdueTasksCount as overdueTasksCountOf,
    outstandingLegalRevenue,
    portfolioUnitTotals,
    outstandingRentLedger as outstandingRentLedgerOf,
} from '../utils/dashboardKpis';
import BroadcastBanner from './BroadcastBanner';
import CompleteSetupBanner from './CompleteSetupBanner';
import ErrorBoundary from './ErrorBoundary';
// CRO AUDIT Track B — B8: trial nudge engine (in-app milestone banners).
import TrialNudgeBanner from './TrialNudgeBanner';
// (2026-11-28 mobile audit) The dismissible ALOA Vox card imports (ui/Button,
// voxUsageTracking, useAloa, useHapticFeedback, useIsMobile) were RETIRED with
// the card — the ALOA FAB's long-press (tap = ALOA, hold = ALOA Vox + record)
// is now the ONE voice entry point from Home.
// 2026-11-25 audit response (banner fatigue): one attention slot for the
// onboarding banners — pure grammar in src/utils/bannerCoalescing.ts.
import { pickAttentionBanner } from '../utils/bannerCoalescing';



// CRO AUDIT Track C — C3: First-run welcome banner + auto-open create modal.
// Shown only on the very first dashboard load (when the user has zero matters
// AND zero properties). Dismissible with one click; auto-dismisses after 30s.
const FirstRunWelcome: React.FC<{
  firstName: string;
  productName: 'Vega' | 'Atrium' | 'Komplete' | string;
  hasRecords: boolean;
  onCreateFirst: () => void;
  onDismiss: () => void;
}> = ({ firstName, productName, hasRecords, onCreateFirst, onDismiss }) => {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || hasRecords) return null;

  const cta = productName === 'Atrium' ? '+ Add Your First Property'
            : productName === 'Vega' ? '+ Create Your First Matter'
            : '+ Create Your First Record';

  return (
    // R13 mobile audit: compact paddings/text on <sm, larger dismiss touch
    // target, relaxed list leading — the banner was designed desktop-first
    // and looked cramped/unbalanced on 360-414px phones.
    // SPACING (2026-11-27): mb-4 sm:mb-6 removed — the dashboard content
    // container is a space-y-* flex column, which already spaces every
    // banner; the local mb stacked on top of it and doubled the gap.
    <div className="bg-gradient-to-r from-primary-50 via-white to-primary-50 dark:from-primary-900/20 dark:via-zinc-800 dark:to-primary-900/20 border-2 border-primary-200 dark:border-primary-800 rounded-2xl p-4 sm:p-6 animate-fade-in shadow-lg shadow-primary-500/5">
      <div className="flex items-start justify-between gap-2 sm:gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
            <div className="w-7 h-7 sm:w-8 sm:h-8 bg-primary-600 rounded-full flex items-center justify-center text-white text-xs sm:text-sm font-black flex-shrink-0">
              {firstName?.[0]?.toUpperCase() || 'P'}
            </div>
            <span className="text-2xs sm:text-xs font-black uppercase tracking-widest text-primary-600 dark:text-primary-400 truncate">Welcome to {productName}</span>
          </div>
          <h3 className="text-base sm:text-xl font-black text-slate-900 dark:text-white mb-2 leading-snug sm:leading-tight text-balance">
            Welcome, {firstName}! Here's how to get started in 60 seconds:
          </h3>
          <ol className="space-y-1.5 sm:space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
            {productName === 'Atrium' ? (
              <>
                <li><span className="font-bold text-primary-600">1.</span> Add your first property (name, address, units).</li>
                <li><span className="font-bold text-primary-600">2.</span> Add a tenant and link them to a unit.</li>
                <li><span className="font-bold text-primary-600">3.</span> Record your first rent payment — done!</li>
              </>
            ) : productName === 'Vega' ? (
              <>
                <li><span className="font-bold text-primary-600">1.</span> Create your first matter (client + matter type).</li>
                <li><span className="font-bold text-primary-600">2.</span> Add a task with a due date to track deadlines.</li>
                <li><span className="font-bold text-primary-600">3.</span> Log your first time entry — done!</li>
              </>
            ) : (
              <>
                <li><span className="font-bold text-primary-600">1.</span> Add your first property OR create your first matter.</li>
                <li><span className="font-bold text-primary-600">2.</span> Link them together to see the Komplete bridge in action.</li>
                <li><span className="font-bold text-primary-600">3.</span> Invite a teammate — done!</li>
              </>
            )}
          </ol>
        </div>
        <button
          onClick={onDismiss}
          // 44px-class touch target on mobile (icon stays 20px visually)
          className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 transition-colors flex-shrink-0 -m-1 sm:m-0 p-2.5 sm:p-1 rounded-lg touch-target"
          aria-label="Dismiss welcome"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <button
        onClick={() => { onCreateFirst(); onDismiss(); }}
        className="mt-3 sm:mt-4 w-full sm:w-auto min-h-[44px] px-6 py-3 bg-primary-600 hover:bg-primary-700 text-white font-black text-xs sm:text-sm uppercase tracking-widest sm:tracking-wide-label rounded-lg sm:rounded-lg shadow-lg shadow-primary-600/20 transition-all hover:-translate-y-0.5 active:scale-95"
      >
        {cta}
      </button>
    </div>
  );
};


// MEMBER WELCOME (owner brief 2026-12-10: "there should be some message to
// the user who has joined a firm to encourage them to check out the help
// center to understand how to use the app... they will not get the benefit of
// doing the getting started thing that the firm owner/admin has had. of
// course still keep it within the expected permissions").
//
// Who sees this: NON-admin staff members (Lawyer / Paralegal / External
// Counsel) of an existing workspace — the people who JOIN via an invite code
// or a colleague's link instead of creating the firm. They never walked the
// owner's Getting Started checklist (bank account, billing rates, portal
// setup — admin-only actions), so showing them owner setup surfaces would be
// dead ends against their permission set. This card replaces those surfaces
// with what actually helps them: the Help Center + the guided tour.
// Dismissible per workspace for the session (same pattern as FirstRunWelcome).
const MemberWelcome: React.FC<{
  firstName: string;
  firmName: string;
  productName: 'Vega' | 'Atrium' | 'Komplete' | string;
  onOpenHelp: () => void;
  onDismiss: () => void;
}> = ({ firstName, firmName, productName, onOpenHelp, onDismiss }) => {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const noun = productName === 'Atrium' ? 'properties, tenants and payments'
             : productName === 'Vega' ? 'matters, documents and billing'
             : 'records, documents and billing';

  return (
    <div className="bg-gradient-to-r from-primary-50 via-white to-primary-50 dark:from-primary-900/20 dark:via-zinc-800 dark:to-primary-900/20 border-2 border-primary-200 dark:border-primary-800 rounded-2xl p-4 sm:p-6 animate-fade-in shadow-lg shadow-primary-500/5">
      <div className="flex items-start justify-between gap-2 sm:gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
            <div className="w-7 h-7 sm:w-8 sm:h-8 bg-primary-600 rounded-full flex items-center justify-center text-white text-xs sm:text-sm font-black flex-shrink-0">
              {firstName?.[0]?.toUpperCase() || 'W'}
            </div>
            <span className="text-2xs sm:text-xs font-black uppercase tracking-widest text-primary-600 dark:text-primary-400 truncate">Welcome to {firmName}</span>
          </div>
          <h3 className="text-base sm:text-xl font-black text-slate-900 dark:text-white mb-2 leading-snug sm:leading-tight text-balance">
            Welcome aboard, {firstName}! Your workspace is ready — start with the Help Center.
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
            Your firm admin has already set up the workspace, so there's no setup checklist for
            you — that part belongs to the firm owner. Everything you need day-to-day lives in
            the app already: work with {noun} within your role's permissions, and learn the
            ropes in the Help Center (short guides on every module — matters, documents,
            messaging, billing and more). Prefer a walkthrough? Run the guided tour anytime
            from Settings → Help.
          </p>
        </div>
        <Button
          variant="bare"
          onClick={onDismiss}
          className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 transition-colors flex-shrink-0 -m-1 sm:m-0 p-2.5 sm:p-1 rounded-lg touch-target"
          aria-label="Dismiss welcome"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </Button>
      </div>
      <Button
        variant="bare"
        onClick={() => { onOpenHelp(); onDismiss(); }}
        className="mt-3 sm:mt-4 w-full sm:w-auto min-h-[44px] px-6 py-3 bg-primary-600 hover:bg-primary-700 text-white font-black text-xs sm:text-sm uppercase tracking-widest sm:tracking-wide-label rounded-lg sm:rounded-lg shadow-lg shadow-primary-600/20 transition-all hover:-translate-y-0.5 active:scale-95"
      >
        Open the Help Center
      </Button>
    </div>
  );
};


const TierAccessBanner: React.FC<{ plan: SubscriptionPlan, onUpgrade: () => void, teamSize?: number }> = ({ plan, onUpgrade, teamSize }) => (
    // SPACING (2026-11-27): mb-4 sm:mb-6 removed — space-y-* on the content
    // container already provides the inter-child rhythm; a local mb doubled it.
    // APP-12 (2026-12-10 audit): the banner now says what is true — the firm's
    // OWN data stays visible below (read-only); only team collaboration is
    // paused. Growth (5 seats) is named before Pro, matching the tier matrix.
    <div className="bg-slate-100 dark:bg-zinc-800 border-l-4 border-slate-500 rounded-r-lg p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm animate-fade-in">
        <div className="flex gap-3 min-w-0">
            <div className="p-2 bg-slate-200 dark:bg-zinc-700 rounded-full h-fit mt-0 sm:mt-1 flex-shrink-0">
                <LockClosedIcon className="w-5 h-5 text-slate-500 dark:text-zinc-400" />
            </div>
            <div className="min-w-0">
                <h4 className="font-bold text-slate-800 dark:text-white text-sm sm:text-base">Team Collaboration Paused</h4>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 mt-1">
                    Your firm is on the <strong>{plan}</strong> plan{typeof teamSize === 'number' && teamSize > 1 ? <> with <strong>{teamSize} team members</strong></> : null}. Your data remains visible below — read-only. Upgrade to <strong>Growth</strong> (up to 5 seats) or <strong>Pro</strong> (unlimited) to restore full team collaboration.
                </p>
            </div>
        </div>
        <button
            onClick={onUpgrade}
            className="active-press touch-target whitespace-nowrap px-4 py-2 bg-slate-900 dark:bg-zinc-50 text-white dark:text-slate-900 text-xs font-bold rounded-lg flex-shrink-0"
        >
            Restore Access
        </button>
    </div>
);

const Dashboard: React.FC = () => {
    const { coreState, isDataLoaded } = useCoreState();
    const isLoading = !isDataLoaded;

    const { matterState } = useMatterState();
    const { executionState } = useExecutionState();
    const { financeState } = useFinanceState();
    const { currentUser, bearerToken } = useAuth();
    const { navigateTo, openModal, setHighlightTarget, addToast } = useUI();
    const { canViewBilling } = usePermissions();
    const { isLegal, isUnified, isProperty, hasPropertyFeatures } = useProduct();
    // Unified (Komplete) dashboard tab switch — Legal Matters vs Real Estate
    // (the two halves of a combined practice) for the left-column widget.
    const [activeUnifiedTab, setActiveUnifiedTab] = useState<'matters' | 'properties'>('matters');
    
    // De-structure state
    const { matters, contacts } = matterState;
    const { invoices, timeEntries, expenses } = financeState;
    const { tasks, events, workflows } = executionState;
    const { users, firmDetails, eventTypes, firmActivity, properties } = coreState;

    const onNavigateAndHighlight = (v: View, filter: any, context?: any, color?: any) => {
        setHighlightTarget({ view: v, filter, color: color || 'blue' });
        navigateTo(v, null, context);
    };

    // Safety check for nulls
    // Safety check for nulls and clean data
    const safeTasks = useMemo(() => (tasks || []).filter(t => t && t.id), [tasks]);

    // FILTER OUT GHOST RECORDS (Missing title or client link)
    const safeMatters = useMemo(() => {
        return (matters || []).filter(m => m && m.title && m.id);
    }, [matters]);
    const safeInvoices = invoices || [];
    const safeContacts = contacts || [];

    const plan = firmDetails?.subscriptionPlan || SubscriptionPlan.Core;

    // Check for "Downgrade State": Core plan but multiple internal users exist in DB
    // Portal users (Tenant/Client) must NOT count toward this check
    const internalUsers = users.filter(u =>
        u.role !== UserRole.Client && u.role !== UserRole.Tenant && u.role !== UserRole.ExternalCounsel && u.role !== UserRole.Pending
    );
    const isDowngradedState = plan === SubscriptionPlan.Core && internalUsers.length > 1;

    // ── INTELLIGENT WORKSPACE (2026-12-21) ────────────────────────────────
    // The KPI cards and the attention feed read the SAME scoped records. Before
    // this round the overdue KPI counted the whole firm while the task widget
    // counted the user's own rows, so the two numbers on one screen disagreed.
    const firmWide = isFirmWideRole(currentUser?.role);
    const visibleTasks = useMemo(
        () => safeTasks.filter((t) => canSeeAssignedRecord(t, currentUser?.id, firmWide)),
        [safeTasks, currentUser?.id, firmWide],
    );
    const visibleMatters = useMemo(
        () => safeMatters.filter((m) => canSeeAssignedRecord(m, currentUser?.id, firmWide)),
        [safeMatters, currentUser?.id, firmWide],
    );

    const overdueTasksCount = overdueTasksCountOf(visibleTasks as any);
    const activeMattersCount = activeMattersCountOf(visibleMatters as any);
    // K-4/K-6: the INV figure counts LEGAL-origin invoices only — property
    // money (management fees, rent) belongs to the property figures, so no
    // money is double-counted across the INV/RENT cards.
    const outstandingRevenue = outstandingLegalRevenue(safeInvoices as any, {
        matters: matterState.matters || [],
        properties: coreState.properties || [],
    });

    // Atrium (property) stats — K-5: every figure comes from the ONE pure
    // calculation (utils/dashboardKpis.ts) with its definition documented
    // and tested; "Managed Units" now counts UNITS (declared or embedded
    // inventory, minimum one occupancy per row), not property rows.
    const safeProperties = properties || [];
    const portfolioTotals = portfolioUnitTotals(safeProperties as any);
    const propertyCount = portfolioTotals.propertyCount;
    const managedUnits = portfolioTotals.managedUnits;
    const activeLeasesCount = portfolioTotals.occupiedProperties;
    const occupancyRate = portfolioTotals.occupancyRate;
    /** Pending/defaulted rent from ledger — not collected revenue.
     *  FINANCIAL LIFECYCLE (accounting-integrity round): voided and
     *  test-marked records are excluded — an outstanding-rent figure that
     *  includes test noise is exactly the "records I don't remember"
     *  confusion this round exists to end. */
    const outstandingRentLedger = outstandingRentLedgerOf(
        (coreState.ledgerEntries || []) as any,
        safeProperties.map((p: any) => p.id)
    );

    // ── ATTENTION CENTRE (2026-12-21) ────────────────────────────────────
    // Two existing server reads, both already staff-gated and used elsewhere:
    // the proactive engine's findings (previously read ONLY inside ALOA) and
    // the estate overview (previously read ONLY inside the Operations centre).
    // Both are 'skip'-guarded, so a legal-only firm issues no estate query and
    // a signed-out shell issues neither.
    const firmId = (currentUser as any)?.firmId || (firmDetails as any)?.id || '';
    // Demo sessions (DEV-only synthetic identity, no verified bearer token) are
    // rejected by the server's strict caller auth — every staff-gated Convex
    // subscription below is skipped client-side so the demo dashboard renders
    // its honest empty state instead of throwing inside useQuery and blanking
    // the whole workspace behind an error boundary (2026-12-26: the boot-time
    // crash that killed the Properties tab in the dev e2e harness).
    const isDemoSession = currentUser?.email === 'demo@demo.invalid';
    const showAiSuggestions = (currentUser as any)?.showAiSuggestions !== false;
    const proactiveInsights = useQuery(
        api.proactive.getInsights,
        firmId && bearerToken && showAiSuggestions
            ? {
                firmId,
                dismissed: false,
                limit: 20,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email ?? undefined,
            }
            : 'skip',
    ) as any[] | undefined;

    const estateToday = useMemo(() => lagosToday(), []);
    const periodStarts = useMemo(() => currentPeriodStarts(), []);
    const estatePropertyIds = useMemo(
        () => Array.from(new Set(safeProperties.map((p: any) => String(p._id ?? p.id)).filter(Boolean))),
        [safeProperties],
    );
    const estateOverview = useQuery(
        api.estateOperations.getEstateOpsOverview,
        hasPropertyFeatures && firmId && !isDemoSession
            ? {
                firmId,
                propertyIds: estatePropertyIds,
                periodStarts,
                today: estateToday,
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            }
            : 'skip',
    ) as any | undefined;

    // ATRIUM §1.2: compute the estate buckets ONCE — the bands carry the
    // operational state into the Attention Centre, and the flattened
    // priority actions (operations strip) still derive from the same
    // buckets. One opinion, two renderings, no duplication.
    const estateBuckets = useMemo(() => {
        if (!estateOverview) return null;
        try {
            return deriveBuckets(estateOverview as OverviewQueryResult, estateToday, null);
        } catch {
            // A malformed overview must never take the dashboard down.
            return null;
        }
    }, [estateOverview, estateToday]);

    const estateActions = useMemo(() => {
        if (!estateBuckets) return [];
        try {
            return derivePriorityActions(estateBuckets as any);
        } catch {
            return [];
        }
    }, [estateBuckets]);

    const attentionFollowUps = useQuery(
        api.invoiceFollowUps.listFollowUps,
        canViewBilling && coreState?.firmDetails?.id && bearerToken && !isDemoSession
            ? {
                firmId: coreState.firmDetails.id,
                sessionToken: bearerToken,
                userEmail: currentUser?.email ?? undefined,
            }
            : 'skip',
    ) as any[] | undefined;

    // ATRIUM §1.1 — pending financial approvals (maker-checker queue: credit
    // notes, waivers, period reopens). They are MONEY gates, so they are
    // billing-scoped exactly like the invoice lane.
    const pendingApprovals = useQuery(
        api.financialApprovals.listApprovals,
        canViewBilling && coreState?.firmDetails?.id && !isDemoSession
            ? {
                firmId: coreState.firmDetails.id,
                status: 'pending',
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email ?? undefined,
            }
            : 'skip',
    ) as any[] | undefined;

    const attentionFeed: AttentionFeed | null = useMemo(() => {
        if (isLoading) return null;
        try {
            return buildAttentionFeed({
                userId: currentUser?.id,
                isFirmWide: firmWide,
                canViewBilling,
                hasPropertyFeatures,
                tasks: safeTasks as any,
                matters: safeMatters as any,
                events: events as any,
                invoices: safeInvoices as any,
                serviceCharges: (coreState.serviceCharges || []) as any,
                insights: showAiSuggestions ? (proactiveInsights as any[]) : [],
                estateActions: estateActions as any,
                // ATRIUM §1.2: bucket bands carry the operational state
                // (needs attention / in progress / upcoming / completed).
                estateBuckets: (estateBuckets as any) || null,
                // ATRIUM §1.1: lease-expiry lane + the approval queue.
                tenancies: (hasPropertyFeatures ? (coreState.tenancies || []) : []) as any,
                pendingApprovals: (pendingApprovals || []) as any,
                // ATRIUM FINANCIALS: promise-to-pay / snoozed / disputed states
                // control feed visibility + resurfacing (never the accounting).
                followUps: (attentionFollowUps || []) as any,
            });
        } catch {
            return null;
        }
    }, [
        isLoading, currentUser?.id, firmWide, canViewBilling, hasPropertyFeatures,
        safeTasks, safeMatters, events, safeInvoices, coreState.serviceCharges,
        coreState.tenancies, showAiSuggestions, proactiveInsights, estateActions,
        estateBuckets, pendingApprovals, attentionFollowUps,
    ]);

    const openAttentionItem = (item: AttentionItem) => {
        const record = item.record;
        if (!record) return;
        if (record.view === 'tasks' && record.context?.openTask) {
            openModal('viewTask', record.context.openTask, { openedFrom: 'dashboard' });
            return;
        }
        if (record.view === 'operations' && record.context?.target) {
            navigateTo('operations', null, { target: record.context.target });
            return;
        }
        // ATRIUM FINANCIALS deep link (master spec §10.1): an overdue invoice
        // opens Financials on the Invoices tab, waits for the row, scrolls it
        // into view and pulses (useHighlight — respects reduced motion via
        // the app's animation classes). The existing billingTab URL contract
        // is preserved; the highlight rides the history-entry context.
        if (record.view === 'invoiceDetail' && record.id) {
            setHighlightTarget({ view: 'billing', filter: { id: record.id }, color: 'orange' });
            navigateTo('billing', null, { billingTab: 'invoices', highlightInvoiceId: record.id, openedFrom: 'attentionCentre' });
            return;
        }
        // ATRIUM §1.1 — a pending approval opens the Financials reports tab
        // where the approvals queue lives (AccountingReports approvals panel).
        if (record.view === 'billing' && record.context?.approvalsPanel) {
            navigateTo('billing', null, {
                billingTab: 'reports',
                approvalsPanel: true,
                openedFrom: 'attentionCentre',
            });
            return;
        }
        navigateTo(record.view, record.id ?? null, record.context);
    };

    // Wave 4 (2026-12-26) — the truncated group's "See the related work area
    // below" navigation contract: the phrase is the ONLY clickable part of
    // the sentence, and it lands on the EXACT work area the group's records
    // belong to (never a generic Financials page without its tab context):
    //   invoices → Financials → Invoices & Demands; service-charge arrears →
    //   Financials overview (the demands/assessments work area for property
    //   scope); tasks → Tasks; hearings → Calendar; tenancies → Properties;
    //   maintenance/estate → Operations command centre; approvals → the
    //   approvals panel on the Financials reports tab.
    const handleOpenWorkArea = (group: AttentionGroup) => {
        switch (group.key) {
            case 'invoice_overdue':
                navigateTo('billing', null, { billingTab: 'invoices', openedFrom: 'attentionCentre' });
                return;
            case 'service_charge_overdue':
                navigateTo('billing', null, { openedFrom: 'attentionCentre' });
                return;
            case 'pending_approval':
                navigateTo('billing', null, {
                    billingTab: 'reports',
                    approvalsPanel: true,
                    openedFrom: 'attentionCentre',
                });
                return;
            case 'task_overdue':
            case 'task_due':
                navigateTo('tasks', null, { openedFrom: 'attentionCentre' });
                return;
            case 'hearing_due':
                navigateTo('calendar', null, { openedFrom: 'attentionCentre' });
                return;
            case 'tenancy_expiry':
                navigateTo('properties', null, { openedFrom: 'attentionCentre' });
                return;
            case 'maintenance_issue':
            case 'estate_operations':
                navigateTo('operations', null, { openedFrom: 'attentionCentre' });
                return;
            case 'review_due':
                navigateTo('matters', null, { openedFrom: 'attentionCentre' });
                return;
            default:
                // 'insight' has no workspace — the component renders the
                // phrase as plain text for that group.
                return;
        }
    };

    // ATRIUM §4 — open the invoice RESOLUTION workflow (payments, credit
    // notes, waivers, disputes, promises, snooze) for a money row. This is
    // the ONLY way a money row is "handled" from the feed — there is no
    // visual-only dismiss on an unpaid obligation.
    const resolveInvoiceFromFeed = (item: AttentionItem) => {
        const id = item.record?.id || (item.key.startsWith('invoice:') ? item.key.slice('invoice:'.length) : null);
        if (!id) return;
        setHighlightTarget({ view: 'billing', filter: { id }, color: 'orange' });
        navigateTo('billing', null, {
            billingTab: 'invoices',
            highlightInvoiceId: id,
            openResolution: id,
            openedFrom: 'attentionCentre',
        });
    };

    // ATRIUM §1.3 — complete a task FROM the feed. Writes the SOURCE task
    // record (who via userEmail, when via completedAt, the status transition
    // open→done) through the same dedicated mutation the Kanban uses — a
    // visual-only toggle would drift the feed from the truth.
    const completeTaskMutation = useMutation(api.myFunctions.updateTaskStatus);
    // OFFLINE (Stage 3, 2027-01-02): completing a task from the feed is a
    // common field action; queued through the SAME registered mutation the
    // Kanban/useTasks path uses, so the intent survives and syncs on reconnect.
    const { queueMutation, isOnline: queueOnline } = useOfflineQueue();
    const [completingTaskKey, setCompletingTaskKey] = useState<string | null>(null);
    const handleCompleteTaskFromFeed = async (item: AttentionItem) => {
        const taskId = item.record?.id || item.key.replace(/^task:/, '');
        if (!taskId) return;
        setCompletingTaskKey(item.key);
        if (!queueOnline) {
            queueMutation({
                mutationName: 'updateTaskStatus',
                args: {
                    taskId,
                    status: 'done',
                    completionNote: 'Completed from the dashboard Attention Centre',
                    userEmail: currentUser?.email ?? undefined,
                },
                label: 'Task completed from the dashboard (offline)',
                // PART E2: the feed row's revision, so the server can refuse to clobber a newer edit
                baseUpdatedAt: toEpochMs((item.record as any)?.updatedAt ?? (item.record as any)?._updatedAt),
                localBefore: item.record ?? null,
            });
            addToast('Task completed — saved on this device; it will sync when you reconnect.', { type: 'info', duration: 5000 });
            setCompletingTaskKey(null);
            return;
        }
        try {
            await completeTaskMutation({
                taskId,
                status: 'done',
                completionNote: 'Completed from the dashboard Attention Centre',
                userEmail: currentUser?.email ?? undefined,
                sessionToken: bearerToken ?? undefined,
            } as any);
            addToast('Task completed — the task record has been updated.', { type: 'success' });
        } catch (e: any) {
            addToast(e?.message || 'Failed to complete the task.', { type: 'error' });
        } finally {
            setCompletingTaskKey(null);
        }
    };

    // ATRIUM §1.3 — WHO may complete: the assignee or a firm-wide role.
    const canCompleteTaskFromFeed = (item: AttentionItem) => {
        if (completingTaskKey === item.key) return false;
        const assignees = item.assigneeIds || [];
        return firmWide || (!!currentUser?.id && assignees.includes(String(currentUser.id)));
    };

    const dismissInsightFromDashboard = useMutation(api.proactive.dismissInsight);
    const handleDismissInsight = (insightId: string) => {
        try {
            void dismissInsightFromDashboard({
                insightId: insightId as any,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email ?? undefined,
            });
        } catch {
            // Dismissal is advisory; the feed re-reads on the next subscription tick.
        }
    };

    const handleUpgrade = () => {
        navigateTo('settings', null, { settingsTargetId: 'subscription-management' });
    };

    // CRO AUDIT Track C — C3: First-run detection + auto-open create modal.
    // If the user has zero matters AND zero properties, show the welcome banner
    // AND auto-open the appropriate "create" modal ONCE per session.
    // The flag is stored in sessionStorage so it doesn't re-fire on every dashboard
    // re-render within the same session.
    const hasAnyRecords = safeMatters.length > 0 || safeProperties.length > 0;
    const productNameStr = hasPropertyFeatures && !isLegal ? 'Atrium'
                         : isLegal && !hasPropertyFeatures ? 'Vega'
                         : isUnified ? 'Komplete'
                         : (firmDetails?.product === 'property' ? 'Atrium' : 'Vega');
    // FIX: dismissal was component state only — the banner re-appeared on
    // every dashboard remount (tab switches) for empty firms. Persisted per
    // firm for the session now.
    const [welcomeDismissed, setWelcomeDismissed] = useState(() => {
        try { return sessionStorage.getItem(`practicepro_welcome_dismissed_${coreState?.firmDetails?.id || 'x'}`) === '1'; } catch { return false; }
    });
    const dismissWelcome = () => {
        setWelcomeDismissed(true);
        try { sessionStorage.setItem(`practicepro_welcome_dismissed_${coreState?.firmDetails?.id || 'x'}`, '1'); } catch { /* noop */ }
    };
    // MEMBER WELCOME dismissal (owner brief 2026-12-10) — same per-firm
    // session persistence as FirstRunWelcome so tab switches don't nag.
    const [memberWelcomeDismissed, setMemberWelcomeDismissed] = useState(() => {
        try { return sessionStorage.getItem(`practicepro_member_welcome_dismissed_${coreState?.firmDetails?.id || 'x'}`) === '1'; } catch { return false; }
    });
    const dismissMemberWelcome = () => {
        setMemberWelcomeDismissed(true);
        try { sessionStorage.setItem(`practicepro_member_welcome_dismissed_${coreState?.firmDetails?.id || 'x'}`, '1'); } catch { /* noop */ }
    };

    // UX-56: ONE progress number shared with the sidebar checklist widget, so
    // the banner stack can deduplicate against it (checklist OR banner, never
    // both; welcome suppressed at >=50% completion).
    const checklistFirmId = (coreState?.firmDetails as any)?.id || (currentUser as any)?.firmId || '';
    const setupChecklist = useQuery(
        api.myFunctions.getGettingStartedChecklist,
        checklistFirmId ? { firmId: checklistFirmId, sessionToken: bearerToken ?? undefined } : 'skip'
    ) as any;
    const checklistProgress = checklistProgressPct(setupChecklist, isProperty, isUnified);
    const welcomeSuppressedByProgress = (checklistProgress ?? 0) >= 50;

    // GETTING-STARTED ROLE GATE (owner brief 2026-12-10: "what happens when a
    // firm is created and the admin has not done any of the things on the
    // getting started — should new users go through this process as well, or
    // should it be skipped for the new users?"). DECISION: the Getting
    // Started surfaces are FIRM-SETUP tools — bank account, billing rates,
    // portal invites, team management — which are admin-only actions anyway.
    // Invited members (Lawyer / Paralegal / External Counsel) skip them
    // entirely and get the MemberWelcome card + the app tour instead. Only
    // Admin/Founder see FirstRunWelcome, the auto-opened create modal, the
    // sidebar checklist and the CompleteSetupBanner.
    const isSetupOwner = currentUser?.role === UserRole.Admin || currentUser?.role === UserRole.Founder;
    const isStaffMember = !!currentUser && !isSetupOwner &&
        currentUser.role !== UserRole.Client && currentUser.role !== UserRole.Tenant &&
        currentUser.role !== UserRole.Pending;

    useEffect(() => {
        // Only auto-open the create modal if:
        //   1. Data is loaded (not still fetching)
        //   2. User has zero records (first run)
        //   3. We haven't already auto-opened in this session
        //   4. The user is a setup owner (Admin/Founder) — members are never
        //      ambushed with the owner's first-record modal (role gate above).
        if (isDataLoaded && isSetupOwner && !hasAnyRecords && !sessionStorage.getItem('practicepro_autoopen_create')) {
            sessionStorage.setItem('practicepro_autoopen_create', '1');
            // Small delay to let the dashboard settle
            const t = setTimeout(() => {
                if (hasPropertyFeatures && !isLegal) {
                    openModal('newProperty');
                } else {
                    openModal('newMatter');
                }
            }, 800);
            return () => clearTimeout(t);
        }
    }, [isDataLoaded, hasAnyRecords, hasPropertyFeatures, isLegal, openModal, isSetupOwner]);

    if (!currentUser) return null; // Avoid crash before auth is ready

    // 2026-11-25 audit response (banner fatigue): CompleteSetupBanner and
    // TrialNudgeBanner share ONE attention slot — setup wins (finishing
    // onboarding is the activation driver); the nudge returns on its next
    // milestone day once setup completes. TierAccessBanner (plan state) and
    // BroadcastBanner (founder comms) keep their own lanes on purpose.
    const attentionSlot = pickAttentionBanner({
        // ROLE GATE: the setup banner is admin-only (member role gate above) —
        // members go through banner coalescing with setup permanently off, so
        // the slot degrades to trial/informational nudges only.
        setup: isSetupOwner && hasAnyRecords && setupChecklist?.dismissed === true,
        trial: hasAnyRecords,
    });

    return (
        <div className="h-full overflow-y-auto custom-scrollbar scroll-smooth-ios bg-slate-50 dark:bg-zinc-900">
            <header className="sticky top-0 z-30 glass py-3 sm:py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 flex justify-between items-center mb-0">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight truncate">Overview</h2>
                    <p className="text-2xs sm:text-xs font-medium text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                        Good day, {currentUser.name?.split(' ')[0] || 'User'}.
                    </p>
                </div>
            </header>

            <div className="max-w-7xl mx-auto p-3 sm:p-6 lg:p-8 space-y-4 sm:space-y-6 animate-fade-in pb-24 md:pb-8">
                {/* Downgrade Banner */}
                {isDowngradedState && <TierAccessBanner plan={plan} onUpgrade={handleUpgrade} teamSize={internalUsers.length} />}

                {/* CRO AUDIT Track C — C3: First-run welcome banner
                    SIMPLIFY FIX: the welcome banner is KEPT for zero-record firms
                    (it teaches the 3-step quick start), but the two banners that
                    duplicated it — CompleteSetupBanner and TrialNudge Day-0 — are
                    suppressed while records are zero (see below). A new user now
                    sees: welcome banner + auto-opened create modal + the sidebar
                    Getting Started checklist, instead of 4 competing banners. */}
                {!welcomeDismissed && !welcomeSuppressedByProgress && isSetupOwner && (
                  <FirstRunWelcome
                    firstName={currentUser.name?.split(' ')[0] || 'User'}
                    productName={productNameStr}
                    hasRecords={hasAnyRecords}
                    onCreateFirst={() => {
                      if (hasPropertyFeatures && !isLegal) openModal('newProperty');
                      else openModal('newMatter');
                    }}
                    onDismiss={dismissWelcome}
                  />
                )}

                {/* MEMBER WELCOME (owner brief 2026-12-10): joined members
                    (non-admin staff) get THIS instead of the owner setup
                    surfaces — a Help Center nudge, permission-aware. See the
                    MemberWelcome component above for the rationale. */}
                {!memberWelcomeDismissed && isStaffMember && (
                  <MemberWelcome
                    firstName={currentUser.name?.split(' ')[0] || 'there'}
                    firmName={coreState?.firmDetails?.name || 'the workspace'}
                    productName={productNameStr}
                    onOpenHelp={() => navigateTo('help')}
                    onDismiss={dismissMemberWelcome}
                  />
                )}

                {/* Broadcast Banner — glassmorphic, in-content placement.
                    Sits below Overview header, above the operational grid.
                    Never overlaps the left sidebar or top navigation.
                    HOTFIX 2026-08-31: contained in a local ErrorBoundary with
                    fallback={null} — a failing broadcasts query (backend
                    error) must NEVER take down the whole Dashboard again. */}
                <ErrorBoundary fallback={null}>
                    <BroadcastBanner />
                </ErrorBoundary>

                {/* Complete Setup Banner — drives users to finish their onboarding
                    checklist. Renders only when checklist has incomplete items and
                    the user hasn't dismissed it. Higher-contrast than the sidebar
                    checklist widget so it catches attention on first dashboard load. */}
                {/* Same ErrorBoundary isolation as BroadcastBanner above —
                    a crash in either onboarding banner must not blank the
                    whole dashboard with a "View Error" wall. */}
                {/* SIMPLIFY FIX: CompleteSetupBanner suppressed while the firm
                    still has zero records — the sidebar Getting Started checklist
                    (persistent, auto-completing) already covers this exact state,
                    and the auto-opened create modal is the active call-to-action.
                    The banner returns once the user has records but hasn't
                    finished setup. */}
                {/* UX-56 dedup: the setup banner renders ONLY when the sidebar
                    checklist has been dismissed — checklist OR banner, never both.
                    While the checklist widget is live it is the single onboarding
                    surface; once the user dismisses it, the banner takes over the
                    remaining steps.
                    2026-11-25: the setup banner occupies the shared attention
                    slot — it suppresses the trial nudge for the day (banner
                    coalescing; see pickAttentionBanner). */}
                <ErrorBoundary fallback={null}>
                    {attentionSlot === 'setup' && <CompleteSetupBanner />}
                </ErrorBoundary>

                {/* CRO AUDIT Track B — B8: trial nudge engine (in-app milestone banners).
                    Shows contextual value-driven messages on Days 0, 1, 3, 5, 7, 10, 13.
                    Dismissible per-day via localStorage.
                    SIMPLIFY FIX: suppressed while the firm has zero records —
                    Day 0's message ("Add your first property or matter") duplicates
                    the auto-opened create modal and the welcome flow.
                    2026-11-25: the nudge defers to the setup banner through the
                    shared attention slot (banner coalescing). */}
                <ErrorBoundary fallback={null}>
                    {attentionSlot === 'trial' && <TrialNudgeBanner />}
                </ErrorBoundary>

                {/* ALOA VOX CARD RETIRED (2026-11-28 mobile audit): Home had
                    THREE duplicate voice entry points — the rectangular
                    "ALOA Vox — 1 tap to record" card, the top-bar mic and
                    the ALOA FAB. The card is GONE; the top-bar mic is
                    desktop-only now. ONE mobile door remains: the ALOA FAB —
                    tap it to open ALOA, press-and-hold it to jump straight
                    into ALOA Vox with recording already running (Help →
                    ALOA Vox & Voice Guide documents the shortcut). */}

                {/* ATTENTION CENTRE (2026-12-21) — the dashboard's answer to
                    "what needs my attention?". Replaces the old DailyFocus strip:
                    that strip was one item, gated behind an AI toggle although it
                    contained no AI, and it duplicated the task/hearing rows
                    below. One prioritised feed now sits above the statistics;
                    the widgets keep their depth. */}
                <ErrorBoundary fallback={null}>
                    <AttentionCentre
                        feed={attentionFeed}
                        isLoading={isLoading}
                        onOpen={openAttentionItem}
                        onDismissInsight={handleDismissInsight}
                        onCompleteTask={handleCompleteTaskFromFeed}
                        canCompleteTask={canCompleteTaskFromFeed}
                        onResolveInvoice={resolveInvoiceFromFeed}
                        onOpenWorkArea={handleOpenWorkArea}
                    />
                </ErrorBoundary>

                {/* Stats Row */}
                <div className="flex-shrink-0">
                    {/* APP-12 (2026-12-10 audit): the firm's own figures are never
                        zeroed in a downgrade — the banner above explains the
                        collaboration restriction, the data below stays honest. */}
                    <StatsWidget
                        activeMattersCount={activeMattersCount}
                        overdueTasksCount={overdueTasksCount}
                        outstandingRevenue={outstandingRevenue}
                        contactsCount={safeContacts.length}
                        propertyCount={propertyCount}
                        managedUnits={managedUnits}
                        propertyRevenue={outstandingRentLedger}
                        activeLeasesCount={activeLeasesCount}
                        occupancyRate={occupancyRate}
                        navigateTo={navigateTo}
                        isLoading={isLoading}
                        currentUser={currentUser}
                    />
                </div>

                {/* Main Content Grid — APP-12 (2026-12-10 audit): the widget
                    grid renders in EVERY plan state; a downgraded firm sees
                    its own data read-only (the banner above names the
                    restriction) instead of the old "Data Hidden" wall, which
                    read like data loss. */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 pb-20 md:pb-4">
                        {/* Column 1: Recent Matters / Properties */}
                        <div className="lg:col-span-1 h-auto min-h-[20rem] sm:min-h-[24rem] lg:h-[28rem] flex flex-col gap-2">
                            {isUnified && (
                                <div className="flex border border-slate-200/60 dark:border-zinc-700/60 bg-white dark:bg-zinc-800 rounded-lg p-1 shadow-sm flex-shrink-0">
                                    <button
                                        onClick={() => setActiveUnifiedTab('matters')}
                                        className={`active-press flex-1 text-center py-2 px-2 sm:px-4 rounded-lg text-2xs sm:text-xs font-bold transition-all ${
                                            activeUnifiedTab === 'matters'
                                                ? 'bg-slate-100 dark:bg-zinc-700 text-slate-800 dark:text-white shadow-inner'
                                                : 'text-slate-500 dark:text-zinc-400'
                                        }`}
                                    >
                                        Legal Matters
                                    </button>
                                    <button
                                        onClick={() => setActiveUnifiedTab('properties')}
                                        className={`active-press flex-1 text-center py-2 px-2 sm:px-4 rounded-lg text-2xs sm:text-xs font-bold transition-all ${
                                            activeUnifiedTab === 'properties'
                                                ? 'bg-slate-100 dark:bg-zinc-700 text-slate-800 dark:text-white shadow-inner'
                                                : 'text-slate-500 dark:text-zinc-400'
                                        }`}
                                    >
                                        Real Estate
                                    </button>
                                </div>
                            )}
                            <div className="flex-grow min-h-0">
                                {(!isUnified && isLegal) || (isUnified && activeUnifiedTab === 'matters') ? (
                                    <RecentMattersWidget
                                        matters={safeMatters}
                                        contacts={safeContacts}
                                        firmActivity={firmActivity}
                                        users={users}
                                        currentUser={currentUser}
                                        onNavigateToDetail={navigateTo}
                                        openModal={openModal}
                                        isLoading={isLoading}
                                    />
                                ) : (
                                    <RecentPropertiesWidget
                                        properties={safeProperties}
                                        firmActivity={firmActivity}
                                        users={users}
                                        currentUser={currentUser}
                                        onNavigateToDetail={navigateTo}
                                        openModal={openModal}
                                        isLoading={isLoading}
                                    />
                                )}
                            </div>
                        </div>

                        {/* Column 2: Tasks */}
                        <div className="lg:col-span-1 h-auto min-h-[20rem] sm:min-h-[24rem] lg:h-[28rem]">
                            <TasksWidget
                                tasks={safeTasks}
                                matters={safeMatters}
                                currentUser={currentUser}
                                onNavigateAndHighlight={onNavigateAndHighlight}
                                openModal={openModal}
                                isLoading={isLoading}
                            />
                        </div>

                        {/* Column 3: Calendar */}
                        <div className="lg:col-span-1 h-80 sm:h-96 lg:h-[28rem]">
                            <CalendarWidget
                                events={[...(events || []), ...(hasPropertyFeatures ? computeAtriumVirtualEvents(safeProperties) : [])]}
                                eventTypes={eventTypes || []}
                                onEventSelect={(eventId, date) => openModal('viewEvent', eventId, { openedFrom: 'dashboard', instanceDate: date })}
                                onViewFullCalendar={(date) => navigateTo('calendar', null, { date })}
                            />
                        </div>
                    </div>
            </div>
        </div>
    );
};

export default React.memo(Dashboard);
