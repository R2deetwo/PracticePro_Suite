interface NotificationTypeMeta {
    key: string;
    label: string;
    description: string;
    defaultEnabled: boolean;
    alwaysOn?: boolean;
}

/**
 * NotificationSettings — Per-firm email notification toggle preferences
 *
 * Displays all notification types grouped by category (Property, Legal, Portal, System).
 * Each type has a toggle that controls whether emails are sent for that event.
 * Types marked `alwaysOn` (system-critical) cannot be toggled off.
 *
 * Data is persisted via the `notification_preferences` Convex table.
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
// S2: the firm-wide email engine is gated by the canonical firm-settings permission.
import { usePermissions } from '../../hooks/usePermissions';
import { useProduct } from '../../contexts/ProductContext';
import {
  BellIcon, MailIcon, ShieldCheckIcon, OfficeBuildingIcon,
  CheckIcon, XIcon, LockClosedIcon,
} from '../../constants';
import { Capacitor } from '@capacitor/core';
// REMINDERS & NOTIFICATION CENTER (owner direction 2026-11-22): device
// notification opt-in + reminder category toggles + reminder behaviour.
import {
  webNotificationPermission, requestWebNotificationPermission,
} from '../../utils/reminderEngine';
import {
  registerForNotifications,
  ensureNotificationChannels,
} from '../../utils/notifications';
// NOTIFICATION SOUNDS (owner request 2026-12-11; Unified Pass 2026-12-15):
// per-category Android channel tones — bundled chime selection + preview +
// the native per-channel settings deep-link (Settings → Notification Sounds).
import {
  openChannelSettings,
  postSoundPreview,
  setChannelSound,
  isAndroidNative,
  BUNDLED_ALERT_CHIMES,
} from '../../plugins/notificationChannels';
// Banner preview cycler (owner brief 2026-11-25) — admin-only internal
// preview control + the pure pub/sub module it drives.
import {
    BANNER_TEST_PRESETS,
    pushTestBanner,
    clearTestBanners,
    getTestBanners,
    subscribeTestBanners,
} from '../../utils/bannerTestCycler';
// ui/ primitives (ADR-0004) — new raw form elements are banned; the
// pref switches below are deduped into one PrefSwitch component (a single
// switch control per file instead of one per row).
import { Button, Select } from '../ui';
// SIMPLE/ADVANCED + ACCORDIONS (Settings Overhaul Pass 2, §2): the
// firm-wide email engine is Advanced-only surface — in Simple mode it
// groups behind the same "Advanced options" disclosure tile Profile uses
// (consistent chevron affordance); its large grouped sections (Portal /
// Accounts, Legal / Clients, Property / Residence, System) become
// collapsible DisclosureGroup accordions — multiple may be open at once,
// none forced open by default. panelManifest declares
// notifications:['email-notification-types'], so the footer hint stays
// honest and the panel never shows a duplicate bottom banner.
import { DisclosureGroup } from '../ui';
import { AdvancedDisclosure } from './AdvancedDisclosure';
// HAPTICS & SOUNDS (Pass 2, §3): the two device-feel toggles moved out of
// Display (Preferences) into this panel's device home — they are
// notification-adjacent behaviour, not appearance.
import { haptics } from '../../utils/haptics';
import { notificationManager } from '../../utils/notifications';

// ── PrefSwitch — one shared switch control for every notification toggle ──
// (ADR-0004 ratchet: previously each toggle row hand-rolled its own switch
// markup; the whole file now owns exactly ONE switch element.)
// ACCENT STANDARDIZATION (owner brief 2026-11-25): the switch fills with the
// skin-scoped primary accent (Brand Blue on Vega/Komplete, Atrium's emerald
// on Atrium) for every general toggle; the Property / Residents category is
// the one exception and pins Atrium green via tone="emerald".
const PrefSwitch: React.FC<{ checked: boolean; onToggle: () => void; label: string; tone?: 'primary' | 'emerald' | 'blue' }> = ({ checked, onToggle, label, tone = 'primary' }) => (
  <button
    onClick={onToggle}
    role="switch"
    aria-checked={checked}
    aria-label={label}
    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${checked ? (tone === 'emerald' ? 'bg-emerald-500' : 'bg-primary-600') : 'bg-slate-200 dark:bg-zinc-600'}`}
  >
    <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 shadow-sm transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
  </button>
);

// ── Category metadata ────────────────────────────────────────────────────
const CATEGORY_META: Record<string, { label: string; icon: React.ReactNode; color: string; description: string }> = {
  property: {
    label: 'Property / Residents',
    icon: <OfficeBuildingIcon className="w-4 h-4" />,
    color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20',
    description: 'Emails sent to residents and property stakeholders',
  },
  legal: {
    label: 'Legal / Clients',
    icon: <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" /></svg>,
    color: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20',
    description: 'Emails sent to clients and legal team members',
  },
  portal: {
    label: 'Portal / Account',
    icon: <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>,
    color: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20',
    description: 'Account and portal access notifications',
  },
  system: {
    label: 'System / Security',
    icon: <ShieldCheckIcon className="w-4 h-4" />,
    color: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20',
    description: 'Critical system emails — always enabled for security',
  },
};

export const NotificationSettings: React.FC = () => {
  const { currentUser, bearerToken } = useAuth();
  const { coreState } = useCoreState();
  const { addToast } = useUI();
  const { isProperty, isLegal, hasPropertyFeatures } = useProduct();
  const { handleUpdateUser } = useDataActions();
  // S2 (doc 04 §7.1): this panel is now reachable by EVERY staff member
  // (its personal cards are personal preferences). The firm-wide email
  // engine is firm configuration, so it stays behind the same permission
  // the old admin-only nav gate implied — admin or solo practitioner.
  const { canManageFirmDetails: canManageFirmEmail } = usePermissions();

  const firmId = coreState?.firmDetails?.id || currentUser?.firmId || '';

  // DEMO SESSION GUARD (2026-11-22): getNotificationPreferences is
  // session-authed server-side; DEV demo sessions carry no bearer, so the
  // query throws Unauthenticated and trips the error boundary ("Something
  // went wrong" for demo users opening this tab). Skip it for demo — the
  // tab renders with defaults (same pattern as the Header's app-notification
  // queries).
  const isDemoSession = currentUser?.email === 'demo@practicepro.ng';

  // Fetch notification preferences (merged with defaults)
  const prefsData = useQuery(api.portals.getNotificationPreferences, firmId && !isDemoSession ? { firmId, sessionToken: (bearerToken ?? undefined) || undefined } : 'skip');
  const updatePrefs = useMutation(api.portals.updateNotificationPreferences);

  // Local state for optimistic updates
  const [localPrefs, setLocalPrefs] = useState<Record<string, { enabled: boolean; alwaysOn: boolean }>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());

  // Sync server data to local state
  useEffect(() => {
    if (prefsData?.preferences) {
      setLocalPrefs(prefsData.preferences);
    }
  }, [prefsData]);

  // Toggle handler
  const handleToggle = useCallback(async (typeKey: string) => {
    const current = localPrefs[typeKey];
    if (!current || current.alwaysOn) return; // Can't toggle always-on types

    const newEnabled = !current.enabled;
    setLocalPrefs(prev => ({ ...prev, [typeKey]: { ...prev[typeKey], enabled: newEnabled } }));
    setSaving(prev => new Set(prev).add(typeKey));

    try {
      await updatePrefs({ firmId, preferences: { [typeKey]: newEnabled }, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
      addToast(`${typeKey.replace(/_/g, ' ')} emails ${newEnabled ? 'enabled' : 'disabled'}.`, { type: 'success' });
    } catch (err: any) {
      // Revert on error
      setLocalPrefs(prev => ({ ...prev, [typeKey]: { ...prev[typeKey], enabled: !newEnabled } }));
      addToast(err.message || 'Failed to update preference.', { type: 'error' });
    } finally {
      setSaving(prev => {
        const next = new Set(prev);
        next.delete(typeKey);
        return next;
      });
    }
  }, [firmId, localPrefs, updatePrefs, addToast]);

  // Group types by category
  const typeDefaults = prefsData?.preferences
    ? Object.entries(prefsData.preferences).reduce((acc, [key, val]) => {
        // We need category info from the backend constant — since the query
        // only returns { enabled, alwaysOn }, we'll categorize from a local mirror.
        return acc;
      }, {} as Record<string, any[]>)
    : {};

  // Use local category mirror (must match NOTIFICATION_TYPE_DEFAULTS in portals.ts)
  const NOTIFICATION_TYPES = useMemo<Record<string, NotificationTypeMeta[]>>(() => ({
    property: [
      { key: 'notice_board_post', label: 'Notice Board Post', description: 'A new notice is published on the notice board', defaultEnabled: true },
      { key: 'portal_message', label: 'New Portal Message', description: 'Admin sends a message to a resident', defaultEnabled: true },
      { key: 'rent_reminder', label: 'Rent Reminder', description: 'Upcoming or overdue rent reminder', defaultEnabled: true },
      { key: 'late_payment_notice', label: 'Late Payment Notice', description: 'Formal notice of overdue payment', defaultEnabled: true },
      { key: 'payment_receipt', label: 'Payment Receipt', description: 'Confirmation of a received payment', defaultEnabled: true },
      { key: 'service_charge_alert', label: 'Service Charge Alert', description: 'New or updated service charge', defaultEnabled: true },
      { key: 'service_charge_due', label: 'Service Charge Due', description: 'Service charge payment is due', defaultEnabled: true },
      { key: 'maintenance_update', label: 'Maintenance Update', description: 'Status change on a maintenance ticket', defaultEnabled: false },
      { key: 'access_restriction', label: 'Access Restriction', description: 'Property access restriction notice', defaultEnabled: true },
      { key: 'lease_renewal', label: 'Lease Renewal Notice', description: 'Lease renewal reminder or notice', defaultEnabled: true },
      { key: 'penalty_notice', label: 'Penalty Notice', description: 'Late fee or penalty issued', defaultEnabled: true },
      { key: 'default_notice', label: 'Default Notice', description: 'Formal default notice before legal action', defaultEnabled: true },
      { key: 'eviction_notice', label: 'Eviction Notice', description: 'Formal eviction notice', defaultEnabled: true },
    ],
    legal: [
      { key: 'matter_activation', label: 'Matter Activation', description: 'A new matter is activated for a client', defaultEnabled: false },
      { key: 'document_upload', label: 'Document Upload', description: 'New document added to a matter', defaultEnabled: false },
      { key: 'task_assignment', label: 'Task Assignment', description: 'A task is assigned to a team member', defaultEnabled: false },
      { key: 'court_filing', label: 'Court Filing Update', description: 'Update on a court filing', defaultEnabled: false },
      { key: 'deadline_reminder', label: 'Deadline Reminder', description: 'Upcoming filing or statutory deadline', defaultEnabled: true },
    ],
    portal: [
      { key: 'portal_invitation', label: 'Portal Invitation', description: 'Invitation to join the portal', defaultEnabled: true, alwaysOn: true },
      { key: 'password_reset', label: 'Password Reset', description: 'Password reset request', defaultEnabled: true, alwaysOn: true },
      { key: 'portal_access_revoked', label: 'Portal Access Revoked', description: 'Portal access has been revoked', defaultEnabled: true },
      // ── Portal Inbound (admin-facing) ──
      // These notify the PRACTITIONER when a portal user submits something.
      { key: 'portal_new_message', label: 'New Portal Message', description: 'A client or resident sent a new portal message', defaultEnabled: true },
      { key: 'portal_maintenance_ticket', label: 'New Maintenance Ticket', description: 'A resident submitted a new maintenance ticket', defaultEnabled: true },
      { key: 'portal_service_request', label: 'New Service Request', description: 'A client submitted a new service request', defaultEnabled: true },
      { key: 'portal_payment_proof', label: 'Payment Proof Submitted', description: 'A resident uploaded a payment proof for review', defaultEnabled: true },
    ],
    system: [
      { key: 'verification_code', label: 'Verification Code', description: 'Email verification during signup', defaultEnabled: true, alwaysOn: true },
      { key: 'security_breach', label: 'Security Breach', description: 'NDPA breach notification', defaultEnabled: true, alwaysOn: true },
    ],
  }), []);

  // Compute stats
  const totalToggleable = Object.values(NOTIFICATION_TYPES).flat().filter(t => !t.alwaysOn).length;
  const enabledCount = Object.values(NOTIFICATION_TYPES).flat().filter(t => {
    const pref = localPrefs[t.key];
    return pref?.enabled ?? t.defaultEnabled;
  }).length;

  return (
    <div className="space-y-6">
      {/* ── Reminders & Device Notifications ──
          Owner direction 2026-11-22: a clean preferences home for the new
          reminder engine + Notification Center. Category toggles gate what
          the engine fires; the device block covers native (APK) permission
          and web Notification API opt-in. Kept compact — one card, no
          clutter on core screens. */}
      <RemindersAndDeviceCard />

      {/* ── Notification Sounds (Android) ──
          OWNER REQUEST 2026-12-11: per-category alert sounds. Android 8+
          owns sounds NATIVELY through notification channels — so this card
          (Android builds only) lists the four user-facing categories and
          deep-links each one straight into its system channel settings
          (Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS), plus a Preview
          that posts a real notification on that channel so the chosen
          sound can be heard without leaving Settings. Notifications route
          to their category's channel everywhere (server __channel + the
          native service + local scheduler), so a sound picked here plays
          for that category app-wide. */}
      {isAndroidNative() && <AndroidSoundChannelsCard />}

      {/* ── Reminder Delivery Channels ──
          ROUND 53 (owner spec 2026-12-06): per-user channel preferences —
          in-app / email / WhatsApp — that ALL DEFAULT TO TRUE when unset.
          These gate court-date and calendar-event reminders TO YOU (the
          dispatcher honours them at delivery time). The WhatsApp leg needs
          a WhatsApp number on your profile; the Send Test button proves
          the real gateway path end-to-end. */}
      <ReminderChannelsCard />

      {/* ── My In-App Notifications ──
          Per-user in-app notification preferences (moved from Profile Settings).
          These control which in-app notifications YOU receive — distinct from
          the firm-wide email notifications below. */}
      <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center">
            <BellIcon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">My In-App Notifications</h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Control which in-app notifications you personally receive</p>
          </div>
        </div>
        <div className="space-y-3">
          {[
            { key: 'newMessage', label: 'New Messages', desc: 'Receive a notification for new direct messages or channel mentions.' },
            { key: 'assignedToMatter', label: isProperty ? 'Assigned to a Property' : 'Assigned to a Matter', desc: isProperty ? 'Get notified when an Admin assigns you to a new property.' : 'Get notified when an Admin assigns you to a new matter.' },
            { key: 'taskAssignedToMe', label: 'Task Assigned to Me', desc: 'Get notified when a colleague assigns a task directly to you.' },
            { key: 'newTaskInMyMatter', label: isProperty ? 'New Task in My Property' : 'New Task in My Matter', desc: isProperty ? 'Receive a notification when a new task is created in a property you are assigned to.' : 'Receive a notification when a new task is created in a matter you are part of.' },
            { key: 'eventTaskHalfway', label: 'Halfway Point Reminders', desc: 'Receive a notification when halfway between the start and due date for a task or event.' },
            ...(currentUser?.role === 'Admin' ? [
              { key: 'taskStartedByTeamMember', label: 'Task Started (Admin)', desc: "Get notified when a team member moves a task to 'In Progress'." },
              { key: 'taskCompletedByTeamMember', label: 'Task Completed (Admin)', desc: "Get notified when any user in the firm marks a task as 'Done'." },
            ] : []),
          ].map(({ key, label, desc }) => {
            const isChecked = (currentUser?.notificationSettings as any)?.[key] !== false;
            return (
              <div key={key} className="flex items-center justify-between py-1">
                <div className="flex-1 min-w-0 pr-4">
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">{label}</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500">{desc}</p>
                </div>
                <PrefSwitch
                  checked={isChecked}
                  label={label}
                  onToggle={() => {
                    if (!currentUser) return;
                    const current = currentUser?.notificationSettings || {};
                    handleUpdateUser(currentUser.id, { notificationSettings: { ...current, [key]: !isChecked } });
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Firm Email Notifications (SIMPLE/ADVANCED, Pass 2 §2) ──
          The firm-wide email engine is Advanced surface: in Simple mode it
          groups behind the "Advanced notification options" disclosure tile
          (same chevron pattern as Profile's Advanced options), in Advanced
          mode it renders inline. Inside, every grouped section is a
          collapsible DisclosureGroup accordion — multiple may be open at
          once, none forced open by default. */}
      {/* S2: firm configuration — admin / solo practitioner only (the panel
          itself is open to every staff member for the personal cards above). */}
      {canManageFirmEmail && (
      <div id="email-notification-types" className="space-y-6">
      <AdvancedDisclosure label="Advanced notification options">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center">
            <MailIcon className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-800 dark:text-zinc-200">Email Notifications</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">Control which events trigger email notifications to recipients</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500 dark:text-zinc-400">
            {enabledCount} of {totalToggleable + Object.values(NOTIFICATION_TYPES).flat().filter(t => t.alwaysOn).length} enabled
          </span>
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
        </div>
      </div>

      {/* Info banner */}
      <div className="bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800/30 rounded-lg p-3.5">
        <div className="flex items-start gap-2.5">
          <svg className="w-4 h-4 text-blue-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div>
            <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">How this works</p>
            <p className="text-2xs text-blue-600 dark:text-blue-400 mt-0.5 leading-relaxed">
              When an event occurs (e.g. posting a notice, sending a receipt), the system checks these settings before
              sending an email. Disabling a type means only in-app notifications are delivered — no emails. Types marked
              with a lock icon are always enabled for security and cannot be turned off.
            </p>
          </div>
        </div>
      </div>

      {/* Category sections — collapsible accordions (Pass 2 §2): each
          category folds behind its own chevron header (count badge always
          visible), multiple accordions can be open at the same time, and
          none are force-expanded by default. */}
      {Object.entries(NOTIFICATION_TYPES).map(([category, types]) => {
        const meta = CATEGORY_META[category];
        if (!meta) return null;
        // Hide irrelevant categories based on product.
        // IMPORTANT: use hasPropertyFeatures (not isProperty) so Komplete
        // firms keep their property notification settings. isProperty is
        // only for the assistant name (ARIA vs ALOA).
        if (category === 'property' && !hasPropertyFeatures) return null;
        if (category === 'legal' && !isLegal) return null;

        const onCount = types.filter(t => localPrefs[t.key]?.enabled ?? t.defaultEnabled).length;

        return (
          <DisclosureGroup
            key={category}
            title={meta.label}
            description={meta.description}
            icon={<span className={`flex h-8 w-8 items-center justify-center rounded-md ${meta.color}`}>{meta.icon}</span>}
            badge={
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-2xs font-bold tabular-nums text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
                {onCount}/{types.length} on
              </span>
            }
          >
            {/* Type rows */}
            <div className="divide-y divide-slate-50 dark:divide-zinc-800/50">
              {types.map(type => {
                const pref = localPrefs[type.key];
                const isEnabled = pref?.enabled ?? type.defaultEnabled;
                const isAlwaysOn = !!type.alwaysOn;
                const isSaving = saving.has(type.key);

                return (
                  <div
                    key={type.key}
                    className="flex items-center justify-between gap-3 py-3 hover:bg-slate-50/50 dark:hover:bg-zinc-800/30 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-700 dark:text-zinc-300">{type.label}</span>
                        {isAlwaysOn && (
                          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-3xs font-bold text-slate-500 dark:text-zinc-400">
                            <LockClosedIcon className="w-2.5 h-2.5" />
                            Always on
                          </span>
                        )}
                        {!isAlwaysOn && !isEnabled && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-3xs font-bold text-slate-400 dark:text-zinc-500">Off</span>
                        )}
                      </div>
                      <p className="text-2xs text-slate-500 dark:text-zinc-500 mt-0.5">{type.description}</p>
                    </div>

                    {/* Toggle switch — skin-scoped primary accent for general
                        categories; Atrium green strictly for the Property /
                        Residents domain (owner brief 2026-11-25). */}
                    <button
                      onClick={() => !isAlwaysOn && handleToggle(type.key)}
                      disabled={isAlwaysOn || isSaving}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 ${
                        isEnabled
                          ? (category === 'property'
                              ? 'bg-emerald-500 focus:ring-emerald-500/30'
                              : 'bg-primary-600 focus:ring-primary-500/30')
                          : 'bg-slate-200 dark:bg-zinc-700 focus:ring-slate-400/30'
                      } ${isAlwaysOn ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'} ${isSaving ? 'opacity-60' : ''}`}
                      title={isAlwaysOn ? 'This notification type cannot be disabled' : isEnabled ? 'Click to disable' : 'Click to enable'}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 shadow-sm transition-transform duration-200 ${
                          isEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </DisclosureGroup>
        );
      })}

      {/* Footer note */}
      <div className="flex items-center gap-2 text-2xs text-slate-400 dark:text-zinc-500 px-1">
        <LockClosedIcon className="w-3 h-3" />
        <span>Locked items are always enabled for security and compliance. They cannot be turned off.</span>
      </div>
      </AdvancedDisclosure>
      </div>
      )}

      {/* ─── Test Push Notification ─────────────────────────────────── */}
      {/* Allows the user to verify their device is properly registered for
          FCM push notifications. Sends a test payload to their registered
          device tokens. Only visible on native platforms (APK). */}
      <div className="mt-6 p-4 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800/50">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1">
            <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">Test Push Notification</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Send a test notification to verify your device is registered for push alerts.
            </p>
          </div>
          <TestPushButton />
        </div>
      </div>

      {/* ─── Banner Preview Cycler (admin-only internal tool) ───────── */}
      <BannerPreviewCycler />
    </div>
  );
};

// ─── Reminders & Device Notifications card ─────────────────────────────────
const RemindersAndDeviceCard: React.FC = () => {
  const { currentUser } = useAuth();
  const { handleUpdateUser } = useDataActions();
  const { addToast } = useUI();
  // HAPTICS & SOUNDS (Pass 2, §3): the two device-feel toggles moved here
  // from Display (Preferences) — they are notification behaviour, not
  // appearance. Both read/write localStorage-backed managers; the counter
  // re-renders the card after a flip.
  const [deviceFeelTick, setDeviceFeelTick] = useState(0);
  const [deviceStatus, setDeviceStatus] = useState<'checking' | 'granted' | 'default' | 'denied' | 'unsupported'>(() => {
    if (Capacitor.isNativePlatform()) return 'checking';
    return (webNotificationPermission() as any) || 'unsupported';
  });
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    import('@capacitor/local-notifications').then(async ({ LocalNotifications }) => {
      try {
        const status = await LocalNotifications.checkPermissions();
        setDeviceStatus(status.display === 'granted' ? 'granted' : status.display === 'denied' ? 'denied' : 'default');
      } catch {
        setDeviceStatus('default');
      }
    }).catch(() => setDeviceStatus('default'));
  }, []);

  const handleEnableDevice = async () => {
    setEnabling(true);
    try {
      let ok = false;
      if (Capacitor.isNativePlatform()) {
        ok = await registerForNotifications();
      } else {
        ok = await requestWebNotificationPermission();
      }
      setDeviceStatus(ok ? 'granted' : (Capacitor.isNativePlatform() ? 'denied' : webNotificationPermission() as any));
      addToast(
        ok
          ? 'Device notifications enabled.'
          : 'Permission was not granted. You can enable notifications in your device/browser settings.',
        { type: ok ? 'success' : 'info', duration: 6000 }
      );
    } finally {
      setEnabling(false);
    }
  };

  const prefs = currentUser?.notificationSettings || {};
  const setUserPref = (patch: Record<string, any>) => {
    if (!currentUser) return;
    handleUpdateUser(currentUser.id, { notificationSettings: { ...currentUser.notificationSettings, ...patch } });
  };

  const categoryToggles: { key: string; label: string; desc: string }[] = [
    { key: 'reminderEvents', label: 'Reminders & Deadlines', desc: 'Event reminders, court/hearing dates, inspections and scheduled events.' },
    { key: 'reminderDraftsAI', label: 'AI Drafts & Analysis', desc: 'DraftPro/Vox completed drafts and document analysis results needing review.' },
    { key: 'reminderMatterUpdates', label: 'Matters & Tasks', desc: 'Matter/record status updates, assigned tasks, overdue items and escalations.' },
    { key: 'reminderPayments', label: 'Payments & Billing', desc: 'Payments, wallet updates, receipts and billing/subscription alerts.' },
    { key: 'reminderMessages', label: 'Messages', desc: 'Relevant messages and connected messaging updates.' },
  ];

  const leadOptions: { value: number; unit: 'minutes' | 'hours' | 'days'; label: string }[] = [
    { value: 10, unit: 'minutes', label: '10 minutes before' },
    { value: 30, unit: 'minutes', label: '30 minutes before' },
    { value: 60, unit: 'minutes', label: '1 hour before' },
    { value: 120, unit: 'minutes', label: '2 hours before' },
    { value: 1, unit: 'days', label: '1 day before' },
  ];
  const leadValue = `${prefs.defaultReminderLead ?? 30}|${prefs.defaultReminderLeadUnit ?? 'minutes'}`;
  const snoozeOptions = [10, 30, 60];
  const snoozeValue = prefs.defaultSnoozeMinutes ?? 10;

  return (
    <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-5">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-9 h-9 rounded-lg bg-primary-50 dark:bg-primary-900/20 flex items-center justify-center">
          <svg className="w-5 h-5 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
          </svg>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">Reminders & Device Notifications</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">What the Notification Center reminds you about, and how reminders reach you</p>
        </div>
      </div>

      {/* Device notifications */}
      <div className="flex items-center justify-between gap-3 py-2.5 border-b border-slate-100 dark:border-zinc-700/60">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Device notifications</p>
          <p className="text-xs text-slate-400 dark:text-zinc-500">
            {deviceStatus === 'granted' && 'Enabled — reminders and alerts reach your notification shade / desktop.'}
            {deviceStatus === 'default' && 'Not enabled yet — turn on to get reminders outside the app.'}
            {deviceStatus === 'denied' && 'Blocked — allow notifications for this app in your device/browser settings.'}
            {deviceStatus === 'unsupported' && 'Your browser does not support desktop notifications; in-app notifications still work.'}
            {deviceStatus === 'checking' && 'Checking permission…'}
          </p>
        </div>
        {deviceStatus === 'granted' ? (
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 text-2xs font-bold flex-shrink-0">
            <CheckIcon className="w-3 h-3" /> On
          </span>
        ) : (
          <Button
            variant="bare"
            onClick={handleEnableDevice}
            disabled={enabling || deviceStatus === 'unsupported'}
            className="px-3 py-1.5 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg transition-colors flex-shrink-0"
          >
            {enabling ? 'Enabling…' : 'Enable'}
          </Button>
        )}
      </div>

      {/* Category toggles */}
      <div className="pt-3">
        <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-2">Notify me about</p>
        <div className="space-y-2.5">
          {categoryToggles.map(({ key, label, desc }) => {
            const isChecked = (prefs as any)[key] !== false;
            return (
              <div key={key} className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">{label}</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-500">{desc}</p>
                </div>
                <PrefSwitch
                  checked={isChecked}
                  label={label}
                  onToggle={() => setUserPref({ [key]: !isChecked })}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Reminder behaviour */}
      <div className="pt-4 mt-4 border-t border-slate-100 dark:border-zinc-700/60 grid sm:grid-cols-2 gap-4">
        <div>
          <Select
            id="defaultReminderLead"
            styleVariant="settings"
            label="Default reminder lead time"
            labelClassName="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1.5"
            value={leadValue}
            onChange={(e) => {
              const [value, unit] = e.target.value.split('|');
              setUserPref({ defaultReminderLead: parseInt(value, 10), defaultReminderLeadUnit: unit as any });
            }}
          >
            {leadOptions.map(o => (
              <option key={o.label} value={`${o.value}|${o.unit}`}>{o.label}</option>
            ))}
          </Select>
          <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1">Used when you create a new event with notifications on.</p>
        </div>
        <div>
          <Select
            id="defaultSnoozeMinutes"
            styleVariant="settings"
            label="Snooze duration"
            labelClassName="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest mb-1.5"
            value={snoozeValue}
            onChange={(e) => setUserPref({ defaultSnoozeMinutes: parseInt(e.target.value, 10) })}
          >
            {snoozeOptions.map(m => (
              <option key={m} value={m}>{m === 60 ? '1 hour' : `${m} minutes`}</option>
            ))}
          </Select>
          <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1">The Snooze quick action on a reminder notification.</p>
        </div>
      </div>

      {/* Haptics & Sounds — relocated from Display (Pass 2, §3). Mobile
          device feedback + notification sounds; no-ops on web. The key
          re-mounts the block so the toggles reflect the managers after a
          flip (they read localStorage, not React state). */}
      <div className="pt-4 mt-4 border-t border-slate-100 dark:border-zinc-700/60 space-y-2.5" key={deviceFeelTick}>
        <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Haptics &amp; Sounds</p>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Haptic Feedback</p>
            <p className="text-xs text-slate-400 dark:text-zinc-500">Vibrate lightly when you tap buttons or submit forms (mobile app only).</p>
          </div>
          <PrefSwitch
            checked={haptics.isEnabled()}
            label="Haptic Feedback"
            onToggle={() => {
              const next = !haptics.isEnabled();
              haptics.setEnabled(next);
              if (next) haptics.light(); // test tap
              setDeviceFeelTick((t) => t + 1);
            }}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Notification Sounds</p>
            <p className="text-xs text-slate-400 dark:text-zinc-500">Play a sound when a new notification arrives. Turn off for silent operation.</p>
          </div>
          <PrefSwitch
            checked={notificationManager.isSoundEnabled()}
            label="Notification Sounds"
            onToggle={() => {
              const next = !notificationManager.isSoundEnabled();
              notificationManager.setSoundEnabled(next);
              setDeviceFeelTick((t) => t + 1);
            }}
          />
        </div>
      </div>
    </div>
  );
};

// ─── Reminder Delivery Channels card (ROUND 53, owner spec 2026-12-06) ──────
// The per-user twin of convex/reminderChannels.ts: three channel toggles
// (in-app / email / WhatsApp) that ALL read as ON when the key or the whole
// notificationPreferences bag is absent (opt-out model — an unset
// preference must never silently disable a court-date reminder). The
// WhatsApp row also shows the saved destination and carries the
// "Send Test WhatsApp" button, which fires a REAL gateway send to your
// own number (free-form inside the 24h window, the firm's delivery_test
// template outside it).
const ReminderChannelsCard: React.FC = () => {
  const { currentUser, bearerToken } = useAuth();
  const { handleUpdateUser } = useDataActions();
  const { addToast } = useUI();

  if (!currentUser) return null;

  const prefs = currentUser.notificationPreferences || {};
  const setChannel = (channel: 'inApp' | 'email' | 'whatsapp', next: boolean) => {
    handleUpdateUser(currentUser.id, { notificationPreferences: { ...prefs, [channel]: next } });
    addToast(
      next
        ? `${channel === 'inApp' ? 'In-app' : channel === 'email' ? 'Email' : 'WhatsApp'} reminders switched back on.`
        : `${channel === 'inApp' ? 'In-app' : channel === 'email' ? 'Email' : 'WhatsApp'} reminders paused — existing queued reminders will respect this at delivery time.`,
      { type: next ? 'success' : 'info', duration: 5000 }
    );
  };

  const rows: { key: 'inApp' | 'email' | 'whatsapp'; label: string; desc: string }[] = [
    { key: 'inApp', label: 'In-app notifications', desc: 'Court and calendar reminders land in your Notification Center inside PracticePro.' },
    { key: 'email', label: 'Email reminders', desc: `Reminder emails to ${currentUser.email}.` },
    { key: 'whatsapp', label: 'WhatsApp reminders', desc: 'Reminder messages to your WhatsApp number — never shared outside your reminders.' },
  ];

  const savedNumber = currentUser.whatsappNumber || currentUser.phone || '';

  return (
    <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-5">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-9 h-9 rounded-lg bg-green-50 dark:bg-green-900/20 flex items-center justify-center">
          <svg className="w-5 h-5 text-green-600 dark:text-green-400" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 004.74 1.21c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2m0 1.67c2.2 0 4.27.86 5.82 2.41a8.19 8.19 0 012.41 5.83c0 4.54-3.7 8.23-8.23 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 01-1.26-4.37c0-4.54 3.7-8.24 8.24-8.24M8.79 6.63c-.17 0-.44.06-.67.31-.24.26-.9.88-.9 2.14 0 1.26.92 2.47 1.05 2.64.13.17 1.8 2.88 4.44 3.91 2.2.86 2.64.69 3.12.64.48-.04 1.55-.63 1.77-1.25.22-.61.22-1.14.15-1.25-.06-.11-.24-.17-.5-.3-.26-.13-1.55-.76-1.79-.85-.24-.09-.42-.13-.6.13-.17.26-.67.84-.82 1.01-.15.17-.3.2-.56.07-.26-.13-1.11-.41-2.11-1.3-.78-.7-1.3-1.55-1.45-1.81-.15-.26-.02-.41.11-.54.12-.12.26-.3.39-.46.13-.15.17-.26.26-.43.09-.17.04-.32-.03-.45-.09-.13-.6-1.42-.82-1.95-.19-.46-.39-.42-.55-.43z" />
          </svg>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">Reminder Delivery Channels</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">How court-date and calendar reminders reach you — all default on</p>
        </div>
      </div>

      <div className="space-y-2.5">
        {rows.map(({ key, label, desc }) => {
          const isChecked = prefs[key] !== false;
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">{label}</p>
                <p className="text-xs text-slate-400 dark:text-zinc-500">{desc}</p>
              </div>
              <PrefSwitch
                checked={isChecked}
                label={label}
                tone={key === 'whatsapp' ? 'emerald' : 'primary'}
                onToggle={() => setChannel(key, !isChecked)}
              />
            </div>
          );
        })}
      </div>

      {/* WhatsApp destination + live delivery test */}
      <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-700/60">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Your WhatsApp number</p>
            {savedNumber ? (
              <p className="text-xs text-slate-400 dark:text-zinc-500 mt-0.5">
                <span className="font-bold text-green-600 dark:text-green-400">{savedNumber}</span>
                {!currentUser.whatsappNumber && currentUser.phone ? ' (from your phone field)' : ''} — change it in My Profile → Profile.
              </p>
            ) : (
              <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                No WhatsApp number saved yet — add one in My Profile → Profile to receive reminders on WhatsApp.
              </p>
            )}
          </div>
          <TestWhatsAppButton />
        </div>
        <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-2">
          The test sends a real message to your own number through the firm's WhatsApp line — inside the 24-hour
          reply window it goes free-form; outside it, your firm's approved delivery-test template is used.
        </p>
      </div>
    </div>
  );
};

// ─── Send Test WhatsApp button (component for hook isolation) ──────────────
// Round 53: the live end-to-end delivery test. Calls the sendTestWhatsApp
// action (caller-verified, 30/min rate limit) which sends to YOUR saved
// number — free-form first, template fallback outside the reply window.
const TestWhatsAppButton: React.FC = () => {
  const { addToast } = useUI();
  const { currentUser, bearerToken } = useAuth();
  const testWhatsApp = useAction(api.communications.sendTestWhatsApp);
  const [isSending, setIsSending] = useState(false);

  const handleTestWhatsApp = async () => {
    if (!currentUser?.email) return;
    setIsSending(true);
    try {
      const result: any = await testWhatsApp({ userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) });
      if (result?.success && result.messageId) {
        addToast(
          `Test WhatsApp delivered to ${currentUser.whatsappNumber || currentUser.phone || 'your number'}. Check the chat on that phone.`,
          { type: 'success', duration: 8000 }
        );
      } else if (result?.simulated) {
        addToast(
          `Gateway not configured — the test was simulated, nothing was sent. ${result?.error || ''}`.trim(),
          { type: 'info', duration: 9000 }
        );
      } else if (result?.errorClass === 'rate_limited') {
        addToast(result.error || 'Rate limit exceeded — try again in a minute.', { type: 'info', duration: 6000 });
      } else if (result?.error) {
        addToast(result.error, { type: 'error', duration: 9000 });
      } else {
        addToast('Test send returned without a delivery confirmation — check Messages → Sent for the attempt.', { type: 'info', duration: 8000 });
      }
    } catch (e: any) {
      const msg = String(e?.message || '');
      const isAuth = /unauthenticated|session token|sign in|session has expired|verified session/i.test(msg);
      addToast(
        isAuth
          ? 'Your session has expired — please sign out and sign back in, then try again.'
          : (msg || 'Failed to send test WhatsApp.'),
        { type: 'error', duration: isAuth ? 9000 : 6000 }
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Button
      variant="bare"
      onClick={handleTestWhatsApp}
      disabled={isSending}
      className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 flex-shrink-0"
    >
      {isSending ? (
        <>
          <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
          Sending…
        </>
      ) : (
        <>
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 004.74 1.21c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2m0 1.67c2.2 0 4.27.86 5.82 2.41a8.19 8.19 0 012.41 5.83c0 4.54-3.7 8.23-8.23 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 01-1.26-4.37c0-4.54 3.7-8.24 8.24-8.24" />
          </svg>
          Send Test WhatsApp
        </>
      )}
    </Button>
  );
};

// ─── Banner Preview Cycler (admin-only internal tool) ──────────────────────
// Owner brief 2026-11-25: a clean internal preview control that cycles and
// triggers TEST banner notifications (Founder Announcement, System/Platform
// Notice, Urgent Compliance/Billing Alert) so spacing, dismissal behaviour
// and styling can be inspected on the REAL Dashboard banner surface, on
// desktop and mobile viewports. Injected rows are client-side only (never
// Convex), session-dismissable, and capped at 3.
const BannerPreviewCycler: React.FC = () => {
  const { currentUser } = useAuth();
  const { navigateTo } = useUI();
  const [rows, setRows] = useState(getTestBanners());

  useEffect(() => subscribeTestBanners(next => setRows(next)), []);

  // Internal/admin tool — never surfaced to regular members.
  if (currentUser?.role !== 'Admin') return null;

  const hasActive = rows.length > 0;

  return (
    <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-5">
      <div className="flex items-center gap-3 mb-1">
        <div className="w-9 h-9 rounded-lg bg-primary-50 dark:bg-primary-900/20 flex items-center justify-center">
          <svg className="w-5 h-5 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h14a1 1 0 011 1v10a1 1 0 01-1 1H7.414a2 2 0 00-1.414.586l-3 3V4z" />
          </svg>
        </div>
        <div>
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">Banner Preview <span className="text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest">(internal)</span></h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">Trigger test banners to inspect styling, spacing and dismissal on your Dashboard.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        {BANNER_TEST_PRESETS.map(preset => (
          <Button
            key={preset.id}
            variant="bare"
            onClick={() => pushTestBanner(preset.id)}
            className="px-3 py-1.5 bg-white dark:bg-zinc-700 border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-200 rounded-lg text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-600 transition-colors"
          >
            {preset.buttonLabel}
          </Button>
        ))}
        {hasActive && (
          <Button
            variant="bare"
            onClick={() => clearTestBanners()}
            className="px-3 py-1.5 text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-700 transition-colors"
          >
            Clear test banners
          </Button>
        )}
      </div>
      <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-2">
        Test banners appear in the Dashboard carousel (client-side only — nothing is sent to users).{' '}
        <Button variant="bare" onClick={() => navigateTo('dashboard')} className="text-primary-600 dark:text-primary-400 font-bold hover:underline">Open Dashboard →</Button>
      </p>
    </div>
  );
};

// ─── Test Push Button (separate component for hook isolation) ──────────────
const TestPushButton: React.FC = () => {
  const { addToast } = useUI();
  const { currentUser, bearerToken } = useAuth();
  // Sept 2026: moved to pushNotificationsNode (node runtime) so the action
  // dispatches FCM inline and returns the REAL delivery result.
  const testPush = useAction(api.pushNotificationsNode.sendTestPushToUser);
  const [isSending, setIsSending] = useState(false);

  const handleTestPush = async () => {
    if (!currentUser?.email) return;
    setIsSending(true);
    try {
      const result = await testPush({ userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) });
      if (result?.success && (result.sent || 0) > 0) {
        addToast(`Test push delivered to ${result.sent} device(s). Check your notification shade.`, { type: 'success' });
      } else if (result?.reason === 'FCM_NOT_CONFIGURED' || result?.reason === 'LEGACY_FCM_REMOVED' || result?.reason === 'INVALID_SERVICE_ACCOUNT') {
        addToast(`Server FCM problem: ${result.error || result.reason}. Ask your administrator to set FIREBASE_SERVICE_ACCOUNT_JSON on the backend.`, { type: 'error', duration: 10000 });
      } else if (result?.reason === 'NO_REGISTERED_DEVICES') {
        addToast(result.error || 'No registered devices found. Make sure you have the APK installed and notifications enabled.', { type: 'info', duration: 8000 });
      } else if ((result?.failed || 0) > 0) {
        addToast(`FCM reported ${result.failed} failure(s): ${(result.errors || [result.error]).filter(Boolean).join(' | ')}`, { type: 'error', duration: 10000 });
      } else {
        addToast('No devices were notified. Make sure you have the APK installed and notifications enabled.', { type: 'info', duration: 6000 });
      }
    } catch (e: any) {
      // PUSH TEST FIX (2026-09-14): a rejected bearer (session expired /
      // revoked — e.g. the old 10-session cap silently revoking the active
      // device) surfaced as a raw "Unauthenticated…" string with no way
      // forward. Translate it into the actionable instruction: sign out and
      // back in (which mints a fresh session), which ALSO re-registers the
      // FCM token with the new session.
      const msg = String(e?.message || '');
      const isAuth = /unauthenticated|session token|sign in|session has expired|verified session/i.test(msg);
      addToast(
        isAuth
          ? 'Your session has expired — please sign out and sign back in, then try again. (This also refreshes your device registration.)'
          : (msg || 'Failed to send test push.'),
        { type: 'error', duration: isAuth ? 9000 : 5000 }
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <button
      onClick={handleTestPush}
      disabled={isSending}
      className="px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 flex-shrink-0"
    >
      {isSending ? (
        <>
          <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
          Sending...
        </>
      ) : (
        <>
          <BellIcon className="w-3.5 h-3.5" />
          Send Test Push
        </>
      )}
    </button>
  );
};

/**
 * AndroidSoundChannelsCard — Settings → Notification Sounds (Android only,
 * rendered by the parent under isAndroidNative()).
 *
 * One row per user-facing category, matching the channels created by
 * ensureNotificationChannels() (kept in parity by
 * tests/unit/notificationChannelsParity.test.ts) — the Unified Pass
 * (2026-12-15) four: team_messages / client_resident /
 * matters_deadlines / system_general.
 *
 * Per row: a bundled-chime picker (applied through the native
 * setChannelSound bridge — Android freezes a channel's sound at creation,
 * so the bridge recreates the channel), "Preview" posts a real
 * notification on that channel (heard immediately), and "More sounds"
 * deep-links into that channel's Android settings screen where ANY sound
 * on the device can be picked. Channel creation is idempotent and re-run
 * on mount so the channels exist even on installs that predate them.
 */
const ANDROID_SOUND_CATEGORIES: { id: string; label: string; desc: string }[] = [
  { id: 'team_messages', label: 'Team Messages', desc: 'Team DMs and internal mentions.' },
  { id: 'client_resident', label: 'Clients & Residents', desc: "Clients' and residents' portal messages and SentryPass requests." },
  { id: 'matters_deadlines', label: 'Matters & Deadlines', desc: 'Court hearings, deadlines and tasks.' },
  { id: 'system_general', label: 'General & System Alerts', desc: 'Everything else — updates, receipts and announcements.' },
];

/** localStorage key for the user's chosen bundled chime per category. */
const SOUND_PREF_KEY = 'practicepro_notification_sound:';

const AndroidSoundChannelsCard: React.FC = () => {
  const { addToast } = useUI();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [soundChoices, setSoundChoices] = useState<Record<string, string>>({});

  // Channel creation is a no-op for existing channels (their sound/importance
  // are frozen — the user's choices win) but ensures installs from before
  // the Unified Pass channels existed get them before a preview targets one.
  useEffect(() => {
    ensureNotificationChannels();
    // Load remembered bundled-chime choices (display only — the source of
    // truth is the channel itself; this just restores the radio state).
    try {
      const loaded: Record<string, string> = {};
      for (const cat of ANDROID_SOUND_CATEGORIES) {
        const v = localStorage.getItem(SOUND_PREF_KEY + cat.id);
        if (v) loaded[cat.id] = v;
      }
      setSoundChoices(loaded);
    } catch { /* storage unavailable */ }
  }, []);

  const handlePreview = async (cat: { id: string; label: string }) => {
    setBusyId(cat.id);
    try {
      const ok = await postSoundPreview(
        cat.id,
        `${cat.label} — sound preview`,
        'This is exactly how this category will look and sound.'
      );
      addToast(
        ok
          ? `Preview posted on ${cat.label} — check your notification shade.`
          : 'Preview could not be posted — allow notifications for the app first.',
        { type: ok ? 'success' : 'warning', duration: 5000 }
      );
    } finally {
      setBusyId(null);
    }
  };

  // Apply a BUNDLED chime: the native bridge deletes + recreates the
  // channel with the chosen sound (Android freezes sound at creation).
  const handlePickChime = async (cat: { id: string; label: string }, sound: string) => {
    setBusyId(cat.id);
    try {
      const applied = await setChannelSound(cat.id, sound);
      if (applied) {
        setSoundChoices(prev => ({ ...prev, [cat.id]: sound }));
        try { localStorage.setItem(SOUND_PREF_KEY + cat.id, sound); } catch { /* best-effort */ }
        addToast(`${cat.label} will now play “${BUNDLED_ALERT_CHIMES.find(c => c.name === sound)?.label ?? sound}”. Preview it below.`, { type: 'success', duration: 5000 });
      } else {
        addToast('Could not apply that chime — use “More sounds” to pick from Android instead.', { type: 'warning', duration: 5000 });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleChooseSound = async (cat: { id: string; label: string }) => {
    const res = await openChannelSettings(cat.id);
    if (!res) {
      addToast('Could not open the system sound settings.', { type: 'warning', duration: 5000 });
    }
    // Success needs no toast — the system screen is the feedback.
  };

  return (
    <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-5">
      <div className="flex items-center gap-3 mb-1">
        <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-900/20 flex items-center justify-center">
          <svg className="w-5 h-5 text-violet-600 dark:text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 9l10.5-3m0 6.323l-9.75 2.977M21 12V6.75a1 1 0 00-.69-.962L9 2.94V18m0 0a3 3 0 11-6 0 3 3 0 016 0zm10.5-1.5a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z" />
          </svg>
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200">Notification Sounds</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">Give each category its own alert tone (Android)</p>
        </div>
      </div>
      <p className="text-xs text-slate-400 dark:text-zinc-500 mb-2">
        Pick a bundled chime per category, or "More sounds" opens Android's own settings for that category where you can choose any tone on your phone. "Preview" posts a sample so you can hear it.
      </p>

      {ANDROID_SOUND_CATEGORIES.map((cat) => (
        <div key={cat.id} className="py-2.5 border-b border-slate-100 dark:border-zinc-700/60 last:border-b-0">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">{cat.label}</p>
              <p className="text-xs text-slate-400 dark:text-zinc-500">{cat.desc}</p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <Button
                variant="bare"
                onClick={() => handlePreview(cat)}
                disabled={busyId === cat.id}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 text-xs font-bold rounded-lg transition-colors"
              >
                {busyId === cat.id ? 'Applying…' : 'Preview'}
              </Button>
              <Button
                variant="bare"
                onClick={() => handleChooseSound(cat)}
                className="px-3 py-1.5 bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold rounded-lg transition-colors"
              >
                More sounds
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {BUNDLED_ALERT_CHIMES.map(chime => (
              <Button
                key={chime.name}
                variant="bare"
                onClick={() => handlePickChime(cat, chime.name)}
                disabled={busyId === cat.id}
                className={`px-2.5 py-1 rounded-full text-3xs font-bold border transition-colors ${
                  (soundChoices[cat.id] ?? 'notification') === chime.name
                    ? 'bg-primary-50 dark:bg-primary-900/30 border-primary-400 text-primary-700 dark:text-primary-300'
                    : 'bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-primary-300'
                }`}
              >
                {chime.label}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export default NotificationSettings;
