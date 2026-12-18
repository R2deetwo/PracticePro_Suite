
import React, { useState, useMemo } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { User, FirmDetails, ModalType, CourtType, UserRole, SubscriptionPlan } from '../../types';
import { usePermissions } from '../../hooks/usePermissions';
import { getInitials, getUserColor } from '../../utils/colorUtils';
import { EditIcon, TrashIcon, SearchIcon, UserCircleIcon, PlusIcon, GavelIconLarge, CalculatorIcon, DocumentIcon, ZapIcon, GlobeIcon, LockClosedIcon, ShieldCheckIcon, RevertIcon, OfficeBuildingIcon, BillingIcon } from '../../constants';
import RpcGuidanceAgent from '../RpcGuidanceTip';
import InviteColleagueRow from '../workspace/InviteColleagueRow';
// ui/ primitives (ADR-0004) — the compliance toggle + its row actions use
// Button (bare carries the exact classes + switch semantics), so this
// round adds ZERO raw form elements.
import { Button } from '../ui';
// PASS 2 §3: the compliance + trust toggles ride the shared ToggleSwitch
// primitive (consistent switch styling across every settings panel).
import { ToggleSwitch } from '../ui';
import { useUI } from '../../contexts/UIContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import ProTip from '../ProTip';
import { useFeatures } from '../../hooks/useFeatures';
import { useProduct } from '../../contexts/ProductContext';
// C-B SoftGate revival: the seats dimension gets the 80% soft prompt (inline,
// non-blocking) and the SoftGateModal at the wall — with real tier prices.
import SoftGateModal from '../modals/SoftGateModal';
import { seatCapacity, shouldShowSoftPrompt, type CapacityView } from '../../utils/capacityGate';
import EstateCommunitySettings from './EstateCommunitySettings';
import { copyToClipboard } from '../../utils/clipboard';

export const SettingsCard: React.FC<{ title: string; children: React.ReactNode; id?: string, className?: string, onTitleClick?: () => void }> = ({ title, children, id, className, onTitleClick }) => (
    // PASS 2 §3 (OLED/dark border fix): the card used to carry a dim-700
    // border override — but the dim-* ramp is INVERTED in dark mode
    // (dim-700 maps to rgb(228,228,231), a near-white), so every Firm
    // Details card rendered with a harsh bright border on dark/OLED
    // backgrounds. Standard surface tokens replace it (zinc-800 border,
    // zinc-900 surface — the same pair the rest of Settings uses), and the
    // ambiguous duplicate raw-hex surface override (CSS-order-dependent
    // with the zinc-900 token) is dropped for ONE unambiguous token.
    <div id={id} className={`relative overflow-hidden bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg shadow-md p-4 sm:p-5 ${className || ''}`}>
        <div className="relative z-10">
            <h3
                className={`text-base font-bold text-slate-900 dark:text-white mb-4 ${onTitleClick ? 'cursor-pointer select-none active:text-primary-500' : ''}`}
                onClick={onTitleClick}
            >
                {title}
            </h3>
            {children}
        </div>
    </div>
);

// Unified Role Badge Component
const RoleBadge: React.FC<{ role: UserRole, isPrimaryAdmin: boolean }> = ({ role, isPrimaryAdmin }) => {
    const { isProperty } = useProduct();
    let classes = "";
    let label = role.toString();
    let isPortalUser = role === UserRole.Client || role === UserRole.Tenant;

    // Primary Admin (Purple/Royal)
    if (isPrimaryAdmin) {
        classes = "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 border border-purple-200 dark:border-purple-800";
        label = "Admin (Primary)";
    }
    // Secondary Admin (Orange/Gold)
    else if (role === UserRole.Admin) {
        classes = "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300 border border-orange-200 dark:border-orange-800";
        label = "Admin";
    }
    // Lawyer (Blue)
    else if (role === UserRole.Lawyer) {
        classes = "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200 dark:border-blue-800";
        label = isProperty ? "Manager" : "Lawyer";
    }
    // Paralegal (Green)
    else if (role === UserRole.Paralegal) {
        classes = "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300 border border-green-200 dark:border-green-800";
        label = isProperty ? "Associate" : "Paralegal";
    }
    // Client (Violet with portal icon)
    else if (role === UserRole.Client) {
        classes = "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300 border border-violet-200 dark:border-violet-800";
        label = "Client Portal";
    }
    // Tenant (Sky with portal icon)
    else if (role === UserRole.Tenant) {
        classes = "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300 border border-sky-200 dark:border-sky-800";
        label = "Resident Portal";
    }
    // Pending (Amber)
    else if (role === UserRole.Pending) {
        classes = "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-500 border border-amber-200 dark:border-amber-800 animate-pulse";
        label = "Pending Access";
    }
    // Default/Other
    else {
        classes = "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:bg-zinc-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-600";
    }

    return (
        <span className={`px-2 py-0.5 text-xs font-bold uppercase tracking-wider rounded-md ${classes} inline-flex items-center gap-1`}>
            {isPortalUser && (
                <svg className="w-3 h-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
            )}
            {label}
        </span>
    );
};

