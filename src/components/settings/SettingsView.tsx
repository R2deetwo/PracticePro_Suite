/**
 * SettingsView — redesigned June 2026
 *
 * Goals of the redesign:
 *   1. **Mobile/portrait (web + APK)** — replace the cramped horizontal
 *      scrolling tab bar with a slide-in drawer triggered by a hamburger
 *      button in the header. Drawer slides in from the left with a dimmed
 *      backdrop, full-height, with the same grouped sections as desktop.
 *   2. **Tablet/desktop (lg+)** — proper sticky sidebar with section
 *      headers, generous spacing, tinted icon containers, clear active
 *      state. Sidebar is always visible and content scrolls independently.
 *   3. **Visual hierarchy** — sections ("Account", "Practice", "System")
 *      are clearly grouped with subtle dividers. Each nav item has a
 *      tinted icon container so the icon isn't floating in space.
 *   4. **Smooth transitions** — animated drawer slide-in, animated
 *      content swap on tab change.
 *   5. **Consistent with the rest of the app** — the primary-* accent
 *      (skin-scoped: the Vega/Komplete blue, Atrium's emerald), same
 *      dark mode palette, same rounded-lg cards, same shadow-soft
 *      elevation language.
 *
 * The actual settings panels (ProfileSettings, FirmSettings, etc.) are
 * unchanged — only the shell/navigation has been redesigned.
 */

import React, { useEffect, useState, useRef } from 'react';
import { Z_CLASS } from '../../overlays/constants';

import {
    Theme, WorkflowDefinition, CustomEventType, ModalType, ContactCategory,
    DocumentCategory, User, UserRole, ChecklistTemplate, FirmDetails, AppMode,
    DocumentTemplate, DocumentTemplateCategory, View, HistoryEntry, SubscriptionPlan
} from '../../types';
import {
    UserCircleIcon, OfficeBuildingIcon, ClipboardListIcon,
    HelpCircleIcon, ZapIcon, ShieldCheckIcon,
    LockClosedIcon, ChevronRightIcon, XIcon
} from '../../constants';
import { Menu as MenuIcon } from 'lucide-react';

import ProTip from '../ProTip';
import { usePermissions } from '../../hooks/usePermissions';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
// D15 minimal usage telemetry (Settings tab opens).
import { trackModuleOpen } from '../../utils/usageTelemetry';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useDataActions } from '../../contexts/DataContext';

import ProfileSettings from './ProfileSettings';
import FirmSettings from './FirmSettings';
import TemplatesSettings, { TemplateSubTab, CategorySubTab } from './TemplatesSettings';
// SIMPLIFY FIX: HelpView no longer embedded in Settings (it renders full-size
// at the standalone 'help' view); the onboarding-recovery panel below replaces it.
// import HelpView from '../HelpView';
import { useOnboarding } from '../../contexts/OnboardingProvider';
import { useAuth } from '../../contexts/AuthContext';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { CHECKLIST_DISMISSED_KEY_PREFIX, BANNER_DISMISSED_KEY_PREFIX, CHECKLIST_WHY_SEEN_KEY_PREFIX } from '../GettingStartedChecklist';
import AutomationSettings from './AutomationSettings';
import SubscriptionSettings from './SubscriptionSettings';
import SecuritySettings from './SecuritySettings';
import AgentSettings from './AgentSettings';
import { AgentSystemPanel } from './AgentSystemPanel';
import SettingsModeToggle from './SettingsModeToggle';
import DataManagementSettings from './DataManagementSettings';
import ChangelogSettings from './ChangelogSettings';
import AccountRecoverySettings from './AccountRecoverySettings';
import IntegrationSettings from './IntegrationSettings';
import { PortalAccessSettings } from './PortalAccessSettings';
import { NotificationSettings } from './NotificationSettings';
// SIMPLIFY FIX: IntakeSettings deleted — its save/delete handlers were
// declared in types.ts but never implemented anywhere, so saving a form
// called undefined at runtime, and the intakeForms table has no writer.
// Categories and Display panels live on as grouped sub-sections.
import CategoriesSettings from './CategoriesSettings';
import DisplaySettings from './DisplaySettings';
import SecurityAccessView from '../SecurityAccessView';
import EstateCommunitySettings from './EstateCommunitySettings';
import { Input } from '../ui/Input';
import { Button } from '../ui';
import { filterSettingsGroups } from '../../utils/settingsSearch';
import { SettingsModeProvider, useSettingsMode, AdvancedModeHint } from '../../contexts/SettingsModeContext';
// PANEL MANIFEST (settings redesign brief §7.1/7.2, Chunk 4): the honest
// Simple/Advanced contract. SettingsTab + the advanced-block map live in
// ONE place; the footer hint renders ONLY on panels that actually have
// mode-dependent content (P2 fix — it used to render on every panel).
import { SettingsTab, panelHasAdvanced, PANEL_ADVANCED_HINTS, PANEL_INLINE_DISCLOSURE } from './panelManifest';

import { useFeatures } from '../../hooks/useFeatures';
import { LegalIntelligenceHub } from './LegalIntelligenceHub';
import { useProduct } from '../../contexts/ProductContext';

const tabMapping: Record<string, { main: SettingsTab, sub?: TemplateSubTab | CategorySubTab | 'automations' | 'practice-blueprint' }> = {
    'my-profile': { main: 'profile' },
    'professional-standards': { main: 'profile' },
    'firm-details': { main: 'firm' },
    'firm-switching': { main: 'firm' },
    'settings-nav-firm': { main: 'firm' },
    'user-management': { main: 'firm' },
    'financial-config': { main: 'firm' },
    'subscription-management': { main: 'subscription' },
    'security-logs': { main: 'security' },
    'agent-management': { main: 'agents' },
    'api-config': { main: 'agents' },
    // Help → Security & Access Architecture deep-link target (owner brief
    // 2026-12-15): opens the actionable SentryPass controls panel.
    'security-access': { main: 'securityAccess' },
    'workflow-management': { main: 'templates', sub: 'workflows' },
    // PRACTICE-PROFILE ENGINE: deep-link target for the Getting Started
    // checklist's "Pre-configure your practice" item — opens Firm
    // Configuration with the Practice Blueprint modal.
    'practice-blueprint': { main: 'templates', sub: 'practice-blueprint' },
    'checklist-template-management': { main: 'templates', sub: 'checklists' },
    'document-template-management': { main: 'templates', sub: 'documents' },
    'event-type-management': { main: 'templates', sub: 'events' },
    'contact-category-management': { main: 'templates', sub: 'contacts' },
    'document-category-management': { main: 'templates', sub: 'documents_folders' },
    'display-settings': { main: 'display' },
    'theme-preference': { main: 'display' }, // Long-press theme toggle target (Display tab is the one appearance home)
    'notification-settings': { main: 'notifications' },
    'automation-settings': { main: 'templates', sub: 'automations' },
    'category-management': { main: 'categories' },
    'display-and-realtime': { main: 'display' },
    'help-and-support': { main: 'help' },
    'data-management': { main: 'data' },
    'account-recovery': { main: 'recovery' },
    'portal-access': { main: 'portal' },
    // S2 confirmed-defect round (doc 04 §5.5): back-restore whitelist. Every
    // valid tab id must appear as some entry's `main` — these three are real
    // destinations but had NO entry, so isValidSettingsTab() rejected their
    // saved context and Back-navigation dropped the user on Profile.
    'agent-system': { main: 'agentSystem' },
    'changelog': { main: 'changelog' },
    'legal-intelligence': { main: 'legalIntel' },
    // Found by the S2 completeness pin: the same gap for the Advanced-only
    // Communications panel — its saved context could never be restored either.
    'whatsapp-business-settings': { main: 'communications' },
};

