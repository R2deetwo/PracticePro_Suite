/**
 * PortalAccessSettings — Manage portal invitations for clients and/or residents
 *
 * Product-aware layout:
 * - Komplete / Unified: Shows BOTH Client Portal and Residents' Portal sections
 * - Vega (legal-only): Shows Client Portal only
 * - Atrium (property-only): Shows Residents' Portal only
 *
 * Features:
 * - Send invitations via Email, WhatsApp, or Both
 * - Auto-populate name/phone from linked matter (client) or property/unit (resident)
 * - Magic-link tokens embedded in invite URLs for setup-password flow
 * - Resend, revoke, and copy invite links with real token
 * - Track invitation status (pending / accepted / expired / revoked)
 * - Delete with confirmation + cleanup of associated portal user
 * - Preview portal as a specific client/resident
 * - Grouped property/unit dropdown (address headers + selectable units)
 */
import React, { useState, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useAction, useConvex } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useMatterState } from '../../contexts/MatterContext';
import { usePropertyGroups, PropertyGroup } from '../../hooks/usePropertyGroups';
import { useUI } from '../../contexts/UIContext';
import { useProduct } from '../../contexts/ProductContext';
import { useFeatures } from '../../hooks/useFeatures';
import { translateError } from '../../utils/errorTranslator';
import { whatsappShareUrl } from '../../utils/whatsappShare';
import { portalInviteUrl, portalSetupPasswordBase } from '../../utils/portalOrigins';
import { Button, Input } from '../ui';
import { ServiceRequestTypesConfig } from './ServiceRequestTypesConfig';
import { InviteForm } from './InviteForm';
import { Z_CLASS } from '../../overlays/constants';
import { Skeleton } from '../ui/Skeleton';
import {
  ShieldCheckIcon, LockClosedIcon, LockOpenIcon,
  PlusIcon, XIcon, ClipboardIcon, RefreshIcon, TrashIcon,
  MailIcon, CheckIcon, ClockIcon,
  ExclamationTriangleIcon, SendIcon, DeviceMobileIcon,
  UsersIcon, OfficeBuildingIcon, EyeIcon, BellIcon,
  VisitorIcon,
} from '../../constants';