// ── FinancialAccountsInfoTip (Pass 2, §3) ─────────────────────────────────
// The clickable (i) beside "Manage the bank accounts…": firms/operators can
// keep separate accounts by billing purpose (legal, property/estate, or
// shared/segregated accounts) for clearer accounting — without creating
// excessive accounts. Collapsed to one icon; expands inline.
const FinancialAccountsInfoTip: React.FC = () => {
    const [open, setOpen] = useState(false);
    return (
        <div className="flex flex-col items-end gap-2">
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                aria-label="How to organize accounts by billing purpose"
                title="How to organize accounts by billing purpose"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-bold text-slate-500 transition-colors hover:border-primary-400 hover:text-primary-600 dark:border-zinc-600 dark:text-zinc-400 dark:hover:border-primary-500 dark:hover:text-primary-400"
            >
                i
            </button>
            {open && (
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300">
                    <p className="mb-1 font-bold text-slate-700 dark:text-zinc-200">Keeping accounts by purpose</p>
                    You can keep separate accounts for different billing purposes — e.g. one for legal
                    (client) funds, one for property/estate collections, or a shared/segregated account
                    per line of business. On Komplete each account is designated by purpose
                    (Law Firm, Estate / Property, or Unified) when you add or edit it, so money stays
                    clearly separated for accounting without creating excessive accounts.
                </div>
            )}
        </div>
    );
};

interface FirmSettingsProps {
    firmDetails: FirmDetails;
    onUpdateFirmDetails: (details: FirmDetails) => void;
    openModal: (modalType: ModalType, id?: string | null, context?: any) => void;
    users: User[];
    currentUser: User;
    openUserModal: (modalType: ModalType, id?: string) => void;
    onDeleteUser: (userId: string) => void;
    onEnableDevMode: () => void;
}