// ─── Nav Item ─────────────────────────────────────────────────────────────
// Tinted icon container + label. Active state uses the skin-scoped primary
// accent (Brand Blue on Vega/Komplete, Atrium's emerald on Atrium —
// owner brief 2026-11-25 "Brand Color & Accent Standardization") and a left
// accent bar on desktop. The Property-domain exception (Revenue Protection
// Guide etc.) keeps the dedicated Atrium-green tint.
const NavItem: React.FC<{
    label: string;
    description?: string;
    icon: React.ReactNode;
    isActive: boolean;
    onClick: () => void;
    id?: string;
    onCloseDrawer?: () => void;
}> = ({ label, description, icon, isActive, onClick, id, onCloseDrawer }) => {
    const handleClick = () => {
        onClick();
        onCloseDrawer?.();
    };
    return (
        <button
            id={id}
            onClick={handleClick}
            className={`
                group w-full flex items-center gap-3 px-3 py-2.5 rounded-lg
                transition-all duration-200 text-left
                ${isActive
                    ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 shadow-soft'
                    : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/60 hover:text-slate-900 dark:hover:text-zinc-100'
                }
            `}
        >
            {/* Tinted icon container — gives icons a consistent visual weight
                regardless of the underlying icon's stroke width. */}
            <div className={`
                w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors
                ${isActive
                    ? 'bg-primary-100 dark:bg-primary-800/40 text-primary-600 dark:text-primary-300'
                    : 'bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 group-hover:bg-slate-200 dark:group-hover:bg-zinc-700'
                }
            `}>
                <div className="w-4 h-4">{icon}</div>
            </div>
            <div className="flex-1 min-w-0">
                <span className="block text-sm font-semibold truncate">{label}</span>
                {description && (
                    <span className="block text-2xs text-slate-400 dark:text-zinc-500 truncate mt-0.5">
                        {description}
                    </span>
                )}
            </div>
            {isActive && (
                <div className="w-1 h-6 rounded-full bg-primary-500 flex-shrink-0" />
            )}
        </button>
    );
};

// ─── Section Heading (inside the sidebar) ────────────────────────────────
const SectionHeading: React.FC<{ label: string }> = ({ label }) => (
    <div className="px-3 pt-5 pb-2 first:pt-0">
        <p className="text-2xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">
            {label}
        </p>
    </div>
);

// ─── Locked Demo Panel (unchanged) ───────────────────────────────────────
const LockedDemoPanel: React.FC<{ title: string, description: string, onSignup: () => void }> = ({ title, description, onSignup }) => (
    <div className="flex flex-col items-center justify-center text-center p-12 bg-white dark:bg-zinc-800 rounded-3xl border border-dashed border-slate-300 dark:border-zinc-700 h-full">
        <div className="p-4 bg-primary-50 dark:bg-zinc-700 rounded-2xl mb-6">
            <LockClosedIcon className="w-12 h-12 text-primary-500" />
        </div>
        <h3 className="text-2xl font-black text-slate-800 dark:text-white mb-2">{title}</h3>
        <p className="text-slate-500 dark:text-zinc-400 max-w-sm mb-8">{description}</p>
        <button
            onClick={onSignup}
            className="px-8 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-black transition-all shadow-xl shadow-primary-500/20 active:scale-95"
        >
            Unlock with Your Account
        </button>
    </div>
);