// ─── Delete Confirmation Dialog ──────────────────────────────────────────
const DeleteConfirmDialog: React.FC<{
  isOpen: boolean;
  inviteName: string;
  inviteEmail: string;
  isDeleting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ isOpen, inviteName, inviteEmail, isDeleting, onConfirm, onCancel }) => {
  if (!isOpen) return null;
  return (
    <div className={`fixed inset-0 ${Z_CLASS.panelOverlay} flex items-center justify-center bg-black/50 backdrop-blur-sm p-4`}>
      <div
        className="bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-2xl max-w-md w-full p-6 animate-in fade-in zoom-in duration-200"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center flex-shrink-0">
            <ExclamationTriangleIcon className="w-5 h-5 text-red-600 dark:text-red-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete Portal Access</h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400">This action cannot be undone</p>
          </div>
        </div>
        <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed mb-4">
          Are you sure you want to permanently delete portal access for{' '}
          <strong className="text-slate-900 dark:text-white">{inviteName || inviteEmail}</strong>?
          This will also remove their portal user account, allowing them to be re-invited with a fresh invitation.
        </p>
        <div className="flex items-center gap-3 justify-end">
          <button
            onClick={onCancel}
            disabled={isDeleting}
            className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-zinc-100 rounded-lg border border-slate-200 dark:border-zinc-600 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={isDeleting}
            className="px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors shadow-sm disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isDeleting ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Deleting…
              </>
            ) : (
              'Delete Permanently'
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Status Badge ──────────────────────────────────────────────────────────
const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const cfg: Record<string, { bg: string; text: string; label: string }> = {
    pending: { bg: 'bg-amber-50 dark:bg-amber-900/20', text: 'text-amber-700 dark:text-amber-400', label: 'Pending' },
    accepted: { bg: 'bg-emerald-50 dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-400', label: 'Active' },
    expired: { bg: 'bg-slate-100 dark:bg-zinc-700', text: 'text-slate-500 dark:text-zinc-400', label: 'Expired' },
    revoked: { bg: 'bg-rose-50 dark:bg-rose-900/20', text: 'text-rose-700 dark:text-rose-400', label: 'Revoked' },
    superseded: { bg: 'bg-slate-100 dark:bg-zinc-700', text: 'text-slate-400 dark:text-zinc-500', label: 'Superseded' },
  };
  const c = cfg[status] || cfg.pending;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold ${c.bg} ${c.text}`}>
      {status === 'pending' && <ClockIcon className="w-3 h-3" />}
      {status === 'accepted' && <CheckIcon className="w-3 h-3" />}
      {status === 'expired' && <ExclamationTriangleIcon className="w-3 h-3" />}
      {status === 'revoked' && <XIcon className="w-3 h-3" />}
      {status === 'superseded' && <RefreshIcon className="w-3 h-3" />}
      {c.label}
    </span>
  );
};

// ─── Channel Badge ──────────────────────────────────────────────────────────
const ChannelBadge: React.FC<{ channel?: string }> = ({ channel }) => {
  const ch = channel || 'email';
  if (ch === 'whatsapp') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-3xs font-bold bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400">
        <DeviceMobileIcon className="w-2.5 h-2.5" /> WhatsApp
      </span>
    );
  }
  if (ch === 'both') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-3xs font-bold bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400">
        <MailIcon className="w-2.5 h-2.5" /> Email + WhatsApp
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-3xs font-bold bg-slate-50 dark:bg-zinc-700 text-slate-600 dark:text-zinc-400">
      <MailIcon className="w-2.5 h-2.5" /> Email
    </span>
  );
};

// ─── Portal Type Badge ──────────────────────────────────────────────────────
const PortalTypeBadge: React.FC<{ portalType: string }> = ({ portalType }) => {
  if (portalType === 'resident') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-3xs font-bold bg-sky-50 dark:bg-sky-900/20 text-sky-700 dark:text-sky-400">
        <OfficeBuildingIcon className="w-2.5 h-2.5" /> Resident
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-3xs font-bold bg-violet-50 dark:bg-violet-900/20 text-violet-700 dark:text-violet-400">
      <UsersIcon className="w-2.5 h-2.5" /> Client
    </span>
  );
};

// ─── Invite Form ─────────────────────────────────────────────────────────────
const InviteList: React.FC<{
  invites: any[];
  portalType: 'client' | 'resident';
  resendingId: string | null;
  onResend: (invite: any) => void;
  onRevoke: (inviteId: string) => void;
  onDelete: (invite: any) => void;
  onCopyLink: (invite: any) => void;
  onPreview: (invite: any) => void;
  showPortalTypeBadge?: boolean;
}> = ({ invites, portalType, resendingId, onResend, onRevoke, onDelete, onCopyLink, onPreview, showPortalTypeBadge }) => {
  const isProperty = portalType === 'resident';

  const [filterStatus, setFilterStatus] = useState<string>('all');

  const filteredInvites = useMemo(() => {
    if (filterStatus === 'all') return invites;
    return invites.filter((inv: any) => inv.status === filterStatus);
  }, [invites, filterStatus]);

  // Count by status
  const statusCounts = useMemo(() => {
    return {
      all: invites.length,
      pending: invites.filter((i: any) => i.status === 'pending').length,
      accepted: invites.filter((i: any) => i.status === 'accepted').length,
      expired: invites.filter((i: any) => i.status === 'expired').length,
      revoked: invites.filter((i: any) => i.status === 'revoked').length,
    };
  }, [invites]);

  const portalLabel = isProperty ? 'resident' : 'client';

  return (
    <div className="space-y-4">
      {/* Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        {[
          { key: 'all', label: 'All' },
          { key: 'pending', label: 'Pending' },
          { key: 'accepted', label: 'Active' },
          { key: 'expired', label: 'Expired' },
          { key: 'revoked', label: 'Revoked' },
        ].map(tab => (
          <button
            key={tab.key}
            onClick={() => setFilterStatus(tab.key)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
              filterStatus === tab.key
                ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800/50'
                : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 border border-transparent hover:bg-slate-200 dark:hover:bg-zinc-600'
            }`}
          >
            {tab.label}
            {(statusCounts as any)[tab.key] > 0 && (
              <span className={`ml-0.5 px-1.5 py-0.5 rounded-full text-3xs ${
                filterStatus === tab.key
                  ? 'bg-primary-100 dark:bg-primary-800/40 text-primary-600 dark:text-primary-300'
                  : 'bg-slate-200 dark:bg-zinc-600 text-slate-500 dark:text-zinc-400'
              }`}>
                {(statusCounts as any)[tab.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Invitations List */}
      {filteredInvites.length === 0 ? (
        <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-6 text-center">
          <div className="w-10 h-10 mx-auto rounded-lg bg-slate-100 dark:bg-zinc-700 flex items-center justify-center mb-2">
            <MailIcon className="w-5 h-5 text-slate-400 dark:text-zinc-500" />
          </div>
          <p className="text-sm font-semibold text-slate-700 dark:text-zinc-300 mb-1">
            No {filterStatus === 'all' ? '' : filterStatus + ' '}{portalLabel} invitations
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {filterStatus === 'all'
              ? `Click "Invite ${isProperty ? 'Resident' : 'Client'}" to send your first portal invitation.`
              : `No ${filterStatus} invitations found. Try a different filter.`}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredInvites.map((invite: any) => {
            const isPending = invite.status === 'pending';
            const isActive = invite.status === 'accepted';
            const isResending = resendingId === String(invite._id);

            return (
              <div
                key={invite._id}
                className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-3 flex flex-col sm:flex-row sm:items-center gap-3"
              >
                {/* Avatar + Info */}
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold ${
                    isActive
                      ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400'
                      : isPending
                      ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400'
                      : 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400'
                  }`}>
                    {(invite.inviteeName || invite.inviteeEmail || '?')[0].toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {invite.inviteeName || invite.inviteeEmail}
                      </p>
                      {showPortalTypeBadge && <PortalTypeBadge portalType={invite.portalType} />}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                        {invite.inviteeEmail}
                      </p>
                      {invite.inviteePhone && (
                        <p className="text-xs text-slate-500 dark:text-zinc-400">· {invite.inviteePhone}</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Status + Channel + Actions */}
                <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
                  <ChannelBadge channel={invite.channel} />
                  <StatusBadge status={invite.status} />
                  {isActive && (
                    <button
                      onClick={() => onPreview(invite)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold bg-primary-50 dark:bg-primary-900/20 text-primary-600 dark:text-primary-400 hover:bg-primary-100 dark:hover:bg-primary-900/30 transition-colors"
                      title={`Log in as this ${portalLabel} — view their exact portal for troubleshooting`}
                    >
                      <EyeIcon className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Log In As</span>
                    </button>
                  )}
                  {isPending && (
                    <>
                      <button
                        onClick={() => onCopyLink(invite)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-primary-600 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors"
                        title="Copy invite link"
                      >
                        <ClipboardIcon className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => onResend(invite)}
                        disabled={isResending}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors disabled:opacity-50"
                        title="Resend invitation"
                      >
                        {isResending ? (
                          <div className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <RefreshIcon className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        onClick={() => onRevoke(String(invite._id))}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 transition-colors"
                        title="Revoke invitation"
                      >
                        <LockClosedIcon className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  {/* Revoke/Restore toggle — available on accepted and revoked statuses */}
                  {(isActive || invite.status === 'revoked') && (
                    <button
                      onClick={() => onRevoke(String(invite._id))}
                      className={`p-1.5 rounded-lg transition-colors ${
                        invite.status === 'revoked'
                          ? 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20'
                          : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20'
                      }`}
                      title={invite.status === 'revoked' ? 'Restore portal access' : 'Revoke portal access'}
                    >
                      {invite.status === 'revoked' ? <LockOpenIcon className="w-4 h-4" /> : <LockClosedIcon className="w-4 h-4" />}
                    </button>
                  )}
                  {/* Delete permanently — available on all statuses */}
                  <button
                    onClick={() => onDelete(invite)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                    title="Delete permanently"
                  >
                    <TrashIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ─── Portal Section ─────────────────────────────────────────────────────────
// A reusable section for one portal type (Client or Resident)
const PortalSection: React.FC<{
  portalType: 'client' | 'resident';
  invites: any[];
  firmId: string;
  inviterId: string;
  canUsePortal: boolean;
  isUnified: boolean;
  hasRelatedData: boolean;  // Has matters (client) or properties (resident)
  relatedDataHint: string;  // What to show when no related data
  resendingId: string | null;
  onResend: (invite: any) => void;
  onRevoke: (inviteId: string) => void;
  onDelete: (invite: any) => void;
  onCopyLink: (invite: any, portalType: string) => void;
  onPreview: (invite: any) => void;
}> = ({ portalType, invites, firmId, inviterId, canUsePortal, isUnified, hasRelatedData, relatedDataHint, resendingId, onResend, onRevoke, onDelete, onCopyLink, onPreview }) => {
  const isProperty = portalType === 'resident';
  const [showInviteForm, setShowInviteForm] = useState(false);

  const title = isProperty ? "Residents' Portal" : 'Client Portal';
  const icon = isProperty ? <OfficeBuildingIcon className="w-5 h-5 text-sky-500" /> : <UsersIcon className="w-5 h-5 text-violet-500" />;
  const inviteLabel = isProperty ? 'Resident' : 'Client';
  const description = isProperty
    ? 'Grant residents self-service access to their payment ledgers, maintenance tickets, and receipts.'
    : 'Grant clients self-service access to their matters, documents, messages, and billing.';

  // ── Plan gate ──
  if (!canUsePortal) {
    return (
      <div className="flex flex-col items-center justify-center text-center p-8 bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700">
        <div className="w-14 h-14 bg-amber-50 dark:bg-amber-900/20 rounded-2xl flex items-center justify-center mb-4">
          <LockClosedIcon className="w-7 h-7 text-amber-500" />
        </div>
        <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
          {title} — Upgrade Required
        </h3>
        <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-md leading-relaxed">
          Portal access management is available on <strong>Growth</strong> and <strong>Pro</strong> plans.
          Upgrade your subscription to invite {isProperty ? 'residents' : 'clients'} and grant them self-service access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Section header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            {icon}
            {title}
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            {description}
            {!hasRelatedData && (
              <span className="block mt-1 text-amber-600 dark:text-amber-400 font-medium">
                {relatedDataHint}
              </span>
            )}
          </p>
        </div>
        {!showInviteForm && (
          <button
            onClick={() => setShowInviteForm(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-lg font-semibold text-sm hover:bg-primary-700 transition-colors shadow-sm whitespace-nowrap"
          >
            <PlusIcon className="w-4 h-4" />
            Invite {inviteLabel}
          </button>
        )}
      </div>

      {/* Invite Form */}
      {showInviteForm && (
        <InviteForm
          firmId={firmId}
          inviterId={inviterId}
          portalType={portalType}
          onSent={() => setShowInviteForm(false)}
          onCancel={() => setShowInviteForm(false)}
        />
      )}

      {/* Invite List */}
      <InviteList
        invites={invites}
        portalType={portalType}
        resendingId={resendingId}
        onResend={onResend}
        onRevoke={onRevoke}
        onDelete={onDelete}
        onCopyLink={(invite) => onCopyLink(invite, portalType)}
        onPreview={(invite) => onPreview(invite)}
      />
    </div>
  );
};

// ─── Main Component ────────────────────────────────────────────────────────
// ─── VMS (SentryPass) — the not-enabled card ──────────────────────────
// VMS ENTITLEMENT (2026-11-27): shown in Portal Access when the workspace
// has no founder-approved capability (vmsCapability false) — the operational
// toggles only render once the founder approves the workspace's request.
const VmsNotEnabledCard: React.FC<{
  requestStatus: string;
  isAtrium: boolean;
  onRequestAccess: () => void;
}> = ({ requestStatus, isAtrium, onRequestAccess }) => {
  const pending = requestStatus === 'pending';
  const declined = requestStatus === 'declined';
  return (
    <div className="bg-slate-50 dark:bg-zinc-800/60 rounded-2xl border border-slate-200 dark:border-zinc-700/60 p-4 sm:p-6">
      <div className="flex items-center gap-2 mb-3">
        <div className="p-2 bg-slate-200 dark:bg-zinc-700 rounded-lg">
          <VisitorIcon className="w-5 h-5 text-slate-500 dark:text-zinc-400" />
        </div>
        <div className="min-w-0">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm">Visitor Management System</h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">Estate operations add-on — approval required</p>
        </div>
        {pending && (
          <span className="ml-auto text-2xs font-bold bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-2 py-0.5 rounded-full flex-shrink-0">Under review</span>
        )}
        {declined && (
          <span className="ml-auto text-2xs font-bold bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400 px-2 py-0.5 rounded-full flex-shrink-0">Not approved</span>
        )}
      </div>
      <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 leading-relaxed mb-4">
        {pending
          ? 'Your VMS (SentryPass) access request is with the founder for review — you\u2019ll be notified in-app and by email once it\u2019s decided.'
          : isAtrium
            ? 'VMS (SentryPass) is an approval-required paid add-on for Atrium workspaces: resident visitor codes, gatehouse verification, and estate security reports. Request activation — the founder reviews each estate.'
            : 'VMS (SentryPass) is an estate-operations add-on, excluded from Komplete by default. If your firm directly manages physical estate security, you can request it — the founder reviews each case.'}
      </p>
      <Button
        variant="primary"
        size="md"
        onClick={onRequestAccess}
      >
        {pending ? 'View request status' : declined ? 'Request again' : 'Request Access'}
      </Button>
    </div>
  );
};

export const PortalAccessSettings: React.FC = () => {
  const { currentUser, loginAsUser, bearerToken } = useAuth();
  const { addToast, navigateTo } = useUI();
  const convex = useConvex();
  const { isProperty, isLegal, isUnified, hasPropertyFeatures, hasLegalFeatures } = useProduct();
  const { canUseClientPortal, canUseTenantPortal } = useFeatures();

  const firmId = currentUser?.firmId || '';

  const [resendingId, setResendingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);  // The invite being deleted
  const [isDeleting, setIsDeleting] = useState(false);

  // Fetch ALL portal invites for this firm
  const invites = useQuery(
    api.portals.getPortalInvitesByFirm,
    firmId ? { firmId, sessionToken: (bearerToken ?? undefined) || undefined } : 'skip'
  );

  // Fetch portal settings for messaging toggles
  // Round A (C2) hardened this query to require a verified caller — pass the
  // bearer session token (same convention as getPortalInvitesByFirm above),
  // otherwise resolveCaller throws Unauthenticated and the panel crashes.
  const portalSettings = useQuery(
    api.portals.getFirmPortalSettings,
    firmId ? { firmId, sessionToken: (bearerToken ?? undefined) || undefined } : 'skip'
  );

  // VMS ENTITLEMENT (2026-11-27): the workspace's request/approval state —
  // drives the not-enabled card (request status) until vmsCapability lands.
  const vmsAccessState = useQuery(
    api.myFunctions.getVmsAccessState,
    firmId && currentUser?.email ? { firmId, userEmail: currentUser.email, sessionToken: (bearerToken ?? undefined) || undefined } : 'skip'
  );

  const updateSettings = useMutation(api.portals.updateFirmPortalSettings);

  const revokeInvite = useMutation(api.portals.revokePortalInvite);
  const deleteInvite = useMutation(api.portals.deletePortalInviteAndCleanup);
  const hardDeleteInvite = useMutation(api.portals.deletePortalInvite);
  const resendInvite = useAction(api.portals.resendPortalInvite);

  // Separate invites by portal type
  const clientInvites = useMemo(() => {
    if (!invites) return [];
    return invites.filter((inv: any) => inv.portalType === 'client');
  }, [invites]);

  const residentInvites = useMemo(() => {
    if (!invites) return [];
    return invites.filter((inv: any) => inv.portalType === 'resident');
  }, [invites]);

  // Check if firm has matters and properties
  const { coreState } = useCoreState();
  const { handleUpdateFirmDetails } = useDataActions();
  const { matterState } = useMatterState();
  const [estateNameInput, setEstateNameInput] = useState<string>(
    String((coreState?.firmDetails as any)?.settings?.estateName || '')
  );
  const [savingEstateName, setSavingEstateName] = useState(false);

  const handleSaveEstateName = async () => {
    setSavingEstateName(true);
    try {
      const currentSettings = (coreState?.firmDetails as any)?.settings || {};
      await handleUpdateFirmDetails({
        settings: {
          ...currentSettings,
          estateName: estateNameInput.trim(),
        },
      } as any);
      addToast('Estate / Portal name saved.', { type: 'success' });
    } catch (e: any) {
      addToast(e?.message || 'Could not save Estate / Portal name.', { type: 'error' });
    } finally {
      setSavingEstateName(false);
    }
  };
  const hasMatters = (matterState.matters || []).length > 0;
  const hasProperties = (coreState.properties || []).length > 0;

  // Determine which portal sections to show.
  // Use hasPropertyFeatures / hasLegalFeatures (true for Komplete) rather than
  // isProperty / isLegal (which is true for pure Atrium / pure Vega only — but
  // isLegal actually DOES include 'unified' so it's already correct).
  // The bug was specifically showResidentPortal = isProperty — Komplete firms
  // (isProperty=false) couldn't see the Residents' Portal section at all.
  const showClientPortal = hasLegalFeatures;     // Vega + Komplete
  const showResidentPortal = hasPropertyFeatures; // Atrium + Komplete
  const showBoth = showClientPortal && showResidentPortal;

  const handleRevoke = async (inviteId: string) => {
    try {
      await revokeInvite({ inviteId: inviteId as any, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
      // Check if the invite was revoked or restored by checking its current status
      // The backend toggles: revoked -> accepted (restore), active/pending -> revoked
      addToast('Portal access updated.', { type: 'success' });
    } catch (err: any) {
      addToast(err.message || 'Failed to update access.', { type: 'error' });
    }
  };

  // Delete with confirmation — shows dialog, then calls cleanup mutation
  const handleDeleteRequest = (invite: any) => {
    setDeleteTarget(invite);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || isDeleting) return;
    const inviteId = deleteTarget._id;
    const inviteEmail = (deleteTarget.inviteeEmail || '').toLowerCase().trim();
    const invitePhone = deleteTarget.inviteePhone || '';
    setIsDeleting(true);
    try {
      // ── Step 1: Run the cleanup mutation ──
      // This resets the user account (role → Pending, password cleared, etc.)
      // so the same email can be re-invited cleanly.
      //
      // On the OLD (undeployed) Convex backend, this ALSO marks the invite
      // record(s) as "revoked" instead of deleting them — which is why the
      // user kept seeing the item in the list with a "revoked" badge.
      // On the NEW backend (after npx convex deploy), this hard-deletes the
      // records directly.
      try {
        await deleteInvite({
          inviteId: inviteId as any,
          inviteeEmail: inviteEmail || undefined,
          inviteePhone: invitePhone || undefined,
          userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined,
        });
      } catch (cleanupErr: any) {
        console.warn('[PortalAccessSettings] Cleanup mutation failed (continuing to hard-delete):', cleanupErr);
        // Non-fatal — we still want to hard-delete the invite record below
      }

      // ── Step 2: HARD-DELETE all invite records for this email ──
      // This guarantees the item disappears from the list ENTIRELY, regardless
      // of whether the OLD or NEW backend is running. The user explicitly
      // wants Delete to remove the item — not leave it as "revoked".
      //
      // We fetch all invites for this email (including the target + any
      // cascade-revoked ones from Step 1) and hard-delete each one. This
      // handles three cases:
      //   1. OLD backend: Step 1 marked them as "revoked" → we hard-delete them now
      //   2. NEW backend: Step 1 already hard-deleted them → these calls fail
      //      silently (record not found) — wrapped in try/catch
      //   3. Email had multiple invite records (cross-firm, etc.) → all get
      //      hard-deleted so the email is fully reusable
      const invitesToHardDelete: string[] = [String(inviteId)];
      if (inviteEmail) {
        try {
          const allInvitesForEmail: any = await convex.query(
            api.portals.getPortalInvitesByEmail,
            { email: inviteEmail, sessionToken: (bearerToken ?? undefined) || undefined }
          );
          if (Array.isArray(allInvitesForEmail)) {
            for (const inv of allInvitesForEmail) {
              const id = String(inv._id);
              if (!invitesToHardDelete.includes(id)) {
                invitesToHardDelete.push(id);
              }
            }
          }
        } catch (fetchErr: any) {
          console.warn('[PortalAccessSettings] Could not fetch cascade invites — only deleting the target:', fetchErr);
          // Non-fatal — we'll still delete the target invite below
        }
      }

      let hardDeletedCount = 0;
      for (const id of invitesToHardDelete) {
        try {
          await hardDeleteInvite({ inviteId: id as any, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
          hardDeletedCount++;
        } catch (e: any) {
          // Already deleted by Step 1 (new backend), or already gone — non-fatal
        }
      }

      addToast('Portal access deleted. The user can now be re-invited with a fresh invitation.', { type: 'success' });
      setDeleteTarget(null);
    } catch (err: any) {
      console.error('[PortalAccessSettings] Delete failed:', err);
      addToast(err.message || 'Failed to delete invitation. Please try again.', { type: 'error' });
      // Don't close the dialog on error — let the user retry or cancel
    } finally {
      setIsDeleting(false);
    }
  };

  const handleResend = async (invite: any) => {
    setResendingId(String(invite._id));
    try {
      const result = await resendInvite({ inviteId: invite._id, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined, origin: window.location.origin });
      const parts: string[] = [];
      if (result.emailSent) parts.push('email delivered');
      else if (result.emailSimulated) parts.push('email simulated (Brevo API key not configured)');
      else if ((result as any).emailSkipped) parts.push('email skipped (no email address on file)');
      if (result.whatsappSent) parts.push('WhatsApp delivered');
      else if (result.whatsappSimulated) parts.push('WhatsApp simulated');
      else if ((result as any).whatsappSkipped) parts.push('WhatsApp skipped (no phone number on file)');

      if (parts.length === 0) {
        addToast('Invitation link refreshed, but no contact info found. Add an email or phone number to the contact and try again.', { type: 'warning', duration: 6000 });
      } else {
        addToast(`Invitation resent — ${parts.join(', ')}.`, { type: 'success' });
      }
    } catch (err: any) {
      addToast(translateError(err, 'resend invitation'), { type: 'error' });
    } finally {
      setResendingId(null);
    }
  };

  // FIX: Copy link now uses /setup-password URL (not the login page)
  // This ensures new users without accounts can create their password
  // UX-12 (Phase 1): the copied link now reflects the CURRENT deployment
  // (allowlisted) instead of the hard-coded Vega-branded domain.
  const handleCopyInviteLink = (invite: any, portalType: string) => {
    const portalBase = portalSetupPasswordBase(window.location.origin);
    const inviteUrl = invite.token
      ? `${portalBase}?token=${invite.token}`
      : portalBase;
    navigator.clipboard.writeText(inviteUrl).then(() => {
      addToast('Invite link copied! The recipient can use this link to set up their password and access the portal.', { type: 'success' });
    }).catch(() => {
      addToast('Failed to copy link', { type: 'error' });
    });
  };

  // ── "Log In As" — portal troubleshooting preview (2026-12-13 rewire) ──
  // RENAMED + REWIRED: this was the "Preview" button whose impersonation
  // silently died since the R16 strict round — AuthContext.loginAsUser passed
  // the invitee's EMAIL to startImpersonationSession, whose old
  // targetUserId: v.id("users") args rejected it BEFORE the handler ran, so
  // every click from Settings failed with only a console.warn. The server
  // mutation now resolves the target by email (portal-first), and this
  // handler resolves the REAL user record up front so the admin previews
  // the actual account (the server still re-verifies role + firm + admin
  // caller and mints an audited session).
  const handlePreview = async (invite: any) => {
    const portalEmail = invite.inviteeEmail;
    if (!portalEmail) {
      addToast('No email on file for this portal user.', { type: 'error' });
      return;
    }
    // Guard: only attempt impersonation for accepted invites. Pending
    // invites mean the user hasn't set up their portal account yet —
    // impersonation would fail because no activated portal record exists.
    if (invite.status && invite.status !== 'accepted') {
      addToast(
        `This ${invite.portalType === 'client' ? 'client' : 'resident'} hasn't activated their portal account yet. They need to accept the invitation first.`,
        { type: 'warning', duration: 6000 }
      );
      return;
    }
    // Resolve the REAL user record (portal-first) — impersonation needs a
    // live portal account; the invite row alone can drift. The resolved
    // record's _id / name / firm feed the impersonation so the admin sees
    // exactly this user's portal.
    let resolvedUser: any = null;
    try {
      resolvedUser = await convex.query(api.myFunctions.getUser, {
        tokenIdentifier: String(portalEmail).toLowerCase().trim(),
        preferPortalRole: true,
      });
    } catch {
      // Non-blocking — the server-side mutation re-resolves and explains.
    }
    if (!resolvedUser) {
      addToast(
        `No activated portal account exists for ${portalEmail} yet. They must accept the invitation and set their password before you can view their portal.`,
        { type: 'warning', duration: 7000 }
      );
      return;
    }
    const expectedRole = invite.portalType === 'client' ? 'Client' : 'Tenant';
    // Duplicate-email warning (kept from the old pre-check): the resolved
    // role differs from the invite's expectation — the admin can still
    // preview, but should clean the duplicate afterwards.
    if (resolvedUser.role && resolvedUser.role !== expectedRole && resolvedUser.role !== 'Pending') {
      addToast(
        `Heads up: ${portalEmail} is registered as ${resolvedUser.role} in the database, not ${expectedRole}. ` +
        `You can still preview the portal (the role override will take effect), but you should clean up this duplicate after you're done. ` +
        `Use the "Find Duplicate Emails" tool in Settings → Diagnostics to see all conflicts.`,
        { type: 'warning', duration: 10000 }
      );
    }
    // Use the auth system's impersonation to view the portal as this user.
    // The role field here is the EXPECTED role — AuthContext verifies the
    // actual DB role after the session switches.
    const portalUser = {
      id: resolvedUser._id || resolvedUser.id || portalEmail,
      _id: resolvedUser._id,
      firmId: resolvedUser.firmId || firmId,
      name: resolvedUser.name || invite.inviteeName || portalEmail,
      email: String(resolvedUser.email || portalEmail).toLowerCase(),
      role: expectedRole as any,
      avatarUrl: `https://ui-avatars.com/api/?name=${encodeURIComponent(invite.inviteeName || portalEmail)}&background=random`,
      onboardingCompleted: true,
      showProTips: false,
      product: resolvedUser.product || (invite.portalType === 'client' ? 'legal' : 'property'),
      portalPresenceHidden: invite.portalType === 'resident',
    };
    loginAsUser(portalUser as any);
    addToast(
      `Viewing the ${invite.portalType === 'client' ? 'Client' : 'Resident'} portal as ${resolvedUser.name || invite.inviteeName || portalEmail}. Use the “Exit to Admin Workspace” banner at the top of the portal to return here at any time.`,
      { type: 'success', duration: 7000 }
    );
    // Navigate to root so the portal dashboard is shown (not the settings page)
    // Use navigate() to preserve in-memory state during impersonation
    navigateTo('dashboard');
  };

  // handlePreviewWithDuplicateCheck — retired alias (2026-12-13): the
  // duplicate pre-check is now INSIDE handlePreview (one server round-trip,
  // one code path). Kept as a forwarding wrapper so the section props stay
  // stable; the behavior is identical to calling handlePreview directly.
  const handlePreviewWithDuplicateCheck = (invite: any) => {
    void handlePreview(invite);
  };

  const isLoading = invites === undefined;

  // ── Loading state ──
  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <Skeleton variant="text" className="h-7 w-48 mb-2" />
          <Skeleton variant="text" className="h-4 w-72" />
        </div>
        {[1, 2, 3].map(i => (
          <div key={i} className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 p-4">
            <div className="flex items-center gap-3">
              <Skeleton variant="circular" className="w-10 h-10" />
              <div className="flex-1 space-y-2">
                <Skeleton variant="text" className="h-4 w-1/3" />
                <Skeleton variant="text" className="h-3 w-1/4" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // Build delete dialog info
  const deleteDialogName = deleteTarget?.inviteeName || '';
  const deleteDialogEmail = deleteTarget?.inviteeEmail || '';

  // ── Unified/Komplete layout: dual portal sections ──
  if (showBoth) {
    return (
      <div className="space-y-8">
        <DeleteConfirmDialog
          isOpen={!!deleteTarget}
          inviteName={deleteDialogName}
          inviteEmail={deleteDialogEmail}
          isDeleting={isDeleting}
          onConfirm={handleDeleteConfirm}
          onCancel={() => { if (!isDeleting) setDeleteTarget(null); }}
        />

        {/* Page header */}
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheckIcon className="w-5 h-5 text-primary-500" />
            Portal Access
          </h3>
          <p className="text-sm text-slate-500 dark:text-zinc-400 mt-1">
            Manage portal access for your clients and residents. Send invitations via email or WhatsApp.
          </p>
        </div>

        {/* Portal Settings Card */}
        <div className="bg-white dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-800 p-5">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200 mb-4">Portal Settings</h3>
          <div className="space-y-4">
            {showResidentPortal && (
              <div className="pb-4 border-b border-slate-100 dark:border-zinc-800">
                <div className="flex flex-wrap items-end gap-2">
                  <Input
                    type="text"
                    label="Estate / Portal Name"
                    placeholder={coreState?.firmDetails?.name || 'e.g. Victoria Crest Estate'}
                    value={estateNameInput}
                    onChange={(e) => setEstateNameInput(e.target.value)}
                    className="flex-1 min-w-[220px]"
                    containerClassName="!mb-0 flex-1"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={savingEstateName}
                    onClick={() => void handleSaveEstateName()}
                  >
                    {savingEstateName ? 'Saving…' : 'Save Name'}
                  </Button>
                </div>
                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1.5">
                  Residents see: &ldquo;invited you to access the Residents&apos; Portal for{' '}
                  <strong className="text-slate-700 dark:text-zinc-200">
                    {estateNameInput.trim() || coreState?.firmDetails?.name || 'your property'}
                  </strong>
                  &rdquo; (falls back to property name/address if blank).
                </p>
              </div>
            )}
            {/* Resident Messaging Toggle */}
            {showResidentPortal && (
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Resident Messaging</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">Allow residents to send messages to their property manager through the portal. Off by default.</p>
                </div>
                <button
                  onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), tenantMessagingEnabled: !portalSettings?.tenantMessagingEnabled })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${portalSettings?.tenantMessagingEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.tenantMessagingEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            )}
            {/* Client Messaging Toggle */}
            {showClientPortal && (
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Client Messaging</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">Allow clients to send messages to their firm through the portal. Off by default.</p>
                </div>
                <button
                  onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), clientMessagingEnabled: !portalSettings?.clientMessagingEnabled })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${portalSettings?.clientMessagingEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.clientMessagingEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Service Request Types — admin-configurable catalog for both portals */}
        {showResidentPortal && <ServiceRequestTypesConfig portalType="resident" />}
        {showClientPortal && <ServiceRequestTypesConfig portalType="client" />}

        {/* ─── Visitor Management System (VMS) Settings ─────────────────── */}
        {showResidentPortal && (
          portalSettings?.vmsCapability ? (
          <div className="bg-emerald-50/30 dark:bg-emerald-900/5 rounded-2xl border border-emerald-100 dark:border-emerald-900/20 p-4 sm:p-6">
            <div className="flex items-center gap-2 mb-4">
              <div className="p-2 bg-emerald-100 dark:bg-emerald-900/30 rounded-lg">
                <VisitorIcon className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">Visitor Management System</h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400">Gate access codes, verification, and notifications</p>
              </div>
            </div>

            {/* Master toggle */}
            <div className="flex items-center justify-between py-3 border-b border-slate-100 dark:border-zinc-700/50">
              <div className="flex-1 min-w-0 pr-3">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Enable Visitor Codes</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Residents can generate 6-digit access codes for their visitors</p>
              </div>
              <button
                onClick={() => updateSettings({ firmId, vmsEnabled: !portalSettings?.vmsEnabled, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${portalSettings?.vmsEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.vmsEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

            {/* Gatekeeper notifications */}
            <div className="flex items-center justify-between py-3 border-b border-slate-100 dark:border-zinc-700/50">
              <div className="flex-1 min-w-0 pr-3">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Gatekeeper Notifications</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Send WhatsApp alert to gatekeeper when a visitor is verified</p>
              </div>
              <button
                onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), vmsGatekeeperNotifications: !portalSettings?.vmsGatekeeperNotifications })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${portalSettings?.vmsGatekeeperNotifications ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.vmsGatekeeperNotifications ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

            {/* Resident notifications */}
            <div className="flex items-center justify-between py-3 border-b border-slate-100 dark:border-zinc-700/50">
              <div className="flex-1 min-w-0 pr-3">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Resident Arrival Notifications</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Send WhatsApp to resident when their visitor checks in at the gate</p>
              </div>
              <button
                onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), vmsResidentNotifications: !portalSettings?.vmsResidentNotifications })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${portalSettings?.vmsResidentNotifications ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.vmsResidentNotifications ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>

            {/* Grace period + Default expiry */}
            <div className="grid grid-cols-2 gap-3 mt-4">
              <div>
                <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Grace Period (minutes)</label>
                <select
                  value={portalSettings?.vmsGracePeriodMinutes ?? 30}
                  onChange={(e) => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), vmsGracePeriodMinutes: parseInt(e.target.value) })}
                  className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                >
                  <option value={0}>No grace</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min (default)</option>
                  <option value={60}>1 hour</option>
                </select>
              </div>
              <div>
                <label className="block text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1.5">Default Validity</label>
                <select
                  value={portalSettings?.vmsDefaultExpiryHours ?? 6}
                  onChange={(e) => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), vmsDefaultExpiryHours: parseInt(e.target.value) })}
                  className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500/30"
                >
                  <option value={2}>2 Hours</option>
                  <option value={6}>6 Hours</option>
                  <option value={12}>12 Hours</option>
                  <option value={24}>24 Hours</option>
                </select>
              </div>
            </div>

            <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/10 rounded-lg border border-blue-100 dark:border-blue-800/30">
              <p className="text-2xs text-blue-700 dark:text-blue-400 leading-relaxed">
                <strong>How it works:</strong> Residents generate 6-digit codes from their portal. Gatekeepers verify codes at the gate using the Gatekeeper Interface. Notifications are sent via WhatsApp when enabled.
              </p>
            </div>
          </div>
          ) : (
          /* VMS ENTITLEMENT (2026-11-27): the founder-approved capability is
             absent — the operational toggles are meaningless until the
             workspace is approved, so this section shows the add-on state
             and routes the admin to the Request Access screen instead. */
          <VmsNotEnabledCard
            requestStatus={(vmsAccessState as any)?.vmsRequestStatus || 'none'}
            isAtrium={isProperty || (!isUnified && !showClientPortal)}
            onRequestAccess={() => navigateTo('securityAccess')}
          />
          )
        )}

        {/* Client Portal Section — primary for Komplete/lawyers */}
        <div className="bg-violet-50/30 dark:bg-violet-900/5 rounded-2xl border border-violet-100 dark:border-violet-900/20 p-4 sm:p-6">
          <PortalSection
            portalType="client"
            invites={clientInvites}
            firmId={firmId}
            inviterId={currentUser?.id || ''}
            canUsePortal={canUseClientPortal}
            isUnified={isUnified}
            hasRelatedData={hasMatters}
            relatedDataHint="No matters yet — create a matter to link it when inviting a client."
            resendingId={resendingId}
            onResend={handleResend}
            onRevoke={handleRevoke}
            onDelete={handleDeleteRequest}
            onCopyLink={handleCopyInviteLink}
            onPreview={handlePreviewWithDuplicateCheck}
          />
        </div>

        {/* Residents' Portal Section — secondary for Komplete/lawyers */}
        <div className="bg-sky-50/30 dark:bg-sky-900/5 rounded-2xl border border-sky-100 dark:border-sky-900/20 p-4 sm:p-6">
          <PortalSection
            portalType="resident"
            invites={residentInvites}
            firmId={firmId}
            inviterId={currentUser?.id || ''}
            canUsePortal={canUseTenantPortal}
            isUnified={isUnified}
            hasRelatedData={hasProperties}
            relatedDataHint="No properties yet — add properties to link them when inviting a resident."
            resendingId={resendingId}
            onResend={handleResend}
            onRevoke={handleRevoke}
            onDelete={handleDeleteRequest}
            onCopyLink={handleCopyInviteLink}
            onPreview={handlePreviewWithDuplicateCheck}
          />
        </div>

        {/* Security Notice */}
        <SecurityNotice isProperty={false} isUnified={true} />
      </div>
    );
  }

  // ── Single-product layout (Vega or Atrium) ──
  const singlePortalType = showClientPortal ? 'client' as const : 'resident' as const;
  const singleCanUse = showClientPortal ? canUseClientPortal : canUseTenantPortal;
  const singleInvites = showClientPortal ? clientInvites : residentInvites;
  const singleHasRelatedData = showClientPortal ? hasMatters : hasProperties;
  const singleRelatedHint = showClientPortal
    ? "No matters yet — create a matter to link it when inviting a client."
    : "No properties yet — add properties to link them when inviting a resident.";

  if (!singleCanUse) {
    return (
      <div className="flex flex-col items-center justify-center text-center p-8">
        <div className="w-16 h-16 bg-amber-50 dark:bg-amber-900/20 rounded-2xl flex items-center justify-center mb-4">
          <LockClosedIcon className="w-8 h-8 text-amber-500" />
        </div>
        <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
          {isProperty ? "Residents' Portal" : "Client Portal"} — Upgrade Required
        </h3>
        <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-md leading-relaxed">
          Portal access management is available on <strong>Growth</strong> and <strong>Pro</strong> plans.
          Upgrade your subscription to invite {isProperty ? 'residents' : 'clients'} and grant them self-service access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <DeleteConfirmDialog
        isOpen={!!deleteTarget}
        inviteName={deleteDialogName}
        inviteEmail={deleteDialogEmail}
        isDeleting={isDeleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => { if (!isDeleting) setDeleteTarget(null); }}
      />

      {/* Portal Settings Card */}
      <div className="bg-white dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-800 p-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200 mb-4">Portal Settings</h3>
        <div className="space-y-4">
          {/* Resident Messaging Toggle */}
          {showResidentPortal && (
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Resident Messaging</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">Allow residents to send messages to their property manager through the portal. Off by default.</p>
              </div>
              <button
                onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), tenantMessagingEnabled: !portalSettings?.tenantMessagingEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${portalSettings?.tenantMessagingEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.tenantMessagingEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          )}
          {/* Client Messaging Toggle */}
          {showClientPortal && (
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700 dark:text-zinc-300">Client Messaging</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">Allow clients to send messages to their firm through the portal. Off by default.</p>
              </div>
              <button
                onClick={() => updateSettings({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), clientMessagingEnabled: !portalSettings?.clientMessagingEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${portalSettings?.clientMessagingEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-600'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${portalSettings?.clientMessagingEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Service Request Types — admin-configurable catalog */}
      <ServiceRequestTypesConfig portalType={singlePortalType} />

      <PortalSection
        portalType={singlePortalType}
        invites={singleInvites}
        firmId={firmId}
        inviterId={currentUser?.id || ''}
        canUsePortal={singleCanUse}
        isUnified={false}
        hasRelatedData={singleHasRelatedData}
        relatedDataHint={singleRelatedHint}
        resendingId={resendingId}
        onResend={handleResend}
        onRevoke={handleRevoke}
        onDelete={handleDeleteRequest}
        onCopyLink={handleCopyInviteLink}
        onPreview={handlePreviewWithDuplicateCheck}
      />

      <SecurityNotice isProperty={isProperty} isUnified={false} />

      {/* Active Portal Users — list of users who have already accepted
          invitations and have portal accounts. This is SEPARATE from the
          team members list in Firm Settings, which only shows app users
          (Lawyers, Paralegals, Admins). Portal users (Clients, Tenants)
          are managed here. */}
      <PortalUsersList coreState={coreState} />
    </div>
  );
};

// ─── Portal Users List ──────────────────────────────────────────────────────
const PortalUsersList: React.FC<{ coreState: any }> = ({ coreState }) => {
  const portalUsers = (coreState.users || []).filter((u: any) =>
    u.role === 'Client' || u.role === 'Tenant'
  );

  if (portalUsers.length === 0) {
    return (
      <div className="bg-white dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-800 p-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200 mb-2">Active Portal Users</h3>
        <p className="text-xs text-slate-400 dark:text-zinc-500">No portal users have accepted invitations yet. Invite {coreState.firmDetails?.product === 'atrium' ? 'residents' : 'clients'} using the invitation form above.</p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-800 p-5">
      <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-200 mb-4">Active Portal Users ({portalUsers.length})</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-400 dark:text-zinc-500 border-b border-slate-100 dark:border-zinc-800">
              <th className="pb-2 font-semibold">Name</th>
              <th className="pb-2 font-semibold">Email</th>
              <th className="pb-2 font-semibold">Type</th>
              <th className="pb-2 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {portalUsers.map((user: any) => (
              <tr key={user.id} className="border-b border-slate-50 dark:border-zinc-800/50">
                <td className="py-2 font-medium text-slate-700 dark:text-zinc-300">{user.name || '—'}</td>
                <td className="py-2 text-slate-500 dark:text-zinc-400">{user.email || '—'}</td>
                <td className="py-2">
                  <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400">
                    {user.role === 'Client' ? 'Client' : 'Resident'}
                  </span>
                </td>
                <td className="py-2">
                  <span className="inline-flex items-center gap-1 text-2xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Active
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ─── Security Notice ────────────────────────────────────────────────────────
const SecurityNotice: React.FC<{ isProperty: boolean; isUnified: boolean }> = ({ isProperty, isUnified }) => (
  <div className="bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-700 rounded-lg p-4">
    <div className="flex items-start gap-3">
      <ShieldCheckIcon className="w-5 h-5 text-slate-400 dark:text-zinc-500 flex-shrink-0 mt-0.5" />
      <div>
        <p className="text-sm font-semibold text-slate-700 dark:text-zinc-300">Security & Data Protection</p>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
          Invitation links expire after 30 days for security, but once a resident sets their password they can
          access the portal anytime — the 30-day window only applies to the initial invitation, not to ongoing access.
          Passwords are hashed with PBKDF2-SHA512 and never stored in plaintext. All data is encrypted in transit and at rest, compliant with NDPA 2023.
          {isUnified && ' Both Client and Resident portals share the same security infrastructure.'}
        </p>
      </div>
    </div>
  </div>
);


