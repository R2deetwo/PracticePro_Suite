/**
 * Settings Overhaul Pass 2 + Workspace/Sync & Search Autofill — regression
 * locks for every section of the pass:
 *
 *   §1  Settings nav search (keyword matching + autofill hardening) and
 *       exact Back navigation (tab/sub-tab context + scroll restore).
 *   §2  Profile Advanced options (no duplicate footer banner) and
 *       Notifications Simple/Advanced + collapsible category accordions.
 *   §3  Display → Preferences (accent dropdown, plain startup options,
 *       Vox/Haptics moved out) + Firm Details (OLED borders, financial
 *       pro-tip, Team Compliance).
 *   §4  Portal Access accordions + Firm Configuration OLED sub-tabs +
 *       Help/Onboarding border.
 *   §5  Workspace switcher (bearer session), top-bar ONLINE pill (real
 *       sync state) + Join Workspace modal refresh.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { filterSettingsGroups } from '../../src/utils/settingsSearch';

const read = (p: string) => readFileSync(resolve(__dirname, '../../', p), 'utf8');

// ─── §1 — Settings nav search ────────────────────────────────────────────────

describe('Pass 2 §1 — Settings nav search', () => {
    it('keyword synonyms match groups and children (label-only matching retired)', () => {
        const groups = [
            {
                label: 'My Profile',
                children: [
                    { label: 'Profile', keywords: ['password', 'name'] },
                    { label: 'Notifications', keywords: ['alerts', 'sounds'] },
                ],
            },
            {
                label: 'Billing & Plans',
                keywords: ['invoice', 'payment'],
                children: [{ label: 'Billing & Plans', keywords: ['upgrade'] }],
            },
        ];
        // Child keyword hit prunes to that child.
        expect(filterSettingsGroups(groups, 'password')).toHaveLength(1);
        expect(filterSettingsGroups(groups, 'password')[0].children.map((c) => c.label)).toEqual(['Profile']);
        // Group keyword hit keeps the whole group.
        expect(filterSettingsGroups(groups, 'invoice')).toHaveLength(1);
        expect(filterSettingsGroups(groups, 'invoice')[0].children).toHaveLength(1);
        // A query that CONTAINS a keyword also matches (users type more words).
        expect(filterSettingsGroups(groups, 'notification sounds')).toHaveLength(1);
    });

    it('the nav search input is hardened against browser credential autofill', () => {
        const view = read('src/components/settings/SettingsView.tsx');
        expect(view).toContain('name="settings-nav-filter"');
        expect(view).toContain('autoComplete="off"');
        expect(view).toContain('data-lpignore="true"');
        expect(view).toContain('data-1p-ignore="true"');
        expect(view).toContain('data-form-type="other"');
        expect(view).toContain('type="search"');
        // readonly-until-focus: autofill never targets a readonly field.
        expect(view).toMatch(/readOnly=\{!searchTouched\}/);
        expect(view).toMatch(/onFocus=\{\(\) => setSearchTouched\(true\)\}/);
    });

    it('exact Back navigation: the active tab/sub-tab persist onto the history entry', () => {
        const view = read('src/components/settings/SettingsView.tsx');
        expect(view).toContain('updateCurrentHistoryEntry');
        expect(view).toMatch(/context:\s*\{\s*\.\.\.\(currentHistoryEntry\?\.context \?\? \{\}\),\s*settingsTab: activeTab,/);
        // Initial state is read back from the saved context.
        expect(view).toMatch(/savedSettingsCtx\.settingsTab/);
        // The scroll offset replays on return (first-run guard).
        expect(view).toContain('practicepro_settings_scroll');
        expect(view).toMatch(/firstScrollRunRef\.current/);
    });
});

// ─── §2 — Profile & Notifications ────────────────────────────────────────────

describe('Pass 2 §2 — Profile & Notifications', () => {
    it('panels with an in-page Advanced disclosure never also render the footer banner', () => {
        const manifest = read('src/components/settings/panelManifest.ts');
        expect(manifest).toContain('PANEL_INLINE_DISCLOSURE');
        expect(manifest).toMatch(/new Set\(\[\s*'profile',\s*'data',\s*'notifications',\s*\]\)/);
    });

    it('Notifications: the email engine is Advanced surface behind an AdvancedDisclosure', () => {
        const n = read('src/components/settings/NotificationSettings.tsx');
        expect(n).toContain('<AdvancedDisclosure label="Advanced notification options">');
        expect(n).toContain('id="email-notification-types"');
        // The grouped categories are collapsible accordions (chevron +
        // count badge, multiple open allowed, none force-expanded).
        expect(n).toMatch(/<DisclosureGroup\s+key=\{category\}/);
        expect(n).toContain('{onCount}/{types.length} on');
    });

    it('the haptics/sounds toggles moved from Display into Notifications', () => {
        const n = read('src/components/settings/NotificationSettings.tsx');
        const d = read('src/components/settings/DisplaySettings.tsx');
        expect(n).toContain('Haptic Feedback');
        expect(n).toContain('Notification Sounds');
        expect(d).not.toContain('Haptic Feedback');
        expect(d).not.toContain('ALOA Vox & Voice');
    });
});

// ─── §3 — Display (Preferences) & Firm Details ───────────────────────────────

describe('Pass 2 §3 — Display (Preferences) & Firm Details', () => {
    it('accent colour is a compact dropdown trigger, not the wide radio-card stack', () => {
        const d = read('src/components/settings/DisplaySettings.tsx');
        expect(d).toMatch(/const AccentPicker[\s\S]*?isOpen/);
        expect(d).toMatch(/aria-label="Accent colour"/);
        expect(d).not.toContain('w-full px-3 py-2.5 flex items-center justify-between rounded-lg border');
    });

    it('startup view offers exactly two plain-language options (no legacy "Auto" third card)', () => {
        const d = read('src/components/settings/DisplaySettings.tsx');
        expect(d).not.toContain('legacy “Auto”');
        expect(d).not.toContain('forced into capture');
        expect(d.match(/value: 'office'/g)).toHaveLength(1);
        expect(d.match(/value: 'capture'/g)).toHaveLength(1);
        expect(d).not.toMatch(/value: 'auto'/);
    });

    it('Firm Details cards use surface tokens, never the inverted dim border', () => {
        const firm = read('src/components/settings/FirmSettings.tsx');
        expect(firm).not.toContain('dark:border-dim-700');
        expect(firm).not.toContain('dark:border-dim-600');
        expect(firm).not.toContain('dark:bg-[#1f2937]');
        expect(firm).toContain('dark:border-zinc-800');
        // Same fix across the sibling panels that shared the pattern.
        for (const f of [
            'src/components/settings/DataManagementSettings.tsx',
            'src/components/settings/CategoriesSettings.tsx',
            'src/components/settings/AutomationSettings.tsx',
            'src/components/settings/AgentSettings.tsx',
        ]) {
            expect(read(f)).not.toContain('dark:border-dim-700');
        }
        // SecuritySettings toggle tracks no longer ride the inverted dim ramp.
        expect(read('src/components/settings/SecuritySettings.tsx')).not.toContain('dark:bg-dim-700');
    });

    it('Financial Configuration carries the segregated-accounts info pro-tip', () => {
        const firm = read('src/components/settings/FirmSettings.tsx');
        expect(firm).toContain('<FinancialAccountsInfoTip />');
        expect(firm).toContain('separate accounts for different billing purposes');
        expect(firm).not.toContain("trustAccountingEnabled ? 'bg-primary-600'");
    });
});

// ─── §4 — Portal Access & Firm Configuration ─────────────────────────────────

describe('Pass 2 §4 — Portal Access & Firm Configuration', () => {
    it('the unified layout folds Clients/Residents into accordions; Portal Settings + VMS stay up front', () => {
        const p = read('src/components/settings/PortalAccessSettings.tsx');
        expect(p).toMatch(/collapsible(?:\s|\n)*defaultOpen/);
        expect(p).toContain("title={isProperty ? 'Residents' : 'Clients'}");
        // The "How visitor codes work" Help deep-link survives.
        expect(p).toContain("linkLabel=\"How visitor codes work\"");
        expect(p).toContain("navigateTo('help', null, { activeSection: 'portals' })");
    });

    it('DisclosureGroup supports the controlled mode the accordion headers need', () => {
        const g = read('src/components/ui/DisclosureGroup.tsx');
        expect(g).toContain('open?: boolean;');
        expect(g).toContain('onOpenChange?: (open: boolean) => void;');
        expect(g).toMatch(/const open = controlledOpen \?\? uncontrolledOpen;/);
    });

    it('Firm Configuration sub-tabs keep high contrast on OLED black (no black-on-black pills)', () => {
        const t = read('src/components/settings/TemplatesSettings.tsx');
        expect(t).not.toContain('dark:bg-white dark:bg-zinc-900');
        expect(t).not.toContain('dark:text-slate-900');
        expect(t).toContain("bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900");
    });

    it('Help & Onboarding action list blends with the dark design tokens', () => {
        const v = read('src/components/settings/SettingsView.tsx');
        expect(v).not.toContain('dark:border-white/5');
        expect(v).toContain('border border-slate-200 dark:border-zinc-800 p-4 space-y-4');
    });
});

// ─── §5 — Workspace switcher, sync pill, Join Workspace modal ───────────────

describe('Pass 2 §5 — Workspace switcher & sync status', () => {
    it('the workspace switcher authenticates its diagnose and switch calls (R16 bearer session)', () => {
        // 2026-12-20: the switcher moved OUT of Sidebar into the shared
        // workspace/WorkspaceSwitcher component, so the Classic Sidebar and
        // the Modern rail render the same control. The bearer session still
        // rides along on BOTH the retrieval and the switching mutation — the
        // old Classic switch call omitted it and failed under strict identity.
        const s = read('src/components/workspace/WorkspaceSwitcher.tsx');
        expect(s).toMatch(/sessionToken: bearerToken \?\? undefined/);
        expect(s).toContain('Active');
        expect(s).toContain('Connect New Workspace');
        expect(s).toContain('repairAccountConnection');
        // Both shells render the shared control rather than a private copy.
        const sidebar = read('src/components/Sidebar.tsx');
        expect(sidebar).toContain('<WorkspaceSwitcher');
        expect(sidebar).not.toMatch(/useMutation\(api\.myFunctions\.diagnoseConnectivity/);
        const shell = read('src/workspace/ModernWorkspaceShell.tsx');
        expect(shell).toContain('<WorkspaceSwitcher');
    });

    it('the top-bar pill reports real connection + offline-queue sync state', () => {
        const c = read('src/components/auth/ConnectionStatus.tsx');
        expect(c).toContain('getOfflineQueueLength');
        expect(c).toContain('getLastSyncedAt');
        expect(c).toContain('Sync Now');
        expect(c).toContain('Last synced');
        expect(c).toContain('queued locally');
        // Workspace switching is OUT of the connected-state popover.
        expect(c).not.toMatch(/status === 'connected'[\s\S]{0,400}availableFirms/);
    });

    it('the offline queue stamps a last-synced timestamp on successful flushes', () => {
        const q = read('src/hooks/useOfflineQueue.ts');
        expect(q).toContain('export function getLastSyncedAt');
        expect(q).toContain('export function markSyncedAt');
        // Offline-First round: the emptiness check reads the shared mirror
        // via getOfflineQueueLength() (same semantic — a full flush stamps).
        expect(q).toMatch(/if \(successCount > 0 && getOfflineQueueLength\(\) === 0\) \{\s*\n\s*markSyncedAt\(\);/);
    });

    it('Join Workspace modal rides the ui/Button primitives and keeps the privilege warning verbatim', () => {
        const m = read('src/components/modals/JoinFirmModal.tsx');
        expect(m).toMatch(/<Button[\s\S]*?variant="primary"[\s\S]*?Verify Code/);
        expect(m).toMatch(/<Button[\s\S]*?variant="outline"[\s\S]*?Cancel/);
        expect(m).toContain('INV-XXXX');
        // The Privilege Transfer Warning is intact, word for word.
        expect(m).toContain('You are currently an <strong>Admin</strong>. Joining another');
        expect(m).toContain('will set your role to <strong>Pending</strong> in the new workspace.');
    });
});