// ─── Sidebar Contents (shared between desktop sidebar and mobile drawer) ─
// Extracted so we don't duplicate the nav structure in two places.
// ─── Sidebar Contents (shared between desktop sidebar and mobile drawer) ─
// SIMPLIFY FIX (Sept 2026): the sidebar previously listed up to 18 flat
// sections — overwhelming for non-technical users. Sections are merged into
// 9 grouped rows; a group's child panels appear as a compact indented
// sub-list when that group is active. Every previous tab id still works
// (deep links and permissions are unchanged); children carry the exact
// visibility gates the old flat rows had.
const SidebarContents: React.FC<{
    activeTab: SettingsTab;
    onNavClick: (tab: SettingsTab) => void;
    onCloseDrawer?: () => void;
    permissions: any;
    canUseAI: boolean;
    canUseAuditLogs: boolean;
    isProperty: boolean;
    isUnified: boolean;
    isLegal: boolean;
    isEnterprise: boolean;
    currentUser: any;
    navigateTo: (view: string, id?: any, ctx?: any) => void;
}> = ({ activeTab, onNavClick, onCloseDrawer, permissions, canUseAI, canUseAuditLogs, isProperty, isUnified, isLegal, isEnterprise, currentUser, navigateTo }) => {
    const handleNav = (tab: SettingsTab) => onNavClick(tab);
    // CRO AUDIT FIX — need openModal for the feedback button
    const { openModal: openModalFromUI } = useUI();

    const { isAdvanced, setMode } = useSettingsMode();
    const canManageConfig = permissions.canManageFirmDetails || permissions.canManageTemplates;

    type Child = { id: SettingsTab; label: string; visible: boolean; tier?: 'simple' | 'advanced'; keywords?: string[] };
    type Group = {
        key: string; label: string; description?: string;
        icon: React.ReactNode; domId?: string;
        section: 'account' | 'practice' | 'system';
        tier?: 'simple' | 'advanced';
        keywords?: string[];
        children: Child[];
    };

    const groups: Group[] = [
        {
            key: 'profile', label: 'My Profile', description: 'Your info & account details',
            icon: <UserCircleIcon />, section: 'account', tier: 'simple',
            children: [
                { id: 'profile', label: 'Profile', visible: true, tier: 'simple', keywords: ['name', 'email', 'phone', 'whatsapp', 'password', 'title', 'me', 'account'] },
                // S2 (doc 04 §5.4): Notifications and Preferences are PERSONAL
                // preference homes (reminder channels, in-app toggles, theme) —
                // they were gated behind canManageConfig, so a Lawyer/Associate
                // could not reach their own notification or theme settings.
                // Now reachable by every staff member; the firm-wide email
                // engine inside Notifications stays admin/solo-only (gated in
                // NotificationSettings itself).
                { id: 'notifications', label: 'Notifications', visible: true, tier: 'simple', keywords: ['alerts', 'reminders', 'email', 'sounds', 'haptics', 'push', 'quiet'] },
                { id: 'display', label: 'Preferences', visible: true, tier: 'simple', keywords: ['appearance', 'theme', 'dark mode', 'oled', 'accent', 'colour', 'color', 'font', 'text size', 'startup', 'calendar', 'display'] },
                { id: 'recovery', label: 'Account Recovery', visible: currentUser?.role === UserRole.Admin, tier: 'advanced', keywords: ['2fa', 'two factor', 'mfa', 'backup', 'recover'] },
            ],
        },
        {
            key: 'agents', label: 'AI Settings', description: isProperty ? 'ARIA configuration' : 'ALOA configuration',
            icon: <ZapIcon />, section: 'practice', tier: 'advanced',
            children: [{ id: 'agents', label: 'AI Settings', visible: canUseAI, tier: 'advanced', keywords: ['ai', 'aloa', 'aria', 'assistant', 'model', 'provider', 'api', 'vox', 'voice', 'brain'] }],
        },
        {
            key: 'agentSystem', label: 'Agents & Knowledge', description: 'Capabilities, knowledge sources & quality',
            icon: <ShieldCheckIcon />, section: 'practice', tier: 'advanced',
            children: [{ id: 'agentSystem', label: 'Agents & Knowledge', visible: currentUser?.role === UserRole.Admin, tier: 'advanced', keywords: ['agent', 'skill', 'knowledge', 'folder', 'quality', 'qc', 'pipeline', 'proposal'] }],
        },
        {
            key: 'firm', label: isProperty ? 'Portfolio Details' : 'Firm Details', description: 'Identity, branding & comms',
            icon: <OfficeBuildingIcon />, domId: 'settings-nav-firm', section: 'practice', tier: 'simple',
            keywords: ['team', 'users', 'staff', 'invite', 'bank', 'accounts', 'compliance', 'trust', 'switch', 'workspace'],
            children: [
                { id: 'firm', label: 'Details', visible: permissions.canManageFirmDetails, tier: 'simple', keywords: ['team', 'users', 'bank', 'financial', 'compliance', 'logo', 'address', 'invite code'] },
                { id: 'communications', label: 'Communications', visible: canManageConfig, tier: 'advanced', keywords: ['email', 'sms', 'whatsapp', 'brevo', 'integrations'] },
            ],
        },
        {
            key: 'subscription', label: 'Billing & Plans', description: 'Subscription & add-ons',
            icon: <div className="font-serif font-bold text-base">₦</div>, section: 'practice', tier: 'simple',
            keywords: ['billing', 'plan', 'subscription', 'invoice', 'payment', 'upgrade', 'pricing'],
            children: [{ id: 'subscription', label: 'Billing & Plans', visible: canManageConfig, tier: 'simple', keywords: ['invoice', 'payment', 'upgrade', 'trial'] }],
        },
        {
            key: 'portal', label: isUnified ? 'Portal Access' : isProperty ? "Residents' Portal" : 'Client Portal',
            description: 'Invitations & security',
            icon: <ShieldCheckIcon className="text-primary-500" />, domId: 'portal-access', section: 'practice', tier: 'simple',
            keywords: ['portal', 'client', 'resident', 'invite', 'invitation', 'visitor', 'vms', 'sentrypass', 'codes', 'gatehouse'],
            children: [
                { id: 'portal', label: 'Portal', visible: canManageConfig, tier: 'simple', keywords: ['invite', 'invitation', 'client', 'resident', 'access', 'visitor codes'] },
                // VMS ENTITLEMENT (2026-11-27): Security & Access is the VMS
                // (SentryPass) surface — hidden on legal-only (Vega) products.
                { id: 'securityAccess', label: 'Security & Access', visible: canManageConfig && (isProperty || isUnified), tier: 'advanced', keywords: ['sentrypass', 'vms', 'visitor', 'gatehouse', 'cso', 'shift', 'gate'] },
            ],
        },
        {
            key: 'templates', label: isProperty ? 'Portfolio Configuration' : 'Firm Configuration',
            description: 'Workflows, templates & categories',
            icon: <ClipboardListIcon />, section: 'practice', tier: 'simple',
            keywords: ['workflow', 'checklist', 'document', 'template', 'category', 'automation', 'blueprint', 'event types', 'folders'],
            children: [
                { id: 'templates', label: 'Templates & Workflows', visible: permissions.canManageTemplates, tier: 'simple', keywords: ['workflow', 'checklist', 'document template', 'blueprint', 'practice areas'] },
                { id: 'categories', label: 'Categories & Types', visible: permissions.canManageTemplates, tier: 'advanced', keywords: ['event types', 'contact types', 'folders', 'document categories'] },
            ],
        },
        {
            key: 'security', label: 'Data & Security', description: 'Audit logs, backup & cleanup',
            icon: canUseAuditLogs ? <ShieldCheckIcon /> : <LockClosedIcon />, section: 'system', tier: 'advanced',
            keywords: ['security', 'audit', 'logs', 'export', 'backup', 'data', 'delete', 'gdpr', 'ndpa'],
            children: [
                { id: 'security', label: 'Security', visible: true, tier: 'advanced', keywords: ['audit log', 'activity', 'sessions', 'privacy'] },
                { id: 'data', label: 'Data & Export', visible: true, tier: 'advanced', keywords: ['export', 'backup', 'download', 'purge', 'danger zone'] },
            ],
        },
        {
            key: 'help', label: 'Help & Updates', description: 'Guides, support & release notes',
            icon: <HelpCircleIcon />, section: 'system', tier: 'simple',
            keywords: ['help', 'support', 'guide', 'tour', 'checklist', 'changelog', 'whats new', 'release'],
            children: [
                { id: 'help', label: 'Help', visible: true, tier: 'simple', keywords: ['tour', 'checklist', 'blueprint', 'guides', 'support'] },
                { id: 'changelog', label: 'What\'s New', visible: true, tier: 'simple', keywords: ['changelog', 'release notes', 'updates'] },
            ],
        },
    ];

    if (isLegal && isEnterprise) {
        groups.push({
            key: 'legalIntel', label: 'Legal Intelligence', description: 'Statute library & research',
            icon: <ShieldCheckIcon />, section: 'practice', tier: 'advanced',
            children: [{ id: 'legalIntel', label: 'Legal Intelligence', visible: true, tier: 'advanced' }],
        });
    }

    const modeFilteredGroups: Group[] = isAdvanced
        ? groups
        : groups
              .map((g) => ({
                  ...g,
                  children: g.children.filter((c) => c.tier !== 'advanced' || c.id === activeTab),
              }))
              .filter((g) => g.tier !== 'advanced' || g.children.some((c) => c.id === activeTab));

    // 2026-11-25 audit response (nav overload): quick-search the nav
    // itself — jump straight to a panel instead of scanning 9 groups / 20
    // sections. Pure filter grammar: src/utils/settingsSearch.ts
    // (unit-tested); a group hit keeps all children, a child hit prunes to
    // the matching panels, empty query passes through untouched.
    //
    // AUTOFILL HARDENING (Settings Overhaul Pass 2, §1): browsers kept
    // offering saved email/password credentials on this field (it is the
    // first text input in the drawer, so Chrome/Safari password managers
    // guessed "login form"). The fix set, all of it preserved on the
    // Input primitive: type=search + autoComplete="off" + a non-login
    // name + the password-manager ignore attributes (LastPass
    // data-lpignore, 1Password data-1p-ignore, Dashlane/other
    // data-form-type="other") + readOnly until first focus (autofill
    // never targets a readonly field, and the flag lifts the moment the
    // user actually focuses the box) + spellcheck off. The field is also
    // far from any password input by construction.
    const [settingsQuery, setSettingsQuery] = useState('');
    const [searchTouched, setSearchTouched] = useState(false);
    const searching = settingsQuery.trim().length > 0;
    const searchedGroups = filterSettingsGroups(modeFilteredGroups, settingsQuery);
    const hiddenAdvancedMatches = !isAdvanced && searching
        ? filterSettingsGroups(groups, settingsQuery).length - searchedGroups.length
        : 0;

    const renderGroup = (g: Group) => {
        const visibleChildren = g.children.filter(c => c.visible);
        const groupIsActive = g.children.some(c => c.id === activeTab);
        // Show a group when any child is visible — or when the active tab
        // belongs to it, so a deep-linked panel is never orphaned in the nav.
        if (visibleChildren.length === 0 && !groupIsActive) return null;
        const defaultChild = visibleChildren[0] || g.children[0];
        return (
            <div key={g.key} className="mb-1">
                <NavItem
                    label={g.label}
                    description={g.description}
                    icon={g.icon}
                    id={g.domId}
                    isActive={groupIsActive}
                    onClick={() => handleNav(defaultChild.id)}
                    onCloseDrawer={onCloseDrawer}
                />
                {groupIsActive && visibleChildren.length > 1 && (
                    <div className="mt-0.5 mb-1 space-y-0.5">
                        {visibleChildren.map(c => (
                            <button
                                key={c.id}
                                onClick={() => { handleNav(c.id); onCloseDrawer?.(); }}
                                className={`w-full flex items-center gap-2 pl-11 pr-3 py-1.5 rounded-md text-left text-xs font-semibold transition-colors ${
                                    activeTab === c.id
                                        ? 'text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/20'
                                        : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/60 hover:text-slate-700 dark:hover:text-zinc-200'
                                }`}
                            >
                                {c.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="flex flex-col gap-0 p-3">
            {/* ─── Quick search (2026-11-25 audit: nav overload) ─── */}
            <div className="px-1 pb-2">
                <Input
                    type="search"
                    aria-label="Search settings"
                    placeholder="Search settings"
                    name="settings-nav-filter"
                    autoComplete="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    data-form-type="other"
                    readOnly={!searchTouched}
                    onFocus={() => setSearchTouched(true)}
                    value={settingsQuery}
                    onChange={(e) => setSettingsQuery(e.target.value)}
                    styleVariant="settings"
                    inputClassName="text-xs py-1.5"
                />
            </div>

            {/* ─── Account Section ─── */}
            {(!searching || searchedGroups.some(g => g.section === 'account')) && <SectionHeading label="Account" />}
            {searchedGroups.filter(g => g.section === 'account').map(renderGroup)}

            {/* ─── Practice / Workspace Section ─── */}
            {(!searching || searchedGroups.some(g => g.section === 'practice')) && <SectionHeading label={isProperty ? 'Workspace' : 'Practice'} />}
            {isProperty && !isUnified && (
                <NavItem
                    label="Revenue Protection Guide"
                    icon={<ShieldCheckIcon className="text-emerald-500" />}
                    isActive={false}
                    onClick={() => { onCloseDrawer?.(); navigateTo('help', null, { activeSection: 'revenue-engine' }); }}
                />
            )}
            {searchedGroups.filter(g => g.section === 'practice').map(renderGroup)}

            {/* ─── System Section ─── */}
            {(!searching || searchedGroups.some(g => g.section === 'system')) && <SectionHeading label="System" />}
            {searchedGroups.filter(g => g.section === 'system').map(renderGroup)}
            {/* No-match state for the quick search (2026-11-25). */}
            {searching && searchedGroups.length === 0 && (
                <div className="px-3 py-6 text-center space-y-2">
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                        No {isAdvanced ? '' : 'Simple '}settings match &ldquo;{settingsQuery.trim()}&rdquo;.
                    </p>
                    {hiddenAdvancedMatches > 0 && (
                        <Button variant="outline" size="sm" onClick={() => setMode('advanced')}>
                            Show {hiddenAdvancedMatches} Advanced match{hiddenAdvancedMatches === 1 ? '' : 'es'}
                        </Button>
                    )}
                </div>
            )}
            {/* Simple-mode sidebar callout REMOVED (redundant clutter): users
                already have the global Simple | Advanced toggle in the header
                and the contextual "Switch to Advanced" hint on each settings
                page (AdvancedModeHint, rendered in the main pane below). The
                nav card stays clean — Share Feedback sits directly beneath
                Help & Updates. */}
            {/* CRO AUDIT FIX — Feedback button kept visible in the nav. */}
            <NavItem
                label="Share Feedback"
                description="Report issues or suggest features"
                icon={
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4 text-primary-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                }
                isActive={false}
                onClick={() => openModalFromUI('feedback')}
                onCloseDrawer={onCloseDrawer}
            />
        </div>
    );
};

// ─── Main Component ───────────────────────────────────────────────────────
// ── Help / onboarding recovery panel ─────────────────────────────────────────
// Compact replacement for embedding the full HelpView inside Settings.
// Wires the two onboarding-recovery actions that were stranded in the dead
// HelpSettings component (which had zero imports anywhere).
const HelpOnboardingPanel: React.FC = () => {
    const { resetTour } = useOnboarding();
    const { addToast, navigateTo, setSettingsTargetId } = useUI();
    const { currentUser, bearerToken } = useAuth();
    const { isLegal, isProperty } = useProduct();
    // S2 (doc 04 §6): the guide count is DERIVED from the Help Centre's own
    // catalogue for this firm's product scope — the old copy was a hardcoded
    // "16 guides" that had already drifted to 27. Loaded lazily so Settings
    // never statically bundles the HelpView chunk; until it resolves (or
    // offline) the copy simply carries no number.
    const { hasLegalFeatures, hasPropertyFeatures } = useProduct();
    const [guideCount, setGuideCount] = useState<number | null>(null);
    useEffect(() => {
        let alive = true;
        import('../HelpView')
            .then((m) => { if (alive) setGuideCount(m.helpArticleCount({ hasLegalFeatures, hasPropertyFeatures })); })
            .catch(() => { /* Help chunk unavailable — the card stays number-free */ });
        return () => { alive = false; };
    }, [hasLegalFeatures, hasPropertyFeatures]);
    // SERVER-SIDE CHECKLIST DISMISSAL (2026-09-14): the dismissal now also
    // lives on the firm record (firms.checklistDismissedAt) so it survives
    // update refreshes, APK reinstalls and new devices. Restoring the
    // checklist must clear BOTH stores or the widget would re-hide itself
    // the moment the Convex query lands.
    const setChecklistDismissed = useMutation(api.myFunctions.setGettingStartedChecklistDismissed);

    const handleRestartTour = () => {
        resetTour();
        addToast("App tour has been reset and will restart now.", { type: 'success' });
    };

    // BLUEPRINT RE-ENTRY (Task 47): the Practice/Portfolio Blueprint was
    // previously reachable only from the first-run wizard or the checklist's
    // incomplete item — a firm that later expands into a new practice area
    // had no discoverable way back. This row is that way.
    const handleReopenBlueprint = () => {
        // Reset the deep-link guard first: if the same target was already
        // processed this session (e.g. via the checklist CTA), the target
        // effect would no-op on the identical settingsTargetId.
        setSettingsTargetId(null);
        setTimeout(() => {
            navigateTo('settings', null, { settingsTargetId: 'practice-blueprint' });
        }, 50);
    };

    const handleResetChecklist = () => {
        const firmId = (currentUser as any)?.firmId;
        if (!firmId) {
            addToast("Could not reset — no workspace is currently active.", { type: 'error' });
            return;
        }
        try {
            localStorage.removeItem(`${CHECKLIST_DISMISSED_KEY_PREFIX}${firmId}`);
            localStorage.removeItem(`${BANNER_DISMISSED_KEY_PREFIX}${firmId}`);
            localStorage.removeItem(`${CHECKLIST_WHY_SEEN_KEY_PREFIX}${firmId}`);
            // Clear the durable server-side dismissal too.
            setChecklistDismissed({
                dismissed: false,
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser?.email,
            }).catch(() => {
                addToast("Restored locally — the server copy couldn't be cleared, so the widget may re-hide. Try again in a moment.", { type: 'info' });
            });
            addToast("Setup checklist reset. The Getting Started widget will reappear on your next dashboard visit.", { type: 'success' });
            setTimeout(() => window.location.reload(), 1200);
        } catch (e) {
            addToast("Could not reset the checklist — please try again.", { type: 'error' });
        }
    };

    return (
        <div className="space-y-6">
            <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">Help & Onboarding</h3>
                <p className="text-sm text-slate-500 dark:text-zinc-400">Re-run the app tour, restore the Getting Started checklist, or open the full Help Center.</p>
            </div>

            <div className="bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-800 p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">Restart App Tour</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">Replay the guided tour of the main screens.</p>
                    </div>
                    <button onClick={handleRestartTour} className="flex-shrink-0 px-4 py-2 bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold rounded-lg transition-colors">
                        Restart
                    </button>
                </div>
                <div className="border-t border-slate-100 dark:border-zinc-700" />
                <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">Restore Setup Checklist</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">Re-show the Getting Started widget if you dismissed it. Your real progress is kept.</p>
                    </div>
                    <button onClick={handleResetChecklist} className="flex-shrink-0 px-4 py-2 bg-slate-100 dark:bg-zinc-700 hover:bg-slate-200 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 text-xs font-bold rounded-lg transition-colors">
                        Restore
                    </button>
                </div>
                <div className="border-t border-slate-100 dark:border-zinc-700" />
                <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">{isProperty && !isLegal ? 'Re-run Portfolio Blueprint' : 'Re-run Practice Blueprint'}</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">Add or change the {isProperty && !isLegal ? 'property types you manage' : 'practice areas you cover'} — pre-configures workflows, categories and checklists. Existing data is kept.</p>
                    </div>
                    <button onClick={handleReopenBlueprint} className="flex-shrink-0 px-4 py-2 bg-slate-100 dark:bg-zinc-700 hover:bg-slate-200 dark:hover:bg-zinc-600 text-slate-700 dark:text-zinc-200 text-xs font-bold rounded-lg transition-colors">
                        Open
                    </button>
                </div>
                <div className="border-t border-slate-100 dark:border-zinc-700" />
                <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">Full Help Center</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">{guideCount ? `${guideCount} guides: getting started, billing, security, portals, AI assistant and more.` : 'Getting started, billing, security, portals, the AI assistant and more.'}</p>
                    </div>
                    <button onClick={() => navigateTo('help')} className="flex-shrink-0 px-4 py-2 border border-primary-200 dark:border-primary-800 text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 text-xs font-bold rounded-lg transition-colors">
                        Open
                    </button>
                </div>
            </div>
        </div>
    );
};

const SettingsViewInner: React.FC = () => {
    const { coreState } = useCoreState();
    const { theme, setTheme, settingsTargetId, navigateTo, currentHistoryEntry, openModal, addToast, updateCurrentHistoryEntry } = useUI();
    const { executionState } = useExecutionState();
    const { currentUser } = useAuth();
    const { handleUpdateUser, deleteItem, handleUpdateWorkflow, handleUpdateFirmDetails } = useDataActions();
    const { canUseAuditLogs, canUseAI, canUseAutomation } = useFeatures();
    const { mode, setMode, isAdvanced } = useSettingsMode();

    // EXACT BACK NAVIGATION (Settings Overhaul Pass 2, §1): activeTab /
    // activeSubTab used to be throwaway local state — navigating to a
    // sub-view (Help, Compliance, a deep-linked modal) and pressing Back
    // remounted Settings on the Profile tab, losing the user's place.
    // The tab/sub-tab now live on the CURRENT history entry's context
    // (written on every change while Settings is the active view), the
    // scroll offset lives in a session cache, and the initial state is
    // read back from both — so Back returns to the exact tab, sub-section
    // and scroll position.
    const savedSettingsCtx = (currentHistoryEntry?.context ?? {}) as {
        settingsTab?: SettingsTab;
        settingsSubTab?: TemplateSubTab | CategorySubTab | 'automations' | 'practice-blueprint';
    };
    // Every valid tab id appears as some tabMapping entry's `main` — use
    // that as the whitelist so a stale/foreign context value can never
    // seed an unknown tab.
    const isValidSettingsTab = (t: unknown): t is SettingsTab =>
        typeof t === 'string' && Object.values(tabMapping).some((m) => m.main === t);
    const [activeTab, setActiveTab] = useState<SettingsTab>(
        isValidSettingsTab(savedSettingsCtx.settingsTab) ? savedSettingsCtx.settingsTab : 'profile'
    );
    const [activeSubTab, setActiveSubTab] = useState<TemplateSubTab | CategorySubTab | 'automations' | 'practice-blueprint' | null>(savedSettingsCtx.settingsSubTab ?? null);
    const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
    const processedTargetIdRef = useRef<string | null>(null);
    // Latest scroll offset of the content pane (ref, not state — scrolling
    // must not re-render the tree; it is persisted to the session cache).
    const scrollTopRef = useRef<number>(0);
    // Seed the scroll cache BEFORE first paint of the content effect — a
    // returning Back-navigation replays this offset (see below).
    try {
        const cached = parseInt(sessionStorage.getItem('practicepro_settings_scroll') || '0', 10);
        scrollTopRef.current = Number.isFinite(cached) && cached > 0 ? cached : 0;
    } catch { /* private mode — no cache, no restore */ }
    const permissions = usePermissions();

    const isDemo = currentUser?.email === 'demo@practicepro.ng';
    const { isLegal, isProperty, isUnified } = useProduct();
    const selectedWorkflowId = currentHistoryEntry.context?.selectedWorkflowId;
    const selectedSubCategory = currentHistoryEntry.context?.selectedSubCategory;

    const onTargetProcessed = () => {};

    // Legacy mapping support for internal components
    const props = {
        theme,
        setTheme,
        currentUser: currentUser!,
        users: coreState.users,
        onUpdateUser: (d: any) => handleUpdateUser(currentUser!.id, d),
        openUserModal: openModal,
        onDeleteUser: (id: string) => deleteItem('users', id, 'User'),
        workflows: executionState.workflows,
        onUpdateWorkflow: handleUpdateWorkflow,
        eventTypes: coreState.eventTypes,
        contactCategories: coreState.contactCategories,
        onDeleteContactCategory: (id: string) => deleteItem('contactCategories', id, 'Category'),
        // S2 confirmed-defect fix: event types delete from the eventTypes
        // table (they previously rode the contact-category handler).
        onDeleteEventType: (id: string) => deleteItem('eventTypes', id, 'Event type'),
        documentCategories: coreState.documentCategories,
        documentTemplateCategories: coreState.documentTemplateCategories,
        folderPermissions: coreState.folderPermissions,
        onDeleteDocumentCategory: (id: string) => deleteItem('documentCategories', id, 'Folder'),
        checklistTemplates: coreState.checklistTemplates,
        documentTemplates: coreState.documentTemplates,
        onDeleteDocumentTemplate: (id: string, name: string) => deleteItem('documentTemplates', id, name),
        onDeleteDocumentTemplateCategory: (id: string, name: string) => deleteItem('documentTemplateCategories', id, name),
        firmDetails: coreState.firmDetails,
        onUpdateFirmDetails: handleUpdateFirmDetails,
        openModal,
        settingsTargetId,
        onTargetProcessed,
        appMode: currentUser?.id ? 'app' : 'setup',
        onNavigate: navigateTo,
        currentHistoryEntry,
        // CRASH FIX: SettingsView renders with no props from App.tsx, so
        // `props.onEnableDevMode` was undefined — FirmSettings' 5×-title-click
        // easter egg (and SecuritySettings line ~267) called undefined() and
        // threw a TypeError. Provide a no-op guard (the floating Dev Toolkit
        // only exists in `import.meta.env.DEV` builds anyway).
        onEnableDevMode: () => {
            if (import.meta.env.DEV) {
                window.dispatchEvent(new CustomEvent('practicepro:open-dev-toolkit'));
            } else {
                addToast?.('This tool is only available in development builds.', { type: 'info' });
            }
        },
    };

    // ── Deep-link target handling (e.g. "open Portal Access" from elsewhere) ──
    useEffect(() => {
        const targetId = settingsTargetId || currentHistoryEntry?.context?.settingsTargetId;

        if (targetId && targetId !== processedTargetIdRef.current) {
            const target = tabMapping[targetId];
            if (target) {
                processedTargetIdRef.current = targetId;
                setActiveTab(target.main);
                if (target.sub) setActiveSubTab(target.sub);

                setTimeout(() => {
                    const element = document.getElementById(targetId);
                    if (element) {
                        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        element.classList.add('ring-2', 'ring-primary-500', 'dark:ring-primary-400', 'ring-offset-2', 'dark:ring-offset-zinc-900', 'transition-all', 'duration-500');

                        setTimeout(() => {
                            element.classList.remove('ring-2', 'ring-primary-500', 'dark:ring-primary-400', 'ring-offset-2', 'dark:ring-offset-zinc-900');
                            onTargetProcessed();
                        }, 2500);
                    } else {
                        onTargetProcessed();
                    }
                }, 300);
            }
        } else if (!targetId) {
            processedTargetIdRef.current = null;
        }
    }, [settingsTargetId, currentHistoryEntry, onTargetProcessed]);

    const handleNavClick = (tab: SettingsTab) => {
        setActiveTab(tab);
        setActiveSubTab(null);
    };

    // Persist the active tab/sub-tab onto the current history entry so
    // navigateTo(...) → Back restores the exact panel (Pass 2, §1). While
    // Settings is the active view, historyIndex points at THIS entry, so
    // the write lands on the settings entry — by the time the user
    // navigates away (help / compliance / a sub-view), the tab state is
    // already saved on the entry Back will return to.
    useEffect(() => {
        updateCurrentHistoryEntry({
            context: {
                ...(currentHistoryEntry?.context ?? {}),
                settingsTab: activeTab,
                settingsSubTab: activeSubTab,
            },
        });
        // D15 usage telemetry: Settings tab opens (the approved minimal
        // event set) — the tab id only, no content.
        trackModuleOpen(`settings.${String(activeTab)}`);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, activeSubTab]);

    // Content scroll offset: a session-scoped cache (NOT the history entry
    // — at unmount time the history index has already moved to the NEW
    // view, so an unmount flush would write the settings context onto the
    // wrong entry). Written on scroll (cheap, passive), replayed on the
    // first mount effect run below when returning via Back.
    const SETTINGS_SCROLL_CACHE = 'practicepro_settings_scroll';
    const handleContentScroll = (e: React.UIEvent<HTMLElement>) => {
        const top = (e.target as HTMLElement).scrollTop;
        scrollTopRef.current = top;
        try { sessionStorage.setItem(SETTINGS_SCROLL_CACHE, String(top)); } catch { /* private mode */ }
    };

    // Scroll content to top on tab change — EXCEPT the first run after a
    // Back-navigation restore, where the saved offset is replayed instead
    // (Pass 2, §1: "return to the exact place they left"). A deep-link
    // target (settingsTargetId) scrolls to its own element afterwards and
    // overwrites the cache with the new position.
    const firstScrollRunRef = useRef(true);
    useEffect(() => {
        const scrollContainer = document.getElementById('settings-content-scroll');
        if (!scrollContainer) return;
        if (firstScrollRunRef.current) {
            firstScrollRunRef.current = false;
            if (scrollTopRef.current > 0) {
                scrollContainer.scrollTop = scrollTopRef.current;
                return;
            }
        }
        scrollContainer.scrollTop = 0;
    }, [activeTab, activeSubTab]);

    // Close drawer on Escape key
    useEffect(() => {
        if (!isMobileDrawerOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsMobileDrawerOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isMobileDrawerOpen]);

    // Lock body scroll when drawer is open (mobile only)
    useEffect(() => {
        if (typeof document === 'undefined') return;
        if (isMobileDrawerOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => { document.body.style.overflow = ''; };
    }, [isMobileDrawerOpen]);

    const renderContent = () => {
        const demoGate = (title: string, desc: string) => (
            <LockedDemoPanel
                title={title}
                description={desc}
                onSignup={() => openModal('signup')}
            />
        );

        switch (activeTab) {
            // PROFILE SETTINGS DEDUP (owner direction 2026-11-22): no more
            // General/Appearance sub-tabs here — appearance lives ONLY in the
            // Display tab (richer theme picker, accent colour, font size).
            case 'profile': return <ProfileSettings currentUser={props.currentUser} onUpdateUser={props.onUpdateUser} />;
            case 'firm': return <FirmSettings {...props} onEnableDevMode={props.onEnableDevMode} />;
            case 'subscription':
                return isDemo
                    ? demoGate("Billing & Plans", "View and manage your firm's billing and plans after you create an account.")
                    : <SubscriptionSettings firmDetails={props.firmDetails} onUpdateFirmDetails={props.onUpdateFirmDetails} />;
            case 'security': return <SecuritySettings activities={coreState.firmActivity} users={props.users} onEnableDevMode={props.onEnableDevMode} />;
            case 'agents':
                return isDemo
                    ? demoGate(isProperty ? "ARIA Brain" : "ALOA™ AI Architecture", isProperty ? "Configure your property AI agents, document parsers, and custom model parameters in your own workspace." : "Configure personalized AI personalities, agency settings, and model parameters in your own workspace.")
                    : <AgentSettings firmDetails={props.firmDetails} onUpdateFirmDetails={props.onUpdateFirmDetails} currentUser={props.currentUser} advanced={isAdvanced} />;
            case 'agentSystem': return <AgentSystemPanel currentUser={props.currentUser} />;
            case 'data': return <DataManagementSettings onEnableDevMode={props.onEnableDevMode} />;
            case 'templates':
                if (isDemo && (activeSubTab === 'automations' || activeSubTab === 'workflows')) {
                    return demoGate("Process Automation", "Design custom logic flows and automated triggers for your firm.");
                }
                return <TemplatesSettings
                    {...props}
                    activeTab={activeSubTab as any}
                    selectedWorkflowId={selectedWorkflowId}
                    selectedSubCategory={selectedSubCategory}
                    onDeleteContactCategory={props.onDeleteContactCategory}
                    onDeleteEventType={props.onDeleteEventType}
                    onDeleteDocumentCategory={props.onDeleteDocumentCategory}
                    automationRules={coreState.automationRules}
                />;
            case 'help': return (
                // SIMPLIFY FIX: the full 1,094-line HelpView used to render inside
                // this narrow settings column (duplicating the standalone 'help'
                // view reachable from mobile More). Now the settings section is a
                // compact onboarding-recovery panel + a link to the full Help
                // Center. This also recovers the "Restart tour" / "Reset setup
                // checklist" actions that were stranded in the dead HelpSettings
                // component (zero imports).
                <HelpOnboardingPanel />
            );
            case 'changelog': return <ChangelogSettings />;
            case 'legalIntel': return <LegalIntelligenceHub firmId={props.firmDetails?.id || ''} />;
            case 'recovery': return <AccountRecoverySettings />;
            case 'communications': return <IntegrationSettings />;
            case 'notifications': return <NotificationSettings />;
            case 'portal': return <PortalAccessSettings />;
            case 'securityAccess': return <SecurityAccessView onBack={() => setActiveTab('portal')} />;
            case 'categories': return (
                <CategoriesSettings
                    eventTypes={coreState.eventTypes}
                    contactCategories={coreState.contactCategories}
                    documentCategories={coreState.documentCategories}
                    folderPermissions={coreState.folderPermissions}
                    openModal={openModal}
                    onDeleteContactCategory={props.onDeleteContactCategory}
                    onDeleteEventType={props.onDeleteEventType}
                    onDeleteDocumentCategory={props.onDeleteDocumentCategory}
                    activeTab={null}
                />
            );
            case 'display': return <DisplaySettings theme={theme} setTheme={setTheme} />;
            default: return null;
        }
    };

    // ── Compute the active tab's display name for the mobile header ──
    const activeTabLabel: Record<SettingsTab, string> = {
        profile: 'My Profile',
        firm: isProperty ? 'Portfolio Details' : 'Firm Details',
        subscription: 'Billing & Plans',
        security: 'Security',
        templates: isProperty ? 'Portfolio Configuration' : 'Firm Configuration',
        agents: 'AI Settings',
        agentSystem: 'Agents & Knowledge',
        help: 'Help',
        data: 'Data & Export',
        changelog: "What's New",
        legalIntel: 'Legal Intelligence',
        recovery: 'Account Recovery',
        communications: 'Communications',
        notifications: 'Notifications',
        portal: isUnified ? 'Portal Access' : isProperty ? "Residents' Portal" : 'Client Portal',
        securityAccess: 'Security & Access',
        categories: 'Categories & Types',
        display: 'Preferences',
    };

    return (
        <div className="h-[100dvh] flex flex-col bg-slate-50 dark:bg-zinc-950 overflow-hidden">
            {/* ─── Header (sticky, consistent across breakpoints) ─────────────── */}
            <header className="sticky top-0 z-30 flex-shrink-0 glass border-b border-slate-200 dark:border-zinc-800">
                <div className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4">
                    <div className="flex items-center justify-between gap-3">
                        {/* Mobile: hamburger + active tab name. Desktop: Settings title. */}
                        <div className="flex items-center gap-3 min-w-0">
                            {/* Mobile drawer toggle (hidden on lg+) */}
                            <button
                                onClick={() => setIsMobileDrawerOpen(true)}
                                className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                                aria-label="Open settings menu"
                            >
                                <MenuIcon className="w-5 h-5" />
                            </button>
                            <div className="min-w-0">
                                {/* On mobile show the active section name; on desktop show "Settings" */}
                                <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight truncate">
                                    <span className="lg:hidden">{activeTabLabel[activeTab]}</span>
                                    <span className="hidden lg:inline">Settings</span>
                                </h2>
                                <p className="hidden sm:block text-xs font-medium text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                                    {isProperty
                                        ? 'Manage your portfolio preferences and workspace configurations.'
                                        : 'Manage your firm preferences and system configurations.'}
                                </p>
                            </div>
                        </div>

                        {/* Suite-wide Simple | Advanced segmented toggle */}
                        <div className="flex-shrink-0">
                            <SettingsModeToggle
                                isAdvanced={isAdvanced}
                                onChange={(adv) => setMode(adv ? 'advanced' : 'simple')}
                            />
                        </div>
                    </div>
                </div>
            </header>

            {/* ─── Mobile Drawer (slide-in from left) ─────────────────────────── */}
            {/* Renders only on screens < lg. Uses transform + transition for smooth slide. */}
            {isMobileDrawerOpen && (
                <div
                    className={`lg:hidden fixed inset-0 ${Z_CLASS.sidePanel} flex`}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Settings navigation"
                >
                    {/* Backdrop */}
                    <div
                        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm animate-[fadeIn_0.2s_ease-out]"
                        onClick={() => setIsMobileDrawerOpen(false)}
                    />
                    {/* Drawer panel — SAFE AREAS (Chunk 3 audit): the
                        drawer is viewport-pinned on mobile, so its header
                        clears the status bar (pt-safe) and its scrollable
                        list clears the home-indicator (pb-safe). */}
                    <div className="relative w-[85%] max-w-xs bg-white dark:bg-zinc-900 shadow-premium flex flex-col h-full animate-[slideInLeft_0.25s_ease-out]">
                        {/* Drawer header */}
                        <div className="flex items-center justify-between px-4 py-4 pt-safe border-b border-slate-200 dark:border-zinc-800 flex-shrink-0">
                            <div>
                                <h3 className="text-base font-bold text-slate-900 dark:text-white">Settings</h3>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    {isProperty ? 'Portfolio preferences' : 'Firm preferences'}
                                </p>
                            </div>
                            <button
                                onClick={() => setIsMobileDrawerOpen(false)}
                                className="p-2 -mr-2 rounded-lg text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                                aria-label="Close menu"
                            >
                                <XIcon className="w-5 h-5" />
                            </button>
                        </div>
                        {/* Drawer contents (scrollable) */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar pb-safe">
                            <SidebarContents
                                activeTab={activeTab}
                                onNavClick={handleNavClick}
                                onCloseDrawer={() => setIsMobileDrawerOpen(false)}
                                permissions={permissions}
                                canUseAI={canUseAI}
                                canUseAuditLogs={canUseAuditLogs}
                                isProperty={isProperty}
                                isUnified={isUnified}
                                isLegal={isLegal}
                                isEnterprise={props.firmDetails?.subscriptionPlan === SubscriptionPlan.Enterprise}
                                currentUser={currentUser}
                                navigateTo={navigateTo as any}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* ─── Body: desktop sidebar + content ────────────────────────────── */}
            <div className="flex-grow flex lg:flex-row min-h-0 p-3 sm:p-4 lg:p-6 gap-3 sm:gap-4 lg:gap-6">
                {/* Desktop sidebar (hidden on mobile — drawer replaces it) */}
                <aside className="hidden lg:flex lg:flex-col lg:w-72 xl:w-80 flex-shrink-0 bg-white dark:bg-zinc-900/50 rounded-2xl border border-slate-200 dark:border-zinc-800 overflow-hidden">
                    <div className="px-2 py-4 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0">
                        <h3 className="px-3 text-sm font-bold text-slate-900 dark:text-white">Navigation</h3>
                        <p className="px-3 text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            Choose a section to configure
                        </p>
                    </div>
                    <div className="flex-1 overflow-y-auto custom-scrollbar">
                        <SidebarContents
                            activeTab={activeTab}
                            onNavClick={handleNavClick}
                            permissions={permissions}
                            canUseAI={canUseAI}
                            canUseAuditLogs={canUseAuditLogs}
                            isProperty={isProperty}
                            isUnified={isUnified}
                            isLegal={isLegal}
                            isEnterprise={props.firmDetails?.subscriptionPlan === SubscriptionPlan.Enterprise}
                            currentUser={currentUser}
                            navigateTo={navigateTo as any}
                        />
                    </div>
                </aside>

                {/* Content Area */}
                <main
                    id="settings-content-scroll"
                    onScroll={handleContentScroll}
                    className="flex-1 min-w-0 min-h-0 bg-white dark:bg-zinc-900/50 rounded-2xl border border-slate-200 dark:border-zinc-800 overflow-y-auto custom-scrollbar"
                >
                    <div className="max-w-4xl mx-auto p-4 sm:p-6 lg:p-8 pb-24 lg:pb-12">
                        {/* Mobile: show a small "back to menu" hint at the top of long content */}
                        <div className="lg:hidden -mt-1 mb-4">
                            <button
                                onClick={() => setIsMobileDrawerOpen(true)}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                            >
                                <ChevronRightIcon className="w-3.5 h-3.5 rotate-180" />
                                All settings
                            </button>
                        </div>
                        {renderContent()}
                        {/* HONEST HINT (Chunk 4, brief P2 + Pass 2 §2): the
                            footer hint renders ONLY when the active panel
                            actually has advanced blocks (panelManifest)
                            AND does not already expose them through an
                            in-page "Advanced options" disclosure — a panel
                            with the disclosure never also shows the
                            "Simple mode is active" banner (no duplicate
                            affordance at the bottom of the panel). */}
                        {!isAdvanced && panelHasAdvanced(activeTab) && !PANEL_INLINE_DISCLOSURE.has(activeTab) && (
                            <AdvancedModeHint
                                className="mt-6"
                                description={PANEL_ADVANCED_HINTS[activeTab]}
                            />
                        )}
                    </div>
                </main>
            </div>

            {/* Inline keyframes for drawer animations */}
            <style>{`
                @keyframes slideInLeft {
                    from { transform: translateX(-100%); opacity: 0.6; }
                    to { transform: translateX(0); opacity: 1; }
                }
                @keyframes fadeIn {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }
            `}</style>
        </div>
    );
};

export const SettingsView: React.FC = () => (
    <SettingsModeProvider>
        <SettingsViewInner />
    </SettingsModeProvider>
);

export default SettingsView;
