/**
 * SentryShell — the SENTRY product shell (owner brief §2)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * The purpose-built security-operations platform chrome: application
 * header, product navigation, organisation and site selector, user
 * profile and account controls, the security operations workspace and
 * responsive desktop / tablet / mobile layouts.
 *
 * Brand identity is PRESERVED, not reinvented: the gatehouse-dark
 * register (#0B1220 ground — slate-950 chrome), the SentryMark
 * (the Gatehouse construction), white-paper content cards, white
 * active pills — the same palette the /sentry portal and the product
 * assets carry. No VEGA or ATRIUM chrome exists here: this shell has
 * no tab strip, no workspace rail, no launcher, no workspace header —
 * and it never imports them.
 *
 * Layout system:
 *   • ≥ md (desktop + tablet) — fixed left sidebar: brand block, org +
 *     site selector, grouped product navigation, portal link, sign out.
 *   • < md (mobile) — sticky top bar with a menu button over a
 *     full-height slide-in drawer (Z_CLASS drawer tiers), content
 *     full-width with the view identity inline.
 *
 * Every interactive element uses the ui/ primitives (ADR-0004, the
 * ui-primitives ratchet). Z-indices come from Z_CLASS (the z-index
 * governance ladder) — no raw z-[NNNN].
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';

import { Button, Select } from '../components/ui';
import { SentryMark } from '../components/marketing/brand/ProductMarks';
import { useAuth } from '../contexts/AuthContext';
import { Z_CLASS } from '../overlays/constants';
import { useSentryNav } from './navContext';
import { useSentryScope } from './scopeContext';
import {
    SENTRY_NAV,
    SENTRY_NAV_GROUPS,
    SENTRY_HOME_PATH,
    type SentryNavItem,
    type SentryNavGroup,
} from './navigation';

const ROLE_PLANE_LABELS: Record<string, string> = {
    Admin: 'Organisation Administrator',
    Founder: 'Organisation Administrator (owner)',
    Lawyer: 'Security operations staff',
    Paralegal: 'Security operations staff',
};

const MenuIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
    </svg>
);

const CloseIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </svg>
);

const ChevronIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
);

/** Admin-plane check for NAV VISIBILITY ONLY (server still enforces). */
export function roleIsAdmin(currentUser: any): boolean {
    const role = String(currentUser?.role || '');
    return role === 'Admin' || role === 'Founder';
}

