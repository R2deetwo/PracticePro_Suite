/**
 * SecurityAccessView — the VMS (SentryPass) surface for firm admins.
 *
 * ENTITLEMENT GATING (2026-11-27): VMS access is a paid + founder-approved
 * add-on. The capability lives on the workspace record (firms.vmsEnabled /
 * firms.vmsRequestStatus) and is enforced server-side by
 * assertVmsEntitlement (convex/visitorManagement.ts) on every VMS query and
 * mutation. This view renders the matching screen per product:
 *
 *   • Vega (legal-only)      → Forbidden — VMS is not applicable.
 *   • Komplete (unified)     → excluded by default; tailored Request Access
 *                             screen (VMS is built for dedicated facilities/
 *                             estate-management teams; requests still welcome
 *                             from firms that manage physical estate security).
 *   • Atrium (property)     → approval-required PAID add-on: the paywall
 *                             (annual pricing / tier details) + Request
 *                             Access form; founder approval unlocks it.
 *   • vmsEnabled === true   → the live panels (Sentry reports, gatehouse
 *                             stations, staff passes, SentryPass portal/CSO).
 *
 * SETTINGS = CONFIG, HELP = ARCHITECTURE (owner brief 2026-12-15, second
 * pass): this page keeps ONLY the actionable controls — the four
 * collapsible DisclosureGroups (Sentry Reports, Gatehouse Stations, Staff
 * Passes, SentryPass Portal/CSO). The architecture / "how it works"
 * reference — pillars, rollout steps, privacy notes and the platform
 * overview — moved to the Help Center (HelpView → Security & Access
 * Architecture, the LAST topic); a single concise HelpLinkRow deep-links
 * to it from here.
 */
import React from 'react';
import { Shield, KeyRound, Building2, ClipboardList, Ban, CheckCircle2, Clock } from 'lucide-react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Button, Input, Textarea } from './ui';
import { DisclosureGroup, HelpLinkRow } from './ui';
import { useAuth } from '../contexts/AuthContext';
import { useProduct } from '../contexts/ProductContext';
import { useUI } from '../contexts/UIContext';
import { SentryReportsPanel } from './settings/SentryReportsPanel';
import { GatehouseAccountsPanel } from './settings/GatehouseAccountsPanel';
import { StaffPassesPanel } from './settings/StaffPassesPanel';
// SENTRY PORTAL (CSO brief, 2026-12-15): per-estate CSO assignment +
// rotating gatehouse credentials (identity + password + quick-login
// links) + the rotation schedule + Cycle-Now.
import { SentryCsoPanel } from './settings/SentryCsoPanel';

interface SecurityAccessViewProps {
  onBack?: () => void;
}

// ─── Vega: hard Forbidden screen ───────────────────────────────────────
const VmsForbiddenScreen: React.FC<{ onBack?: () => void }> = ({ onBack }) => (
  <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
    <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-6 sm:p-8 text-center shadow-sm">
      <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-700 flex items-center justify-center mx-auto mb-4">
        <Ban className="w-7 h-7 text-slate-400 dark:text-zinc-500" />
      </div>
      <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mb-2">VMS (SentryPass) is not available on this workspace</h2>
      <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed max-w-xl mx-auto mb-6">
        SentryPass is an Atrium estate-operations add-on — visitor access codes, gatehouse
        verification, and estate security reporting. It is not applicable to legal-only (Vega)
        workspaces, so the section is hidden from navigation and direct routes are rejected on
        the backend as well.
      </p>
      {onBack && (
        <Button variant="secondary" size="md" onClick={onBack}>
          Go back
        </Button>
      )}
    </div>
  </div>
);