const FirmSettings: React.FC<FirmSettingsProps> = ({ firmDetails, onUpdateFirmDetails, openModal, users, currentUser, openUserModal, onDeleteUser, onEnableDevMode }) => {
    const permissions = usePermissions();
    const { isProperty, isUnified, isLegal } = useProduct();
    const { loginAsUser, bearerToken } = useAuth();
    const [userSearchTerm, setUserSearchTerm] = useState('');
    const { addToast, navigateTo, closeModal, activePeers } = useUI();
    const { coreState, isDataLoaded } = useCoreState();
    // ─── DEACTIVATION / REACTIVATION ───────────────────────────────────
    // Soft-deactivates a team member. The user record is preserved (so their
    // historical contributions remain attributed), but they can no longer
    // log in and appear with a "Deactivated" badge in this table.
    const deactivateMutation = useMutation(api.myFunctions.deactivateTeamMember);
    const reactivateMutation = useMutation(api.myFunctions.reactivateTeamMember);

    const handleDeactivateUser = (user: User) => {
        if (!user) return;
        // Founder role is the firm's founding partner — cannot be deactivated.
        if (user.role === UserRole.Founder) {
            addToast("The Founding Partner account cannot be deactivated.", { type: 'error' });
            return;
        }
        if (user.id === currentUser.id) {
            addToast("You cannot deactivate your own account.", { type: 'error' });
            return;
        }
        // UX-58 (Phase 1): the app's LAST native browser prompt dialog is
        // gone. It blocked the JS thread, was unstyled, and is invisible to
        // tests. The optional free-text reason it collected is omitted —
        // the server field stays optional and the audit trail still records
        // the acting admin from the session (the D1 identity rule).
        openModal('deleteConfirmation', user.id, {
            title: 'Deactivate Team Member?',
            message: `${user.name} will lose login access immediately. Their matters, tasks, and messages will remain attributed to them. They can be reactivated later.`,
            onConfirm: async () => {
                try {
                    // D1: the backend derives the acting admin from the
                    // bearer session — no self-supplied email is trusted
                    // (and the call now actually authenticates: pre-D1 the
                    // missing sessionToken made every deactivation throw
                    // under R16 Phase B strict identity).
                    await deactivateMutation({
                        userId: user._id || (user as any).id,
                        sessionToken: (bearerToken ?? undefined) || undefined,
                    });
                    addToast(`${user.name} deactivated.`, { type: 'success' });
                    closeModal();
                } catch (e: any) {
                    addToast(e?.message || 'Failed to deactivate user.', { type: 'error' });
                }
            },
            confirmText: 'Yes, Deactivate',
            confirmButtonClass: 'bg-amber-600 hover:bg-amber-700'
        });
    };

    const handleReactivateUser = async (user: User) => {
        try {
            // D1: session-derived identity — see handleDeactivateUser.
            await reactivateMutation({
                userId: user._id || (user as any).id,
                sessionToken: (bearerToken ?? undefined) || undefined,
            });
            addToast(`${user.name} reactivated. They can now log in again.`, { type: 'success' });
        } catch (e: any) {
            addToast(e?.message || 'Failed to reactivate user.', { type: 'error' });
        }
    };
    const { handleClearMatterLogs, handleDeleteAllChats, handleUpdateUser, regenerateInviteCode } = useDataActions();
    const { maxUsers, canAddUsers } = useFeatures();
    const [clickCount, setClickCount] = useState(0);
    const [isRotating, setIsRotating] = useState(false);

    // Identify Primary Admin (Creator)
    const primaryAdminId = firmDetails.created_by || users.find(u => u.role === UserRole.Admin)?.id;

    // Filter out client users for counting limit
    const staffUsers = users.filter(u => u.role !== UserRole.Client && u.role !== UserRole.Tenant && u.role !== UserRole.ExternalCounsel && u.role !== UserRole.Pending);
    const canAddMoreUsers = maxUsers === null || staffUsers.length < (maxUsers as number);

    // C-B — the seats dimension: 80% soft prompt inline, SoftGateModal at the wall.
    const [seatSoftGate, setSeatSoftGate] = useState<CapacityView | null>(null);
    const seatGate = seatCapacity(firmDetails as any, staffUsers.length);
    const handleAddUserClick = () => {
        if (seatGate.status === 'soft' && shouldShowSoftPrompt('SEATS')) {
            setSeatSoftGate(seatGate);
            return;
        }
        openModal('newUser');
    };

    const handleTitleClick = () => {
        const newCount = clickCount + 1;
        setClickCount(newCount);
        if (newCount === 5) {
            onEnableDevMode();
            addToast("Developer Toolkit Activated!", { type: 'success' });
            setClickCount(0);
        }
    };

    const filteredUsers = useMemo(() => {
        const userList = users || [];
        const uniqueUsersMap = new Map();
        userList.forEach(u => {
            if (u && u.id) uniqueUsersMap.set(u.id, u);
        });
        const uniqueUsers = Array.from(uniqueUsersMap.values());
        // Filter OUT portal users (clients, tenants, external counsel)
        // from the team management table. Portal users are managed separately
        // in the Portal Access settings tab.
        // NOTE: Pending users ARE included here so admins can see and accept/reject
        // join requests. Previously Pending was filtered out, making join requests
        // invisible to admins — they'd get the notification but couldn't see the
        // user in the list to accept them.
        const teamUsers = uniqueUsers.filter(u =>
            u.role !== UserRole.Client &&
            u.role !== UserRole.Tenant &&
            u.role !== UserRole.ExternalCounsel
        );
        // Sort: Pending users first (so admins see join requests immediately),
        // then active members alphabetically, then deactivated members at the bottom.
        // Deactivated members remain visible (grayed out) so admins can reactivate
        // them — but they're pushed below the active team for visual priority.
        const sortedUsers = teamUsers.sort((a, b) => {
            const aPending = a.role === UserRole.Pending ? 0 : 1;
            const bPending = b.role === UserRole.Pending ? 0 : 1;
            if (aPending !== bPending) return aPending - bPending;
            // Within the same pending status, active members come first
            const aDeactivated = (a as any).deactivatedAt ? 1 : 0;
            const bDeactivated = (b as any).deactivatedAt ? 1 : 0;
            if (aDeactivated !== bDeactivated) return aDeactivated - bDeactivated;
            return (a.name || '').localeCompare(b.name || '');
        });

        if (!userSearchTerm.trim()) {
            return sortedUsers;
        }
        const lowercasedFilter = userSearchTerm.toLowerCase();
        return sortedUsers.filter(user =>
            user && (
                (user.name || '').toLowerCase().includes(lowercasedFilter) ||
                (user.email || '').toLowerCase().includes(lowercasedFilter) ||
                (user.role || '').toLowerCase().includes(lowercasedFilter)
            )
        );
    }, [users, userSearchTerm]);

    const handleRemoveUser = (user: User) => {
        if (!user) return;
        openModal('deleteConfirmation', user.id, {
            title: 'Remove User?',
            message: `Are you sure you want to remove ${user.name}? They will lose all access and be unassigned from all items. This action cannot be undone.`,
            onConfirm: () => { onDeleteUser(user.id); closeModal(); },
            confirmText: 'Yes, Remove User',
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    };

    const handleRoleChange = async (userId: string, newRole: UserRole) => {
        try {
            await handleUpdateUser(userId, { role: newRole });
            addToast(`User access updated to ${newRole}.`, { type: 'success' });
        } catch (e: any) {
            console.error('[FirmSettings] handleRoleChange failed:', e);
            addToast(e?.message || "Failed to update user role. Please try again.", { type: 'error' });
        }
    };

    // Robust clipboard path (utils/clipboard: Clipboard API → execCommand
    // fallback) — the raw navigator.clipboard call fails silently in the
    // Android APK WebView.
    const handleCopyInviteCode = async () => {
        if (firmDetails.inviteCode) {
            const ok = await copyToClipboard(firmDetails.inviteCode);
            if (ok) {
                addToast("Invite code copied to clipboard!", { type: 'success' });
            } else {
                addToast("Could not copy — select the code and copy it manually.", { type: 'error' });
            }
        }
    };

    const handleRotateCode = async () => {
        openModal('deleteConfirmation', 'rotateCode', {
            title: "Rotate Invite Code?",
            message: "Are you sure? This will invalidate the old code immediately. Any users trying to join with the old code will fail.",
            onConfirm: async () => {
                setIsRotating(true);
                try {
                    await regenerateInviteCode(firmDetails._id || firmDetails.id || currentUser.firmId || '');
                    addToast("Invite Code Rotated!", { type: 'success' });
                } catch (e) {
                    console.error(e);
                    addToast("Failed to rotate code. Check permissions.", { type: 'error' });
                } finally {
                    setIsRotating(false);
                }
                closeModal();
            },
            confirmText: "Rotate Code",
            confirmButtonClass: 'bg-red-600 hover:bg-red-700'
        });
    };

    const currentPlan = firmDetails.subscriptionPlan || SubscriptionPlan.Core;
    const isHighTier = currentPlan === SubscriptionPlan.Enterprise || currentPlan === SubscriptionPlan.Komplete;
    const bankAccounts = firmDetails.bankAccounts || [];

    // OWNER BRIEF 2026-11-25 (Financial Configuration):
    // 5-account cap — beyond it the Add button disables with a clean
    // contact-us message; Komplete workspaces designate each account by
    // purpose (law firm / estate / unified) for fund segregation.
    const MAX_BANK_ACCOUNTS = 5;
    const bankCapReached = bankAccounts.length >= MAX_BANK_ACCOUNTS;

    const PURPOSE_LABEL: Record<string, string> = {
        law_firm: 'Law Firm',
        estate_property: 'Estate / Property',
        unified: 'Unified',
    };
    const purposeBadgeClass = (purpose?: string): string => {
        if (purpose === 'estate_property') {
            // Property-domain exception — Atrium green strictly for the
            // estate/property register (owner brief 2026-11-25).
            return 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
        }
        // Law-firm + unified accounts carry the Brand Blue register.
        return 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 border-primary-200 dark:border-primary-800';
    };

    return (
        <div className="space-y-8">
            <SettingsCard title={isProperty ? "Portfolio Profile" : "Firm Profile"} onTitleClick={handleTitleClick} id="firm-details">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex gap-4">
                        <div className="w-20 h-20 bg-slate-100 dark:bg-zinc-700 rounded-lg border border-slate-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden">
                            {firmDetails && firmDetails.logoUrl ? (
                                <img src={firmDetails.logoUrl} alt="Firm Logo" className="w-full h-full object-contain" />
                            ) : (
                                <span className="text-xs text-dim-400 text-center px-1">No Logo</span>
                            )}
                        </div>
                        <div>
                            <h4 className="text-lg font-bold text-slate-900 dark:text-white">{firmDetails?.name || (isProperty ? 'Your Portfolio' : 'Your Firm')}</h4>
                            <p className="text-sm text-slate-500 dark:text-zinc-400 whitespace-pre-line">{firmDetails?.address || 'Address not set'}</p>
                        </div>
                    </div>
                    <button
                        onClick={() => openModal('editFirmDetails')}
                        className="p-2 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-full text-slate-500 transition-colors"
                        title="Edit Profile"
                    >
                        <EditIcon className="w-5 h-5" />
                    </button>
                </div>
            </SettingsCard>

            {/* Financial Configuration Section */}
            <SettingsCard title="Financial Configuration" id="financial-config">
                <div className="flex items-start justify-between gap-3 mb-4">
                    <p className="text-sm text-slate-600 dark:text-zinc-400">
                        Manage the bank accounts that appear on your invoices.
                    </p>
                    {/* SEGREGATED-ACCOUNTS PRO-TIP (Pass 2, §3): a clickable
                        (i) explaining that firms/operators can keep separate
                        accounts by billing purpose — clearer accounting
                        without creating excessive accounts. */}
                    <FinancialAccountsInfoTip />
                </div>
                <div className="space-y-3">
                    {bankAccounts.length > 0 ? (
                        bankAccounts.map(account => (
                            <div key={account.id} className="flex justify-between items-center p-3 bg-slate-50 dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <p className="font-bold text-slate-900 dark:text-white text-sm">{account.bankName}</p>
                                        {/* Komplete fund-segregation badge (owner brief
                                            2026-11-25): each designated account
                                            carries its purpose. */}
                                        {account.purpose && (
                                            <span className={`px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wider rounded-md border ${purposeBadgeClass(account.purpose)}`}>
                                                {PURPOSE_LABEL[account.purpose] || account.purpose}
                                            </span>
                                        )}
                                        {account.isDefault && (
                                            <span className="px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wider rounded-md bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-300 border border-slate-200 dark:border-zinc-600">
                                                Default
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono">{account.accountNumber}</p>
                                    {account.accountName && <p className="text-xs text-slate-400">{account.accountName}</p>}
                                </div>
                                <button
                                    onClick={() => openModal('editBankAccount', account.id)}
                                    className="p-2 text-slate-400 hover:text-primary-600 hover:bg-slate-200 dark:hover:bg-zinc-700 rounded-full transition-colors"
                                >
                                    <EditIcon className="w-4 h-4" />
                                </button>
                            </div>
                        ))
                    ) : (
                        <div className="text-center p-4 border-2 border-dashed border-slate-200 dark:border-zinc-700 rounded-lg">
                            <p className="text-sm text-slate-400 mb-2">No bank accounts added.</p>
                        </div>
                    )}

                    {bankCapReached ? (
                        /* The cap message replaces the Add button — the limit is
                           honest, not silent, and points the user at our team. */
                        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700">
                            <ShieldCheckIcon className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" />
                            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                You've reached the {MAX_BANK_ACCOUNTS}-account limit. Need more accounts for your practice?
                                <Button variant="bare" onClick={() => navigateTo('help')} className="text-primary-600 dark:text-primary-400 font-bold hover:underline ml-1">Contact our team</Button>
                                and we'll set it up for you.
                            </p>
                        </div>
                    ) : (
                        <button
                            onClick={() => openModal('newBankAccount')}
                            className="w-full py-2 bg-white dark:bg-zinc-700 border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-200 rounded-lg font-bold text-sm hover:bg-slate-50 dark:hover:bg-zinc-600 transition-colors flex items-center justify-center gap-2"
                        >
                            <PlusIcon className="w-4 h-4" /> Add Bank Account
                        </button>
                    )}
                    {isUnified && (
                        <p className="text-2xs text-slate-400 dark:text-zinc-500">
                            On Komplete you can designate each account by purpose — Law Firm, Estate / Property, or Unified — when adding or editing it, to keep legal and estate client funds segregated.
                        </p>
                    )}
                </div>
            </SettingsCard>

            {/* COMPLIANCE & PROFESSIONAL STANDARDS TRACKING (owner brief
                2026-11-25) — the standalone Compliance nav item retired;
                firm-wide tracking is THIS toggle (OFF by default), and each
                member's own record lives in Settings → My Profile →
                Professional Standards.
                PASS 2 §3: retitled "Team Compliance" (one plain name for
                the card, the toggle and the deep link copy), and the toggle
                now rides the shared ToggleSwitch primitive so its styling
                matches every other settings switch (the hand-rolled variant
                had inconsistent sizing/track colours across themes). */}
            {isLegal && (
                <SettingsCard title="Team Compliance" id="compliance-tracking">
                    <div className="flex items-center justify-between gap-4">
                        <div className="flex-1">
                            <p className="font-semibold text-slate-900 dark:text-white text-sm">Track Team Compliance &amp; Professional Standards</p>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                When on, members of this firm can fill and maintain their own Professional Standards record — Last Practicing Fee Paid, NBA Status, CPD Hours and the Stamp &amp; Seal slot — visible to admins and team members for internal verification and trust.
                            </p>
                            <p className="text-2xs text-slate-400 mt-2">
                                Off by default. Turning it on never changes existing records — it simply shows the Professional Standards card in each member's profile.
                            </p>
                        </div>
                        <ToggleSwitch
                            label="Track Team Compliance and Professional Standards"
                            checked={!!firmDetails.complianceTrackingEnabled}
                            onChange={(next) => onUpdateFirmDetails({
                                ...firmDetails,
                                complianceTrackingEnabled: next,
                            })}
                        />
                    </div>
                    {permissions.canManageFirmDetails && (
                        <Button
                            variant="bare"
                            onClick={() => navigateTo('compliance')}
                            className="mt-3 text-xs font-bold text-primary-600 dark:text-primary-400 hover:underline"
                        >
                            View team standards →
                        </Button>
                    )}
                </SettingsCard>
            )}

            {/* TRUST ACCOUNTING TOGGLE — Legal firms only */}
            {!isProperty && (
                <SettingsCard title="Trust Accounting" id="trust-accounting">
                    <div className="flex items-center justify-between gap-4">
                        <div className="flex-1">
                            <p className="font-semibold text-slate-900 dark:text-white text-sm">Enable Trust Account</p>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                Track client funds held in trust separately from your operating account. Adds a "Trust Account" tab to your Financials page where you can record deposits, withdrawals, and transfers with running balance tracking.
                            </p>
                            <p className="text-2xs text-slate-400 mt-2">
                                You can turn this off anytime — existing trust transactions are preserved.
                            </p>
                        </div>
                        <ToggleSwitch
                            label="Enable Trust Account"
                            checked={!!firmDetails.trustAccountingEnabled}
                            onChange={(next) => onUpdateFirmDetails({
                                ...firmDetails,
                                trustAccountingEnabled: next,
                            })}
                        />
                    </div>
                </SettingsCard>
            )}
            <SettingsCard title={isProperty ? "Portfolio Switching" : "Firm Switching"} id="firm-switching">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="text-sm text-slate-600 dark:text-zinc-400">
                        <p className="font-semibold text-slate-900 dark:text-white mb-1">{isProperty ? "Switch to Another Portfolio" : "Switch to Another Firm"}</p>
                        <p className="max-w-md">
                            {isHighTier
                                ? "As a Komplete or Enterprise user, you can join multiple workspaces and switch between them instantly while retaining data."
                                : `Joining a new ${isProperty ? 'portfolio' : 'firm'} will overwrite your current workspace connection and clear local data.`}
                        </p>
                        {!isHighTier && (
                            <p className="mt-2 text-xs text-blue-600 dark:text-blue-400 flex items-center cursor-pointer hover:underline" onClick={() => navigateTo('settings', null, { settingsTargetId: 'subscription-management' })}>
                                <ShieldCheckIcon className="w-3 h-3 mr-1" /> Upgrade to Pro to enable Multi-Workspace Retention.
                            </p>
                        )}
                    </div>
                    <div className="flex flex-col gap-2">
                        <button
                            onClick={() => openModal('joinFirm')}
                            className="flex-shrink-0 flex items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-200 rounded-lg font-bold hover:bg-slate-50 dark:hover:bg-zinc-700 transition-colors shadow-sm"
                        >
                            <OfficeBuildingIcon className="w-5 h-5 text-primary-600" /> {isProperty ? "Join Another Portfolio" : "Join Another Firm"}
                        </button>
                        {!isHighTier && (
                            <button
                                onClick={() => navigateTo('settings', null, { settingsTargetId: 'subscription-management' })}
                                className="text-xs text-primary-600 dark:text-primary-400 font-bold hover:underline text-center"
                            >
                                Upgrade Plan
                            </button>
                        )}
                    </div>
                </div>
            </SettingsCard>

            {/* Estate Community Features — only for Atrium (property) firms.
                Vega legal firms don't manage physical estates with shared amenities. */}
            {isProperty && <EstateCommunitySettings />}

            {permissions.canManageUsers && (
                <SettingsCard title="Team" id="user-management">
                    {/* Invitation Key Component */}
                    <div className="mb-8 p-6 bg-slate-100 dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-lg relative overflow-hidden group">
                        <div className="absolute top-0 right-0 p-8 opacity-10 transform translate-x-1/4 -translate-y-1/4 group-hover:scale-110 transition-transform">
                            <LockClosedIcon className="w-40 h-40 text-slate-500 dark:text-white" />
                        </div>
                        <div className="relative z-10">
                            <div className="flex items-center justify-between mb-4">
                                <div className="flex items-center gap-2">
                                    <ShieldCheckIcon className="w-5 h-5 text-green-600 dark:text-green-400" />
                                    <h4 className="text-sm font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">{isProperty ? 'Workspace Secret Access Code' : 'Firm Secret Access Code'}</h4>
                                </div>
                                <button onClick={handleRotateCode} disabled={isRotating} className="text-2xs text-slate-400 hover:text-red-500 flex items-center gap-1 transition-colors disabled:opacity-50">
                                    <RevertIcon className={`w-3 h-3 ${isRotating ? 'animate-spin' : ''}`} /> {isRotating ? 'Rotating...' : 'Rotate Code'}
                                </button>
                            </div>
                            <div className="flex flex-col sm:flex-row items-center gap-4">
                                <div className="flex-grow w-full sm:w-auto">
                                    <div className="bg-white dark:bg-zinc-900 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-lg p-4 flex items-center justify-between">
                                        <span className="text-2xl font-mono font-bold tracking-wide-label text-slate-800 dark:text-white uppercase">
                                            {firmDetails.inviteCode || 'GENERATING...'}
                                        </span>
                                        <button
                                            onClick={handleCopyInviteCode}
                                            className="px-3 py-1 bg-slate-100 dark:bg-zinc-800 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/20 rounded-md text-2xs font-bold uppercase transition-colors text-slate-600 dark:text-slate-200"
                                        >
                                            Copy
                                        </button>
                                    </div>
                                </div>
                                <div className="flex-shrink-0 text-sm text-slate-500 dark:text-slate-400 max-w-xs text-center sm:text-left">
                                    Share this code with your team. They can join by selecting "Join Existing" during signup.
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* 2026-11-24 owner directive — the dignified handoff for the
                        code above: copy a clean join link or share the pre-written
                        WhatsApp invitation. Same panel the Sidebar renders; nothing
                        auto-sends. */}
                    <InviteColleagueRow
                        firmName={firmDetails.name || (isProperty ? 'My Agency' : 'My Firm')}
                        inviteCode={firmDetails.inviteCode}
                        inviterName={currentUser?.name || currentUser?.email || ''}
                        isLegal={!isProperty}
                    />

                    <div className="flex flex-col sm:flex-row justify-between items-center mb-4 gap-4">
                        <div className="relative w-full sm:w-64">
                            <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <input autoComplete="off" data-lpignore="true" 
                                type="text"
                                placeholder="Search users..."
                                value={userSearchTerm}
                                onChange={e => setUserSearchTerm(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm focus:ring-primary-500 focus:border-primary-500"
                            />
                        </div>
                        {canAddMoreUsers ? (
                            <div className="w-full sm:w-auto flex flex-col items-stretch sm:items-end gap-1">
                                <button onClick={handleAddUserClick} className="w-full sm:w-auto px-4 py-2 bg-primary-600 text-white rounded-lg font-semibold hover:bg-primary-700 transition-colors shadow-sm flex items-center justify-center gap-2 text-sm">
                                    <PlusIcon className="w-4 h-4" />
                                    Add User
                                </button>
                                {seatGate.status === 'soft' && (
                                    <p className="text-3xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wide" role="status">
                                        {seatGate.count} of {seatGate.cap} seats in use — upgrade for more
                                    </p>
                                )}
                            </div>
                        ) : (
                            <button onClick={() => setSeatSoftGate(seatGate)} className="w-full sm:w-auto px-4 py-2 bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-slate-300 rounded-lg font-semibold hover:bg-slate-300 dark:hover:bg-zinc-600 transition-colors flex items-center justify-center gap-2 text-sm">
                                <LockClosedIcon className="w-4 h-4" />
                                Limit Reached (Upgrade)
                            </button>
                        )}
                    </div>

                    <div className="overflow-x-auto border border-slate-200 dark:border-zinc-700 rounded-lg">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-slate-50 dark:bg-zinc-900 text-slate-500 dark:text-zinc-400 uppercase font-medium text-xs">
                                <tr>
                                    <th className="px-4 py-3">Name</th>
                                    <th className="px-4 py-3">Role</th>
                                    <th className="px-4 py-3">Email</th>
                                    <th className="px-4 py-3 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-zinc-700">
                                {filteredUsers.map(user => {
                                    const isOnline = activePeers?.some((p: any) =>
                                        typeof p === 'string' ? p === user.id : String(p.userId) === String(user.id) && p.isOnline
                                    );
                                    const isInAnotherFirm = user.firmId !== firmDetails.id;
                                    const isMe = user.id === currentUser.id;
                                    const isDeactivated = !!(user as any).deactivatedAt;

                                    return (
                                        <tr key={user.id} className={`hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors ${isDeactivated ? 'opacity-50 grayscale' : ''}`}>
                                            <td className="px-4 py-3 font-medium text-slate-900 dark:text-white flex items-center gap-3">
                                                <div className="relative">
                                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-sm ${getUserColor(user.name)}`}>
                                                        {getInitials(user.name)}
                                                    </div>
                                                    <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-zinc-800 ${isDeactivated ? 'bg-amber-500' : isOnline ? 'bg-green-500' : 'bg-slate-300 dark:bg-zinc-600'}`}></span>
                                                </div>
                                                <div className="flex flex-col">
                                                    <span className="flex items-center gap-1.5 text-sm">
                                                        {user.name}
                                                        {isMe && <span className="text-2xs font-bold bg-slate-100 dark:bg-zinc-700 text-slate-500 px-1.5 py-0.5 rounded uppercase tracking-wider">You</span>}
                                                        {isDeactivated && (
                                                            <span className="text-2xs font-bold bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 px-1.5 py-0.5 rounded uppercase tracking-wider flex items-center gap-0.5" title={`Deactivated${(user as any).deactivatedBy ? ` by ${(user as any).deactivatedBy}` : ''}${(user as any).deactivatedAt ? ` on ${new Date((user as any).deactivatedAt).toLocaleDateString()}` : ''}`}>
                                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728L5.636 5.636m12.728 12.728L18.364 5.636M5.636 18.364l12.728-12.728" /></svg>
                                                                Deactivated
                                                            </span>
                                                        )}
                                                        {(user.role === UserRole.Client || user.role === UserRole.Tenant) && (
                                                            <span className="text-3xs font-bold bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400 px-1.5 py-0.5 rounded uppercase tracking-wider flex items-center gap-0.5">
                                                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                                                                Portal
                                                            </span>
                                                        )}
                                                    </span>
                                                    {isInAnotherFirm && (
                                                        <span className="text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-tight">
                                                            Currently in other workspace
                                                        </span>
                                                     )}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3">
                                                <RoleBadge role={user.role} isPrimaryAdmin={user.id === primaryAdminId} />
                                            </td>
                                            <td className="px-4 py-3 text-slate-600 dark:text-zinc-300">{user.email}</td>
                                            <td className="px-4 py-3 text-right">
                                                <div className="flex justify-end gap-2">
                                                    {/* Role Switcher or Grant Access */}
                                                    {user.id !== currentUser.id && user.role === UserRole.Pending && (
                                                        <button
                                                            onClick={() => handleRoleChange(user.id, UserRole.Lawyer)}
                                                            className="px-3 py-1 bg-green-600 text-white rounded-md text-xs font-bold hover:bg-green-700 transition-colors flex items-center gap-1 shadow-sm"
                                                        >
                                                            <ShieldCheckIcon className="w-3 h-3" /> Grant Access
                                                        </button>
                                                    )}
                                                    
                                                    {user.id !== currentUser.id && user.role !== UserRole.Pending && (
                                                        <select
                                                            value={user.role}
                                                            onChange={(e) => handleRoleChange(user.id, e.target.value as UserRole)}
                                                            className="text-xs p-1 border border-slate-200 dark:border-zinc-600 rounded bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 focus:ring-primary-500"
                                                        >
                                                            <option value={UserRole.Admin}>Admin</option>
                                                            <option value={UserRole.Lawyer}>{isProperty ? 'Manager' : 'Lawyer'}</option>
                                                            <option value={UserRole.Paralegal}>{isProperty ? 'Associate' : 'Paralegal'}</option>
                                                        </select>
                                                    )}

                                                    {/* Edit User Button */}
                                                    <button
                                                        onClick={() => openUserModal('editUser', user.id)}
                                                        className="p-1.5 text-slate-400 hover:text-primary-600 hover:bg-slate-100 dark:hover:bg-zinc-700 rounded-md transition-colors"
                                                        title="Edit User"
                                                    >
                                                        <EditIcon className="w-4 h-4" />
                                                    </button>

                                                    {/* Simulate Login (Dev Only) — SET-17: this switch-user
                                                        affordance must never render in production builds;
                                                        production account switching is an owner/admin
                                                        concern handled by real authentication flows. */}
                                                    {import.meta.env.DEV && (
                                                    <button
                                                        onClick={() => {
                                                            openModal('deleteConfirmation', user.id, {
                                                                title: "Switch User?",
                                                                message: `Switch view to ${user.name}? This will reload the application as this user.`,
                                                                onConfirm: () => {
                                                                    loginAsUser(user);
                                                                    setTimeout(() => window.location.reload(), 100);
                                                                },
                                                                confirmText: "Switch & Reload"
                                                            });
                                                        }}
                                                        className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-md transition-colors"
                                                        title="Simulate Login"
                                                    >
                                                        <UserCircleIcon className="w-4 h-4" />
                                                    </button>
                                                    )}

                                                    {/* Remove User / Deactivate / Reactivate Button */}
                                                    {user.id !== currentUser.id && !isDeactivated && (
                                                        <button
                                                            onClick={() => handleDeactivateUser(user)}
                                                            className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20 rounded-md transition-colors"
                                                            title="Deactivate User (preserve history)"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                                <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728L5.636 5.636m12.728 12.728L18.364 5.636M5.636 18.364l12.728-12.728" />
                                                            </svg>
                                                        </button>
                                                    )}
                                                    {user.id !== currentUser.id && isDeactivated && (
                                                        <button
                                                            onClick={() => handleReactivateUser(user)}
                                                            className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-md transition-colors"
                                                            title="Reactivate User"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                            </svg>
                                                        </button>
                                                    )}
                                                    {user.id !== currentUser.id && !isDeactivated && (
                                                        <button
                                                            onClick={() => handleRemoveUser(user)}
                                                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-md transition-colors"
                                                            title="Permanently Remove User"
                                                        >
                                                            <TrashIcon className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </SettingsCard>
            )}

            {/* C-B — SoftGateModal: the seats wall. Fires from the "Limit Reached"
                button and the once-per-session 80% soft prompt. */}
            {seatSoftGate && seatSoftGate.target && (
                <SoftGateModal
                    trigger={seatSoftGate.trigger}
                    targetPlan={seatSoftGate.target.plan}
                    monthlyPrice={seatSoftGate.target.monthlyPrice}
                    annualPrice={seatSoftGate.target.annualPrice}
                    featureUnlocked={seatSoftGate.target.featureUnlocked}
                    onClose={() => setSeatSoftGate(null)}
                />
            )}
        </div>
    );
};

export default FirmSettings;