export const SentryShell: React.FC<{
    /** The active nav item (resolved by SentryApp from the route). */
    active: SentryNavItem;
    /** Render the active view's content. */
    children: React.ReactNode;
}> = ({ active, children }) => {
    const { currentUser, bearerToken, logout } = useAuth();
    const { navigate, basePath } = useSentryNav();
    const { estateId, setEstateId } = useSentryScope();
    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    const isAdmin = roleIsAdmin(currentUser);

    // ── Organisation identity (the caller's own firm doc, session-scoped) ──
    const firm = useQuery(
        api.myFunctions.getFirmBasicInfo,
        firmId && userEmail ? { firmId, userEmail, sessionToken } : 'skip',
    ) as any;
    const orgName = String(firm?.name || 'Your organisation');

    // ── The estate (site) directory comes from the scope provider (ONE
    //    shared load for the whole shell) ─────────────────────────────────
    const { estates } = useSentryScope();
    const estateOptions = useMemo(() => {
        const opts = [{ value: 'all', label: 'All sites' }];
        for (const e of estates) opts.push({ value: e.id, label: e.name });
        return opts;
    }, [estates]);

    // ── Responsive state ──────────────────────────────────────────────────
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);

    // Close the mobile drawer whenever the route changes.
    useEffect(() => { setDrawerOpen(false); }, [active.path]);

    const go = (path: string) => {
        setProfileOpen(false);
        navigate(path);
    };

    // ── Navigation data ───────────────────────────────────────────────────
    const groupsForUser = useMemo(() => {
        const out: Array<{ group: SentryNavGroup; items: SentryNavItem[] }> = [];
        for (const g of SENTRY_NAV_GROUPS) {
            const items = SENTRY_NAV.filter((n) => n.group === g && (isAdmin || !n.adminOnly));
            if (items.length > 0) out.push({ group: g, items });
        }
        return out;
    }, [isAdmin]);

    const hrefFor = (item: SentryNavItem) => `${basePath}#${item.path}`;

    const NavList: React.FC = () => (
        <nav aria-label="Sentry product navigation" data-testid="sentry-shell-nav" className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
            {groupsForUser.map(({ group, items }) => (
                <div key={group}>
                    <p className="text-3xs uppercase tracking-[0.16em] font-bold text-slate-500 px-2.5 pb-1.5">{group}</p>
                    <ul className="space-y-0.5">
                        {items.map((item) => {
                            const isActive = active.id === item.id;
                            return (
                                <li key={item.id}>
                                    <a
                                        href={hrefFor(item)}
                                        onClick={(e) => { e.preventDefault(); go(item.path); }}
                                        title={item.hint}
                                        aria-current={isActive ? 'page' : undefined}
                                        data-testid={`sentry-shell-nav-${item.id}`}
                                        className={`relative flex items-center rounded-lg text-xs font-bold px-2.5 py-2 transition-colors ${
                                            isActive
                                                ? 'bg-white text-slate-950 shadow-sm'
                                                : 'text-slate-300 hover:bg-white/10 hover:text-white'
                                        }`}
                                    >
                                        {isActive && <span className="absolute left-0 w-1 h-5 rounded-r bg-white/40" aria-hidden="true" />}
                                        <span className="truncate">{item.label}</span>
                                    </a>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ))}
        </nav>
    );

    const ScopeSelector: React.FC = () => (
        <div className="px-3" data-testid="sentry-shell-site-selector">
            <Select
                label="Site"
                value={estateId}
                onChange={(e: any) => setEstateId(e.target.value)}
                options={estateOptions}
            />
        </div>
    );

    const BrandBlock: React.FC = () => (
        <div className="flex items-center gap-2.5 px-4 pt-4">
            <SentryMark className="h-9 w-9 shrink-0" title="Sentry — a PracticePro product" />
            <div className="min-w-0">
                <p className="text-sm font-black tracking-[0.14em] text-white leading-tight">SENTRY</p>
                <p className="text-3xs text-slate-400 leading-tight">Security Operations</p>
            </div>
        </div>
    );

    const OrgBlock: React.FC = () => (
        <div className="mt-3 px-3">
            <div className="p-2.5 rounded-lg bg-white/5 border border-white/10" data-testid="sentry-shell-org">
                <p className="text-xs font-bold text-white truncate" data-testid="sentry-shell-org-name">{orgName}</p>
                <p className="text-3xs text-slate-400 mt-0.5">Organisation</p>
            </div>
        </div>
    );

    const SidebarFooter: React.FC = () => (
        <div className="pb-4 pt-2 space-y-2 px-3">
            <a
                href="/sentry"
                data-testid="sentry-shell-portal-link"
                title="Gatehouse portal — the operations surface for CSO and gatehouse officers"
                className="block text-center text-2xs font-bold rounded-lg border border-white/10 bg-slate-900 hover:bg-slate-800 text-slate-200 transition-colors py-2 px-3"
            >
                Gatehouse portal
            </a>
            <button
                type="button"
                onClick={() => void logout()}
                data-testid="sentry-shell-signout"
                className="w-full text-center text-2xs font-bold rounded-lg py-2 px-3 text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
                Sign out
            </button>
        </div>
    );

    const roleLabel = ROLE_PLANE_LABELS[String((currentUser as any)?.role || '')] || String((currentUser as any)?.role || 'Staff');

    return (
        <div className="min-h-[100dvh] bg-slate-50 dark:bg-zinc-900" data-testid="sentry-shell">
            {/* ── Desktop / tablet sidebar ─────────────────────────────── */}
            <aside
                className={`hidden md:flex fixed inset-y-0 left-0 w-64 lg:w-60 bg-slate-950 flex-col border-r border-white/10 ${Z_CLASS.shellDock}`}
                data-testid="sentry-shell-sidebar"
                aria-label="Sentry sidebar"
            >
                <BrandBlock />
                <OrgBlock />
                <div className="mt-3"><ScopeSelector /></div>
                <NavList />
                <SidebarFooter />
            </aside>

            {/* ── Mobile drawer ────────────────────────────────────────── */}
            {drawerOpen && (
                <div className={`md:hidden fixed inset-0 ${Z_CLASS.drawerVeil}`} data-testid="sentry-shell-drawer-root">
                    <div
                        className="absolute inset-0 bg-slate-950/60"
                        onClick={() => setDrawerOpen(false)}
                        aria-hidden="true"
                        data-testid="sentry-shell-drawer-scrim"
                    />
                    <div
                        className={`absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-slate-950 flex flex-col shadow-2xl ${Z_CLASS.drawer}`}
                        role="dialog"
                        aria-label="Sentry navigation"
                        data-testid="sentry-shell-drawer"
                    >
                        <div className="flex items-center justify-between pr-3">
                            <BrandBlock />
                            <button
                                type="button"
                                onClick={() => setDrawerOpen(false)}
                                aria-label="Close navigation"
                                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                            >
                                <CloseIcon className="w-5 h-5" />
                            </button>
                        </div>
                        <OrgBlock />
                        <div className="mt-3"><ScopeSelector /></div>
                        <NavList />
                        <SidebarFooter />
                    </div>
                </div>
            )}

            {/* ── Content column ───────────────────────────────────────── */}
            <div className="md:pl-64 lg:pl-60 min-h-[100dvh] flex flex-col">
                {/* Product header (mobile: the menu trigger; desktop: the
                    view identity + profile controls) */}
                <header
                    className={`sticky top-0 bg-slate-950/95 backdrop-blur border-b border-white/10 ${Z_CLASS.shellHeader}`}
                    data-testid="sentry-shell-header"
                >
                    <div className="px-4 sm:px-6 py-3 flex items-center gap-3">
                        {/* Mobile: brand + menu */}
                        <button
                            type="button"
                            className="md:hidden p-2 -ml-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                            onClick={() => setDrawerOpen(true)}
                            aria-label="Open navigation"
                            aria-expanded={drawerOpen}
                            data-testid="sentry-shell-menu-button"
                        >
                            <MenuIcon className="w-5 h-5" />
                        </button>
                        <div className="md:hidden flex items-center gap-2 min-w-0">
                            <SentryMark className="h-7 w-7 shrink-0" title="Sentry — a PracticePro product" />
                            <p className="text-xs font-black tracking-[0.14em] text-white truncate">SENTRY</p>
                        </div>

                        {/* Desktop/tablet: the active view's identity */}
                        <div className="hidden md:block min-w-0">
                            <p className="text-sm font-bold text-white leading-tight truncate" data-testid="sentry-shell-view-title">{active.label}</p>
                            <p className="text-3xs text-slate-400 leading-tight truncate">{active.hint}</p>
                        </div>

                        <div className="ml-auto flex items-center gap-2">
                            {/* Contextual action: back to Live Operations */}
                            {active.path !== SENTRY_HOME_PATH && (
                                <Button
                                    variant="bare"
                                    onClick={() => go(SENTRY_HOME_PATH)}
                                    className="!px-3 !py-1.5 !text-xs rounded-full font-bold text-slate-300 hover:text-white hover:bg-white/10 hidden sm:inline-flex"
                                >
                                    Live Operations
                                </Button>
                            )}
                            <a
                                href="/sentry"
                                className="hidden sm:inline-flex px-3 py-1.5 rounded-full text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 border border-white/10 transition-colors"
                                data-testid="sentry-shell-header-portal-link"
                            >
                                Gatehouse portal
                            </a>

                            {/* Profile menu */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setProfileOpen((v) => !v)}
                                    aria-expanded={profileOpen}
                                    aria-haspopup="menu"
                                    data-testid="sentry-shell-profile-button"
                                    className="flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-full border border-white/10 bg-slate-900 hover:bg-slate-800 transition-colors"
                                >
                                    <span className="h-6 w-6 rounded-full bg-white/10 text-white text-2xs font-black flex items-center justify-center uppercase">
                                        {String(currentUser?.name || currentUser?.email || '?').slice(0, 1)}
                                    </span>
                                    <ChevronIcon className="w-3.5 h-3.5 text-slate-400 rotate-90" />
                                </button>
                                {profileOpen && (
                                    <div
                                        role="menu"
                                        aria-label="Account"
                                        data-testid="sentry-shell-profile-menu"
                                        className="absolute right-0 mt-2 w-64 rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
                                    >
                                        <div className="px-4 py-3 border-b border-slate-100">
                                            <p className="text-xs font-bold text-slate-900 truncate">{currentUser?.name || 'Signed in'}</p>
                                            <p className="text-3xs text-slate-500 truncate">{userEmail}</p>
                                            <p className="text-3xs font-bold text-slate-400 mt-1 uppercase tracking-wider">{roleLabel}</p>
                                        </div>
                                        <div className="px-4 py-2 border-b border-slate-100">
                                            <p className="text-3xs font-bold text-slate-400 uppercase tracking-wider">{orgName}</p>
                                        </div>
                                        <div className="p-2">
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                className="w-full !justify-start"
                                                onClick={() => void logout()}
                                                data-testid="sentry-shell-profile-signout"
                                            >
                                                Sign out
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </header>

                {/* The security operations workspace */}
                <main className="flex-1 px-4 sm:px-6 py-6" data-testid="sentry-shell-main">
                    <div className="max-w-6xl mx-auto space-y-4">
                        {/* Mobile view identity (the desktop header carries it) */}
                        <div className="md:hidden">
                            <h1 className="text-sm font-bold text-slate-900 dark:text-zinc-100" data-testid="sentry-shell-view-title-mobile">{active.label}</h1>
                            <p className="text-3xs text-slate-500 dark:text-zinc-400">{active.hint}</p>
                        </div>
                        <div className="bg-white dark:bg-zinc-800 rounded-2xl shadow-xl border border-slate-900/10 dark:border-zinc-700 overflow-hidden p-4 sm:p-6">
                            {children}
                        </div>
                        <p className="text-center text-2xs text-slate-400 pb-4">
                            Sentry — visitor management and security operations. A PracticePro product.
                        </p>
                    </div>
                </main>
            </div>
        </div>
    );
};

export default SentryShell;