// ─── Request Access: the lightweight qualification form ────────────────
// 2–3 quick questions per the founder-review flow: Property/Estate Name,
// Approximate Number of Units/Gates, Brief Use Case.
const VmsRequestAccessForm: React.FC<{
  productMode: 'property' | 'unified';
  onSubmit: (form: { estateName: string; unitCount: string; useCase: string }) => Promise<void>;
  busy: boolean;
  error: string | null;
}> = ({ productMode, onSubmit, busy, error }) => {
  const [estateName, setEstateName] = React.useState('');
  const [unitCount, setUnitCount] = React.useState('');
  const [useCase, setUseCase] = React.useState('');
  const isAtrium = productMode === 'property';

  return (
    <form
      className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 sm:p-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        onSubmit({ estateName: estateName.trim(), unitCount: unitCount.trim(), useCase: useCase.trim() });
      }}
    >
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
          <ClipboardList className="w-4 h-4 text-primary-500" />
          Request VMS access
        </h3>
        <p className="text-2xs sm:text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
          {isAtrium
            ? 'Three quick questions — the founder reviews each estate and follows up with activation and pricing details.'
            : 'Three quick questions — the founder reviews each request and follows up with a message.'}
        </p>
      </div>
      <Input
        label="Property / Estate Name"
        placeholder="e.g. Lekki Gardens Estate, Phase 2"
        value={estateName}
        onChange={(e) => setEstateName(e.target.value)}
        required
        maxLength={120}
        containerClassName=""
      />
      <Input
        label="Approximate Number of Units / Gates"
        placeholder="e.g. 120 units across 2 gates"
        value={unitCount}
        onChange={(e) => setUnitCount(e.target.value)}
        required
        maxLength={60}
      />
      <Textarea
        label="Brief Use Case"
        placeholder={
          isAtrium
            ? 'e.g. We manage 3 gated estates and need verifiable visitor codes at the main gates.'
            : 'e.g. Alongside legal work we manage physical estate security for two gated properties.'
        }
        value={useCase}
        onChange={(e) => setUseCase(e.target.value)}
        required
        maxLength={600}
        rows={3}
      />
      {error && (
        <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">{error}</p>
      )}
      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-2xs text-slate-400 dark:text-zinc-500 hidden sm:block">
          Submitted to the founder for review — you'll be notified in-app and by email.
        </p>
        <Button type="submit" variant="primary" size="md" loading={busy} className="flex-shrink-0">
          {busy ? 'Submitting…' : 'Submit Request'}
        </Button>
      </div>
    </form>
  );
};

