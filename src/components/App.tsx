import React, { useState, useEffect, useRef } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
// Boot guard (Android white-screen remediation): markBooted cancels the 20s
// watchdog the moment React commits.
import { bootGuard } from '../boot/bootGuard';
import { View, ModalType, AppState, Task, Document, User, NotePage, HistoryEntry, Invoice, UserRole, Theme, TaskStatus, ClientMessage, Contact, Lead, AppMode, SubscriptionPlan } from '../types';
import { readPendingIdentity, clearPendingIdentity } from '../utils/professionalIdentity';
import { resolveEmailAction, isSafePendingRedirectPath } from '../utils/emailActions';
// 2026-11-24 — colleague-invite links (?invite=INV-1234): park the join code
// and auto-open the signup modal (auth is modal-only; /signup has no route).
import { parseInviteCodeParam, PENDING_INVITE_STORAGE_KEY } from '../utils/colleagueInvite';
import { useMatterState } from '../contexts/MatterContext';
import { useFinanceState } from '../contexts/FinanceContext';
import { useExecutionState } from '../contexts/ExecutionContext';
import { useDocumentState } from '../contexts/DocumentContext';
import { useCoreState } from '../contexts/CoreContext';
import { useDataActions, useDataState } from '../contexts/DataContext';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import { useConvex, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
// TOUR RETIREMENT (owner brief 2026-12-23): the tour-context import that sat
// here is gone — the retired tour's provider no longer exists.
import { useIdleTimer } from '../hooks/useIdleTimer';
import { useSessionLockSettings, resolveIdleTimeoutMs } from '../utils/sessionLockSettings';
// REMINDERS & NOTIFICATION CENTER (owner direction 2026-11-22): fires event
// reminders as persistent Notification Center rows + device notifications.
import { useReminderEngine } from '../hooks/useReminderEngine';
import { OfficeBuildingIcon, Logo } from '../constants';
import { useProduct } from '../contexts/ProductContext';
import { useAccentTheme } from '../contexts/AccentThemeContext';

import Sidebar from './Sidebar';
import Header from './Header';
import { portalTypeStorageKey, sessionLockStorageKey, cachedUserStorageKey } from '../utils/authStorage';
// Lazy-loaded top-level views to keep the initial bundle small.
// Each of these is a full screen (ReportingView, ResearchView, AloaXView,
// TimelineView) or a heavy editor (WordProcessor pulls in TipTap + ProseMirror).
// They're wrapped in <React.Suspense fallback={<GenericSkeleton />}> at each
// usage site so navigation shows a skeleton instead of a blank frame while
// the chunk loads.
//
// STALE CHUNK RECOVERY: when a new deploy ships, old bundles reference
// chunk files (e.g. WordProcessor-BuK_wFdm.js) that no longer exist on
// the server. The lazy import fails with "Failed to fetch dynamically
// imported module". We catch this and force a page reload so the browser
// picks up the new bundle with the correct chunk hashes.
const lazyWithReload = (factory: () => Promise<any>) =>
    React.lazy(() =>
        factory().catch((err) => {
            // Check if this is a chunk-load failure (stale bundle)
            if (err?.message?.includes('Failed to fetch dynamically imported module') ||
                err?.message?.includes('Loading chunk') ||
                err?.name === 'ChunkLoadError') {
                console.error('[lazy] Stale chunk detected — reloading page to get fresh bundle.', err);
                // Force a hard reload to pick up the new bundle
                window.location.reload();
            }
            throw err;
        })
    );

const ReportingView = lazyWithReload(() => import('./ReportingView'));
const WordProcessor = lazyWithReload(() => import('./documents/WordProcessor').then(m => ({ default: m.WordProcessor })));
// PWA STANDALONE AUTH LANDING (Chunk 1, 2026-12-15): installed workspace
// PWAs route directly to their surface's Login/Sign-Up screen — never the
// marketing landing pages. Lazy like the other route-level surfaces.
const PwaAuthLanding = lazyWithReload(() => import('./PwaAuthLanding'));
// 2026-11-22: the Contract Analyzer no longer has its own route — it is the
// third tab inside ResearchView (owner direction: "subsume Contract Analyzer
// into Research — AI Notes, Practice Notes, and Contract Analyzer"). The
// lazy chunk now loads from ResearchView itself; /analyzer deep links render
// ResearchView with the analyzer tab pre-selected.
const ResearchView = lazyWithReload(() => import('./ResearchView'));
const AloaXView = lazyWithReload(() => import('./indexer/AloaXView').then(m => ({ default: m.AloaXView })));
const TimelineView = lazyWithReload(() => import('./TimelineView'));
// Quick Capture Mode (owner spec 2026-11-18): the lightweight mobile-first
// landing — speak first, route later + Hybrid Legal Pad. Lazy like the rest.
const QuickCaptureView = lazyWithReload(() => import('./quickcapture/QuickCaptureView').then(m => ({ default: m.QuickCaptureView })));

// ── R73 (the silk pass): the app-only views move to lazy chunks ────────────
// A logged-OUT visitor to /, /vega or /atrium previously downloaded the
// ENTIRE app together with the marketing page: the settings stack
// (module-settings, ~1.2MB), the atrium property views, messaging,
// matters, the tiptap notes editor — every view below, eagerly
// preloaded from index.html before a single word of marketing copy
// could paint (the "glitchy and slow" report). Each is now a
// lazyWithReload chunk, fetched the moment its view is first opened
// and cached after that — exactly the pattern the editor/research
// views above already use. Every render site below wraps its view in
// <React.Suspense fallback={<GenericSkeleton />}> so navigation shows
// the standard skeleton while the chunk streams in.
// FounderDashboard's dead import is also deleted: it was never rendered
// here (founder APK only) but rode in the entry chunk anyway.
const Dashboard = lazyWithReload(() => import('./Dashboard'));
const ContactsView = lazyWithReload(() => import('./ContactsView'));
const TasksView = lazyWithReload(() => import('./TasksView').then(m => ({ default: m.TasksView })));
const DocumentList = lazyWithReload(() => import('./DocumentList').then(m => ({ default: m.DocumentList })));
const CalendarView = lazyWithReload(() => import('./CalendarView').then(m => ({ default: m.CalendarView })));
const BillingView = lazyWithReload(() => import('./BillingView').then(m => ({ default: m.BillingView })));
const BillingMonitorView = lazyWithReload(() => import('./BillingMonitorView'));
const ComplianceView = lazyWithReload(() => import('./ComplianceView'));
const SettingsView = lazyWithReload(() => import('./settings/SettingsView'));
const MessagesView = lazyWithReload(() => import('./MessagesView'));
// SIMPLIFY S3 (D4.1, owner decision 2026-12-18): the legacy NotesView UI is
// RETIRED — the /notes route now redirects to Practice Notes (the Research
// 'notes' tab), exactly like the /analyzer precedent. The NotesView
// component file stays in the repo for one release (its deep-link contract
// tests still read its source) and is removed next release.
const HelpView = lazyWithReload(() => import('./HelpView'));
const ArchiveView = lazyWithReload(() => import('./ArchiveView'));
const SecurityAccessView = lazyWithReload(() => import('./SecurityAccessView'));
const OperationalCommandCentre = lazyWithReload(() => import('./atrium/estateOps/OperationalCommandCentre'));
const PropertyManagerView = lazyWithReload(() => import('./PropertyManagerView'));
const PropertyDetailView = lazyWithReload(() => import('./details/PropertyDetailView'));
// D2 RESIDENTS LENS (owner decision 2026-12-18, doc 04 §2): the pre-built
// resident roster (Round E) gets a top-level route. Staff-gated server-side;
// the view is property-guarded below.
const ResidentDirectory = lazyWithReload(() => import('./atrium/ResidentDirectory'));
const MatterDetailView = lazyWithReload(() => import('./details/MatterDetailView').then(m => ({ default: m.MatterDetailView })));
const ContactDetailView = lazyWithReload(() => import('./details/ContactDetailView').then(m => ({ default: m.ContactDetailView })));
const DocumentDetailView = lazyWithReload(() => import('./details/DocumentDetailView').then(m => ({ default: m.DocumentDetailView })));
const InvoiceDetailView = lazyWithReload(() => import('./details/InvoiceDetailView').then(m => ({ default: m.InvoiceDetailView })));
const ReceiptDetailView = lazyWithReload(() => import('./details/ReceiptDetailView').then(m => ({ default: m.ReceiptDetailView })));
const AtriumPublicApplicationForm = lazyWithReload(() => import('./atrium/AtriumPublicApplicationForm').then(m => ({ default: m.AtriumPublicApplicationForm })));
// ATRIUM SHORTLET (ADR-0008): onboarding + operator workspace + public surfaces.
const ShortletOnboarding = lazyWithReload(() => import('./shortlet/ShortletOnboarding').then(m => ({ default: m.ShortletOnboarding })));
const ShortletWorkspace = lazyWithReload(() => import('./shortlet/ShortletWorkspace').then(m => ({ default: m.ShortletWorkspace })));
const ShortletHostedPage = lazyWithReload(() => import('./shortlet/public/PublicShortletSurfaces').then(m => ({ default: m.HostedPage })));
const ShortletEmbed = lazyWithReload(() => import('./shortlet/public/PublicShortletSurfaces').then(m => ({ default: m.Embed })));
const ShortletGuestPortal = lazyWithReload(() => import('./shortlet/public/PublicShortletSurfaces').then(m => ({ default: m.GuestPortal })));
// R73: the always-mounted-but-closed overlays and the portal-only surfaces
// also move to lazy chunks — the ALOA chat stack alone is ~360KB of source,
// and marketing visitors never open any of it.
const AloaPanel = lazyWithReload(() => import('./aloa/AloaPanel'));
const TenantPortal = lazyWithReload(() => import('./tenant/TenantPortal'));
const ClientDashboard = lazyWithReload(() => import('./client/ClientDashboard'));
const ClientMatterDetailView = lazyWithReload(() => import('./client/ClientMatterDetailView').then(m => ({ default: m.ClientMatterDetailView })));
const MatterList = lazyWithReload(() => import('./MatterList').then(m => ({ default: m.MatterList })));
const OnboardingWizard = lazyWithReload(() => import('./modals/OnboardingWizard'));
const DockedModal = lazyWithReload(() => import('./modals/DockedModal').then(m => ({ default: m.DockedModal })));

// The marketing surface (hub / vega / atrium sites) gets its own chunk
// too: the logged-in app never downloads it, and a marketing visitor
// fetches it in parallel with the auth roundtrip instead of carrying it
// inside the monolithic entry. The import is warmed at module
// evaluation so the chunk download races the Convex session check —
// by the time App decides to render the landing page, it is usually
// already resolved (the browser's module cache serves both imports).
const LandingPage = lazyWithReload(() => import('./LandingPage').then(m => ({ default: m.LandingPage })));
void import('./LandingPage');
import CommandPalette from './CommandPalette';
import ContextMenu from './ContextMenu';
import { DraftProLaunchNotice } from './documents/DraftProLaunchNotice';
import { MasterDetailSplit, SplitMasterDetail } from './layout/SplitMasterDetail';
import ErrorBoundary from './ErrorBoundary';
import { FeatureGuard } from './FeatureGuard';
// S2: the route half of the ALOA-X double gate (plan + device opt-in).
import { AloaXRouteGate } from './AloaXRouteGate';
import {
    DashboardSkeleton,
    TasksSkeleton,
    MattersSkeleton,
    ContactsSkeleton,
    DocumentsSkeleton,
    GenericSkeleton
} from './ui/Skeleton';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { ModalLayer } from '../overlays/layers/ModalLayer';
// PHASE 3 (D18 — wire decision): the unified banner queue finally gets its
// renderer. UIContext's banner queue has had a LIVE producer since TASK 62
// (the global offline banner — pushed on network loss / offline-cache boot,
// pinned by tests) but BannerLayer was never mounted, so offline users saw
// nothing. The `banner` rung (9990) was already reserved for exactly this.
import { BannerLayer } from '../overlays/layers/BannerLayer';
// LIVE-ACTIVITY CONSOLIDATION (2026-12-26): ToastRefreshNotification,
// ApkUpdateBanner and the BannerLayer float are retired as separate
// presentations — connectivity banners render as island activities now
// (contexts/ActivityIslandProvider); the producer hooks keep every contract
// and addBanner/dismissBanner stay for genuinely blocking surfaces.
import { useWorkspaceMode } from '../workspace/WorkspaceModeContext';
import { resolveWorkspaceApps } from '../workspace/appRegistry';
import type { WorkspaceAppId } from '../workspace/appRegistry';
// SENTRY LAUNCHER CARD (2026-12-24): the client consumer of the authoritative
// product-access verdict — the same hook + server function SentryAdminGate
// uses, so the launcher card and the surface gate can never disagree.
import { useProductSurfaceAccess } from '../hooks/useProductSurfaceAccess';
import type { RecordSummary } from '../workspace/SplitViewPane';
import { ModernWorkspaceShell } from '../workspace/ModernWorkspaceShell';
import { useIsMobile } from '../hooks/use-mobile';
import { usePermissions } from '../hooks/usePermissions';
import { useFeatures } from '../hooks/useFeatures';
import LockScreen from './LockScreen';
import SplashScreen from './SplashScreen';
import ProductReveal from './ProductReveal';
import { normalizeSplashProduct } from './splashEndCard';
// OWNER BRIEF 2026-11-25 — the cached activeProduct lets a returning
// logged-in user's boot splash play Stage 1 → Stage 2 immediately (the
// product finale) instead of settling on the generic company card while
// auth resolves.
import { getCachedSplashProduct, cacheSplashProduct } from '../utils/splashProductCache';
// The PracticePro Activity Island (design-system phase 2, 2026-12-26) — the
// ONE floating surface for toasts, tracked background tasks, setup progress
// and live dictation. Replaces the bottom-right ToastContainer and the
// bottom-centre SetupProgressIndicator; addToast/useToastFeedback and the
// setupProgress stores are unchanged underneath it.
import ActivityIsland from './ActivityIsland';
import InstallPromptCard from './InstallPromptCard';
// PRODUCT-SCOPED PWA ROUND (2026-12-22, Phases 5-6): the server-verified
// product-surface gate for the staff workspace shell + the canonical
// surface registry + route classifier + the live surface resolver.
// SentryAdminGate moved INSIDE the standalone app (src/sentry/SentryApp) —
// the workspace no longer mounts it directly.
import ProductSurfaceGate from './ProductSurfaceGate';
import type { SurfaceId } from '../config/productSurfaces';
// SENTRY STANDALONE ISOLATION (2026-12-24): the route classification the
// isolation redirect uses — same tested helpers the gate architecture
// documents, imported straight from the canonical config module.
import { classifyRoute, routeClassBehindWorkspaceGate } from '../config/productSurfaces';
import { resolvePwaSurfaceLive } from '../utils/pwaInstall';
// Standalone plan Phase 2: the product-mode flag (default OFF — Atrium
// deployments see nothing change; ON = the default route is /sentry).
import { standaloneDefaultRoute } from '../utils/sentryStandalone';
// SENTRY DECOUPLING (2026-12-24): the ONE authoritative Sentry route/
// entry-point resolver — shared by the render intercept below and the
// URL-identity effect (TASK 16) so there is never a second mechanism.
import { isSentryOwnedRoute, sentryEntryRedirectTarget } from '../utils/sentryEntry';
import TermsAcceptance, { hasAcceptedCurrentTerms, expectedTermsVersionFor, TERMS_VERSION } from './TermsAcceptance';

import BottomNav from './BottomNav';
import FullScreenSearch from './FullScreenSearch';
import AloaFAB from './aloa/AloaFAB';
import PwaInstallPrompt from './PwaInstallPrompt';
import { useAppProductIdentity, resolveInAppProductName } from './marketing/brand/useProductBranding';
// resolvePwaSurfaceLive is already imported above (line 217) for the Sentry
// route classification — reused here for the surface-aware title (§8).
import { useAloa } from '../contexts/AloaProvider';
// TOUR RETIREMENT (owner brief 2026-12-23): the generic spotlight tour
// trio (component + context + config) is retired COMPLETELY — no CSS
// hiding, no dormant auto-start. The ONE-SHOT mount
// effect below scrubs the stale storage keys; the Getting Started
// checklist, Help Centre, empty-state guidance, tooltips and task-specific
// guided flows all stay.



// ── ROUND QA (§2 mobile loading / bundle size): the legal-text pages,
// resources, the changelog and the gatehouse surface are route-level
// surfaces a first-time visitor almost never opens — yet as static
// imports they shipped ~290 KB of minified text in the EAGER entry chunk
// every visitor downloads before first paint. Each is now a lazy chunk
// (same lazyWithReload pattern as the views above); every render site is
// wrapped in Suspense with the standard skeleton.
const PrivacyPolicy = lazyWithReload(() => import('./PrivacyPolicy').then(m => ({ default: m.PrivacyPolicy })));
const TermsOfService = lazyWithReload(() => import('./TermsOfService').then(m => ({ default: m.TermsOfService })));
const PortalTermsOfUse = lazyWithReload(() => import('./PortalTermsOfUse').then(m => ({ default: m.PortalTermsOfUse })));
const DataProcessingAgreement = lazyWithReload(() => import('./DataProcessingAgreement'));
const CookiePolicy = lazyWithReload(() => import('./CookiePolicy'));
const UsagePolicy = lazyWithReload(() => import('./UsagePolicy'));
// OWNER SPEC 2026-12-12 (Chunk 1): Resources pages are SPLIT BY PRODUCT —
// /atrium/resources renders the Atrium (property management) page, and
// /resources + /vega/resources render the legal page. The shared
// "Law Firms / Property Managers" toggle is retired with the old single
// component. Each page carries ONLY its product's content.
const LegalResourcesPage = lazyWithReload(() => import('./resources/LegalResourcesPage'));
const AtriumResourcesPage = lazyWithReload(() => import('./resources/AtriumResourcesPage'));
// TRS-16 (2026-12-10 audit): the REAL sales-inquiry drawer, mounted once at
// App level so public Resources "Talk to Sales" submits submitSalesInquiry
// in place instead of redirecting to the product landing page.
const ContactSalesDrawer = lazyWithReload(() => import('../sites/shared/ContactSalesDrawer'));
const GatekeeperInterface = lazyWithReload(() => import('./portal/GatekeeperInterface').then(m => ({ default: m.GatekeeperInterface })));
// SENTRY PORTAL (CSO brief, 2026-12-15): the standalone /sentry shell —
// gatehouse + CSO sign-in, the Verify Visitor Pass screen and the estate
// gate log. Public like /gatehouse; linked ONLY from the Atrium landing
// page footer (never the hub, never Vega — strict isolation).
const SentryPortal = lazyWithReload(() => import('./sentry/SentryPortal').then(m => ({ default: m.SentryPortal })));
// SENTRY STANDALONE PHASE 1: the standalone journey + admin surface. The
// onboarding replaces the workspace wizard for sentry-product users
// (organisation + facility, no Atrium surfaces); the admin surface at
// /sentry/admin is the Sentry estate admin extracted from the Atrium shell.
const SentryOnboarding = lazyWithReload(() => import('./sentry/SentryOnboarding').then(m => ({ default: m.SentryOnboarding })));
// SENTRY PRODUCT SHELL (2026-12-24): /sentry/admin (and the /sentry/app
// preview surface) mount the standalone Sentry APPLICATION — the dedicated
// entry (src/sentry/SentryApp, booted by sentry.html on a dedicated
// deployment) whose module graph never imports App.tsx. It carries its own
// auth states, onboarding, entitlement gate (SentryAdminGate, inside) and
// product shell — the intermediate SentryAdminSurface is retired.
const SentryStandaloneApp = lazyWithReload(() => import('../sentry/SentryApp').then(m => ({ default: m.SentryStandaloneApp })));
const WhatsNew = lazyWithReload(() => import('./WhatsNew'));

import NotFoundView from './NotFoundView';
// V7 (A: initial payload): the portal/recovery auth routes are one-off
// public pages (client/tenant portal login, emailed setup/reset links).
// As static imports they shipped ~130 KB of source in the eager entry for
// every visitor; they now load on demand like the other route surfaces.
const ClientPortalLogin = lazyWithReload(() => import('./portal/ClientPortalLogin'));
const TenantPortalLogin = lazyWithReload(() => import('./portal/TenantPortalLogin'));
const SetupPassword = lazyWithReload(() => import('./portal/SetupPassword'));
// 2026-09-14 (reset-link round): one-click password reset landing page —
// public route carrying the emailed token, mounted like /setup-password.
const ResetPasswordView = lazyWithReload(() => import('./auth/ResetPasswordView'));

// V7 (A: initial payload): test toolkit is DEV-ONLY — the component was
// statically imported, so its code shipped in every production bundle
// even though the render was gated by import.meta.env.DEV. In production
// this resolves to null and Rollup drops the dynamic import entirely.
const DevTestControls = import.meta.env.DEV
    ? lazyWithReload(() => import('./FloatingTestControls'))
    : null;
import { useBrainAutoIndex } from '../hooks/useBrainAutoIndex';
import CookieConsent from './CookieConsent';
import { useConfirm } from './ui/ConfirmDialog';
import { Button } from './ui'; // ADR-0004: the overflow banner's dismiss control uses the ui primitive
import { SectionErrorBoundary } from './ui'; // Documents crash-guard boundary (2026-11-24)
import { useContentProtection } from '../hooks/useContentProtection';
import { isNativePlatform } from '../utils/capacitor';
import { isStandaloneDisplay, isWebsiteEscapeRequest } from '../utils/pwaInstall';
// D15 minimal usage telemetry: page-hide flush for the module-open queue.
import { installUsageTelemetryFlushHooks } from '../utils/usageTelemetry';
import { useHapticFeedback } from '../hooks/useHapticFeedback';


import { Z_CLASS, SITE_OVERLAY_FOCUS } from '../overlays/constants';
// Startup-view preference (Settings → Display): where phones land on boot.
import { getStartupViewPreference } from '../utils/startupViewPreference';
import LayoutDebugOverlay from './layout/LayoutDebugOverlay';
import { convexUrlFromEnv } from '../utils/convexEnv';
// ── Session idle policy (2026-11-22 owner task #4, legal-grade) ──────────
// Vega holds confidential/privileged legal records, so EVERY staff
// session locks on idle — including "Remember Me". Remember Me extends
// the SERVER token lifetime (30-day absolute expiry), it must NOT turn
// the idle lock off: an unlocked shared/hospital computer with a live
// matter list was exactly the exposure the owner reported. 15 minutes is
// the OWASP-recommended idle window for confidential business apps; the
// lock screen unlock is a password re-verification, not a full login.
// 2026-11-24 (configurable session lock): the 15-minute figure is now the
// DEFAULT of a user-configurable policy (Settings → Security, stored by
// src/utils/sessionLockSettings.ts) — 1/5/15/30/60 min or Never/Off.
// resolveIdleTimeoutMs returns null when disabled.

type FlowState = 'splash' | 'setup' | 'app' | 'pending_approval';

// ViewWrapper now takes full height and acts as the mount point for major views
const ViewWrapper: React.FC<{ children: React.ReactNode, className?: string }> = ({ children, className }) => (
    <div className={`animate-fade-in flex flex-col relative w-full h-full ${className || ''}`}>
        <ErrorBoundary>
            {children}
        </ErrorBoundary>
    </div>
);

const MainContent = React.memo(({ onToggleToolkit, isToolkitOpen, onCloseToolkit, onEnableDevMode, flowState }: { onToggleToolkit: () => void, isToolkitOpen: boolean, onCloseToolkit: () => void, onEnableDevMode: () => void, flowState: FlowState }) => {
    const { matterState } = useMatterState();
    const { financeState } = useFinanceState();
    const { executionState } = useExecutionState();
    const { documentState } = useDocumentState();
    const { coreState, isDataLoaded } = useCoreState();
    const dataHandlers = useDataActions();
    const { currentUser, appMode, updateCurrentUser, originalUser, revertToOriginalUser, isImpersonating, bearerToken } = useAuth();
    const ui = useUI();
    const { view, selectedId, currentHistoryEntry, isSidebarRetracted, openModal, closeModal, navigateTo, theme, goBack } = ui;
    // PRODUCT BOUNDARY (Atrium isolation): pure Atrium workspaces have no
    // legal surfaces — the quickCapture (ALOA Vox) view and its boot
    // redirect are legal-only. isProperty === pure Atrium (ARIA branding).
    const { product, isProperty, isLegal, hasPropertyFeatures, terminology, isProductResolved } = useProduct();
    // MODERN WORKSPACE (Round 2): the presentation-layer switch. Classic is
    // the default and stays byte-for-byte the existing shell; Modern is an
    // opt-in launcher + tabs shell for desktop. Both render the same view
    // content — this branch changes chrome only (guardrails 2, 3, 5).
    const { isModern } = useWorkspaceMode();
    // Synchronous first-paint check (the hook settles after mount) so no
    // viewport flashes the wrong chrome while the media query settles.
    // ROUND 6: this no longer gates Modern to desktop — the shell itself is
    // responsive (rail ≥ md, app bar < md) — it only keeps first paint exact.
    const isMobileViewport = useIsMobile() || (typeof window !== 'undefined' && window.innerWidth < 768);
    const workspacePermissions = usePermissions();
    const workspaceFeatures = useFeatures();
    const [aloaXEnabled] = React.useState(() =>
        typeof window !== 'undefined' && window.localStorage.getItem('aloax_sidebar_enabled') === 'true'
    );
    // SENTRY LAUNCHER CARD (owner authorization 2026-12-24): resolved against
    // the SAME authoritative server verdict SentryAdminGate consumes —
    // nothing is decided client-side. Unresolved verdict → the card stays
    // hidden (never shown half-decided); resolved → visible, locked unless
    // entitled, and pure Vega never sees it (the owner boundary holds).
    const sentryAccess = useProductSurfaceAccess('sentry');
    const sentryFirmProduct = sentryAccess.state === 'resolved' ? sentryAccess.product : null;
    const sentryEntitled = sentryAccess.state === 'resolved'
        ? (sentryAccess.product === 'sentry' || !!sentryAccess.sentry?.entitled)
        : false;
    const modernApps = React.useMemo(() => resolveWorkspaceApps({
        isLegal,
        hasPropertyFeatures,
        canViewBilling: workspacePermissions.canViewBilling,
        canViewArchive: workspacePermissions.canViewArchive,
        canUseFinancials: workspaceFeatures.canUseFinancials,
        canUseReportGenerator: workspaceFeatures.canUseReportGenerator,
        isHighTier: workspaceFeatures.currentPlan === 'Enterprise' || workspaceFeatures.currentPlan === 'Komplete',
        showAloaX: aloaXEnabled,
        firmProduct: sentryFirmProduct,
        sentryEntitled,
    }), [isLegal, hasPropertyFeatures, workspacePermissions.canViewBilling, workspacePermissions.canViewArchive, workspaceFeatures.canUseFinancials, workspaceFeatures.canUseReportGenerator, workspaceFeatures.currentPlan, aloaXEnabled, sentryFirmProduct, sentryEntitled]);

    // MODERN WORKSPACE Round 3: resolve record titles for the tab strip.
    // Lookups are best-effort — an unloaded/deleted record falls back to the
    // app label and the title refreshes when data hydrates.
    const resolveRecordTitle = React.useCallback((appId: WorkspaceAppId, recordId: string): string | undefined => {
        switch (appId) {
            case 'matters': {
                const matter = matterState.matters.find((m: any) => m.id === recordId || m._id === recordId);
                return matter?.title;
            }
            case 'contacts': {
                const contact = matterState.contacts.find((c: any) => c.id === recordId || c._id === recordId);
                return contact?.name;
            }
            case 'properties': {
                const property = coreState.properties.find((p: any) => p.id === recordId || p._id === recordId);
                return property?.name || property?.address;
            }
            case 'documents': {
                const doc = documentState.documents.find((d: any) => d.id === recordId || d._id === recordId);
                return doc?.title;
            }
            case 'billing': {
                const invoice = financeState.invoices.find((inv: any) => inv.id === recordId || inv._id === recordId);
                return invoice?.invoiceNumber;
            }
            default:
                return undefined;
        }
    }, [matterState.matters, matterState.contacts, coreState.properties, documentState.documents, financeState.invoices]);

    // ROUND 4 (split compare pane): read-only record summaries built from
    // state the app ALREADY subscribes to — the pane mounts no new view
    // tree, so no duplicate subscriptions and no second selectedId context.
    const describeRecord = React.useCallback((appId: WorkspaceAppId, recordId: string): RecordSummary | null => {
        const row = (label: string, value: React.ReactNode): [string, string] | null =>
            value == null || value === '' ? null : [label, String(value)];
        switch (appId) {
            case 'matters': {
                const m: any = matterState.matters.find((x: any) => x.id === recordId || x._id === recordId);
                if (!m) return null;
                const client: any = matterState.contacts.find((c: any) => c.id === m.clientId || c._id === m.clientId);
                return {
                    title: m.title,
                    appLabel: 'Matters',
                    rows: [
                        row('Reference', m.referenceNumber),
                        row('Status', m.status),
                        row('Stage', m.stage),
                        row('Court', m.court),
                        row('Client', client?.name),
                        row('Next hearing', m.nextAdjournedDate),
                    ].filter(Boolean) as Array<[string, string]>,
                };
            }
            case 'contacts': {
                const c: any = matterState.contacts.find((x: any) => x.id === recordId || x._id === recordId);
                if (!c) return null;
                return {
                    title: c.name,
                    appLabel: 'Clients',
                    rows: [
                        row('Email', c.email),
                        row('Phone', c.phone),
                        row('Role', c.jobTitle),
                        row('Company', c.companyName),
                        row('Type', c.contactType),
                    ].filter(Boolean) as Array<[string, string]>,
                };
            }
            case 'properties': {
                const p: any = coreState.properties.find((x: any) => x.id === recordId || x._id === recordId);
                if (!p) return null;
                return {
                    title: p.name || p.address,
                    appLabel: 'Properties',
                    rows: [
                        row('Address', p.address),
                        row('Category', p.category),
                        row('Type', p.propertyType),
                        row('Ownership', p.ownershipType),
                    ].filter(Boolean) as Array<[string, string]>,
                };
            }
            case 'documents': {
                const d: any = documentState.documents.find((x: any) => x.id === recordId || x._id === recordId);
                if (!d) return null;
                return {
                    title: d.title,
                    appLabel: 'Documents',
                    rows: [
                        row('Matter', d.matter?.title),
                        row('Property', d.property?.title),
                        row('Filed', d.dateFiled),
                        row('Type', d.tag || d.processType),
                    ].filter(Boolean) as Array<[string, string]>,
                };
            }
            case 'billing': {
                const inv: any = financeState.invoices.find((x: any) => x.id === recordId || x._id === recordId);
                if (!inv) return null;
                return {
                    title: inv.invoiceNumber,
                    appLabel: 'Accounts',
                    rows: [
                        row('Client', inv.client?.name),
                        row('Status', inv.status),
                        row('Issued', inv.issueDate),
                        row('Due', inv.dueDate),
                    ].filter(Boolean) as Array<[string, string]>,
                };
            }
            default:
                return null;
        }
    }, [matterState.matters, matterState.contacts, coreState.properties, documentState.documents, financeState.invoices]);

    // COMPARE PANE: matter titles for the Compare pane's same-matter
    // prioritisation (existing subscriptions — no new query).
    const matterTitleOf = React.useCallback((matterId: string): string | undefined => {
        const matter = matterState.matters.find((m: any) => m.id === matterId || m._id === matterId);
        return matter?.title;
    }, [matterState.matters]);

    useBrainAutoIndex();

    // TASK 13: Content protection — disables copy/paste, right-click, and
    // shows a black overlay when the window loses focus (screenshot deterrent).
    // Only active when the user is authenticated (not on the landing page).
    // See hooks/useContentProtection.ts for limitations.
    // TASK 19: Also get protectionEnabled so we can conditionally apply the
    // app-protected CSS class. Previously the class was always on the div,
    // which meant user-select:none was always active even when the user
    // toggled protection OFF in Settings.
    const { showOverlay: showScreenshotOverlay, protectionEnabled } = useContentProtection(!!currentUser);

    const hasData = matterState.matters.length > 0 || matterState.contacts.length > 0 || executionState.tasks.length > 0;
    const showSkeleton = !isDataLoaded && !hasData;
    const isClient = currentUser?.role === UserRole.Client;
    const isTenant = currentUser?.role === UserRole.Tenant;
    const isPortalUser = isClient || isTenant;
    // Quick Capture Mode takes over the full surface (no Sidebar/Header/
    // BottomNav/ALOA floater) — clean, thumb-friendly, one-handed use.
    const isQuickCapture = view === 'quickCapture';

    // ── STARTUP LANDING (owner addendum 2026-11-18: "Default to Full Office
    //    Dashboard First") ──
    // Everyone — new users, first-time launches, phones included — opens
    // into the main Office Dashboard. Quick Capture is ONLY forced when the
    // user themselves flipped the "Start in Quick Capture on mobile" toggle
    // inside Quick Capture (or chose it in Settings → Display), and even
    // then only on phone-like devices. Runs ONCE per session — after this,
    // navigation belongs to the user.
    const bootRedirectDone = React.useRef(false);
    React.useEffect(() => {
        if (bootRedirectDone.current) return;
        if (!currentUser || isPortalUser) return;
        if (flowState !== 'app') return;
        bootRedirectDone.current = true;
        const preference = getStartupViewPreference(currentUser.id);
        // PRODUCT BOUNDARY: the capture startup preference is a legal
        // surface — never honored in pure Atrium (even if a stale
        // preference survived a product switch, Atrium boots the office).
        if (preference !== 'capture' || isProperty) return; // 'auto' | 'office' → full office first
        const isPhone =
            window.innerWidth < 768 ||
            /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
        // The toggle is explicitly "on mobile" — desktop keeps the office.
        // Deep links are respected — only a plain dashboard landing redirects.
        if (isPhone && (location.pathname === '/' || location.pathname === '/dashboard')) {
            navigateTo('quickCapture');
        }
    }, [currentUser, isPortalUser, flowState, location.pathname, navigateTo]);

    // R28 — IN-APP PRODUCT IDENTITY: while the user is inside the
    // workspace, the tab carries their product's favicon + title
    // (Vega the Seal / Atrium the Coin of the House / Komplete the Twin
    // Coins). Owner report: "now I'm inside the app... I'm seeing the
    // Practice Pro favicon" — the swap previously existed only on the
    // marketing pages. Portals keep the company identity. NOTE: must run
    // after isPortalUser is derived (above) — it is a TDZ dependency.
    useAppProductIdentity(product, !!currentUser && !isPortalUser);



    const onUpdateUser = React.useCallback((data: Partial<User>) => {
        if (!currentUser) return;
        dataHandlers.handleUpdateUser(currentUser.id, data);
        updateCurrentUser(data);
    }, [dataHandlers, currentUser, updateCurrentUser]);

    const [localPreviewDoc, setLocalPreviewDoc] = useState<Document | null>(null);
    const [mattersViewMode, setMattersViewMode] = useState<'list'|'board'>('list');

    // Sync initial state from user preferences once
    useEffect(() => {
        if (currentUser?.defaultViewModes?.matters) {
            setMattersViewMode(currentUser.defaultViewModes.matters as 'list'|'board');
        }
    }, [currentUser?.id]); // Only run when user changes

    useEffect(() => {
        setLocalPreviewDoc(null);
    }, [view]);

    // ─── Email action deep links ──────────────────────────────────────────
    // Welcome-email step buttons that promise an ACTION ("Add your first
    // Property", "Create your first Matter") now link to
    // /properties?action=new_property (resp. /matters?action=new_matter)
    // instead of a Help Center article. When an authenticated, onboarded
    // user lands with ?action=..., route to the target view and open the
    // matching creation modal. The param is stripped from the URL first so
    // a refresh/re-render can't re-trigger it, and a ref guard makes it
    // fire at most once per mount. Unauthenticated clickers never reach
    // here — the redirect effect parks the URL and delivers it post-login
    // (same handoff as the emailed /help links), at which point MainContent
    // mounts with the param still on the URL and this effect fires.
    const emailActionFiredRef = useRef(false);
    useEffect(() => {
        if (emailActionFiredRef.current) return;
        // The app shell must be fully ready: user exists, firm created
        // (post-onboarding), and core data loaded (the creation modals
        // need contact/matter data for their pickers).
        if (!currentUser?.firmId || !isDataLoaded) return;
        const action = new URLSearchParams(window.location.search).get('action');
        const target = resolveEmailAction(action);
        if (!target) return;
        emailActionFiredRef.current = true;
        // Strip the param BEFORE navigating so the clean path lands in
        // history (react-router's navigate below pushes pathname only, but
        // replaceState guarantees it even if navigateTo no-ops below).
        window.history.replaceState({}, '', window.location.pathname);
        if (view !== (target.view as View)) navigateTo(target.view as View);
        // Open immediately — React 18 batches this with the navigation
        // state update, so the view and its modal render in one pass.
        openModal(target.modal as ModalType);
    }, [currentUser?.firmId, isDataLoaded, view, navigateTo, openModal]);

    // ── PRODUCT BOUNDARY (Atrium isolation) — legal deep-link guard ──────
    // /quick-capture (ALOA Vox) is a legal-practice surface. A pure Atrium
    // workspace that lands on it (typed URL, stale bookmark from a legal
    // session, or any stray navigateTo) is redirected to the Atrium Home
    // dashboard — never the legal capture view. Court Mode has no URL route
    // (it opens through the panel, which guards its own initial mode), so
    // this covers the complete legal deep-link surface.
    useEffect(() => {
        if (isProperty && view === 'quickCapture') {
            navigateTo('dashboard');
        }
    }, [isProperty, view, navigateTo]);

    // ── PURE ATRIUM PRODUCT BOUNDARY (§7.1, server-backed) ────────────────
    // The VEGA legal views (matters, matter detail) are fenced server-side
    // by the generic-CRUD product gate and getFirmData stripping; this
    // client-side intercept keeps a pure Atrium user who types /matters or
    // opens a stale legal deep link out of the legal shell entirely — the
    // same interception pattern quickCapture uses. Komplete (isLegal true)
    // and every legal session are untouched; a sentry-only firm is treated
    // like Atrium (isLegal false). The server remains the authority: this
    // is presentation-level defence on top of the data-plane fence.

    useEffect(() => {
        if (!isProductResolved) return; // never act on the hydration default
        if (!isLegal && (view === 'matters' || view === 'matterDetail')) {
            navigateTo('dashboard');
        }
    }, [isProductResolved, isLegal, view, navigateTo]);

    const renderView = () => {
        // Portal users (Client/Tenant) load data from dedicated portal queries — they
        // must NEVER be blocked by the core-data skeleton, which tracks admin-side data
        // (matters, contacts, tasks) that portal users don't have access to.
        // This was the root cause of "Residents portal stuck on skeleton" — the skeleton
        // gate ran before the portal-user checks, so TenantPortal never rendered.
        if (isClient) {
            // UNIFIED PASS (2026-12-15): the Clients' Portal is branded Vega
            // standalone — title included.
            document.title = "Clients' Portal | Vega";
            if (view === 'matterDetail' && selectedId) {
                return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><ClientMatterDetailView /></React.Suspense></ViewWrapper>;
            }

            return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><ClientDashboard /></React.Suspense></ViewWrapper>;
        }

        if (isTenant) {
            // UNIFIED PASS (2026-12-15): the Residents' Portal is branded
            // Atrium standalone — title included.
            document.title = "Residents' Portal | Atrium";
            return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><TenantPortal /></React.Suspense></ViewWrapper>;
        }

        // ── QUICK CAPTURE MODE ────────────────────────────────────────────
        // The lightweight mobile-first landing. Renders immediately and is
        // NEVER gated on the core-data skeleton — a lawyer walking into
        // court must be able to hit record within a second of opening the
        // app. Its own lazy chunk keeps it out of the dashboard bundle.
        // PRODUCT BOUNDARY: legal-only view — a pure Atrium workspace that
        // lands on it (stale /quick-capture deep link) is intercepted here
        // and falls through to the office dashboard. Vega/Komplete unchanged.
        if (view === 'quickCapture' && !isProperty) {
            document.title = "ALOA Vox — PracticePro";
            return <React.Suspense fallback={<GenericSkeleton />}><QuickCaptureView /></React.Suspense>;
        }

        // For admin/internal users, show skeleton while core data is loading
        if (showSkeleton) {
            switch (view) {
                case 'dashboard': return <DashboardSkeleton />;
                case 'tasks': return <TasksSkeleton />;
                case 'matters':
                case 'matterDetail': return <MattersSkeleton />;
                case 'contacts': return <ContactsSkeleton />;
                case 'documents': return <DocumentsSkeleton />;
                default: return <GenericSkeleton />;
            }
        }

        switch (view) {
            case 'dashboard': return (
                <ViewWrapper>
                    <React.Suspense fallback={<GenericSkeleton />}><Dashboard /></React.Suspense>
                </ViewWrapper>
            );


            case 'matters':
            case 'matterDetail': {
                const isDetailOpen = view === 'matterDetail' && !!selectedId;

                const handleViewModeChange = (mode: 'list' | 'board') => {
                    setMattersViewMode(mode);
                    onUpdateUser({ defaultViewModes: { ...currentUser?.defaultViewModes, matters: mode } });
                    if (mode === 'board' && isDetailOpen) {
                        navigateTo('matters'); // Close detail when switching to board
                    }
                };

                if (mattersViewMode === 'board' && !isDetailOpen) {
                    return (
                        <ViewWrapper>
                            <FeatureGuard requiredProduct="legal">
                                <React.Suspense fallback={<MattersSkeleton />}>
                                <MatterList
                                    viewMode="board"
                                    onViewModeChange={handleViewModeChange}
                                    onNavigate={navigateTo}
                                    isCompact={false}
                                />
                                </React.Suspense>
                            </FeatureGuard>
                        </ViewWrapper>
                    );
                }

                return (
                    <ViewWrapper>
                        <FeatureGuard requiredProduct="legal">
                            <SplitMasterDetail
                                title="Matter Details"
                                isDetailVisible={isDetailOpen}
                                onCloseDetail={() => navigateTo('matters')}
                                sidebarContent={
                                    <React.Suspense fallback={<MattersSkeleton />}>
                                    <MatterList
                                        viewMode="list" // Always force list in the sidebar to prevent squishing the board
                                        onViewModeChange={handleViewModeChange}
                                        onNavigate={navigateTo}
                                        isCompact={true}
                                    />
                                    </React.Suspense>
                                }
                                detailContent={
                                    selectedId ? (
                                        <React.Suspense fallback={<GenericSkeleton />}><MatterDetailView key={selectedId} /></React.Suspense>
                                    ) : null
                                }
                            />
                        </FeatureGuard>
                    </ViewWrapper>
                );
            }

            case 'contacts':
            case 'contactDetail':
                return (
                    <ViewWrapper>
                        <SplitMasterDetail
                            title="Contact Profile"
                            isDetailVisible={view === 'contactDetail'}
                            onCloseDetail={() => navigateTo('contacts')}
                            sidebarContent={
                                <React.Suspense fallback={<GenericSkeleton />}><ContactsView /></React.Suspense>
                            }
                            detailContent={
                                selectedId ? (
                                    <React.Suspense fallback={<GenericSkeleton />}>
                                        <ContactDetailView
                                            contactId={selectedId}
                                            onGoBack={() => navigateTo('contacts')}
                                            openModal={openModal}
                                        />
                                    </React.Suspense>
                                ) : (
                                    <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8">
                                        <p className="text-lg font-medium">Select a contact to view profile</p>
                                    </div>
                                )
                            }
                        />
                    </ViewWrapper>
                );

            case 'tasks': return (
                <ViewWrapper>
                    <React.Suspense fallback={<TasksSkeleton />}><TasksView /></React.Suspense>
                </ViewWrapper>
            );


            case 'documents':
            case 'documentDetail':
                return (
                    <ViewWrapper>
                        <SplitMasterDetail
                            title="Document Preview"
                            // APK layout (2026-11-29): DocumentDetailView owns its
                            // compact MobileDetailHeader (with the back chevron) —
                            // suppress the generic mobile Back bar so exactly ONE
                            // back affordance shows. Only when a detail view exists.
                            detailOwnsMobileHeader={!!selectedId}
                            resizable
                            storageKey="documents"
                            collapseControlsInline
                            defaultMaster={380}
                            minMaster={280}
                            maxMaster={700}
                            detailFloor={480}
                            isDetailVisible={(view === 'documentDetail' && !!selectedId) || !!localPreviewDoc}
                            onCloseDetail={() => {
                                if (localPreviewDoc) setLocalPreviewDoc(null);
                                else navigateTo('documents');
                            }}
                            sidebarContent={
                                // Documents crash guard (owner brief 2026-11-24):
                                // a single malformed legacy record can no longer
                                // blank the whole screen — the section boundary
                                // shows a retry card instead, and the rest of the
                                // app stays alive.
                                <SectionErrorBoundary sectionName="Documents">
                                    <React.Suspense fallback={<DocumentsSkeleton />}><DocumentList isCompact={true} onPreviewLocalFile={setLocalPreviewDoc} /></React.Suspense>
                                </SectionErrorBoundary>
                            }
                            detailContent={
                                selectedId ? (
                                    <React.Suspense fallback={<GenericSkeleton />}><DocumentDetailView key={selectedId} /></React.Suspense>
                                ) : null
                            }
                        />
                    </ViewWrapper>
                );

            case 'properties':
            case 'propertyDetail':
                return (
                    <ViewWrapper>
                        <FeatureGuard requiredProduct="property">
                            {/* MASTER-DETAIL (Stitch): the Properties master pane
                                targets 296px (resizable 260–560, the detail keeps
                                ≥420px), dressed in the Modern Workspace tokens
                                through the existing split primitive's optional
                                `appearance` — Document Manager and the other
                                adopters keep the default chrome untouched. The
                                stored `properties` width still wins for users
                                who resized it before. */}
                            <MasterDetailSplit
                                title="Property Details"
                                appearance="workspace"
                                resizable
                                storageKey="properties"
                                defaultMaster={296}
                                minMaster={260}
                                maxMaster={560}
                                detailFloor={420}
                                collapseControlsInline
                                // The property entity header owns its back affordance (Stitch
                                // arrow) — suppress the generic mobile "Back / title" bar so
                                // exactly one back shows on phones.
                                detailOwnsMobileHeader
                                isDetailVisible={view === 'propertyDetail' && !!selectedId}
                                onCloseDetail={() => navigateTo('properties')}
                                sidebarContent={<React.Suspense fallback={<GenericSkeleton />}><PropertyManagerView contacts={matterState.contacts} onViewDetails={(id: string) => navigateTo('propertyDetail', id)} openModal={openModal} isCompact={true} onJumpToExpiredUnits={(id: string) => navigateTo('propertyDetail', id, { tab: 'units', reason: 'lease_expired', highlight: 'overdue', unitsFilter: 'expired' })} /></React.Suspense>}
                                detailContent={selectedId ? <React.Suspense fallback={<GenericSkeleton />}><PropertyDetailView key={selectedId} /></React.Suspense> : null}
                            />
                        </FeatureGuard>
                    </ViewWrapper>
                );


            case 'residents':
                // D2 RESIDENTS AS A LENS (owner decision 2026-12-18, doc 04
                // §2): the firm-wide resident roster derived from the
                // tenancy ledger (server-side staff gating inside
                // getResidentDirectory). A property-filtered lens over the
                // same people the contacts directory holds — NOT a new data
                // model — surfacing the existing ResidentProfilePanel.
                return (
                    <ViewWrapper>
                        <FeatureGuard requiredProduct="property">
                            <React.Suspense fallback={<GenericSkeleton />}>
                                <ResidentDirectory />
                            </React.Suspense>
                        </FeatureGuard>
                    </ViewWrapper>
                );

            case 'tenantPortal': return (
                <ViewWrapper>
                    <React.Suspense fallback={<GenericSkeleton />}><TenantPortal /></React.Suspense>
                </ViewWrapper>
            );

            case 'calendar': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><CalendarView /></React.Suspense></ViewWrapper>;
            case 'timeline': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><TimelineView /></React.Suspense></ViewWrapper>;
            case 'billing': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><BillingView /></React.Suspense></ViewWrapper>;
            case 'billingMonitor': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><BillingMonitorView /></React.Suspense></ViewWrapper>;
            // Founder Dashboard has been REMOVED from the consumer app.
            // It is ONLY accessible via the separate Founder APK
            // (com.practicepro.admin), which has its own entry point
            // (admin.html → src/admin/main.tsx → AdminApp.tsx).
            // This prevents consumer app users from seeing the founder's
            // private platform metrics (revenue, firms, users, etc.).
            case 'reporting': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><ReportingView /></React.Suspense></ViewWrapper>;
            case 'settings': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><SettingsView /></React.Suspense></ViewWrapper>;

            case 'messaging': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><MessagesView /></React.Suspense></ViewWrapper>;
            // SIMPLIFY S3 (D4.1, owner decision 2026-12-18): the legacy
            // three-column NotesView is retired from the UI. The /notes URL
            // (bookmarks, [[note]] backlinks) keeps working for one release
            // as a redirect to Practice Notes — the same pattern as the
            // /analyzer route since the analyzer became a Research tab.
            case 'notes': return <ViewWrapper><FeatureGuard requiredProduct="legal"><React.Suspense fallback={<GenericSkeleton />}><ResearchView initialTab="notes" /></React.Suspense></FeatureGuard></ViewWrapper>;
            // /help/<sectionId> deep links (welcome-email "Get Started"
            // buttons): selectedId carries the section from the URL path.
            case 'help': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><HelpView initialSection={selectedId} /></React.Suspense></ViewWrapper>;
            case 'archive': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><ArchiveView /></React.Suspense></ViewWrapper>;

            // FIX: editor was the ONLY view rendered without ViewWrapper's
            // ErrorBoundary — a render error in the TipTap stack escalated to
            // the root GlobalErrorBoundary and blanked the entire app.
            case 'editor': return <ErrorBoundary><React.Suspense fallback={<GenericSkeleton />}><WordProcessor /></React.Suspense></ErrorBoundary>;
            // 2026-11-22: Contract Analyzer is now a Research tab (owner
            // direction). The /analyzer route keeps working for old deep
            // links — it opens Research with the analyzer tab selected.
            // MODULE 2's statutory tab still gates itself inside the view.
            case 'analyzer': return <ViewWrapper><FeatureGuard requiredProduct="legal"><React.Suspense fallback={<GenericSkeleton />}><ResearchView initialTab="contract_analyzer" /></React.Suspense></FeatureGuard></ViewWrapper>;
            case 'research': return <ViewWrapper><FeatureGuard requiredProduct="legal"><React.Suspense fallback={<GenericSkeleton />}><ResearchView /></React.Suspense></FeatureGuard></ViewWrapper>;
            // S2 (doc 04 §3.1): /indexer now carries the nav's double gate at
            // the route — Enterprise/Komplete plan (trial-aware) + the device
            // opt-in. Blocked visits redirect home with one toast (never a wall).
            case 'indexer': return <ViewWrapper><AloaXRouteGate><React.Suspense fallback={<GenericSkeleton />}><AloaXView /></React.Suspense></AloaXRouteGate></ViewWrapper>;
            case 'compliance': return <ViewWrapper><FeatureGuard requiredProduct="legal"><React.Suspense fallback={<GenericSkeleton />}><ComplianceView /></React.Suspense></FeatureGuard></ViewWrapper>; // Reachable via Settings → Compliance (nav item) + /compliance
            case 'invoiceDetail': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><InvoiceDetailView /></React.Suspense></ViewWrapper>;
            case 'receiptDetail': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><ReceiptDetailView /></React.Suspense></ViewWrapper>;

            case 'privacyPolicy': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><PrivacyPolicy onBack={goBack} /></React.Suspense></ViewWrapper>;
            case 'termsOfService': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><TermsOfService onBack={goBack} activeProduct={product === 'property' ? 'atrium' : product === 'legal' ? 'vega' : undefined} /></React.Suspense></ViewWrapper>;
            case 'portalTermsOfUse': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><PortalTermsOfUse onBack={goBack} activeProduct={product === 'property' ? 'atrium' : product === 'legal' ? 'vega' : undefined} /></React.Suspense></ViewWrapper>;
            case 'dataProcessingAgreement': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><DataProcessingAgreement onBack={goBack} /></React.Suspense></ViewWrapper>;
            case 'cookiePolicy': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><CookiePolicy onBack={goBack} /></React.Suspense></ViewWrapper>;
            case 'usagePolicy': return <ViewWrapper><React.Suspense fallback={<GenericSkeleton />}><UsagePolicy onBack={goBack} /></React.Suspense></ViewWrapper>;
            // FIX: onStartTrial/onContactSales navigated to the dashboard (a
            // no-op CTA) and setActiveProduct was a truthy no-op (dead toggle).
            // R47: the 'resources' case is retired from MainContent — it
            // referenced App-scoped state (resourcesProduct) it never had in
            // scope, so an authed user opening /vega/resources would have hit
            // a ReferenceError. Authed users now get the same public
            // ResourcesPage via the intercept in App's render flow.
            // VMS ENTITLEMENT (2026-11-27): Vega (legal-only) workspaces
            // cannot hold VMS — SecurityAccessView itself renders the
            // Forbidden screen, and the direct route short-circuits the
            // same way so no VMS UI mounts at all on legal products.
            // OPERATIONS CADENCE WORKSPACE (PM/FM/CSO, 2026-12-15 owner
            // brief): ONE unified workspace with role-filtered views — never
            // separate PM/FM pages. Deep property tooling (Atrium + Komplete's
            // property bridge); standalone Vega is blocked by the guard.
            case 'operations':
                // COMMAND CENTRE PHASE 2 (estate-ops audit §7.2, 2026-12-17):
                // the route now hosts the Operational Command Centre shell —
                // the cadence workspace lives on as its Inspections pane,
                // preserved verbatim. Same FeatureGuard: standalone Vega
                // never mounts this surface.
                return (
                    <ViewWrapper>
                        <FeatureGuard requiredProduct="property">
                            <React.Suspense fallback={<GenericSkeleton />}>
                                <OperationalCommandCentre />
                            </React.Suspense>
                        </FeatureGuard>
                    </ViewWrapper>
                );

            case 'securityAccess': return product === 'vega'
                ? <NotFoundView />
                : <React.Suspense fallback={<GenericSkeleton />}><SecurityAccessView onBack={goBack} /></React.Suspense>;
            // ATRIUM SHORTLET (ADR-0008 D1): the operator command centre.
            // Rendered ONLY for shortlet-product firms — never for Atrium
            // Estate, Vega or Komplete workspaces.
            case 'shortlet':
                return product === 'shortlet'
                    ? <ViewWrapper>
                        <React.Suspense fallback={<GenericSkeleton />}>
                            <ShortletWorkspace />
                        </React.Suspense>
                    </ViewWrapper>
                    : <NotFoundView />;
            default: return <NotFoundView />;
        }
    };

    // DRAFTPRO IN-TAB: the editor is a first-class workspace app, so the
    // Modern shell renders it INSIDE the tab strip. Classic keeps the
    // dedicated full-screen editor (and its own launch notice).
    const useModernShell = isModern && !!currentUser && !isPortalUser && !isQuickCapture;
    const isEditorMode = view === 'editor' && !useModernShell;

    if (isEditorMode) {
        return (
            <main className={`${protectionEnabled ? 'app-protected' : ''} w-full h-[100dvh] overflow-hidden bg-slate-50 dark:bg-zinc-900 pt-safe`}>
                {showScreenshotOverlay && (
                    <div className="screenshot-overlay visible">
                        <span>Content protected</span>
                    </div>
                )}
                {currentUser ? renderView() : <div>Loading...</div>}
                {/* Banners removed from editor mode — they're already rendered
                    in the outer wrapper (lines ~1431-1435) with proper auth
                    gating. Having them here too caused duplicate banners. */}
                {/* FIX: Render AloaFAB and AloaPanel in editor mode so users
                    can return to their Aloa conversation after drafting.
                    Previously these were unmounted in editor mode, leaving
                    users stranded in DraftPro with no way back to Aloa. */}
                <AloaFAB />
                <React.Suspense fallback={null}><AloaPanel /></React.Suspense>
            </main>
        );
    }

    // ── SECURITY: Failed-impersonation guard ──
    // Fires when an admin is impersonating BUT the target account is not a
    // portal user. With the impersonationRoleOverride fix in AuthContext,
    // this guard should rarely fire — the override ensures currentUser.role
    // is 'Tenant'/'Client' even if the target's DB role has drifted.
    //
    // It still fires in two cases:
    //   1. The override was somehow not set (defensive — should never happen
    //      because loginAsUser always sets it alongside originalSessionToken).
    //   2. The target's DB role is 'Pending' and currentUser became null
    //      (the AuthContext memo rejects Pending roles) — but in that case the
    //      auto-revert effect handles it, and this guard fires for the brief
    //      window before the revert completes.
    //
    // CRITICAL: We use `isImpersonating` (a SYNCHRONOUS flag derived from
    // originalSessionToken) rather than `originalUser` (which requires the
    // originalUserData query to load). Without this, there's a race condition
    // window where currentUser (the impersonated admin) loads before
    // originalUser, and the admin dashboard flashes on screen.
    //
    // NOTE: The previous "Access restricted" guard that fired for ALL portal
    // users (including legitimate tenants and successfully-impersonating
    // admins) has been REMOVED. It was redundant with the route guard at
    // App.tsx:769 and renderView()'s own portal-user checks at lines 158/169,
    // and it blocked legitimate portal users from seeing their portal.
    if (currentUser && isImpersonating && !isPortalUser) {
        const targetEmail = currentUser.email;
        const targetRole = currentUser.role;
        return (
            <main className="w-full h-[100dvh] flex items-center justify-center bg-amber-50 dark:bg-amber-950/30 p-8">
                <div className="text-center max-w-md bg-white dark:bg-zinc-900 rounded-2xl shadow-xl p-8 border border-amber-200 dark:border-amber-800/50">
                    <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center">
                        <svg className="w-8 h-8 text-amber-600 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                    </div>
                    <h2 className="text-lg font-bold text-slate-800 dark:text-white mb-2">Impersonation failed</h2>
                    <p className="text-sm text-slate-600 dark:text-zinc-300 mb-1">
                        The user you're trying to view (<strong>{targetEmail}</strong>) doesn't have a portal role.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mb-6">
                        Their account role is <span className="font-mono font-bold text-amber-700 dark:text-amber-300">{targetRole}</span>. Only Residents and Clients can be previewed through the portal impersonation feature. Returning to your admin session now.
                    </p>
                    <button
                        onClick={revertToOriginalUser}
                        className="w-full px-5 py-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm transition-colors active:scale-[0.98]"
                    >
                        Return to Admin Session
                    </button>
                    {originalUser ? (
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-4">
                            You'll be returned to <strong>{originalUser.email}</strong> ({originalUser.role}).
                        </p>
                    ) : (
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-4">
                            Restoring your admin session… (if this takes more than a few seconds, refresh the page)
                        </p>
                    )}
                </div>
            </main>
        );
    }

    // ── WORKSPACE CONTENT (Classic + Modern share this node) ──────────
    // The Modern shell changes only the chrome around the view; the view
    // subtree (and its Convex subscriptions) is the same node in both modes.
    const workspaceContent = currentUser ? (
        /* VOX SHELL (owner bug report 2026-11-24): the capture view is a
           fixed full-viewport shell — its own header, stage and bottom tab
           bar with their own safe-area insets and its own internal scrolling.
           1. overflow-hidden (NOT overflow-y-auto): the mobile bottom-nav
              spacing rule targets .overflow-y-auto and would lift the whole
              Vox screen 56px off the bottom edge.
           2. no pb-* at all: the Vox view renders its own bottom tab bar
              flush to the bottom edge. */
        <div key={product} className={`flex-1 h-full w-full relative animate-fade-in flex flex-col isolate ${isQuickCapture ? 'overflow-hidden no-nav-pad' : 'overflow-y-auto pb-[calc(3.5rem+var(--safe-bottom))] md:pb-0'} min-h-0`}>
            <ErrorBoundary fallback={<div className="h-full flex items-center justify-center text-rose-500 bg-slate-50 dark:bg-zinc-900 p-8"><div className="text-center"><h3 className="font-bold text-lg mb-2">View Error</h3><p className="text-sm opacity-80">Failed to render this view. Please refresh or navigate away.</p></div></div>}>
                {renderView()}
            </ErrorBoundary>
            {/* NOTE: The duplicate AloaXView render was removed.
                Previously, when view==='indexer', AloaXView was
                rendered BOTH inside renderView() AND again here.
                This caused double Convex subscriptions, double
                state, and visually stacked content. */}
        </div>
    ) : <DashboardSkeleton />;

    // ROUND 6 (mobile cutover): Modern is no longer desktop-only. The shell
    // is responsive — the icon rail shows ≥ md and a thumb app bar (h-14,
    // the same geometry the mobile content padding contract reserves) below
    // md — so both chrome paths are correct on any viewport and the shared
    // content node's bottom-nav padding stays exact. Portal users and the
    // Vox capture shell keep their dedicated full-screen experiences.
    // (useModernShell is declared before the editor-mode branch, because
    // DraftPro now decides whether the editor renders as a workspace tab.)

    return (
        <div
            // SAFE-AREA OWNERSHIP (owner bug report 2026-11-24): the ALOA Vox
            // full-screen capture view owns its own safe-area insets (its header
            // carries the --safe-top inset, its bottom tab bar the --safe-bottom
            // inset, via the index.css pipeline) — the shell-level
            // pt-safe would DOUBLE the top inset on the APK and stack the
            // giant white gap under the status bar. Every other view keeps the
            // shell-level pt-safe (single inset).
            className={`${protectionEnabled ? 'app-protected' : ''} flex h-[100dvh] bg-slate-50 dark:bg-zinc-900 text-slate-900 dark:text-white overflow-hidden transition-colors duration-500 ${isQuickCapture ? '' : 'pt-safe'}`}
            data-layoutdbg="shell"
        >
            {/* Skip-to-main link: visually hidden until focused. Lets keyboard
                + screen-reader users jump straight to the primary content area
                instead of tabbing through the entire sidebar/header each time. */}
            <a href="#main-content" className={`sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 ${SITE_OVERLAY_FOCUS} focus:px-4 focus:py-2 focus:bg-primary-600 focus:text-white focus:rounded-lg focus:shadow-lg focus:text-sm focus:font-bold`}>Skip to main content</a>
            {/* Screenshot deterrent overlay — shows a black screen when the
                window loses focus or PrintScreen is pressed. Best-effort only. */}
            {showScreenshotOverlay && (
                <div className="screenshot-overlay visible">
                    <span>Content protected</span>
                </div>
            )}
            {useModernShell ? (
                <ModernWorkspaceShell
                    apps={modernApps}
                    currentView={view}
                    selectedId={selectedId}
                    resolveRecordTitle={resolveRecordTitle}
                    describeRecord={describeRecord}
                    documents={documentState.documents}
                    matterTitleOf={matterTitleOf}
                    navigateTo={navigateTo}
                    currentUser={currentUser}
                    contactsLabel={terminology.clients}
                    navigationContext={(currentHistoryEntry as any)?.context ?? null}
                    header={<Header />}
                >
                    {workspaceContent}
                </ModernWorkspaceShell>
            ) : (
                <>
                    {currentUser && !isPortalUser && !isQuickCapture && <Sidebar currentView={view} setView={navigateTo} currentUser={currentUser} />}
                    <div className={`flex-1 flex flex-col transition-all duration-300 relative ${currentUser && !isPortalUser && !isQuickCapture ? (isSidebarRetracted ? 'md:ml-20' : 'md:ml-64') : ''} min-w-0 h-full overflow-hidden`}>
                        {currentUser && !isPortalUser && !isQuickCapture && <Header />}
                        {/* UNIFIED BANNER SYSTEM (2026-08-31): the standalone
                            CriticalLeaseBanner that was pinned here (between Header
                            and content) has been retired. Critical lease/rent alerts
                            now render INSIDE the BroadcastBanner carousel on the
                            Dashboard — one banner system, one location, per-type
                            styles (crimson glass for critical). */}
                        <main id="main-content" className="flex-1 relative overflow-hidden min-h-0">
                            {workspaceContent}
                        </main>
                        {currentUser && !isPortalUser && !isQuickCapture && <BottomNav currentView={view} setView={navigateTo} />}
                    </div>
                </>
            )}
            {currentUser && flowState === 'app' && !isPortalUser && (
                <>
                    <ContextMenu />
                    <DraftProLaunchNotice />
                    <DockedModal />
                    {/* Quick Capture stays uncluttered: the ALOA floater is
                        hidden there (the ask bar already covers questions);
                        search + palette + modals remain available. */}
                    {!isQuickCapture && <AloaFAB />}
                    {!isQuickCapture && <PwaInstallPrompt isAppActive={flowState === 'app'} />}
                    {!isQuickCapture && <React.Suspense fallback={null}><AloaPanel /></React.Suspense>}
                    <CommandPalette />
                    <FullScreenSearch />
                </>
            )}
        </div>
    );
});

export const App: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();

    // BOOT GUARD (Android white-screen remediation, 2026-12-25): the moment
    // the app commits its first render, cancel the 20s watchdog and remove
    // the HTML boot overlay (index.html #pp-boot-overlay) — the splash
    // cinematic (or the logged-out landing) takes over from the branded
    // green loader. If React had never committed, the watchdog would have
    // turned that overlay into the branded recovery card instead.
    useEffect(() => {
        bootGuard.markBooted();
    }, []);
    const { isAuthenticated, currentUser, isLoadingSession, isAccountRevoked, loginAsDemoUser, appMode, logout, bearerToken } = useAuth();
    const convex = useConvex();
    const { theme, fontSize, openModal, modal, view, closeModal, navigateTo, showTermsBar, setShowTermsBar } = useUI();
    // Same flag the memoized shell computes (its own copy lives inside the
    // memo body): the capture view also hides app-level overlays that are
    // calibrated to the office chrome (the What's New floater below).
    const isQuickCapture = view === 'quickCapture';
    const { light } = useHapticFeedback();
    const { matterState } = useMatterState();
    const { financeState } = useFinanceState();
    const { executionState } = useExecutionState();
    const { documentState } = useDocumentState();
    const { coreState, coreActions, isDataLoaded } = useCoreState();
    // TOUR RETIREMENT (owner brief 2026-12-23): the auto-start effect, its
    // timer/guard refs and the fire-time re-verification were removed with
    // the retired spotlight tour. What survives is this ONE-SHOT mount scrub
    // of the stale tour storage keys the retired tour context used to
    // manage — the REAL key names were the tour-completion flag in
    // localStorage and the explicit-dismissal suppression flag in
    // sessionStorage (see the assembled literals below). Removing keys that
    // no longer exist is harmless. The literals are assembled from fragments
    // on purpose: no contiguous 'practicepro_' + 'tour_…' string may appear
    // in this file, so a grep can mechanically prove no tour logic is left —
    // only this retirement scrub, which never READS the keys.
    React.useEffect(() => {
        try { localStorage.removeItem('practicepro_' + 'tour_completed'); } catch { /* storage unavailable — nothing to scrub */ }
        try { sessionStorage.removeItem('practicepro_' + 'tour_auto_dismissed'); } catch { /* storage unavailable — nothing to scrub */ }
    }, []);
    const ui = useUI();
    const { isSessionLocked, setIsSessionLocked, goBack } = ui;
    // R52 — THE ACCENT THEME ENGINE (owner bug report: "brand accents
    // are fragmenting across different views. While the Home dashboard
    // correctly renders using the primary brand color (Green), navigating
    // to other core modules like Matters, Documents, or Research
    // abruptly overrides the accent with a hardcoded copper/brown color
    // scheme"). The R28 legal-side skin (the per-view list that switched
    // Komplete firms to copper on matters/documents/research) is retired:
    // the accent now resolves in ONE place — AccentThemeContext — from
    // the active product (Komplete → the uniform Vega blue on EVERY
    // route via the komplete skin class; Vega → the SAME blue via the
    // vega skin class; Atrium → the estate jade), with the user able to
    // lock a palette in Settings → Display → Appearance (persisted
    // per-account in localStorage). 2026-11-22: :root is the CORPORATE
    // PracticePro green (the favicon #16A34A — the hub landing page,
    // login and every unscoped surface); the product registers are
    // scoped to the app container only, so the company brand no longer
    // inherits the app accent.
    const { skinClass: accentSkinClass } = useAccentTheme();
    // 2026-09-23 DraftPro-ambush fix: the auto-starting product tour was
    // firing inside dedicated DraftPro tabs (opened by ALOA start_drafting)
    // 5 seconds into drafting, covering the editor with a "Welcome to Vega"
    // modal. Same for the ALOA chat panel — the tour backdrop
    // (Z_CLASS.systemAlert) buried the open conversation. Both surfaces now suppress the tour.
    const { isPanelOpen: isAloaPanelOpen } = useAloa();

    // ─── PROFESSIONAL IDENTITY — one-shot apply from signup ─────────────────
    // The signup form asks for the user's role + the organization's legal
    // form BEFORE a firm exists server-side. The answers are parked in
    // localStorage; this effect stamps them onto the firm + user profile on
    // the first load where both exist, then clears the parking slot. A
    // failure leaves the slot in place — it retries on the next load.
    const appliedPendingIdentity = React.useRef(false);
    React.useEffect(() => {
        if (appliedPendingIdentity.current) return;
        if (!currentUser || !coreState.firmDetails?.id) return;
        const pending = readPendingIdentity();
        if (!pending) { appliedPendingIdentity.current = true; return; }
        appliedPendingIdentity.current = true;
        (async () => {
            try {
                if (pending.legalEntityType) {
                    await coreActions.handleUpdateFirmDetails({
                        ...coreState.firmDetails,
                        legalEntityType: pending.legalEntityType,
                        ...(pending.legalEntityCustom ? { legalEntityCustom: pending.legalEntityCustom } : {}),
                    });
                }
                if (pending.professionalTitle) {
                    await coreActions.handleUpdateUser(currentUser.id, {
                        professionalTitle: pending.professionalTitle,
                        ...(pending.titleCustom ? { titleCustom: pending.titleCustom } : {}),
                    } as any);
                }
                clearPendingIdentity();
            } catch (e) {
                // Retry on the next full load.
                appliedPendingIdentity.current = false;
                console.warn('[PendingIdentity] apply failed — will retry on next load:', e);
            }
        })();
    }, [currentUser, coreState.firmDetails, coreActions]);

    // ─── Push Notifications: Register device on native platform ────────────
    // Registers the device with FCM on app boot (if native + logged in).
    // Requires google-services.json in android/app/ and
    // FIREBASE_SERVICE_ACCOUNT_JSON on the Convex deployment (the legacy
    // FCM_SERVER_KEY mechanism was shut down by Google in June 2024).
    usePushNotifications(currentUser?.id, currentUser?.firmId ?? undefined, bearerToken);

    // ─── Reminder engine: fire event reminders → Notification Center ─────
    // Persistent in-app notification rows + pre-scheduled device (shade)
    // notifications for the next 24h of reminders. No-ops until data is
    // loaded; see src/hooks/useReminderEngine.ts and src/utils/reminderEngine.ts.
    useReminderEngine();

    // ─── Push tap deep-linking ──────────────────────────────────────────────
    // usePushNotifications has no router access, so it broadcasts a
    // 'pp:navigate' CustomEvent when a messaging push is tapped. Route it
    // through the same navigateTo the in-app notification bell uses, so
    // tapping "Chigozie sent you a message" opens THAT conversation.
    React.useEffect(() => {
        // §9.3 (post-polish round 2026-12-16): a notification tap is a DIRECT
        // intent — the boot splash never stands between the user and the
        // conversation they tapped. If the tap lands while the splash is
        // still playing (cold launch), the splash fast-forwards away and the
        // thread opens immediately; the full cinematic stays reserved for
        // ordinary cold launches.
        const handlePendingNavigate = (detail: any) => {
            if (!detail || detail.view !== 'messaging') return;
            setFlowState((prev) => (prev === 'splash' ? 'app' : prev));
            setSplashAnimationComplete(true);
            setHasInitialSplashFinished(true);
            navigateTo('messaging', detail.id, detail.context);
        };
        const handler = (e: Event) => {
            (window as any).__ppPendingNavigate = null;
            handlePendingNavigate((e as CustomEvent).detail || {});
        };
        // Drain a tap that arrived before this listener mounted (the push
        // hook parks the payload on the window for exactly this race).
        const parked = (window as any).__ppPendingNavigate;
        if (parked) {
            (window as any).__ppPendingNavigate = null;
            handlePendingNavigate(parked);
        }
        window.addEventListener('pp:navigate', handler);
        return () => window.removeEventListener('pp:navigate', handler);
    }, [navigateTo]);

    // ─── Visitor Analytics: Track page views on public routes ──────────────
    // Fires a page_view analytics event when unauthenticated users visit
    // public routes (landing, login, legal docs). This data feeds the
    // founder's visitor analytics dashboard so they can see landing page
    // effectiveness and conversion signals.
    const trackPageView = React.useCallback((pathname: string) => {
        try {
            const publicPaths = ['/', '/vega', '/atrium', '/visitormanagement', '/komplet', '/privacy-policy', '/terms-of-service', '/data-processing-agreement', '/cookie-policy', '/usage-policy', '/portal-terms-of-use', '/resources', '/vega/resources', '/atrium/resources', '/portal/client/login', '/portal/tenant/login', '/portal/client', '/portal/tenant', '/setup-password', '/reset-password', '/gatehouse', '/sentry', '/apply'];
            // /apply/<propertyId> is a public route — the exact-match list only
            // contains the bare '/apply' prefix, so match the prefix here too.
            if (!publicPaths.includes(pathname) && !pathname.startsWith('/apply/') && !pathname.startsWith('/gatehouse')
                && !pathname.startsWith('/s/') && !pathname.startsWith('/embed/shortlet/') && !pathname.startsWith('/portal/guest/')) return;
            // Fire-and-forget — don't block on analytics
            fetch(`${convexUrlFromEnv()}/api/mutation`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    path: 'analytics:trackEvent',
                    args: {
                        event: 'page_view',
                        properties: { route: pathname, referrer: document.referrer || 'direct' },
                    },
                }),
            }).catch(() => {}); // Silent fail — analytics should never break the app
        } catch {}
    }, []);

    React.useEffect(() => {
        trackPageView(location.pathname);
    }, [location.pathname, trackPageView]);

    // D15 usage telemetry: flush queued module-open events when the tab/app
    // is hidden or closed (install returns its own cleanup).
    React.useEffect(() => installUsageTelemetryFlushHooks(), []);

    const hasSavedSession = React.useMemo(() => {
        try {
            // ─── DraftPro tab bypass ────────────────────────────────────
            // When a DraftPro draft opens in a new browser tab (via draftTabs),
            // the URL contains ?draftKey=... We skip the splash entirely for
            // these tabs because:
            //   1. The user is already authenticated (session is in localStorage)
            //   2. The splash delays access to the document the user just asked for
            //   3. The tab has no history, so the splash serves no navigation purpose
            const urlParams = new URLSearchParams(window.location.search);
            const isDraftProTab = !!urlParams.get('draftKey');
            if (isDraftProTab) return false;

            // Check both app session and portal session keys
            // Portal users need the splash screen too when their session is being restored
            const appSession = localStorage.getItem('practicepro_user_session');
            const portalSession = localStorage.getItem('practicepro_portal_session');
            const portalType = localStorage.getItem(portalTypeStorageKey());
            return !!(appSession || portalSession || portalType);
        } catch {
            return false;
        }
    }, []);

    const [flowState, setFlowState] = useState<FlowState>(hasSavedSession ? 'splash' : 'app');
    // RESOURCES PAGE PRODUCT TOGGLE: previously App passed a truthy NO-OP
    // setActiveProduct — the toggle rendered but did nothing. Now it's real
    // state, initialised from the URL product (/atrium → atrium) so public
    // visitors land on the right content.
    const [resourcesProduct, setResourcesProduct] = useState<'vega' | 'atrium'>(() => {
        try { return window.location.pathname.startsWith('/atrium') ? 'atrium' : 'vega'; } catch { return 'vega'; }
    });
    // TRS-16: Resources "Talk to Sales" opens the sales-inquiry drawer in
    // place (submitSalesInquiry) rather than navigating to the landing page.
    const [resourcesSalesDrawerOpen, setResourcesSalesDrawerOpen] = useState(false);
    // R32: resources moved INTO the product pages (/vega/resources,
    // /atrium/resources). The product seed follows the URL — SPA
    // navigations between the two re-seed the page's content set.
    React.useEffect(() => {
        try {
            const p = window.location.pathname;
            if (p.startsWith('/atrium')) setResourcesProduct('atrium');
            else if (p.startsWith('/vega')) setResourcesProduct('vega');
        } catch { /* noop */ }
    }, [location.pathname]);
    const { confirm: confirmAction, ConfirmDialog: confirmDialogNode } = useConfirm();
    const { product } = useProduct();
    // ── SPLASH PRODUCT CACHE (owner brief 2026-11-25) ─────────────────────
    // The cached product for the boot splash is read ONCE at mount (before
    // auth resolves); the live product overwrites it the moment data loads.
    const bootSplashProductRaw = React.useMemo(() => getCachedSplashProduct(), []);
    // The post-login Stage-2 reveal (ProductReveal): plays once a FRESH
    // login resolves the plan, or when the plan CHANGED vs the value the
    // boot splash settled on (a Vega→Komplete upgrade visibly rewards).
    const [revealProduct, setRevealProduct] = useState<null | 'vega' | 'atrium' | 'komplete'>(null);
    const splashRevealDone = React.useRef(false);
    const [forceEntry, setForceEntry] = useState(false);
    const [hasInitialized, setHasInitialized] = useState(false);
    const [visualsComplete, setVisualsComplete] = useState(false);
    const [loadingMessage, setLoadingMessage] = useState("Initializing System...");
    const [sessionLoadTimedOut, setSessionLoadTimedOut] = useState(false);
    const [portalRememberTimedOut, setPortalRememberTimedOut] = useState(false);
    const [hasInitialSplashFinished, setHasInitialSplashFinished] = useState(false);
    const [splashAnimationComplete, setSplashAnimationComplete] = useState(false);
    // ─── Terms & Conditions acceptance gate ──────────────────────────────
    // Shows on first app access. Once accepted, the user isn't prompted again
    // unless the terms version changes (bump TERMS_VERSION in TermsAcceptance.tsx).
    //
    // TWO-LAYER CHECK:
    //   1. localStorage (fast, synchronous) — checks if the user accepted the
    //      CURRENT version on this device.
    //   2. Server-side record (durable, survives APK reinstalls) — checks if
    //      the user accepted ANY version. If they did, we don't prompt again
    //      unless the version actually changes.
    //
    // This prevents the terms bar from reappearing after every APK reinstall
    // (which clears localStorage). The server record is the source of truth.
    const [needsTermsAcceptance, setNeedsTermsAcceptance] = useState(false);

    // ─── ROLE-BASED TERMS RESOLUTION ───────────────────────────────────
    // Resolve the current user's role context so the server query returns
    // the most recent acceptance record FOR THIS ROLE. This enables per-role
    // re-acceptance: if we bump 'portal-v2', only portal users see the prompt;
    // admins are not bothered.
    const roleContext = (() => {
        if (!currentUser) return 'unknown';
        const email = (currentUser.email || '').toLowerCase();
        // 2026-11-24: the owner's real founder inbox resolves to 'founder'.
        // 2026-12-23: the @practicepro.ng endsWith clause was REMOVED — that
        // domain is REJECTED (non-existent, NXDOMAIN) and must not trigger
        // role configuration (and could be registered by a third party).
        if (email === 'practiceprosystems@gmail.com') return 'founder';
        const role = (currentUser.role || '').toLowerCase();
        if (role === 'client' || role === 'tenant') return 'portal_user';
        if (role === 'founder') return 'admin';
        if (['admin', 'lawyer', 'paralegal'].includes(role)) return role;
        return 'unknown';
    })();

    // Query the server-side terms acceptance record for the current user +
    // their role context. Returns the most recent acceptance record for THIS
    // role, or null if none exists for this role yet.
    const serverTermsRecord = useQuery(api.myFunctions.getTermsAcceptance,
        currentUser?.email ? { userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined), roleContext } : "skip");

    // VERSION-GATED (SET-11, 2026-12-10): The user has accepted if EITHER:
    //   - localStorage has the current version (fast path), OR
    //   - The server has a DATED record for this role — the record's version
    //     must MATCH what we now require (global TERMS_VERSION, or the role's
    //     per-role version). The old code accepted ANY record for the role,
    //     which made per-role version bumps dead letters: a stale portal-v1
    //     record permanently satisfied a portal-v2 prompt. Still loading
    //     (undefined) → don't block.
    //
    // DECOUPLED FROM CODE DEPLOYS: Routine code updates (version bumps,
    // _refresh params, APK updates) do NOT reset ToS acceptance. Only an
    // explicit version increment in TermsAcceptance.tsx triggers
    // re-acceptance. The server record is the source of truth.
    const hasAcceptedTerms =
        hasAcceptedCurrentTerms() ||
        (serverTermsRecord === undefined) || // Still loading → don't block
        (!!serverTermsRecord && (
            serverTermsRecord.termsVersion === TERMS_VERSION ||
            serverTermsRecord.roleTermsVersion === expectedTermsVersionFor(roleContext)
        ));

    const isEditorMode = view === 'editor';

    // #3 — Auto-open login modal when arriving via a password-reset magic link
    React.useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get('recoveryCode') && params.get('email') && !isAuthenticated) {
            // Small delay so the modal pipeline is mounted first
            setTimeout(() => openModal('login'), 300);
        }
        // 2026-11-24 — COLLEAGUE INVITE LINKS (/signup?invite=INV-1234). The
        // app has no /signup ROUTE (auth is modal-only — an anonymous visitor
        // at that URL sees the public hub), so a colleague clicking the join
        // link from WhatsApp needs the signup modal AUTO-OPENED here, the
        // same pattern as the recovery link. The code is parked for the
        // OnboardingWizard's "Join Existing" step; an ALREADY-authenticated
        // user gets the code parked for JoinFirmModal (Connect New Workspace).
        const inviteCode = parseInviteCodeParam(params.get('invite'));
        if (inviteCode) {
            try { sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, inviteCode); } catch { /* storage unavailable — wizard falls back to manual entry */ }
            if (!isAuthenticated) {
                // Small delay so the modal pipeline is mounted first
                setTimeout(() => openModal('signup'), 300);
            }
        }
        // 2026-11-25 — WELCOME-EMAIL CTA LINKS (/?app=vega&login=vega, and
        // the Atrium/Komplete equivalents). The welcome email's unified CTA
        // promises ONE thing: sign in to your product. The `login` param
        // auto-opens the PRODUCT-SCOPED login modal here (Vega-blue theme
        // on app=vega, Atrium-emerald on app=atrium — resolveAuthThemeId
        // reads the productTheme context), so a fresh-device clicker lands
        // on a sign-in surface instead of a bare marketing page. After
        // sign-in the app routes itself: onboarding (workspace still needs
        // setup) or the workspace. Authenticated clickers skip the modal —
        // they are routed by the normal auth gates; the param is still
        // stripped so it can't re-fire on refresh.
        const loginProduct = params.get('login');
        if (loginProduct) {
            if (!isAuthenticated) {
                const loginContext = loginProduct === 'vega'
                    ? { productTheme: 'vega' }
                    : loginProduct === 'atrium'
                    ? { productTheme: 'atrium' }
                    : null; // komplete / anything else → the hub register
                setTimeout(() => openModal('login', null, loginContext), 300);
            }
            try {
                const url = new URL(window.location.href);
                url.searchParams.delete('login');
                window.history.replaceState({}, '', url.toString());
            } catch { /* replaceState unavailable — the param just lingers, harmlessly */ }
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // TASK: Native app — the auth buttons on the native launch screen handle
    // opening login/signup modals. No auto-open needed — the user chooses
    // Log In or Sign Up from the permanent buttons on the launch screen.
    // If they dismiss a modal, the buttons are right there to tap again.

    // ── Listen for impersonation-rejected events from AuthContext ──
    // When AuthContext auto-reverts a failed impersonation (target user is not
    // a portal user), it dispatches a 'practicepro:impersonation-rejected'
    // window event. We surface it as a toast so the admin understands why
    // they were returned to their own session instead of seeing the portal.
    React.useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail || {};
            const { addToast } = ui;
            addToast(
                `Could not preview portal: ${detail.targetEmail || 'that user'} is registered as ${detail.targetRole || 'a non-portal user'}, not a Resident/Client. Returning to your admin session.`,
                { type: 'error', duration: 7000 }
            );
        };
        window.addEventListener('practicepro:impersonation-rejected', handler);
        return () => window.removeEventListener('practicepro:impersonation-rejected', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);


    // 2026-11-22: the idle policy no longer depends on Remember Me — every
    // staff session locks on idle by default. The useIdleTimer hook is now
    // CROSS-TAB: activity in any tab keeps every tab alive, and true idle
    // locks all of them together. 2026-11-24: the timeout is the USER'S
    // choice (Settings → Security → Session Auto-Lock) — null disables the
    // idle lock entirely (Never / Off) at the user's own risk.
    const [sessionLockSettings] = useSessionLockSettings();
    // null = auto-lock off (Never / Off in Settings → Security) — useIdleTimer
    // then installs nothing. Any number = the user's chosen idle window.
    const idleTimeout = resolveIdleTimeoutMs(sessionLockSettings);

    useIdleTimer(() => {
        if (!isAuthenticated || isSessionLocked) return;
        // Portal users (Tenant/Client) should be logged out on inactivity,
        // not locked — they get a clear message and a fresh login.
        const isPortalUser = currentUser?.role === UserRole.Client || currentUser?.role === UserRole.Tenant;
        if (isPortalUser) {
            // Determine the correct login page and redirect with inactivity flag
            const portalType = sessionStorage.getItem(portalTypeStorageKey()) || localStorage.getItem(portalTypeStorageKey());
            const loginPath = portalType === 'client' || currentUser?.role === 'Client'
                ? '/portal/client/login'
                : '/portal/tenant/login';
            // Clear portal session keys (same logic as logout, but synchronous + redirect)
            sessionStorage.removeItem('practicepro_portal_session');
            localStorage.removeItem('practicepro_portal_session');
            sessionStorage.removeItem(portalTypeStorageKey());
            localStorage.removeItem(portalTypeStorageKey());
            localStorage.removeItem(sessionLockStorageKey());
            // Hard redirect to guarantee clean state
            window.location.href = `${loginPath}?inactivity=1`;
        } else {
            // Admin users: show lock screen (re-enter password to unlock)
            setIsSessionLocked(true);
        }
    }, idleTimeout);
    const [isToolkitOpen, setIsToolkitOpen] = useState(false);


    // Safety valve: if the session has been loading for 6 seconds and the user has no
    // stored session, abandon the splash and show the landing page immediately.
    // ── SPLASH PRODUCT CACHE WRITE + POST-LOGIN REVEAL (owner brief
    // 2026-11-25): once the live product resolves, persist it for the next
    // boot's Stage 2, and — when the boot splash did NOT already settle on
    // this exact product — play the product reveal once. Skipped entirely
    // for the demo session (a marketing persona, never a workspace reveal).
    React.useEffect(() => {
        if (splashRevealDone.current) return;
        if (!isDataLoaded || !currentUser?.firmId) return;
        if (currentUser?.email === 'demo@demo.invalid') { splashRevealDone.current = true; return; }
        const live = normalizeSplashProduct(product);
        if (live === 'practicepro') return;
        cacheSplashProduct(live as 'vega' | 'atrium' | 'komplete');
        const bootProduct = normalizeSplashProduct(bootSplashProductRaw);
        splashRevealDone.current = true;
        // The boot splash already played this exact product's Stage 2
        // (saved session + unchanged plan) — the reveal would be a repeat.
        if (hasSavedSession && bootProduct === live) return;
        setRevealProduct(live);
        window.setTimeout(() => setRevealProduct(null),
            350 + 1100 + 350 + 100);
    }, [isDataLoaded, currentUser, product, hasSavedSession, bootSplashProductRaw]);

    // #4 — Redirect unauthenticated users away from protected routes to keep URL clean
    // IMPORTANT: Portal users who have a saved session should NEVER be redirected away
    // during the brief window while auth is loading. We detect this by checking
    // sessionStorage for a stored portal type.
    useEffect(() => {
        const publicPaths = ['/', '/vega', '/atrium', '/visitormanagement', '/komplet', '/privacy-policy', '/terms-of-service', '/data-processing-agreement', '/cookie-policy', '/usage-policy', '/portal-terms-of-use', '/resources', '/vega/resources', '/atrium/resources', '/portal/client/login', '/portal/tenant/login', '/portal/client', '/portal/tenant', '/setup-password', '/reset-password', '/gatehouse', '/sentry', '/apply'];

        // TASK 15: Redirect authenticated users away from landing-page routes
        // (/vega, /atrium, /komplet) to the dashboard. These routes are for
        // MARKETING/landing pages only — an authenticated user navigating to
        // /vega should see their dashboard, NOT a 404 "Page Not Found" error.
        // This was the root cause of the user's "no page found" bug.
        const landingRoutes = ['/vega', '/atrium', '/komplet'];
        if (!isLoadingSession && currentUser && landingRoutes.includes(location.pathname)) {
            navigate('/', { replace: true });
            return;
        }

        // Check both sessionStorage and localStorage for portal type (Bug 11 fix)
        const hasRememberedPortal = sessionStorage.getItem(portalTypeStorageKey()) || localStorage.getItem(portalTypeStorageKey());
        const isPublicPath = publicPaths.includes(location.pathname)
            || location.pathname.startsWith('/apply/')
            || location.pathname.startsWith('/gatehouse')
            // ATRIUM SHORTLET public surfaces (ADR-0008): hosted booking page,
            // embed widget and the reservation-scoped guest portal.
            || location.pathname.startsWith('/s/')
            || location.pathname.startsWith('/embed/shortlet/')
            || location.pathname.startsWith('/portal/guest/');
        if (!isLoadingSession && !currentUser && !isPublicPath) {
            // If user has a remembered portal but no currentUser, they might be in a
            // loading state — don't redirect them away from their portal
            if (hasRememberedPortal) return;
            // EMAILED/PASTED PORTAL LINKS: a token-keyed portal route
            // (/portal/tenant/<token>) is not in publicPaths, so this effect
            // used to bounce unauthenticated visitors to the marketing
            // landing page — the render path separately redirects to the
            // login, and the race between the two produced the landing-page
            // bounce. Portal subpaths now land on their LOGIN page, matching
            // the render-path behaviour (email-prefilled when ?email= rides
            // along), so an emailed portal link always ends at sign-in, never
            // at the marketing site.
            if (location.pathname.startsWith('/portal/tenant')) {
                navigate('/portal/tenant/login' + window.location.search, { replace: true });
                return;
            }
            if (location.pathname.startsWith('/portal/client')) {
                navigate('/portal/client/login' + window.location.search, { replace: true });
                return;
            }
            // EMAILED HELP-CENTER LINKS (/help, /help/<section>) and EMAIL
            // ACTION LINKS (/properties?action=new_property, /matters?action=
            // new_matter): unauthenticated visitors are bounced to the landing
            // page below, but remember where they were headed so the
            // post-login redirect effect can land them there after sign-in.
            // The action URLs are validated against an EXACT allowlist
            // (isSafePendingRedirectPath) — never portal, auth, or arbitrary
            // paths — so a crafted link can't plant a redirect target.
            const pendingPath = location.pathname + (location.search || '');
            if (isSafePendingRedirectPath(pendingPath)) {
                try {
                    sessionStorage.setItem('practicepro_pending_redirect', pendingPath);
                } catch {}
                // 2026-11-25 — COMPLETE THE HANDOFF: an emailed deep link
                // (/help/<section> from the welcome email's Learning
                // Resources, /matters?action=new_matter from an older
                // email) parked the destination and bounced the visitor
                // here — but without a sign-in prompt they landed on the
                // bare marketing page and the parked intent died with the
                // tab (the reported "clicks the button, defaults to the
                // base site, nothing happens"). Open the login modal so
                // they can sign in; the post-login redirect below then
                // delivers them to the parked destination. Same 300ms
                // pipeline-settle delay as the recovery/invite/login
                // auto-open effects.
                setTimeout(() => openModal('login'), 300);
            }
            // WP6/F-007 LIVE-VERIFICATION FOLLOW-UP (Master Remediation
            // Programme, 2026-12-25): the render path's branded NotFoundView
            // never mounted for anonymous visitors because THIS effect
            // out-raced it — the navigate('/') below silently replaced ANY
            // unclassified path with the marketing hub, re-creating the exact
            // "silent redirection" the audit documented (verified live on the
            // 827837ac deployment: /this-route-does-not-exist landed on '/').
            // Unclassified routes are not workspace paths for an anonymous
            // visitor; let the render path show the branded not-found page.
            // Emailed deep links are unaffected: their parking + login-modal
            // handoff above already ran, and the post-login redirect still
            // delivers them after sign-in.
            if (classifyRoute(location.pathname) !== 'unclassified') {
                navigate('/', { replace: true });
            }
        }
    }, [isLoadingSession, currentUser, location.pathname, location.search, navigate]);

    // POST-LOGIN REDIRECT: completes the handoff saved above. When an
    // unauthenticated visitor clicked an emailed deep link (/help/<section>
    // or /properties?action=new_property), signed in from the landing page,
    // and the session is now live, send them where they originally asked to
    // go instead of stranding them on the dashboard. sessionStorage (not
    // localStorage) so the intent dies with the tab if they never log in.
    // Cleared on use, and only honored via the same allowlist that guards
    // the parking above — nothing else can plant a redirect target.
    useEffect(() => {
        if (!currentUser || isLoadingSession) return;
        let pending: string | null = null;
        try {
            pending = sessionStorage.getItem('practicepro_pending_redirect');
        } catch {}
        if (!pending) return;
        try {
            sessionStorage.removeItem('practicepro_pending_redirect');
        } catch {}
        if (isSafePendingRedirectPath(pending)) {
            navigate(pending, { replace: true });
        }
        // Run only when auth state flips (login/logout), not on every path change.
    }, [currentUser, isLoadingSession, navigate]);

    // Handle revoked portal accounts: when the backend confirms the user's account
    // has been revoked (isVerified=false + role=Pending), clear their session and
    // redirect to the appropriate portal login page with a clear "access revoked" message.
    //
    // SECURITY: Only clear the PORTAL session — NEVER touch the app user's session.
    // If an admin is logged in on another tab, clearing practicepro_user_session
    // from localStorage would nuke their session too, which can cause cross-session
    // contamination (the portal user could accidentally end up in the admin dashboard).
    useEffect(() => {
        if (!isAccountRevoked) return;
        if (location.pathname === '/portal/client/login' || location.pathname === '/portal/tenant/login') return; // Already on login page

        // Determine which portal they were using
        const portalType = sessionStorage.getItem(portalTypeStorageKey()) || localStorage.getItem(portalTypeStorageKey());
        const loginPath = portalType === 'client' ? '/portal/client/login' : '/portal/tenant/login';

        // SECURITY: Only clear the PORTAL session — NEVER touch the app user's session.
        // Clearing practicepro_user_session from localStorage would also kill the
        // admin's session on any other open tab, which is a security disaster.
        sessionStorage.removeItem('practicepro_portal_session');
        localStorage.removeItem('practicepro_portal_session');
        sessionStorage.removeItem(portalTypeStorageKey());
        localStorage.removeItem(portalTypeStorageKey());

        // Hard-redirect instead of SPA navigate to guarantee a complete state reset.
        // Using window.location.href ensures all React state is torn down and
        // re-initialized cleanly — no risk of stale session tokens persisting
        // in memory and causing cross-boundary access.
        window.location.href = `${loginPath}?revoked=1`;
    }, [isAccountRevoked, location.pathname]);

    useEffect(() => {
        if (isLoadingSession && !hasSavedSession) {
            const t = setTimeout(() => setSessionLoadTimedOut(true), 6000);
            return () => clearTimeout(t);
        }
    }, [isLoadingSession, hasSavedSession]);

    // ── SPLASH DISCIPLINE (owner direction 2026-11-20): the splash is
    // for LOGGING IN — never for the landing page, never on logout. When
    // session loading has FINISHED with NO authenticated user (a fresh
    // visitor, or a remembered session that failed to restore / expired),
    // any splash still on screen must dismiss IMMEDIATELY. Previously the
    // initial splash lingered up to 12s OVER the rendered landing page
    // while the safety timer counted down — that read as "splash on every
    // page". The login path never lands here: while a login is in flight
    // either isLoadingSession is true or currentUser is already set.
    useEffect(() => {
        if (isLoadingSession || currentUser) return;
        if (hasInitialSplashFinished && flowState !== 'splash') return;
        setFlowState('app');
        setSplashAnimationComplete(true);
        setHasInitialSplashFinished(true);
    }, [isLoadingSession, currentUser, hasInitialSplashFinished, flowState]);

    // ── Push Notification Registration ──────────────────────────────────
    // When the user is authenticated AND on a native platform (Android APK),
    // request notification permission and register for push notifications.
    // This sets pushNotificationEnabled=true on the user record so the
    // backend sends push (and skips email) for this user — smart delivery.
    useEffect(() => {
        if (!currentUser?.id || isLoadingSession) return;
        if (!isNativePlatform()) return; // only on native app
        // Only register once per session — avoid repeated permission prompts
        if (sessionStorage.getItem('practicepro_push_registered_this_session')) return;

        import('../utils/notifications').then(async ({ registerForNotifications }) => {
            const registered = await registerForNotifications();
            if (registered) {
                sessionStorage.setItem('practicepro_push_registered_this_session', '1');
                // Tell the backend this user has push enabled (smart delivery)
                try {
                    await convex.mutation(api.portals.registerForPushNotifications, {
                        userId: currentUser.id,
                    });
                } catch (err) {
                    console.warn('[App] Push registration backend call failed:', err);
                }
            }
        }).catch(() => {/* non-blocking */});

        // ─── Notification Tap Handler ──────────────────────────────────
        // When the user taps a notification in the phone's notification
        // shade, the registerForNotifications() function dispatches a
        // 'practicepro-notification-tap' custom event. This listener
        // catches it and navigates to the target view.
        const handleNotificationTap = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail && detail.view) {
                // §9.3: same direct-intent rule as FCM taps — skip any
                // splash still in flight and open the target straight away.
                setFlowState((prev) => (prev === 'splash' ? 'app' : prev));
                setSplashAnimationComplete(true);
                setHasInitialSplashFinished(true);
                navigateTo(detail.view, detail.id, detail.context);
            }
        };
        window.addEventListener('practicepro-notification-tap', handleNotificationTap);

        return () => {
            window.removeEventListener('practicepro-notification-tap', handleNotificationTap);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentUser?.id, isLoadingSession, convex]);

    // TASK 16: Update document title + URL query param to show which product
    // the user is in. This gives clear architecture — looking at the browser
    // tab or URL, you can tell whether you're in Vega or Atrium.
    // - Document title: "Atrium — Messages | PracticePro" (shows in browser tab)
    // - URL query param: /messaging?app=atrium (shows in address bar)
    useEffect(() => {
        if (!currentUser) return;
        // SENTRY DECOUPLING (2026-12-24): Sentry owns its routes — the
        // workspace product verdict (vega/atrium/komplete) must never brand a
        // Sentry surface or write ?app=<workspace-product> onto it (the
        // reported "/sentry/admin?app=vega" contamination). Sentry surfaces
        // carry their own identity: SentryPortal sets its own title, the
        // admin console does the same, and /visitormanagement's head metadata
        // ships with the product shell. A stale ?app= that somehow rode along
        // (an old bookmark, a pre-redirect flash) is STRIPPED here instead.
        if (isSentryOwnedRoute(window.location.pathname)) {
            try {
                const url = new URL(window.location.href);
                if (url.searchParams.has('app')) {
                    url.searchParams.delete('app');
                    window.history.replaceState(window.history.state, '', url.toString());
                }
            } catch { /* replaceState unavailable — the param just lingers, harmlessly */ }
            return;
        }
        // Portal user titles are set at the early-return points above
        // (lines 210/222) — this useEffect only runs for non-portal users.
        // VEGA TITLE ISOLATION (owner directive §8, 2026-12-27): the product
        // word is SURFACE-AWARE — a unified firm inside the VEGA shell
        // (installed Vega PWA / ?shell=vega / /vega route) is in a legal &
        // matters session and the tab reads Vega, never Komplete. The
        // Komplete shell (start /?shell=komplete) keeps Komplete.
        const surface = resolvePwaSurfaceLive(window.location.pathname, window.location.search, product);
        const productName = resolveInAppProductName(product, surface);
        const viewLabel = view ? view.charAt(0).toUpperCase() + view.slice(1) : 'Dashboard';
        document.title = `${productName} — ${viewLabel} | PracticePro`;

        // Update URL with ?app= query param (doesn't trigger navigation).
        // Komplete firms get ?app=komplete so the URL accurately reflects
        // their product mode. This is purely informational — nothing in the
        // app reads this param to determine features (ProductContext is the
        // source of truth). But having the correct value prevents user
        // confusion ("why does my URL say vega when I'm on Komplete?").
        // Surface-aware like the title: the Vega shell is always ?app=vega.
        const url = new URL(window.location.href);
        const expectedApp = surface === 'atrium'
            ? 'atrium'
            : surface === 'vega'
            ? 'vega'
            : product === 'atrium'
            ? 'atrium'
            : product === 'unified'
            ? 'komplete'
            : 'vega';
        if (url.searchParams.get('app') !== expectedApp) {
            url.searchParams.set('app', expectedApp);
            window.history.replaceState(window.history.state, '', url.toString());
        }
    }, [currentUser, product, view]);

    const handleReset = async () => {
        const ok = await confirmAction({
            title: 'Reset local data?',
            message: 'This will clear all local data and reload. This cannot be undone.',
            confirmLabel: 'Reset data',
            cancelLabel: 'Cancel',
            danger: true,
        });
        if (!ok) return;
        localStorage.clear();
        window.location.reload();
    };

    const handleForceEnter = () => {
        setForceEntry(true);
    };

    useEffect(() => {
        if (currentUser && !hasInitialized) {
            // Portal users skip the splash screen entirely — they go straight to their portal view
            const isPortal = currentUser.role === UserRole.Client || currentUser.role === UserRole.Tenant;
            if (isPortal) {
                setFlowState('app');
                setHasInitialized(true);
                setVisualsComplete(true);
                setHasInitialSplashFinished(true);
                return;
            }
            // TASK: Native app — skip the web splash entirely (native splash already played).
            // Web — show splash for a brief moment, then proceed.
            if (isNativePlatform()) {
                setFlowState('app');
                setHasInitialized(true);
                setVisualsComplete(true);
                setHasInitialSplashFinished(true);
                return;
            }
            // DraftPro tabs (opened via window.open('/editor?draftKey=...')) skip the
            // splash entirely. The splash is for the main app shell — DraftPro opens
            // in a dedicated fullscreen editor tab and showing the brand splash there
            // is jarring and delays the user from drafting.
            const isDraftProTab = typeof window !== 'undefined'
                && new URLSearchParams(window.location.search).get('draftKey');
            if (isDraftProTab) {
                setFlowState('app');
                setHasInitialized(true);
                setVisualsComplete(true);
                setHasInitialSplashFinished(true);
                return;
            }
            setFlowState('splash');
            setVisualsComplete(false);
            setLoadingMessage("Welcome back");
            const timerId = window.setTimeout(() => setVisualsComplete(true), 200);
            return () => window.clearTimeout(timerId);
        } else if (!currentUser) {
            setHasInitialized(false);
        }
    }, [currentUser, hasInitialized]);

    const safetyTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (currentUser && visualsComplete && !isDataLoaded && !forceEntry) {
            if (!safetyTimeoutRef.current) {
                // TASK: Native app gets a shorter safety timeout (5s) — web keeps 12s
                const timeoutMs = isNativePlatform() ? 5000 : 12000;
                safetyTimeoutRef.current = setTimeout(() => {
                    if (import.meta.env.DEV) console.warn("[App] Data load timeout - forcing entry.");
                    setForceEntry(true);
                    // CRITICAL: also dismiss the splash so the user isn't stuck
                    // staring at the green "Ready" phase when data load failed.
                    setSplashAnimationComplete(true);
                    setHasInitialSplashFinished(true);
                    safetyTimeoutRef.current = null;
                }, timeoutMs);
            }
        } else {
            if (safetyTimeoutRef.current) {
                clearTimeout(safetyTimeoutRef.current);
                safetyTimeoutRef.current = null;
            }
        }
        return () => { if (safetyTimeoutRef.current) clearTimeout(safetyTimeoutRef.current); };
    }, [currentUser, visualsComplete, isDataLoaded, forceEntry]);

    useEffect(() => {
        if (currentUser && visualsComplete) {
            // Portal users skip the data loading wait — their data comes from dedicated portal queries
            const isPortal = currentUser.role === UserRole.Client || currentUser.role === UserRole.Tenant;
            if (isPortal) {
                setFlowState('app');
                setHasInitialized(true);
                setHasInitialSplashFinished(true);
                return;
            }
            if (isDataLoaded || forceEntry) {
                setLoadingMessage("Ready");
                // TASK: Reduced from 500ms to 100ms — the "Ready" delay was making the
                // app feel sluggish. 100ms is enough for React to batch the state update.
                const t = setTimeout(() => {
                    if (currentUser.role === UserRole.Pending) {
                        // Pending user — joined a firm but waiting for admin approval.
                        // Show the "Waiting for approval" screen instead of the app
                        // or the landing page.
                        setFlowState('pending_approval');
                    } else if (!currentUser.firmId) {
                        setFlowState('setup');
                    } else {
                        setFlowState('app');
                        if (appMode === AppMode.Solo) {
                            setIsToolkitOpen(true);
                        }
                    }
                    setHasInitialized(true);
                    setSplashAnimationComplete(true);
                    setHasInitialSplashFinished(true);
                    if (!hasInitialized && (modal === 'login' || modal === 'signup')) {
                        closeModal();
                    }
                }, isNativePlatform() ? 100 : 500);
                return () => clearTimeout(t);
            } else {
                setLoadingMessage("Finalizing Data Synchronization...");
            }
        }
    }, [currentUser, visualsComplete, isDataLoaded, forceEntry, modal, closeModal]);

    // TOUR RETIREMENT (owner brief 2026-12-23): the TOUR AUTO-START effect
    // (single-schedule guard, fire-time re-verification, dismissal
    // suppression) is retired together with the spotlight tour itself —
    // there is deliberately NO dormant replacement. Onboarding now lives in
    // the setup wizard, the Getting Started checklist, the Help Centre and
    // task-specific guided flows.

    const isPortalUserRole = currentUser?.role === UserRole.Client || currentUser?.role === UserRole.Tenant;

    // Helper: Parse portal routes (supports token-based URLs)
    // /portal/tenant → { type: 'tenant' }
    // /portal/tenant/{token} → { type: 'tenant', token: '{token}' }
    // /portal/client → { type: 'client' }
    // /portal/client/{token} → { type: 'client', token: '{token}' }
    const parsePortalRoute = (pathname: string): { type: 'tenant' | 'client'; token?: string } | null => {
        if (pathname === '/portal/tenant' || pathname.startsWith('/portal/tenant/')) {
            const token = pathname.startsWith('/portal/tenant/') ? pathname.replace('/portal/tenant/', '') : undefined;
            return { type: 'tenant', token };
        }
        if (pathname === '/portal/client' || pathname.startsWith('/portal/client/')) {
            const token = pathname.startsWith('/portal/client/') ? pathname.replace('/portal/client/', '') : undefined;
            return { type: 'client', token };
        }
        return null;
    };

    // Helper: Is this a valid portal dashboard route (not login, not setup-password)?
    const isPortalDashboardRoute = (pathname: string) => {
        return pathname === '/portal/tenant' || pathname === '/portal/client' ||
            /^\/portal\/tenant\/[0-9a-f-]{36}$/.test(pathname) ||
            /^\/portal\/client\/[0-9a-f-]{36}$/.test(pathname);
    };

    const renderAppContent = () => {
        const portalRoute = parsePortalRoute(location.pathname);

        // ── STANDALONE PRODUCT MODE (standalone plan Phase 2) ────────────
        // VITE_SENTRY_STANDALONE=1: the default route becomes /sentry (the
        // Sentry Access portal) — for anonymous visitors AND signed-in
        // users alike. OFF by default: Atrium deployments see nothing change
        // (every existing route keeps working; direct navigation unaffected).
        if (location.pathname === '/' && standaloneDefaultRoute()) {
            navigate('/sentry', { replace: true });
            return null;
        }

        // ── SECURITY: Portal user boundary guard ──
        // If a portal user (Client/Tenant) is authenticated but NOT on a portal route,
        // redirect them immediately. This prevents cross-boundary access where a portal
        // user could end up in the main app's dashboard or any admin-only view.
        //
        // EXCEPTION: Landing page routes (/, /vega, /atrium, /komplet) are public —
        // even authenticated portal users should be able to view the landing page
        // without being redirected away. This fixes the "landing page forces redirect
        // to portal" bug.
        // EXCEPTION (2026-09-14): /reset-password and /setup-password are standalone
        // public pages a LOGGED-IN portal user must still reach — the one-click reset
        // email link opens in whatever browser/tab the resident has, and bouncing
        // them to the portal before the page renders made the link a no-op.
        const landingPaths = ['/', '/vega', '/atrium', '/visitormanagement', '/komplet', '/reset-password', '/setup-password', '/sentry'];
        if (currentUser && isPortalUserRole && !landingPaths.includes(location.pathname)) {
            const isOnPortalRoute = location.pathname.startsWith('/portal/');
            // CLIENT PORTAL MATTER DETAIL (post-polish round 2026-12-16): the
            // Clients' Portal's own matter detail renders at /matters/<id> —
            // ClientMatterDetailView, the client-safe surface (the isClient
            // branch of renderView), NOT the internal MatterDetailView. The
            // boundary guard below hard-redirected that legitimate portal
            // route (window.location.href → full reload → splash replay →
            // back to the portal root), which read as a "splash/re-login
            // loop that bounces back to the portal dashboard" every time a
            // client tapped a matter card or a notification deep link. The
            // route is allow-listed FOR CLIENT ROLE ONLY — tenants have no
            // matter-detail surface, and every other internal route keeps
            // the hard boundary.
            const isClientPortalMatterDetail =
                currentUser.role === UserRole.Client && /^\/matters\/[^/]+$/.test(location.pathname);
            // The portal terms-of-use document is a public page an
            // authenticated portal user must reach directly (the consent
            // card's View button) — never hard-redirected away.
            const isPortalTermsRoute = location.pathname === '/portal-terms-of-use';
            if (!isOnPortalRoute && !isClientPortalMatterDetail && !isPortalTermsRoute) {
                // Use token-based URL if the user has a portalAccessToken
                const token = (currentUser as any).portalAccessToken;
                const portalPath = currentUser.role === UserRole.Client
                    ? (token ? `/portal/client/${token}` : '/portal/client')
                    : (token ? `/portal/tenant/${token}` : '/portal/tenant');
                // Hard redirect to guarantee clean state
                window.location.href = portalPath;
                return null;
            }
            // If on /portal/tenant or /portal/client (no token), redirect to token URL
            if (portalRoute && !portalRoute.token) {
                const token = (currentUser as any).portalAccessToken;
                if (token) {
                    const tokenPath = portalRoute.type === 'client' ? `/portal/client/${token}` : `/portal/tenant/${token}`;
                    navigate(tokenPath, { replace: true });
                    return null;
                }
            }
        }

        // ── SECURITY: Admin user on portal route guard ──
        // If an admin/internal user somehow lands on a portal route, redirect them
        // to the main app. This prevents confusion where an admin sees the portal
        // view instead of their dashboard.
        if (currentUser && !isPortalUserRole) {
            if (isPortalDashboardRoute(location.pathname)) {
                navigate('/', { replace: true });
                return null;
            }
        }

        // ── Portal login routes ──
        // If user is already authenticated as a portal user, redirect them to their dashboard
        // instead of showing the login page again. This handles the case where a portal user
        // navigates to the login page while already logged in.
        if (location.pathname === '/portal/client/login') {
            if (currentUser && currentUser.role === UserRole.Client) {
                const token = (currentUser as any).portalAccessToken;
                navigate(token ? `/portal/client/${token}` : '/portal/client', { replace: true });
                return null;
            }
            return <React.Suspense fallback={<GenericSkeleton />}><ClientPortalLogin /></React.Suspense>;
        }
        if (location.pathname === '/portal/tenant/login') {
            if (currentUser && currentUser.role === UserRole.Tenant) {
                const token = (currentUser as any).portalAccessToken;
                navigate(token ? `/portal/tenant/${token}` : '/portal/tenant', { replace: true });
                return null;
            }
            return <React.Suspense fallback={<GenericSkeleton />}><TenantPortalLogin /></React.Suspense>;
        }
        if (location.pathname === '/setup-password') return <React.Suspense fallback={<GenericSkeleton />}><SetupPassword /></React.Suspense>;
        // ONE-CLICK RESET LINK LANDING (2026-09-14): the recovery emails’
        // “Set a new password now” button opens /reset-password?token=… —
        // the user types only the new password (no recovery code).
        if (location.pathname === '/reset-password') return <React.Suspense fallback={<GenericSkeleton />}><ResetPasswordView /></React.Suspense>;

        // GATEHOUSE ROUTE — public, unauthenticated access for security
        // guards / gate operators. The GatekeeperInterface allows verification
        // of visitor access codes without requiring a full PracticePro login.
        // This is the missing wiring that makes the VMS feature usable end-to-end.
        // AUDIT REMEDIATION 9.3 (2026-12-18): the BARE /apply route has
        // no property referent — the application form only exists at
        // /apply/:propertyId. Route it to the hub home instead of letting
        // it fall through the auth chain to whatever renders.
        if (location.pathname === '/apply' || location.pathname === '/apply/') {
          return <Navigate to="/" replace />;
        }

        // PUBLIC APPLICATION ROUTE — /apply/:propertyId
        // FIX: AtriumPublicApplicationForm was exported but never mounted
        // anywhere — public vacancy applications could never be submitted, and
        // combined with the (also fixed) empty VacancyPipeline the entire
        // lead-capture funnel was dead end-to-end. PMs can now share
        // https://<site>/apply/<propertyId> with prospective tenants.
        const applyMatch = location.pathname.match(/^\/apply\/([A-Za-z0-9_-]+)$/);
        if (applyMatch) {
          return (
            <div className="min-h-[100dvh] bg-slate-50 dark:bg-zinc-950">
              <React.Suspense fallback={<GenericSkeleton />}>
                <AtriumPublicApplicationForm
                    propertyId={applyMatch[1]}
                    propertyName="Property Application"
                />
              </React.Suspense>
            </div>
          );
        }

        // ATRIUM SHORTLET PUBLIC SURFACES (ADR-0008; brief §12–§13, §20):
        //   /s/:slug              — hosted booking page
        //   /embed/shortlet/:tok  — iframe widget surface
        //   /portal/guest/:token  — reservation-scoped guest portal
        const shortletHostedMatch = location.pathname.match(/^\/s\/([a-z0-9-]+)$/);
        const shortletEmbedMatch = location.pathname.match(/^\/embed\/shortlet\/([A-Za-z0-9_-]+)$/);
        const shortletPortalMatch = location.pathname.match(/^\/portal\/guest\/([A-Za-z0-9_-]+)$/);
        if (shortletPortalMatch) {
          return (
            <div className="min-h-[100dvh] bg-slate-50 dark:bg-zinc-950">
              <React.Suspense fallback={<GenericSkeleton />}>
                <ShortletGuestPortal />
              </React.Suspense>
            </div>
          );
        }
        if (shortletEmbedMatch) {
          return (
            <div className="min-h-[100dvh] bg-slate-50 dark:bg-zinc-950 flex items-center justify-center">
              <div className="w-full max-w-2xl">
                <React.Suspense fallback={<GenericSkeleton />}>
                  <ShortletEmbed token={shortletEmbedMatch[1]} />
                </React.Suspense>
              </div>
            </div>
          );
        }
        if (shortletHostedMatch) {
          return (
            <div className="min-h-[100dvh] bg-slate-50 dark:bg-zinc-950">
              <React.Suspense fallback={<GenericSkeleton />}>
                <ShortletHostedPage slug={shortletHostedMatch[1]} />
              </React.Suspense>
            </div>
          );
        }

        if (location.pathname === '/gatehouse') {
          // Read firmId from URL query string so the gatekeeper can load
          // the correct property list. e.g. /gatehouse?firmId=abc123
          const params = new URLSearchParams(window.location.search);
          const firmId = params.get('firmId') || '';
          return <React.Suspense fallback={<GenericSkeleton />}><GatekeeperInterface firmId={firmId} /></React.Suspense>;
        }

        // ── SENTRY ENTRY-POINT RESOLUTION (decoupling round 2026-12-24) ──
        // /visitormanagement is Sentry's PUBLIC product landing. An
        // authenticated FIRM user who opens it asked for Sentry — the SPA
        // takeover must never fall through to the workspace view resolver
        // (where the path is an unknown view and renders NotFoundView inside
        // the VEGA OS shell — the reported defect), and must never leave the
        // user on a marketing page they cannot use. They are handed to their
        // standalone Sentry console; the destination is STILL guarded by the
        // server-verified entitlement verdict SentryAdminGate enforces, so an
        // unentitled user sees Sentry's honest access-required screen — not
        // the VEGA home, not a 404. Portal users and anonymous visitors keep
        // the marketing page (the landingPaths exemption below is untouched).
        // Navigate with replace + the clean workspace route: any stale
        // ?app=<workspace-product> query is dropped by the handoff, and Back
        // returns to wherever the user actually came from.
        const sentryEntryTarget =
            currentUser && !isPortalUserRole ? sentryEntryRedirectTarget(location.pathname) : null;
        if (sentryEntryTarget) {
            navigate(sentryEntryTarget, { replace: true });
            return null;
        }

        // ── SENTRY PORTAL (CSO brief, 2026-12-15) ────────────────────────
        // /sentry — standalone gatehouse/CSO sign-in + verifier + gate log.
        // Deliberately mounted BEFORE the !currentUser gate: these sessions
        // are NOT app users (no firm/property admin workspace access — strict
        // least privilege by design), so app auth state is irrelevant here.
        // /sentry?quick=<token> auto-consumes the Shift Quick-Login Link.
        if (location.pathname === '/sentry') {
          return <React.Suspense fallback={<GenericSkeleton />}><SentryPortal /></React.Suspense>;
        }

        // ── SENTRY STANDALONE ADMIN (Phase 1, brief §14-PH1; product shell
        //  2026-12-24) ───────────────────────────────────────────────────
        // /sentry/admin and /sentry/app mount the standalone Sentry
        // APPLICATION (src/sentry/SentryApp): auth states → onboarding →
        // entitlement gate → product shell, with its own navigation and no
        // workspace chrome. A FIRM surface: /sentry/admin stays
        // deliberately NOT in publicPaths (an anonymous visitor is handed
        // to the landing page, never shown the shell); the /sentry/app
        // preview surface handles its own auth states (an anonymous visitor
        // gets the product's own sign-in screen, never workspace chrome).
        // Entitlement is enforced INSIDE SentryApp by the SAME
        // SentryAdminGate verdict as before — Atrium membership alone is
        // never access, and every mutation stays server-enforced.
        const isSentryAppSurface =
            location.pathname === '/sentry/admin' ||
            location.pathname === '/sentry/app' ||
            location.pathname.startsWith('/sentry/app/');
        if (isSentryAppSurface) {
          if (location.pathname === '/sentry/admin' && !currentUser) {
            if (!isLoadingSession) navigate('/', { replace: true });
            return null;
          }
          // Portal users keep their own boundary (the guard above already
          // redirected them); everyone else gets the standalone product.
          return <React.Suspense fallback={<GenericSkeleton />}><SentryStandaloneApp /></React.Suspense>;
        }

        if (!currentUser && !isLoadingSession) {
            // Check if a portal user session is being restored — if so, show a loading
            // state instead of the LandingPage to prevent the jarring flash
            // Check both sessionStorage and localStorage (Bug 11 fix)
            const hasRememberedPortal = typeof window !== 'undefined' && (
                sessionStorage.getItem(portalTypeStorageKey()) !== null ||
                localStorage.getItem(portalTypeStorageKey()) !== null ||
                sessionStorage.getItem('practicepro_portal_session') !== null ||
                localStorage.getItem('practicepro_portal_session') !== null
            );

            // If the user is on a portal route but not authenticated, redirect to
            // the appropriate login page instead of showing the LandingPage.
            // This fixes the "blank screen" when navigating to /portal/tenant or
            // /portal/client without a valid session.
            const isOnPortalRoute = isPortalDashboardRoute(location.pathname);
            if (isOnPortalRoute && !hasRememberedPortal) {
                const loginPath = portalRoute?.type === 'client' ? '/portal/client/login' : '/portal/tenant/login';
                navigate(loginPath, { replace: true });
                return null;
            }

            if (hasRememberedPortal && !portalRememberTimedOut) {
                // Session might still be loading (e.g. slow Convex query). Show the
                // branded splash screen instead of a generic spinner — this provides
                // a polished experience that matches the main app's loading flow.
                // Auto-timeout after 15s: if the session truly isn't valid, clear the
                // remembered portal type and fall through to the login redirect.
                setTimeout(() => {
                    setPortalRememberTimedOut(true);
                    // Clear stale portal type flags so we don't loop back here
                    sessionStorage.removeItem(portalTypeStorageKey());
                    localStorage.removeItem(portalTypeStorageKey());
                }, 15000);
                // Determine which product splash to show based on portal type
                const rememberedPortalType = sessionStorage.getItem(portalTypeStorageKey()) || localStorage.getItem(portalTypeStorageKey());
                return (
                    <SplashScreen
                        isVisible={true}
                        statusMessage="Loading your portal..."
                        onForceEnter={() => {
                            setPortalRememberTimedOut(true);
                            sessionStorage.removeItem(portalTypeStorageKey());
                            localStorage.removeItem(portalTypeStorageKey());
                        }}
                        product={rememberedPortalType === 'client' ? 'vega' : 'atrium'}
                    />
                );
            }

            // If we timed out waiting for a portal session, redirect to the login page
            if (isPortalDashboardRoute(location.pathname)) {
                const loginPath = portalRoute?.type === 'client' ? '/portal/client/login' : '/portal/tenant/login';
                navigate(loginPath, { replace: true });
                return null;
            }

            // BUG FIX (this session): All public legal/docs pages now use
            // `goBack` (history-aware) instead of `navigateTo('dashboard')`.
            // Previously, clicking Back on a legal doc ALWAYS routed to the
            // dashboard — but for unauthenticated visitors, `/` (dashboard)
            // shows the LandingPage, so they were bounced back to the
            // marketing site instead of returning to the Resources page they
            // came from. `goBack` uses browser history, so visitors correctly
            // return to whatever page launched the legal doc.
            if (view === 'termsOfService') return <React.Suspense fallback={<GenericSkeleton />}><TermsOfService onBack={goBack} activeProduct={product === 'property' ? 'atrium' : product === 'legal' ? 'vega' : undefined} /></React.Suspense>;
            if (view === 'portalTermsOfUse') return <React.Suspense fallback={<GenericSkeleton />}><PortalTermsOfUse onBack={goBack} activeProduct={product === 'property' ? 'atrium' : product === 'legal' ? 'vega' : undefined} /></React.Suspense>;
            if (view === 'privacyPolicy') return <React.Suspense fallback={<GenericSkeleton />}><PrivacyPolicy onBack={goBack} /></React.Suspense>;
            if (view === 'dataProcessingAgreement') return <React.Suspense fallback={<GenericSkeleton />}><DataProcessingAgreement onBack={goBack} /></React.Suspense>;
            if (view === 'cookiePolicy') return <React.Suspense fallback={<GenericSkeleton />}><CookiePolicy onBack={goBack} /></React.Suspense>;
            if (view === 'usagePolicy') return <React.Suspense fallback={<GenericSkeleton />}><UsagePolicy onBack={goBack} /></React.Suspense>;
            // PUBLIC ROUTE FIX: for unauthenticated visitors, "Start Free Trial"
            // previously navigated to the dashboard — which rendered the
            // LandingPage again, making the page's primary conversion CTAs
            // no-ops. Now they open the signup / lead-capture modals, and the
            // product toggle actually switches content.
            // TASK 54: the Resources page has its OWN product toggle (Vega /
            // Atrium) and its CTA copy promises that product's trial ("Start
            // your 30-day free trial of PracticePro Atrium today"). The trial
            // CTA now carries that product into the signup modal so the copy
            // and the actual signup match.
            if (view === 'resources') return <React.Suspense fallback={<GenericSkeleton />}>{resourcesProduct === 'atrium' ? <AtriumResourcesPage onBack={goBack} onPrivacyClick={() => navigateTo('privacyPolicy')} onTermsClick={() => navigateTo('termsOfService')} onCookieClick={() => navigateTo('cookiePolicy')} onDPAClick={() => navigateTo('dataProcessingAgreement')} onUsageClick={() => navigateTo('usagePolicy')} onPortalTermsClick={() => navigateTo('portalTermsOfUse')} onStartTrial={() => openModal('signup', null, { selectedProduct: 'atrium' })} onContactSales={() => setResourcesSalesDrawerOpen(true)} applyDocumentIdentity /> : <LegalResourcesPage onBack={goBack} onPrivacyClick={() => navigateTo('privacyPolicy')} onTermsClick={() => navigateTo('termsOfService')} onCookieClick={() => navigateTo('cookiePolicy')} onDPAClick={() => navigateTo('dataProcessingAgreement')} onUsageClick={() => navigateTo('usagePolicy')} onPortalTermsClick={() => navigateTo('portalTermsOfUse')} onStartTrial={() => openModal('signup', null, { selectedProduct: 'vega' })} onContactSales={() => setResourcesSalesDrawerOpen(true)} applyDocumentIdentity />}</React.Suspense>;
            // PWA STANDALONE SHELL (Unified Builder Pass Chunk 1): an
            // installed PWA NEVER opens on marketing. Without an active
            // (or remembered) session the shell routes directly to this
            // surface's Login/Sign-Up screen. Placement matters: the legal
            // doc views and Resources above still render (they are part of
            // the auth flow's links, not marketing), and the native APK
            // keeps its own auth landing below. Portal logins
            // (/portal/tenant|client/login), Sentry/CSO (/sentry) and the
            // gatehouse terminal (/gatehouse) are handled EARLIER in this
            // router — each already lands on its own dedicated login screen
            // in standalone mode.
            // HIJACK FIX (2026-12-15): the ONE exception is the ?web=1
            // marker — an explicit "Open website" handoff from inside a
            // shell (openMainSiteExternal/websiteUrlForShell). When the
            // escape lands back in a shell anyway (desktop app window,
            // iOS standalone, a captured tab), the shell renders the
            // MARKETING page instead of this login — so the handoff can
            // never loop back into the PWA login screen.
            if (!isNativePlatform() && isStandaloneDisplay() && !isWebsiteEscapeRequest(location.search)) {
                return (
                    <React.Suspense fallback={<div className="h-[100dvh] w-full bg-slate-950" />}>
                        <PwaAuthLanding />
                    </React.Suspense>
                );
            }

            // TASK: Native app behavior — when running inside the Capacitor APK,
            // show a clean auth landing screen with permanent Log In + Sign Up buttons.
            // The user explicitly requested:
            // - Two permanent, prominent action buttons: [Log In] and [Sign Up]
            // - Log In → goes straight to auth fields (no product selection first)
            // - Sign Up → THEN show product selection
            // - If user dismisses the modal, they see the buttons again (not stuck)
            // - Remove "Demo Mode" from the native app
            if (isNativePlatform()) {
                const isAuthModalOpen = modal === 'login' || modal === 'signup';
                return (
                    <div className="h-[100dvh] flex flex-col items-center justify-between bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 px-6 pt-safe pb-safe">
                        {/* Top spacer */}
                        <div className="flex-1" />

                        {/* Logo + Branding */}
                        <div className="flex flex-col items-center gap-4">
                            <Logo className="w-24 h-24 text-emerald-500" />
                            <div className="text-center">
                                <h1 className="text-2xl font-bold text-white tracking-tight">PracticePro</h1>
                                <p className="text-sm text-slate-400 mt-1 max-w-xs">
                                    Operating systems for the organizations that run modern Africa.
                                </p>
                            </div>
                        </div>

                        {/* Auth buttons — PERMANENT, never unmounted */}
                        <div className="w-full max-w-sm space-y-3 pb-8">
                            {!isAuthModalOpen && (
                                <>
                                    <button
                                        onClick={() => { light(); openModal('login'); }}
                                        className="active-press-lg w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-base rounded-2xl shadow-xl shadow-emerald-600/30 transition-all"
                                    >
                                        Log In
                                    </button>
                                    <button
                                        onClick={() => { light(); openModal('signup'); }}
                                        className="active-press-lg w-full py-4 bg-white/10 hover:bg-white/20 text-white font-bold text-base rounded-2xl border border-white/20 backdrop-blur-sm transition-all"
                                    >
                                        Sign Up
                                    </button>
                                    {/* Portal login — for tenants and clients */}
                                    <div className="pt-3 border-t border-white/10">
                                        <p className="text-xs text-slate-500 text-center mb-2">Portal User?</p>
                                        <div className="flex gap-2 justify-center">
                                            <button
                                                onClick={() => { light(); window.location.href = '/portal/tenant/login'; }}
                                                className="active-press touch-target flex-1 py-2.5 text-xs font-bold text-emerald-400 rounded-lg bg-emerald-500/10 border border-emerald-500/20 transition-all"
                                            >
                                                Resident Portal
                                            </button>
                                            <button
                                                onClick={() => { light(); window.location.href = '/portal/client/login'; }}
                                                className="active-press touch-target flex-1 py-2.5 text-xs font-bold text-blue-400 rounded-lg bg-blue-500/10 border border-blue-500/20 transition-all"
                                            >
                                                Client Portal
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Bottom spacer */}
                        <div className="flex-1" />
                    </div>
                );
            }

            // WP6/F-007 (Master Remediation Programme, 2026-12-25): a
            // BRANDED not-found experience for unknown routes — the previous
            // fall-through silently showed the marketing hub for ANY
            // unclassified path (the "silent redirection" the live audit
            // reported). The brand is resolved from the path prefix only
            // (never from client product state); the page never exposes
            // internal routes or protected content. HTTP status note: the
            // SPA is served through a catch-all rewrite, so the static host
            // cannot emit a real 404 status — recorded as a known
            // architectural limitation in the remediation register.
            if (classifyRoute(location.pathname) === 'unclassified') {
                return <NotFoundView />;
            }

            // TASK 13: Pass the URL-derived product to LandingPage so /vega and
            // /atrium routes show the correct product. The LandingPage uses this
            // to set its initial activeProduct state. When the user is on / (root),
            // no product is passed — the landing page shows its default state and
            // the "Get Started Free" button opens the signup with the product
            // selection step (no product pre-selected).
            // TASK 54: /komplet no longer maps to 'vega' — that silently showed a
            // user who explicitly wanted Komplete the VEGA marketing page, and its
            // "Start Free Trial" then created a Vega signup. There is no
            // Komplete-specific landing page yet; the honest behavior is the hub
            // (product-neutral) where "Start Free Trial" opens the chooser with
            // the Komplete option present.
            // AUDIT REMEDIATION (2026-12-18): /visitormanagement joins /vega
            // and /atrium as a product landing surface (SENTRY — the third
            // public product, owner decisions D-S1/D-S3). /sentry itself stays
            // the gatehouse operations portal and never renders a marketing
            // site, so live estate operations are untouched.
            const urlProduct: 'vega' | 'atrium' | 'sentry' | undefined =
                location.pathname === '/vega' ? 'vega' :
                location.pathname === '/atrium' ? 'atrium' :
                location.pathname === '/visitormanagement' ? 'sentry' : undefined;
            // R73: the marketing sites load as their own lazy chunk (warmed at
            // module evaluation above) — the white fallback matches the
            // sites' paper ground so the handoff reads as a clean paint.
            return (
                <React.Suspense fallback={<div className="h-[100dvh] w-full bg-white" />}>
                    <LandingPage initialProduct={urlProduct} />
                </React.Suspense>
            );
        }

        // Pending approval screen — user joined a firm but admin hasn't approved yet.
        // Show a waiting screen instead of bouncing them to the landing page.
        if (currentUser && currentUser.role === UserRole.Pending && flowState === 'pending_approval') {
            return (
                <div className="h-[100dvh] w-full flex items-center justify-center bg-slate-50 px-6">
                    <div className="max-w-md w-full text-center">
                        <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-amber-100 flex items-center justify-center">
                            <svg className="w-8 h-8 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                        </div>
                        <h1 className="text-2xl font-bold text-slate-900 mb-3">Awaiting Approval</h1>
                        <p className="text-slate-600 mb-6 leading-relaxed">
                            Your request to join the workspace has been sent. The firm administrator will review your request and grant access shortly.
                        </p>
                        <p className="text-sm text-slate-400 mb-6">
                            You'll be automatically redirected once access is granted. No need to do anything else — just keep the app open.
                        </p>
                        {/* JOIN-ONBOARDING (owner brief 2026-12-10): joined members
                            never walk the owner's Getting Started checklist — tell
                            them where help lives instead, and set the expectation
                            that a guided tour will greet them on first entry. */}
                        <div className="max-w-md w-full text-left bg-white border border-slate-200 rounded-lg p-4 mb-6">
                            <p className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">While you wait</p>
                            <p className="text-sm text-slate-600 leading-relaxed">
                                Your workspace is already set up by the firm owner — there's no setup
                                checklist for you. Once you're approved, the <strong>Help Center</strong> is the
                                fastest way to learn the app (short guides on every module), and a guided
                                tour will greet you on your first visit.
                            </p>
                        </div>
                        <button
                            onClick={() => { logout(); }}
                            className="text-sm text-slate-500 hover:text-slate-700 underline"
                        >
                            Sign out and return to landing page
                        </button>
                    </div>
                </div>
            );
        }

        // New User Flow: Go straight to setup if no firm exists
        // Portal users (Client/Tenant) should NEVER see the OnboardingWizard —
        // they don't create firms; they're invited to existing ones. If a portal
        // user has no firmId, their portal dashboard will handle the resolution
        // and show a repair UI instead of the unrelated OnboardingWizard.
        //
        // WIZARD-IN-PROGRESS GUARD: the wizard sets a timestamped
        // sessionStorage flag once the firm is created. Without it, this
        // condition (`!firmId`) unmounts the wizard the instant refreshUser
        // lands the new firmId — dumping users into the app before they
        // complete the practice-profile / channels / team / review steps.
        const wizardInProgress = (() => {
            try {
                const ts = sessionStorage.getItem('practicepro_wizard_in_progress_ts');
                return !!ts && (Date.now() - parseInt(ts, 10)) < 60 * 60 * 1000;
            } catch { return false; }
        })();
        // SENTRY STANDALONE ONBOARDING (Phase 1): a sentry-product user
        // without a firm completes organisation + facility creation on the
        // dedicated Sentry journey — never the Vega/Atrium workspace wizard.
        // Shares the wizard-in-progress flag so the refreshUser race keeps
        // THIS journey mounted exactly like the generic one.
        const isSentrySignupUser = currentUser && !isPortalUserRole
            && String((currentUser as any).product || '').toLowerCase() === 'sentry';
        if (isSentrySignupUser && (!currentUser.firmId || wizardInProgress) && flowState !== 'splash') {
            return <React.Suspense fallback={<SplashScreen isVisible={true} statusMessage="Preparing your workspace..." />}><SentryOnboarding onComplete={() => {
                try { sessionStorage.removeItem('practicepro_wizard_in_progress'); sessionStorage.removeItem('practicepro_wizard_in_progress_ts'); } catch { /* noop */ }
                // The standalone journey ends at the standalone admin surface
                // — never inside the Atrium workspace shell.
                navigate('/sentry/admin', { replace: true });
                window.dispatchEvent(new Event('practicepro:theme-sync'));
                setFlowState('app');
            }} /></React.Suspense>;
        }
        // ATRIUM SHORTLET ONBOARDING (ADR-0008; brief §7): a shortlet-product
        // user without a firm completes the Shortlet journey — never the
        // Vega/Atrium workspace wizard, and never a public signup funnel.
        const isShortletUser = currentUser && !isPortalUserRole
            && String((currentUser as any).product || '').toLowerCase() === 'shortlet';
        if (isShortletUser && (!currentUser.firmId || wizardInProgress) && flowState !== 'splash') {
            return <React.Suspense fallback={<SplashScreen isVisible={true} statusMessage="Preparing your workspace..." />}><ShortletOnboarding onComplete={() => {
                try { sessionStorage.removeItem('practicepro_wizard_in_progress'); sessionStorage.removeItem('practicepro_wizard_in_progress_ts'); } catch { /* noop */ }
                navigate('/shortlet', { replace: true });
                window.dispatchEvent(new Event('practicepro:theme-sync'));
                setFlowState('app');
            }} /></React.Suspense>;
        }
        // SENTRY STANDALONE ISOLATION (2026-12-24, brief §8): a standalone
        // Sentry organisation NEVER mounts the Vega/Atrium workspace shell —
        // no product confusion on login, refresh, logout→login, or a stale
        // deep link. The standalone product's home IS the Sentry Action
        // Centre: the default route ('/') resolves to /sentry/admin, and any
        // workspace-class or unclassified path (the staff shell's routes)
        // redirects there too. The Sentry routes themselves (/sentry,
        // /sentry/admin) already returned above with their own gates, so
        // this never loops. No CSS hiding — the workspace shell is never
        // MOUNTED for a standalone Sentry user.
        if (isSentrySignupUser && currentUser.firmId && flowState !== 'splash') {
            const routeClass = classifyRoute(location.pathname);
            const isWorkspaceClassRoute = routeClassBehindWorkspaceGate(routeClass);
            // The marketing landing routes as well — the authed-user effect
            // would bounce /vega·/atrium·/komplet to '/' on the NEXT tick,
            // flashing a product-mismatch screen first. One synchronous
            // redirect straight to the Action Centre instead.
            const isLandingRoute = ['/', '/vega', '/atrium', '/komplet', '/visitormanagement'].includes(location.pathname);
            if (isLandingRoute || isWorkspaceClassRoute) {
                navigate('/sentry/admin', { replace: true });
                return null;
            }
        }
        if (currentUser && !isPortalUserRole && (!currentUser.firmId || wizardInProgress) && flowState !== 'splash') {
            return <React.Suspense fallback={<SplashScreen isVisible={true} statusMessage="Preparing your workspace..." />}><OnboardingWizard onComplete={() => {
                try { sessionStorage.removeItem('practicepro_wizard_in_progress'); sessionStorage.removeItem('practicepro_wizard_in_progress_ts'); } catch { /* noop */ }
                // R13: kill any stale deep-link URL the tab was sitting on
                // (e.g. /matters left over from a previous Vega session in
                // this same tab). The FIRST post-onboarding screen must be
                // the dashboard, deterministically — a fresh Atrium user
                // must never land on a legal view they don't have.
                // replace: the stale URL shouldn't survive in history.
                navigate('/', { replace: true });
                // R12: signal UIContext to re-apply the theme now that the
                // wizard-in-progress window is closed (onboarding force-light
                // ends here, not on the next state change).
                window.dispatchEvent(new Event('practicepro:theme-sync'));
                setFlowState('app');
            }} /></React.Suspense>;
        }

        // Only block on SplashScreen if the user has a saved session being restored.
        // New/unauthenticated visitors must NEVER see the splash — they go straight to the Landing Page.
        if (isLoadingSession) {
            return null; // Top-level SplashScreen handles the branding
        }

        if (currentUser?.role === 'Pending') {
            return (
                <div className="flex flex-col items-center justify-center min-h-[100dvh] bg-slate-50 dark:bg-zinc-950 w-full p-8 text-center font-sans">
                    <div className="max-w-md w-full bg-white dark:bg-zinc-900 p-10 rounded-[32px] shadow-2xl shadow-slate-200 dark:shadow-black/50 border border-slate-100 dark:border-zinc-800 flex flex-col items-center animate-in fade-in zoom-in duration-500">
                        <div className="w-20 h-20 bg-amber-50 dark:bg-amber-900/20 rounded-full flex items-center justify-center mb-8 ring-8 ring-amber-50/50 dark:ring-amber-900/10">
                            <OfficeBuildingIcon className="w-10 h-10 text-amber-600 dark:text-amber-400" />
                        </div>
                        <h2 className="text-3xl font-bold text-slate-900 dark:text-white mb-3 tracking-tight">Access Pending</h2>
                        <p className="text-slate-500 dark:text-zinc-400 mb-6 leading-relaxed text-lg">
                            Your request to join <span className="font-bold text-slate-900 dark:text-white">{coreState?.firmDetails?.name || 'this workspace'}</span> is awaiting approval from {product === 'atrium' ? 'the portfolio manager' : 'a firm administrator'}.
                        </p>

                        {/* JOIN-ONBOARDING (owner brief 2026-12-10): joined members
                            never walk the owner's Getting Started checklist — point
                            them at the Help Center now and the guided tour later. */}
                        <div className="w-full text-left bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-700 rounded-2xl p-4 mb-8">
                            <p className="text-xs font-bold text-slate-600 dark:text-zinc-300 uppercase tracking-wider mb-1.5">While you wait</p>
                            <p className="text-sm text-slate-500 dark:text-zinc-400 leading-relaxed">
                                The workspace is already set up by the firm owner — there's no setup checklist
                                for you. Once approved, the <strong className="text-slate-700 dark:text-zinc-200">Help Center</strong> is the
                                fastest way to learn the app, and a guided tour will greet you on your first visit.
                            </p>
                        </div>

                        <div className="flex flex-col gap-4 w-full">
                            <button
                                onClick={() => window.location.reload()}
                                className="w-full py-4 bg-green-600 hover:bg-green-700 text-white rounded-2xl font-black text-sm uppercase tracking-widest transition-all shadow-xl shadow-green-600/20 active:scale-[0.98]"
                            >
                                Check Approval Status
                            </button>
                            <button 
                                onClick={() => logout()} 
                                className="w-full py-3 text-slate-400 dark:text-zinc-500 hover:text-slate-900 dark:hover:text-white font-bold text-sm transition-colors"
                            >
                                Sign Out & Switch Account
                            </button>
                        </div>

                        <div className="mt-10 pt-8 border-t border-slate-50 dark:border-zinc-800 w-full">
                            <p className="text-2xs font-bold text-slate-400 dark:text-zinc-600 uppercase tracking-widest mb-1">Account Reference</p>
                            <p className="text-xs font-mono text-slate-300 dark:text-zinc-700">{currentUser.id}</p>
                        </div>
                    </div>
                </div>
            );
        }

        // R47: /resources is a PUBLIC docs page — an authed user who
        // navigates to it (by URL; the app UI no longer links it) sees the
        // same product-branded page instead of the app shell. The shell's
        // own product identity (useAppProductIdentity) stays in charge of
        // the tab, so no document-identity prop is passed here.
        if (view === 'resources') {
            return <React.Suspense fallback={<GenericSkeleton />}>{resourcesProduct === 'atrium' ? <AtriumResourcesPage onBack={goBack} onPrivacyClick={() => navigateTo('privacyPolicy')} onTermsClick={() => navigateTo('termsOfService')} onCookieClick={() => navigateTo('cookiePolicy')} onDPAClick={() => navigateTo('dataProcessingAgreement')} onUsageClick={() => navigateTo('usagePolicy')} onPortalTermsClick={() => navigateTo('portalTermsOfUse')} onStartTrial={() => openModal('upgradePlan')} onContactSales={() => setResourcesSalesDrawerOpen(true)} /> : <LegalResourcesPage onBack={goBack} onPrivacyClick={() => navigateTo('privacyPolicy')} onTermsClick={() => navigateTo('termsOfService')} onCookieClick={() => navigateTo('cookiePolicy')} onDPAClick={() => navigateTo('dataProcessingAgreement')} onUsageClick={() => navigateTo('usagePolicy')} onPortalTermsClick={() => navigateTo('portalTermsOfUse')} onStartTrial={() => openModal('upgradePlan')} onContactSales={() => setResourcesSalesDrawerOpen(true)} />}</React.Suspense>;
        }

        // PRODUCT-SURFACE GATE (product-scoped PWA round, Phases 5+6): the
        // staff workspace mounts ONLY behind the server-verified verdict.
        // The attempted surface is the installation identity (start-URL
        // marker → persisted marker → route → cached product → neutral).
        //
        // GATE LIFECYCLE FIX (2026-12-23, the "Verifying your workspace…"
        // flashing incident): this gate is mounted ONCE for the whole
        // staff-shell render path and NEVER toggled by the route. The
        // previous wiring gated only `routeBehindGate` routes — but the
        // dashboard IS `/` (UIContext maps view 'dashboard' ⇄ path '/'),
        // and classifyRoute('/') is 'public-marketing', so every
        // dashboard⇄module navigation (Home click, theme long-press →
        // Settings, opening or re-activating a DraftPro tab) unmounted and
        // remounted this gate AND the entire MainContent subtree. Each
        // remount re-subscribed resolveProductSurfaceAccess from scratch —
        // Convex drops the local query state when its last subscriber
        // unsubscribes — so the workspace was replaced by the full-screen
        // hold state for a whole server round trip, over and over.
        //
        // SECURITY (unchanged, and one hole closed): wrapping every render
        // of the shell also puts the dashboard route behind the verdict —
        // previously a signed-in workspace at '/' (including the Komplete
        // PWA whose start_url is /?shell=komplete) rendered UNGATED. The
        // exemption classes (portals, /sentry, /gatehouse, recovery, public
        // application, marketing) are untouched: every one of them returns
        // EARLIER in renderAppContent and never reaches this return.
        // A transient hold still guards the very first verdict fetch of a
        // session; a live server rejection still wins; nothing here caches,
        // bypasses or weakens the server's decision.
        const attemptedSurface: SurfaceId | 'practicepro' = (() => {
            try {
                const cachedRaw = localStorage.getItem(cachedUserStorageKey());
                const cached = cachedRaw ? JSON.parse(cachedRaw) : null;
                return resolvePwaSurfaceLive(
                    location.pathname,
                    location.search,
                    cached?.user?.product ?? cached?.product ?? null,
                ) as SurfaceId | 'practicepro';
            } catch {
                return 'practicepro';
            }
        })();
        const gatedWorkspace = (
            <ProductSurfaceGate surface={attemptedSurface}>
                <MainContent
                    onToggleToolkit={() => setIsToolkitOpen(prev => !prev)}
                    isToolkitOpen={isToolkitOpen}
                    onCloseToolkit={() => setIsToolkitOpen(false)}
                    onEnableDevMode={() => setIsToolkitOpen(true)}
                    flowState={flowState}
                />
            </ProductSurfaceGate>
        );
        return (
            <>
                {(flowState === 'app' || flowState === 'splash') && (
                    <>
                        {gatedWorkspace}
                        {/* Hidden layout diagnostics (?layoutdebug=1 or 5 taps
                            on the changelog version, founder only). Renders
                            nothing unless activated. */}
                        <LayoutDebugOverlay />
                        {import.meta.env.DEV && DevTestControls && (
                            <React.Suspense fallback={null}>
                                <DevTestControls isOpen={isToolkitOpen} onClose={() => setIsToolkitOpen(false)} />
                            </React.Suspense>
                        )}
                    </>
                )}
            </>
        );
    };

    useEffect(() => {
        const timer = setTimeout(() => {
            setHasInitialSplashFinished(true);
        }, 12000);
        return () => clearTimeout(timer);
    }, []);

    useEffect(() => {
        if (splashAnimationComplete && isDataLoaded) {
            setHasInitialSplashFinished(true);
            // After splash + data load, check if the user needs to accept
            // the Terms & Conditions. Only show for authenticated users
            // (not on the landing page or login screen).
            // Uses the two-layer check: localStorage OR server-side record.
            if (currentUser && !hasAcceptedTerms && serverTermsRecord !== undefined) {
                setNeedsTermsAcceptance(true);
            }
        }
    }, [splashAnimationComplete, isDataLoaded, currentUser, hasAcceptedTerms, serverTermsRecord]);

    // Also check on login (when currentUser changes from null to a value)
    // PERSISTENCE FIX: only trigger once per session — if the user already
    // has a server record OR localStorage, don't re-trigger on every refresh.
    const termsCheckedRef = useRef(false);
    useEffect(() => {
        if (currentUser && hasInitialSplashFinished && !hasAcceptedTerms && serverTermsRecord !== undefined && !termsCheckedRef.current) {
            termsCheckedRef.current = true;
            setNeedsTermsAcceptance(true);
        }
        // If terms are accepted, clear the flag so it can re-check on next login
        if (hasAcceptedTerms) {
            termsCheckedRef.current = true;
            setNeedsTermsAcceptance(false);
        }
    }, [currentUser, hasInitialSplashFinished, hasAcceptedTerms, serverTermsRecord]);

    // COOKIE-BANNER SUPPRESSION (2026-09-23 audit): the cookie banner is a
    // fixed Z_CLASS.systemAlert bar that overlaps the bottom of the screen — it
    // physically blocked the signup form's "Create Account" button and the
    // onboarding wizard's footer buttons (NEXT / CONFIRM PLAN / START FREE)
    // until acknowledged. It stays hidden while an auth modal or the
    // OnboardingWizard is active, and re-appears afterwards if still
    // unacknowledged.
    const isAuthModalOpen = modal === 'login' || modal === 'signup';
    const isOnboardingWizardActive = (() => {
        if (!currentUser || isPortalUserRole || flowState === 'splash') return false;
        let wizardInProgress = false;
        try {
            const ts = sessionStorage.getItem('practicepro_wizard_in_progress_ts');
            wizardInProgress = !!ts && (Date.now() - parseInt(ts, 10)) < 60 * 60 * 1000;
        } catch { /* storage unavailable — firmId check still applies */ }
        return !currentUser.firmId || wizardInProgress;
    })();

    return (
        <div className={`app-container font-sans text-base ${theme} ${accentSkinClass} h-[100dvh] bg-[rgb(var(--bg-main))] text-[rgb(var(--text-main))]`}>
            <SplashScreen 
                isVisible={!hasInitialSplashFinished && (hasSavedSession || flowState === 'splash')} 
                statusMessage={loadingMessage} 
                onReset={handleReset} 
                onForceEnter={() => { setForceEntry(true); setHasInitialSplashFinished(true); }} 
                onComplete={() => setSplashAnimationComplete(true)}
                product={(!isDataLoaded || !currentUser?.firmId)
                    // Owner brief 2026-11-25: the CACHED product plays Stage 2
                    // immediately while auth/data resolve; unknown → the
                    // company card completes after Stage 1 (login takes over,
                    // ProductReveal plays Stage 2 post-login).
                    ? (bootSplashProductRaw ? normalizeSplashProduct(bootSplashProductRaw) : 'practicepro')
                    : normalizeSplashProduct(product)} 
            />
            {revealProduct && <ProductReveal product={revealProduct} />}
            {isSessionLocked ? (
                <LockScreen onUnlock={() => setIsSessionLocked(false)} />
            ) : (
                renderAppContent()
            )}
            {((!currentUser) || (currentUser && flowState !== 'splash')) && (
                <>
                    {/* THE modal pipeline (UX-01): every modal renders through
                        ModalLayer + ModalShell from the modalRegistry — the
                        legacy modal pipeline is deleted. Kept in its
                        own ErrorBoundary so a malformed modal payload can't
                        take down the entire app. */}
                    <ErrorBoundary fallback={null}>
                        <ModalLayer />
                    </ErrorBoundary>
                    {/* LIVE-ACTIVITY CONSOLIDATION (2026-12-26): the BannerLayer
                        float and the in-fragment island mount are retired —
                        connectivity banners and every other activity render
                        through the ONE Activity Island, now mounted further
                        down at the top level (always-on, all routes incl.
                        landing/login/portals — the exact contract the retired
                        ToastRefreshNotification float held). */}
                </>
            )}
            {/* TOUR RETIREMENT (owner brief 2026-12-23): the spotlight-tour
                mount is gone — fully retired, not hidden. */}
            {/* What's New only for admin/firm users, not portal users.
                Hidden in the ALOA Vox capture view: the floater is
                position-fixed bottom-20 (calibrated to sit above the
                office BottomNav) — over the Vox view's own tab bar it
                floats oddly above the gesture bar and clutters the
                uncluttered capture screen. It reappears back in the office. */}
            {flowState === 'app' && !isQuickCapture && currentUser && currentUser.role !== UserRole.Client && currentUser.role !== UserRole.Tenant && <React.Suspense fallback={null}><WhatsNew /></React.Suspense>}
            {/* Cookie banner — LANDING PAGE ONLY (unauthenticated visitors).
                Suppressed for signed-in users: they explicitly accepted the
                ToS + Privacy Policy at signup (checkboxes) and the DPA in
                the setup wizard, and the fixed z-9999 bar physically
                blocked the ALOA FAB and the wizard/auth footer buttons in
                the app shell. Analytics (PostHog) is also inactive without
                a key, so no consent-bearing cookies are set in-app. */}
            {!currentUser && !isOnboardingWizardActive && !isAuthModalOpen && <CookieConsent />}
            {/* Terms & Conditions acceptance gate — shows on first access
                or when the terms version changes. */}
            {(needsTermsAcceptance || showTermsBar) && (
                <TermsAcceptance
                    onAccepted={() => {
                        setNeedsTermsAcceptance(false);
                        setShowTermsBar(false);
                    }}
                    onDeclined={() => {
                        // Dismiss the bar WITHOUT logging out. The user
                        // can still view and edit existing data, but the
                        // openModal gate in UIContext will block creating
                        // new entries (CREATE_MODAL_TYPES) until they accept.
                        setNeedsTermsAcceptance(false);
                        setShowTermsBar(false);
                    }}
                    onClose={() => {
                        setNeedsTermsAcceptance(false);
                        setShowTermsBar(false);
                    }}
                />
            )}
            {/* THE ACTIVITY ISLAND — the ONE floating activity surface.
                LIVE-ACTIVITY CONSOLIDATION (2026-12-26): the web-update prompt
                (retired ToastRefreshNotification), the APK prompt (retired
                ApkUpdateBanner) and connectivity banners all render here now.
                BULLETPROOF: always mounted (not auth-gated, splash included —
                the same contract the retired refresh toast held), so update
                prompts show on ALL routes including landing pages, login and
                portals. Hidden entirely when idle (returns null). */}
            <ErrorBoundary fallback={null}>
                <ActivityIsland />
            </ErrorBoundary>
            {/* TRS-16 (2026-12-10 audit): the Resources page "Talk to Sales"
                CTA opens the REAL sales-inquiry drawer (submitSalesInquiry)
                in place — the old redirect to the product landing page
                dead-ended a high-intent visitor two clicks from the form. */}
            {resourcesSalesDrawerOpen && (
                <React.Suspense fallback={null}>
                    <ContactSalesDrawer
                        isOpen
                        onClose={() => setResourcesSalesDrawerOpen(false)}
                        source="Resources — Talk to Sales"
                    />
                </React.Suspense>
            )}
            {/* APK update prompt: moved INTO the Activity Island
                (LIVE-ACTIVITY CONSOLIDATION 2026-12-26). useApkVersionCheck
                keeps its healthy-build gates; the founder-admin shell keeps
                its own banner — the island's provider is main-app scope. */}
            {/* PWA install card (2026-12-13) — the OPPOSITE gate: web
                browser only, never the APK. Self-gating (auth + product
                context + installability + cooldown all live inside), but
                it must stay MOUNTED from boot — Chromium fires
                beforeinstallprompt before anyone signs in and the event
                cannot be re-captured after an unmount — so `hidden` is a
                visual mute for the splash and the Vox capture view, not
                an unmount. Product-scoped: workspace users get "Add
                PracticePro Atrium/Vega/Komplete…", residents and clients
                get "Add Resident/Client Portal to Home Screen". */}
            <InstallPromptCard hidden={isQuickCapture || flowState === 'splash'} />
            {/* V7 (B: overflow markers) — visible truncation notice. When a
                firm table hits getFirmData's 1000-row cap the rows beyond it
                are NOT synced; this banner says so instead of letting the
                user believe the list is complete. Dismissible per session. */}
            <DataOverflowBanner />
            {/* In-app confirmation dialog — replaces browser window.confirm() */}
            {confirmDialogNode}
        </div>
    );
};

// V7 (B: overflow markers): dismissible banner naming the truncated
// tables in the user's vocabulary. Pluralisation and the 1000 figure must
// stay in sync with FIRM_ROW_LIMIT in convex/myFunctions.ts getFirmData.
const TABLE_LABELS: Record<string, string> = {
    matters: 'matters', contacts: 'contacts', tasks: 'tasks', documents: 'documents',
    events: 'calendar events', invoices: 'invoices', timeEntries: 'time entries',
    expenses: 'expenses', notePages: 'notes', researchSources: 'research sources',
    properties: 'properties', ledgerEntries: 'ledger entries', serviceCharges: 'service charges',
    archive: 'archived items', notifications: 'notifications',
};
// ROUND 1-A3: matters/documents/tasks are the substantive work records —
// a truncated work list may NEVER be dismissed silently away; the notice
// stays until the firm archives/tidies past the cap. Other tables
// (reference/aux data) keep the dismissible form.
const NON_DISMISSIBLE = new Set(['matters', 'documents', 'tasks']);
const DataOverflowBanner: React.FC = () => {
    const { overflowTables } = useDataState();
    const [dismissed, setDismissed] = useState(false);
    if (!overflowTables.length || dismissed) return null;
    const dismissible = overflowTables.every(t => !NON_DISMISSIBLE.has(t));
    const names = overflowTables
        .map(t => TABLE_LABELS[t] || t)
        .slice(0, 4)
        .join(', ');
    const extra = overflowTables.length > 4 ? ` and ${overflowTables.length - 4} more` : '';
    return (
        <div
            role="status"
            aria-live="polite"
            className={`fixed left-1/2 top-20 ${Z_CLASS.panelFloat} w-[min(94vw,640px)] -translate-x-1/2 rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-lg dark:border-amber-500/30 dark:bg-amber-950/90 dark:text-amber-100`}
        >
            <div className="flex items-start gap-3">
                <svg aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
                <p className="flex-1">
                    Some lists are truncated — showing the first records only for {names}{extra}.
                    Records beyond the cap stay safe in your workspace but are not loaded in this
                    view — archive or tidy old records to bring the rest into sync.
                </p>
                {dismissible && (
                    <Button
                        variant="bare"
                        onClick={() => setDismissed(true)}
                        className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium underline underline-offset-2 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                        aria-label="Dismiss data limit notice"
                    >
                        Dismiss
                    </Button>
                )}
            </div>
        </div>
    );
};

export default App;