// ─── Standalone Sentry entitlement screens (2026-12-24 repair) ─────────
// SENTRY STANDALONE (brief §7): a standalone Sentry Access organisation
// (product 'sentry') NEVER sees the Vega Forbidden card and NEVER sees the
// Atrium add-on paywall. When its entitlement is missing/expired it gets
// the SENTRY-specific renewal screen — the organisation's estates, hosts
// and gate history are safe, and the subscription action points at its own
// Plans & billing surface (never an Atrium upgrade screen).
export const SentryEntitlementScreen: React.FC<{
  /** 'renewal' = trial expired / no entitlement; 'capability' = the org
   *  exists but its Sentry capability flag is off (support/repair path). */
  variant: 'renewal' | 'capability';
  /** The exact trial-expiry timestamp (server-authoritative), when known. */
  trialEndsAt?: number | null;
  onBack?: () => void;
}> = ({ variant, trialEndsAt, onBack }) => {
  const goToPlans = () => {
    // The standalone admin surface keeps Plans & billing OUTSIDE the gate,
    // so the renewal action always has a live target there.
    const el = typeof document !== 'undefined' ? document.getElementById('sentry-admin-plan') : null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.location.href = '/sentry/admin#sentry-admin-plan';
    }
  };
  const expiredOn = trialEndsAt
    ? new Date(trialEndsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-6 sm:p-8 text-center shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-950 flex items-center justify-center mx-auto mb-4">
          <Shield className="w-7 h-7 text-white" />
        </div>
        <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mb-2">
          {variant === 'capability'
            ? 'Sentry access is not active on this organisation'
            : 'Your Sentry trial has ended'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed max-w-xl mx-auto mb-6">
          {variant === 'capability'
            ? 'This standalone Sentry organisation does not currently hold an active Sentry entitlement. Your estates, hosts, gate history and settings are safe — subscribe from Plans & billing below, or contact support.'
            : `Your 30-day Sentry trial ended${expiredOn ? ` on ${expiredOn}` : ''}. To keep verifying visitors at the gate, subscribe from Plans & billing — your estates, hosts and gate history are safe and everything resumes the moment a plan is active.`}
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Button variant="primary" size="md" onClick={goToPlans}>
            Go to Plans & billing
          </Button>
          {onBack && (
            <Button variant="secondary" size="md" onClick={onBack}>
              Go back
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── The gated hub: paywall / request / pending / declined / enabled ───
// SENTRY STANDALONE PHASE 1: exported (was module-private) so the standalone
// Sentry admin surface (/sentry/admin) reuses the EXACT gate — state query,
// entitlement screens, paywall — instead of a parallel copy. Nothing else
// changed; the in-workspace rendering is untouched.
export const VmsAccessGate: React.FC<{
  onBack?: () => void;
  children: React.ReactNode; // the entitled docs body
}> = ({ onBack, children }) => {
  const { currentUser, bearerToken } = useAuth();
  const { hasPropertyFeatures } = useProduct();
  const firmId = currentUser?.firmId || '';
  const sessionToken = bearerToken ?? undefined;
  const userEmail = currentUser?.email;

  const state = useQuery(
    api.myFunctions.getVmsAccessState,
    firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip'
  ) as any;

  const submitRequest = useMutation(api.myFunctions.submitVmsAccessRequest);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [justSubmitted, setJustSubmitted] = React.useState(false);

  // No firm on the account (or still resolving) — nothing to gate on yet.
  if (!firmId || !hasPropertyFeatures || state === undefined) {
    if (hasPropertyFeatures && firmId && state === undefined) {
      // Loading the entitlement state.
      return (
        <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-4 animate-pulse">
            <div className="h-8 w-64 bg-slate-200 dark:bg-zinc-700 rounded" />
            <div className="h-40 bg-slate-100 dark:bg-zinc-800/60 rounded-2xl" />
          </div>
        </div>
      );
    }
    // Legal-only product (or no firm context) — VMS is not applicable.
    return (
      <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
        <VmsForbiddenScreen onBack={onBack} />
      </div>
    );
  }

  // SENTRY STANDALONE (2026-12-24 repair — the incident's exact failing
  // step): the standalone Sentry Access organisation is its OWN product.
  // The server now classifies it productMode 'sentry' (previously 'sentry'
  // fell through to "legal" and a fully-provisioned trial org was shown the
  // Vega Forbidden card). Standalone rules: the trial/plan blob entitles on
  // its own — no ATRIUM add-on, no ATRIUM paywall, no VEGA forbidden card.
  if (state?.productMode === 'sentry') {
    // ENTITLED — the full docs + live panels (the same verdict the hard
    // server gate enforces on every Sentry call).
    if (state?.vmsEnabled === true) {
      return <>{children}</>;
    }
    // Entitlement lost (trial expired with no subscription, or the
    // capability flag is off): the SENTRY-specific screen — never the
    // Atrium add-on message, never the Vega legal-only error.
    const se = state?.sentryEntitlement || null;
    const source = String(se?.source || 'none');
    return (
      <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
        <SentryEntitlementScreen
          variant={source === 'none' ? 'renewal' : 'capability'}
          trialEndsAt={se?.trialEndsAt ?? null}
          onBack={onBack}
        />
      </div>
    );
  }

  // Vega (defense-in-depth — the query returns productMode 'legal').
  if (state?.productMode === 'legal') {
    return (
      <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
        <VmsForbiddenScreen onBack={onBack} />
      </div>
    );
  }

  // ENTITLED — the full docs + live panels.
  if (state?.vmsEnabled === true) {
    return <>{children}</>;
  }

  // ─── Not enabled: paywall (Atrium) / tailored notice (Komplete) ────
  const isAtrium = state?.productMode === 'property';
  const requestStatus: string = state?.vmsRequestStatus || 'none';
  const request = state?.vmsRequest || null;

  const handleSubmit = async (form: { estateName: string; unitCount: string; useCase: string }) => {
    if (!firmId || !userEmail) return;
    setBusy(true);
    setError(null);
    try {
      await submitRequest({ firmId, userEmail, sessionToken, ...form });
      setJustSubmitted(true);
    } catch (e: any) {
      setError(e?.message || 'Failed to submit the request. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
      {/* Header */}
      <div className="sticky top-0 z-30 glass border-b border-slate-200 dark:border-zinc-700 shadow-sm">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center gap-3">
          {onBack && (
            <Button
              variant="bare"
              size="sm"
              iconOnly
              aria-label="Back"
              onClick={onBack}
              className="p-2 rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </Button>
          )}
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              VMS (SentryPass)
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 mt-0.5">
              Visitor access codes · Gatehouse verification · Estate security reports
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* PENDING — request received, under founder review */}
        {(justSubmitted || requestStatus === 'pending') && !error && (
          <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-amber-200 dark:border-amber-900/40 p-5 sm:p-6 shadow-sm">
            <div className="flex items-start gap-3 mb-3">
              <div className="p-2 bg-amber-100 dark:bg-amber-900/30 rounded-lg flex-shrink-0">
                <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">Request received — under founder review</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2 leading-relaxed">
                  {isAtrium
                    ? 'Your request to enable VMS (SentryPass) has been received. The founder will review your estate details and follow up shortly with activation and pricing details.'
                    : 'VMS (SentryPass) is typically reserved for dedicated facilities and estate management teams rather than Komplete workspaces — however, we\u2019ve logged your request and you\u2019ll receive a message from the founder shortly.'}
                </p>
              </div>
            </div>
            {request && (
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-700/60 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider mb-1">Property / Estate</p>
                  <p className="text-sm text-slate-700 dark:text-zinc-300">{request.estateName}</p>
                </div>
                <div>
                  <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider mb-1">Units / Gates</p>
                  <p className="text-sm text-slate-700 dark:text-zinc-300">{request.unitCount}</p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider mb-1">Use Case</p>
                  <p className="text-sm text-slate-700 dark:text-zinc-300">{request.useCase}</p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider mb-1">Submitted</p>
                  <p className="text-sm text-slate-700 dark:text-zinc-300">
                    {request.requestedAt ? new Date(request.requestedAt).toLocaleString() : '—'}
                    {request.requestedBy ? ` · ${request.requestedBy}` : ''}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* DECLINED — honest state + re-request path */}
        {requestStatus === 'declined' && !justSubmitted && (
          <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-rose-200 dark:border-rose-900/40 p-5 sm:p-6 shadow-sm">
            <h3 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base mb-2">Request not approved at this time</h3>
            <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed">
              The founder declined this workspace\u2019s VMS request.
              {request?.decisionNote ? ` Note: ${request.decisionNote}` : ''} You can submit a
              new request below if your estate operations change.
            </p>
          </div>
        )}

        {/* PAYWALL — Atrium only: approval-required paid add-on */}
        {isAtrium && requestStatus !== 'pending' && !justSubmitted && (
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 dark:from-black dark:to-zinc-950 text-white rounded-2xl p-6 shadow-xl">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-md bg-white/15 flex items-center justify-center flex-shrink-0">
                <Shield className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <h2 className="text-lg font-bold">VMS (SentryPass) — Estate Operations Add-On</h2>
                  <span className="text-2xs font-bold bg-emerald-400/90 text-slate-900 px-2 py-0.5 rounded uppercase tracking-wider">Self-serve trial</span>
                </div>
                <p className="text-sm text-white/85 leading-relaxed mb-4">
                  Verifiable 6-digit visitor codes generated by residents, verified at the gatehouse
                  terminal, with full audit trail, staff passes, and Sentry security reports. A
                  separately-billed monthly add-on for Atrium workspaces: start the 30-day free trial
                  yourself from Settings → Subscription, no approval step and no card — or use the
                  request path below if you want a guided setup.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-white/10 rounded-lg p-4">
                    <p className="text-2xs font-bold text-white/60 uppercase tracking-wider mb-1">Standard estates</p>
                    <p className="text-xl font-black">₦7,500<span className="text-sm font-normal text-white/70">/month</span></p>
                    <p className="text-2xs text-white/60 mt-1">₦90,000/yr equivalent · up to 50 units</p>
                  </div>
                  <div className="bg-white/10 rounded-lg p-4">
                    <p className="text-2xs font-bold text-white/60 uppercase tracking-wider mb-1">Large / multi-estate</p>
                    <p className="text-xl font-black">Custom quote</p>
                    <p className="text-2xs text-white/60 mt-1">Per estate/unit tier · arranged with the founder</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* KOMPLETE tailored notice — excluded by default, request still possible */}
        {!isAtrium && requestStatus !== 'pending' && !justSubmitted && (
          <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 sm:p-6 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-sky-100 dark:bg-sky-900/30 rounded-lg flex-shrink-0">
                <Building2 className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">An estate-operations add-on — not part of Komplete</h3>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2 leading-relaxed">
                  VMS (SentryPass) is designed for dedicated facilities and estate-management
                  teams — resident-generated visitor codes verified at staffed gates — rather than
                  standard legal-property practice, so it is excluded from Komplete by default. If
                  your firm directly manages physical estate security, you can still request it:
                  the founder reviews each case and follows up personally.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* The form — shown unless a request is already pending (or just submitted) */}
        {requestStatus !== 'pending' && (
          <VmsRequestAccessForm productMode={isAtrium ? 'property' : 'unified'} onSubmit={handleSubmit} busy={busy} error={error} />
        )}

        {/* What's inside — shared feature recap for both products */}
        <div className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 p-5 sm:p-6 shadow-sm">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm mb-3">What\u2019s inside once activated</h3>
          <ul className="space-y-2">
            {[
              'Residents generate cryptographically-secure 6-digit visitor codes with configurable validity (2–24h) and a 30-min grace period.',
              'Gatehouse terminal (no login needed) verifies codes at the gate — optionally locked to a provisioned station PIN.',
              'Staff passes with gate check-in/check-out attendance logs for workers and service personnel.',
              'Sentry reports: daily visitor log, on-site occupancy, historical records, and denied-entry security reports.',
            ].map((line) => (
              <li key={line} className="flex items-start gap-2 text-sm text-slate-600 dark:text-zinc-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};

const SecurityAccessView: React.FC<SecurityAccessViewProps> = ({ onBack }) => {
  const { navigateTo } = useUI();

  return (
    // ENTITLEMENT GATE (2026-11-27): the body below is the entitled
    // live-panels view — VmsAccessGate renders the Forbidden / paywall /
    // request / pending screens for workspaces without vmsEnabled.
    <VmsAccessGate onBack={onBack}>
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-zinc-900 pb-20">
      {/* Header */}
      <div className="sticky top-0 z-30 glass border-b border-slate-200 dark:border-zinc-700 shadow-sm">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2 rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
              aria-label="Back"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Security & Access
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 mt-0.5">
              Sentry reports, gatehouse stations, staff passes and the SentryPass portal
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        {/* ── THE CONTROLS (owner brief 2026-12-15, second pass) ── the four
            actionable, configurable surfaces, each a COLLAPSED accordion so
            the page stays compact. The controls inside each panel are
            unchanged. The architecture / "how it works" reference lives in
            the Help Center (see the HelpLinkRow at the bottom). */}

        {/* ROUND SENTRY 5: the live §5 report suite (daily / on-site /
            historical / security). Each pull is authenticated and
            audit-logged before the data is returned. */}
        <DisclosureGroup
          title="Sentry Reports"
          description="Daily logs · on-site · historical access · security denials — every pull audit-logged"
          icon={<span className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-400"><ClipboardList className="h-4 w-4" /></span>}
        >
          <SentryReportsPanel />
        </DisclosureGroup>

        {/* TASK 94 (2026-11-25): gatehouse station provisioning. The station
            panel is the owner's test path — provision “Main Gate”, copy the
            terminal URL, walk to /gatehouse and log in with the PIN. */}
        <DisclosureGroup
          title="Gatehouse Stations"
          description="Provision guard posts with PINs — an active station locks the gate terminal"
          icon={<span className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-50 text-sky-600 dark:bg-sky-900/20 dark:text-sky-400"><Building2 className="h-4 w-4" /></span>}
        >
          <GatehouseAccountsPanel />
        </DisclosureGroup>

        {/* The quiet staff time-tracking surface — in-house workers get
            codes; the gate stamps arrival and departure. */}
        <DisclosureGroup
          title="Staff Passes"
          description="Quiet time-tracking for in-house workers — arrivals and departures stamped at the gate"
          icon={<span className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-50 text-amber-600 dark:bg-amber-900/20 dark:text-amber-400"><Clock className="h-4 w-4" /></span>}
        >
          <StaffPassesPanel />
        </DisclosureGroup>

        {/* SENTRY PORTAL (CSO brief, 2026-12-15): the standalone-portal
            admin half — CSO assignment, rotation schedule, one-click
            credential cycling through the Woosh API. Sits with the other
            VMS surfaces behind the same entitlement gate. */}
        <DisclosureGroup
          title="SentryPass Portal — CSO & Rotating Gatehouse Credentials"
          description="Assign the estate CSO, choose the rotation schedule, cycle credentials instantly"
          icon={<span className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-400"><KeyRound className="h-4 w-4" /></span>}
        >
          <SentryCsoPanel />
        </DisclosureGroup>

        {/* SETTINGS = CONFIG, HELP = ARCHITECTURE: the single concise
            cross-link to the "how it works" reference in the Help Center. */}
        <HelpLinkRow
          note="How it works — access-code generation, verification, data isolation, audit trail, privacy and rollout reference."
          linkLabel="Architecture in Help"
          onClick={() => navigateTo('help', null, { activeSection: 'security-architecture' })}
        />
      </div>
    </div>
    </VmsAccessGate>
  );
};

export default SecurityAccessView;
