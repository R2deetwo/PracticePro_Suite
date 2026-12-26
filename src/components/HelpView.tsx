
import React, { useState, useRef, useMemo, useEffect } from 'react';
import { SearchIcon, HelpCircleIcon, ZapIcon, UserCircleIcon, OfficeBuildingIcon, SparklesIcon, ShieldCheckIcon } from '../constants';
import Accordion, { AccordionItem } from './Accordion';
import { Button } from './ui';
import { VoiceTipsPanel } from './quickcapture/VoiceTipsPanel';
import { useAloa } from '../contexts/AloaProvider';
import { useUI } from '../contexts/UIContext';
import { useProduct } from '../contexts/ProductContext';
import { getAssistantName, getAssistantFullName } from '../utils/assistantIdentity';
// D15 minimal usage telemetry (Help section opens — the section id only).
import { trackModuleOpen } from '../utils/usageTelemetry';
// HELP CENTER SCROLL STABILITY (2026-12-23): the one sticky-aware scroll
// coordinator shared by every navigation action (accordion headers, quick
// cards, category nav, search results, deep links).
import { scrollToHelpSection, applyStickyAnchorVar } from '../utils/helpScroll';

interface HelpViewProps {
    /** Section ID deep-linked from the URL path (/help/<sectionId>). Set by
     *  App.tsx from the router's selectedId — used by emailed Help Center
     *  links (welcome email "Get Started" buttons) and any external link
     *  that targets a specific Help Center section. */
    initialSection?: string | null;
                        }

// ─── Help section catalogue (module level) ──────────────────────────────────
// S2 confirmed-defect round (doc 04 §6 / §7-Help.2): the catalogue is built
// OUTSIDE the component so `helpArticleCount` below can hand Settings a live,
// product-scoped article count. Before this, Settings rendered a hardcoded
// "16 guides" that had already drifted to 27. Content and order are unchanged;
// titles that name the assistant are resolved per product at call time.
type HelpSectionMeta = {
    id: string; category: string; title: string; subtitle: string; keywords: string[];
    /** Article only for firms with the legal product surface (never Atrium). */
    legalOnly?: boolean;
    /** Article only for firms with the property product surface (never Vega-only). */
    propertyOnly?: boolean;
};

export const buildHelpSections = (assistantName: string): HelpSectionMeta[] => [
    { id: 'getting-started', category: 'Getting Started', title: 'Getting Started: The Basics', subtitle: 'Dashboard, modules, and navigation', keywords: ['welcome', 'practicepro', 'modules', 'dashboard', 'overview', 'basics', 'navigation', 'sidebar', 'atrium', 'vega', 'estate', 'firm setup', 'portfolio'] },
    // PRODUCT BOUNDARY (Atrium isolation): legalOnly articles (litigation,
    // trust accounting, jurisdiction intake, ALOA Vox voice capture,
    // DraftPro, Research Studio, ALDIA, Research Mode) never surface for
    // pure Atrium — in search results OR the article index. propertyOnly
    // mirrors the render gates for Vega-only firms.
    { id: 'litigation-tracking', legalOnly: true, category: 'Core Workflows', title: 'Litigation Tracking', subtitle: 'Court process pipeline: Preparation → Filing → Service → Proof', keywords: ['litigation', 'court', 'filing', 'deadline', 'process', 'pipeline', 'service', 'proof', 'court process', 'division', 'magisterial', 'capacity', 'charge sheet', 'criminal', 'stage', 'endorsement'] },
    { id: 'notes-backlinks', category: 'Core Workflows', title: 'Notes & [[ ]] Mentions', subtitle: 'Link notes to matters, contacts, properties, and documents', keywords: ['notes', 'backlinks', 'bidirectional', 'link', 'endorsements', 'mention', 'notebook', '[['] },
    // 2026-12-15 (owner brief, Research audit chunk): the Practice Notes
    // + AI Notes (NotebookLM-style) guide. Practice Notes is universal;
    // the AI Notes tab inside it is legal-tier (marked in the article).
    { id: 'notes-research', category: 'Core Workflows', title: 'Practice Notes & AI Notes', subtitle: 'Notebooks, pages, saving to your firm library, sources and synthesis', keywords: ['practice notes', 'ai notes', 'notebooklm', 'save to note', 'save note', 'notebook', 'pages', 'firm library', 'sources', 'synthesis', 'research notebook', 'collapse', 'single page', 'direct open'] },
    { id: 'messaging', category: 'Core Workflows', title: 'Messaging & Compose', subtitle: 'Conversations, notices, scheduled messages, bulk compose', keywords: ['messaging', 'messages', 'compose', 'whatsapp', 'email', 'notice', 'scheduled', 'ticket', 'conversation', 'inbox', 'resident', 'client', 'team'] },
    { id: 'property-management', propertyOnly: true, category: 'Core Workflows', title: 'Property Management', subtitle: 'Properties, rent, maintenance, leases, service charges', keywords: ['property', 'rent', 'resident', 'lease', 'maintenance', 'service charge', 'unit', 'tenant', 'landlord'] },
    { id: 'revenue-engine', propertyOnly: true, category: 'Core Workflows', title: 'Revenue Monitor (Atrium)', subtitle: 'Defaulter dashboard, ledger, automations, rent collection', keywords: ['revenue', 'monitor', 'defaulter', 'ledger', 'rent', 'collection', 'atrium', 'service charge', 'sce', 'automations'] },
    // 2026-12-15 (owner brief, cadence + units chunks): the unified
    // PM/FM/CSO cadence workspace guide, and the Units tab workflows.
    { id: 'operations-cadence', propertyOnly: true, category: 'Core Workflows', title: 'Estate Operations (PM · FM · CSO)', subtitle: 'The unified cadence workspace: role lenses, operating model, checklists, tasks', keywords: ['operations', 'cadence', 'pm', 'fm', 'cso', 'property manager', 'facilities', 'chief security', 'role', 'lens', 'shared', 'merged', 'operating model', 'checklist', 'weekly', 'monthly', 'quarterly', 'annual', 'handoff', 'notification routing', 'duties'] },
    { id: 'units-workflows', propertyOnly: true, category: 'Core Workflows', title: 'Units Tab Workflows', subtitle: 'The units console, search (/), filters, expired leases, add unit', keywords: ['units', 'unit', 'console', 'cards', 'search', 'slash', '/', 'filter', 'expired', 'expiring', 'add unit', 'group', 'attention', 'no units match'] },
    { id: 'portals', category: 'Core Workflows', title: 'Client & Resident Portals', subtitle: 'Self-service portal for clients and residents', keywords: ['portal', 'client', 'resident', 'tenant', 'self-service', 'intake', 'access', 'invite', 'password'] },
    { id: 'trust-accounting', legalOnly: true, category: 'Core Workflows', title: 'Trust Accounting', subtitle: 'Trust ledger, deposits, withdrawals, transfers', keywords: ['trust', 'accounting', 'ledger', 'deposit', 'withdrawal', 'transfer', 'escrow', 'client funds'] },
    { id: 'enterprise-jurisdiction', legalOnly: true, category: 'Core Workflows', title: 'Enterprise Jurisdiction & Intake', subtitle: 'Procedural intelligence, party representation, intake wizard', keywords: ['enterprise', 'jurisdiction', 'intake', 'court rules', 'procedural', 'wizard', 'party', 'claimant', 'defendant'] },
    { id: 'aloa-tips', category: 'AI & Voice', title: `${assistantName} — Your AI Assistant`, subtitle: 'Commands, dictation, briefings and everyday use', keywords: ['ai', 'assistant', 'voice', 'dictation', 'briefing', 'rag', 'brain', 'chat', 'notetaker', 'recorder', assistantName.toLowerCase(), 'aromitse', 'aria', 'tips', 'mastering'] },
    { id: 'quick-capture-voice', legalOnly: true, category: 'AI & Voice', title: 'ALOA Vox & Voice Guide', subtitle: 'Voice notes, read-only questions, new matters, endorsements, snippets, dictionary, quiet mode, edit by voice', keywords: ['vox', 'aloa vox', 'quick capture', 'voice note', 'voice', 'dictation', 'microphone', 'mic', 'recording', 'quiet mode', 'quiet', 'snippet', 'dictionary', 'backtracking', 'scratch that', 'edit selection', 'endorsement', 'reminder', 'diary', 'standalone task', 'expense', 'property note', 'draft kickoff', 'sino truck', 'matter creation', 'personal dictionary', 'voice dictionary', 'question', 'questions', 'read only', 'read-only', 'quick ask', 'ask', 'lookup', 'schedule today', 'whats my schedule', 'hearings this week', 'long press', 'long-press', 'hold', 'press and hold', 'aloa button', 'fab', 'shortcut', 'auto record', 'auto-record', 'start recording'] },
    { id: 'draftpro-editor', legalOnly: true, category: 'AI & Voice', title: 'DraftPro Document Editor', subtitle: 'AI drafting, watermarks, focus mode, zoom, line spacing', keywords: ['draftpro', 'editor', 'drafting', 'document', 'page', 'font', 'watermark', 'focus', 'zoom', 'spacing', 'ribbon', 'toolbar', 'placeholder', 'template', 'redraft', 'auto-format'] },
    { id: 'research-guide', legalOnly: true, category: 'AI & Voice', title: 'Research Studio', subtitle: 'Chronology, legal matrix, gap analysis, audio briefings', keywords: ['research', 'chronology', 'case law', 'notebook', 'discovery', 'matrix', 'gap', 'audio', 'briefing'] },
    { id: 'aldia-analysis', legalOnly: true, category: 'AI & Voice', title: 'ALDIA Document Analysis', subtitle: 'Risk scoring, metadata extraction, PII detection', keywords: ['aldia', 'document', 'analysis', 'risk', 'metadata', 'pii', 'ndpa', 'rpc', 'compliance', 'opposing counsel'] },
    { id: 'ai-research-mode', legalOnly: true, category: 'AI & Voice', title: `${assistantName} — Research Mode & AI Engine`, subtitle: 'Auto/Flash/Pro/Research modes, web querying, citations, jurisdiction guardrails', keywords: ['research', 'mode', 'auto', 'flash', 'pro', 'engine', 'citation', 'jurisdiction', 'web', 'url', 'fetch', 'bluebook', 'oscola', 'nigerian', 'reasoning', 'thinking'] },
    { id: 'notifications-reminders', category: 'Notifications & Reminders', title: 'Notifications & Reminders', subtitle: 'Notification Center, event reminders, snooze, device alerts, preferences', keywords: ['notification', 'notifications', 'reminder', 'reminders', 'bell', 'snooze', 'device', 'push', 'alert', 'deadline', 'hearing', 'court date', 'inspection', 'preferences', 'quiet', 'email', 'delivery', 'fallback', '24 hour window', 'whatsapp'] },
    { id: 'admin-guide', category: 'Account, Settings & Troubleshooting', title: 'Admin Guide & Settings', subtitle: 'Users, branding, letterhead, templates, portal access', keywords: ['admin', 'settings', 'users', 'branding', 'firm', 'logo', 'letterhead', 'workflow', 'template', 'portal', 'invite', 'permissions'] },
    { id: 'security-2fa', category: 'Account, Settings & Troubleshooting', title: 'Security & 2FA', subtitle: 'Two-factor authentication, biometrics, lockout recovery, admin reset', keywords: ['security', '2fa', 'two-factor', 'biometric', 'fingerprint', 'face id', 'lockout', 'recovery', 'disable', 'admin', 'account'] },
    { id: 'apk-updates', category: 'Account, Settings & Troubleshooting', title: 'App Updates & APK Installs (Android)', subtitle: 'Update banner, "failed to extract" install fix, safe downloads, storage', keywords: ['apk', 'update', 'updates', 'install', 'download', 'failed to extract', 'extract', 'cant open file', 'package', 'parsing', 'version', 'build', 'android', 'browser', 'chrome', 'opera mini', 'data saver', 'storage', 'reinstall', 'troubleshoot', 'unknown apps'] },
    // 2026-12-15 (owner brief, updates + boundaries chunks): the PWA /
    // What's New / push-verification companion to the APK guide.
    { id: 'pwa-updates-push', category: 'Account, Settings & Troubleshooting', title: 'PWA Installs, What\'s New & Push Notifications', subtitle: 'Install to home screen, update notices, test pushes, web vs APK', keywords: ['pwa', 'install', 'home screen', 'add to home screen', 'web app', 'whats new', 'what\'s new', 'release notes', 'changelog', 'push', 'notification', 'test push', 'web push', 'version check', 'update available', 'refresh', 'resident portal', 'client portal'] },
    // SECURITY & ACCESS — the LAST topic (owner brief 2026-12-15): the
    // customer-facing "how visitor access works" reference lives HERE (Help),
    // while the actionable controls stay in Settings → Security & Access.
    // Property-only, like the feature itself. It deliberately describes the
    // user-visible workflow only — never the private backend architecture.
    // 2026-12-15 (owner brief, retention chunk): the 90-day gate-log
    // retention policy vs residents' personal history clearing.
    { id: 'gate-log-retention', propertyOnly: true, category: 'Account, Settings & Troubleshooting', title: 'Gate Log Retention & Resident History', subtitle: '90-day security log window, the daily purge, and what residents can clear', keywords: ['retention', 'gate log', 'gatehouse', 'cso', '90 days', 'purge', 'delete', 'data retention', 'ndpa', 'storage limitation', 'resident history', 'clear history', 'visitor pass history', 'privacy'] },
    { id: 'security-architecture', propertyOnly: true, category: 'Account, Settings & Troubleshooting', title: 'Visitor Access & Security', subtitle: 'How visitor passes work at the gate, and how to configure them', keywords: ['security', 'access', 'visitor', 'codes', 'gatehouse', 'sentrypass', 'sentry', 'cso', 'staff pass', 'audit', 'privacy', 'visitor pass', 'gate', 'expiry', 'revoke'] },
];

/** Product-boundary filter — the one rule the index and search both apply. */
export function filterHelpSections(
    sections: HelpSectionMeta[],
    scope: { hasLegalFeatures: boolean; hasPropertyFeatures: boolean },
): HelpSectionMeta[] {
    const { hasLegalFeatures, hasPropertyFeatures } = scope;
    return sections.filter(s =>
        !(s.legalOnly && !hasLegalFeatures) &&
        !(s.propertyOnly && !hasPropertyFeatures)
    );
}

/** Derived article count for a firm's product scope (the Settings Help card). */
export function helpArticleCount(scope: { hasLegalFeatures: boolean; hasPropertyFeatures: boolean }): number {
    return filterHelpSections(buildHelpSections('ALOA'), scope).length;
}

/**
 * Quick-access card grid — balanced columns for the ACTUAL number of cards.
 * The old fixed `md:grid-cols-3` left an empty third column on pure Atrium
 * (two cards). Columns follow the visible card count so no column is ever
 * unused; the mobile/tablet fallbacks stay natural.
 */
export function quickAccessGridColumns(count: number): string {
    if (count >= 4) return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4';
    if (count === 3) return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3';
    return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-2';
}

/**
 * Category navigation derived from the VISIBLE catalogue. A category with no
 * product-appropriate articles never appears, and every entry carries the
 * first article in that category so a click can scroll straight to it.
 */
export function helpCategoryNav(sections: HelpSectionMeta[]): { category: string; count: number; firstId: string }[] {
    const order: string[] = [];
    const counts = new Map<string, number>();
    const first = new Map<string, string>();
    for (const s of sections) {
        if (!counts.has(s.category)) { counts.set(s.category, 0); order.push(s.category); first.set(s.category, s.id); }
        counts.set(s.category, (counts.get(s.category) || 0) + 1);
    }
    return order.map((category) => ({ category, count: counts.get(category) || 0, firstId: first.get(category) || '' }));
}


const HelpView: React.FC<HelpViewProps> = ({ initialSection }) => {
    const { currentHistoryEntry, navigateTo } = useUI();
    const [searchQuery, setSearchQuery] = useState('');
    const [isAskingAloa, setIsAskingAloa] = useState(false);
    const [activeSection, setActiveSection] = useState<string | null>(initialSection || currentHistoryEntry.context?.activeSection || 'getting-started');
    const { togglePanel } = useAloa();
    const { isProperty, isVega, hasPropertyFeatures, hasLegalFeatures, isUnified } = useProduct();
    const assistantName = getAssistantName(isProperty);
    const assistantFullName = getAssistantFullName(isProperty);
    // Which Getting Started variant applies: pure Atrium, pure Vega, or the
    // task-based workspace intro (unified and standalone Sentry workspaces —
    // never Vega legal copy for a non-legal product).
    const gettingStartedVariant = isProperty ? 'atrium' as const : isVega ? 'vega' as const : 'workspace' as const;
    // PRODUCT IDENTITY: Atrium amber/gold, Vega blue. The parent company's
    // green is never used as a stand-in for either product's accent here.
    const cardAccent = isProperty
        ? {
            bg: 'bg-amber-50 dark:bg-amber-900/20',
            border: 'border-amber-100 dark:border-amber-800/50',
            icon: 'bg-amber-100 dark:bg-amber-800 text-amber-700 dark:text-amber-200',
            hover: 'group-hover:text-amber-700 dark:group-hover:text-amber-300',
        }
        : {
            bg: 'bg-blue-50 dark:bg-blue-900/20',
            border: 'border-blue-100 dark:border-blue-800/50',
            icon: 'bg-blue-100 dark:bg-blue-800 text-blue-700 dark:text-blue-200',
            hover: 'group-hover:text-blue-700 dark:group-hover:text-blue-300',
        };
    const accordionRef = useRef<HTMLDivElement>(null);
    // The actual Help Center scroll container and the sticky header — measured
    // live (ResizeObserver) so anchor offsets follow responsive header changes.
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const stickyHeaderRef = useRef<HTMLElement>(null);
    const cancelScrollRef = useRef<(() => void) | null>(null);

    // Section metadata: id + title + subtitle + category + keywords for search matching.
    // HELP CENTER REORG (owner direction 2026-11-22): sections are grouped into
    // five logical categories — Getting Started first, then Core Workflows,
    // AI & Voice (all AI things in one space), Notifications & Reminders, and
    // Account/Settings/Troubleshooting last. The order here MUST match the
    // accordion render order below.
    const SECTIONS = useMemo(() => buildHelpSections(assistantName), [assistantName]);

    // PRODUCT BOUNDARY: legalOnly/propertyOnly sections are filtered FIRST so
    // an Atrium search/deep link can never surface a legal article (and vice
    // versa). This is the one rule the index, search and deep links share.
    const productFiltered = filterHelpSections(SECTIONS, { hasLegalFeatures, hasPropertyFeatures });
    // Deep links and category jumps may only target a section this product can
    // actually see — a cross-product URL must never open hidden content.
    const isSectionVisible = (sectionId: string) => productFiltered.some(s => s.id === sectionId);

    // D15 usage telemetry: Help section opens (the approved minimal event
    // set) — the section id only, never the search query or article content.
    useEffect(() => {
        if (activeSection) trackModuleOpen(`help.${String(activeSection).slice(0, 48)}`);
    }, [activeSection]);

    // HELP CENTER SCROLL STABILITY (owner report 2026-12-23, replaces the
    // 2026-11-22 two-stage fix): opening a section while the one above it
    // collapses made the old immediate-pass + fixed-380ms-retry scroll measure
    // mid-animation and issue two competing smooth scrolls. The coordinator
    // (src/utils/helpScroll.ts) waits for the accordion height transitions to
    // settle (debounced transitionend + fallback timer + hard cap), measures
    // ONCE on the settled layout with the LIVE sticky-header height, and
    // issues at most ONE scroll — only when the heading is not already
    // properly visible below the sticky band. It always scrolls the actual
    // Help scroll container (never the window) and honours
    // prefers-reduced-motion.
    const scrollToSection = (sectionId: string) => {
        const container = scrollContainerRef.current;
        if (!container) return;
        cancelScrollRef.current?.();
        cancelScrollRef.current = scrollToHelpSection({
            container,
            header: stickyHeaderRef.current,
            sectionId,
        });
    };
    useEffect(() => () => { cancelScrollRef.current?.(); }, []);

    // STICKY-AWARE ANCHOR OFFSET: measure the sticky Help header (it changes
    // with the responsive text/padding scales) and publish the offset — header
    // height + breathing room — as the --help-sticky-top custom property on
    // the scroll container. The accordion anchors consume it as their
    // scroll-margin-top, so native anchor positioning can never tuck a
    // heading beneath the sticky banner on any viewport. A window-resize
    // listener covers environments without ResizeObserver.
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container) return;
        const apply = () => { applyStickyAnchorVar(container, stickyHeaderRef.current); };
        apply();
        let ro: ResizeObserver | undefined;
        if (typeof ResizeObserver === 'function') {
            ro = new ResizeObserver(apply);
            if (stickyHeaderRef.current) ro.observe(stickyHeaderRef.current);
        } else {
            window.addEventListener('resize', apply);
        }
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', apply);
        };
    }, []);

    React.useEffect(() => {
        const requested = currentHistoryEntry.context?.activeSection;
        if (requested && isSectionVisible(requested)) {
            setActiveSection(requested);
            scrollToSection(requested);
        }
    }, [currentHistoryEntry.context?.activeSection, productFiltered]);

    // URL DEEP LINK (/help/<sectionId>): open + scroll to the linked section.
    // Fires on mount (emailed link opened while logged in) and when the path
    // changes while HelpView is already mounted (e.g. switching between two
    // emailed section links). Unknown IDs are ignored — /help/nonsense just
    // shows the default 'getting-started' accordion instead of breaking.
    React.useEffect(() => {
        if (!initialSection || !isSectionVisible(initialSection)) return;
        setActiveSection(initialSection);
        const t = window.setTimeout(() => scrollToSection(initialSection), 150);
        return () => window.clearTimeout(t);
    }, [initialSection, productFiltered]);

    const handleCardClick = (sectionId: string) => {
        setActiveSection(sectionId);
        scrollToSection(sectionId);
    };

    const handleAskAloa = () => {
        setIsAskingAloa(true);
        togglePanel();
        setTimeout(() => {
            const query = searchQuery.trim();
            const message = query
                ? `I searched the Help Center for "${query}" but couldn't find an answer. Can you help me with this?`
                : `I have a question about how to use PracticePro. `;
            const event = new CustomEvent('practicepro:inject-chat-context', {
                detail: { message }
            });
            window.dispatchEvent(event);
            setTimeout(() => setIsAskingAloa(false), 1000);
        }, 300);
    };

    // ─── Search filtering with clickable results ─────────────────────
    const hasSearch = searchQuery.trim().length > 0;
    const normalizedQuery = searchQuery.trim().toLowerCase();

    // Search matches the visible, product-scoped catalogue only (category label
    // included, so "ai" surfaces the whole AI & Voice group).
    const visibleSections = hasSearch
        ? productFiltered.filter(s =>
            s.title.toLowerCase().includes(normalizedQuery) ||
            s.subtitle.toLowerCase().includes(normalizedQuery) ||
            s.category.toLowerCase().includes(normalizedQuery) ||
            s.keywords.some(k => k.includes(normalizedQuery))
        )
        : productFiltered;

    // Category navigation is derived from the VISIBLE catalogue, so a category
    // with no product-appropriate articles never appears (no empty categories).
    const categoryNav = useMemo(() => helpCategoryNav(productFiltered), [productFiltered]);

    const noResults = hasSearch && visibleSections.length === 0;

    // When searching, all visible sections are open
    const isSectionOpen = (sectionId: string) => {
        if (hasSearch) return visibleSections.some(s => s.id === sectionId);
        return activeSection === sectionId;
    };

    const handleSectionToggle = (sectionId: string) => {
        if (hasSearch) return;
        if (activeSection === sectionId) {
            // Collapse: the closing panel's own heading stays put, nothing
            // below is open — no scroll is needed (and none is issued).
            setActiveSection(null);
            return;
        }
        setActiveSection(sectionId);
        // Direct accordion click: the section above collapses while this one
        // expands. The coordinator settles BOTH transitions, then adjusts
        // once — only if the clicked heading ended up beneath the sticky
        // header. Already-visible headings are left untouched.
        scrollToSection(sectionId);
    };

    // Click a search result to jump to that section
    const handleResultClick = (sectionId: string) => {
        setActiveSection(sectionId);
        setSearchQuery(''); // Clear search so the accordion returns to normal mode
        // The search-clear swap (all-visible-open → single-open) animates the
        // panels; the coordinator's settle window rides those transitions —
        // the old fixed 150ms + 380ms double scroll is gone.
        scrollToSection(sectionId);
    };

    return (
        <div ref={scrollContainerRef} className="help-scroll-container h-full overflow-y-auto custom-scrollbar bg-slate-50 dark:bg-zinc-900 pb-32">
            <header ref={stickyHeaderRef} className="sticky top-0 z-30 glass flex-shrink-0 py-4 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 flex justify-between items-center mb-10">
                <div>
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Help Center</h2>
                    <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mt-1">Find answers and master workflows.</p>
                </div>
            </header>

            <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                <header className="mb-10 text-center">
                    {/* Stage 2D: the intro line that repeated the page header's
                        "Find answers and master workflows." subtitle was retired —
                        the header now says it exactly once; this block leads
                        straight into the search field. */}
                    <div className="max-w-lg mx-auto mb-3">
                        <div className="relative">
                            <SearchIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                            <input autoComplete="off" data-lpignore="true"
                                type="text"
                                placeholder="Search for help articles..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full pl-12 pr-12 py-3 rounded-full border border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 shadow-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-all"
                            />
                            {searchQuery && (
                                <button
                                    onClick={() => setSearchQuery('')}
                                    className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300"
                                    title="Clear search"
                                >
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Live search results — clickable list of matching articles.
                        As the user types, matching articles appear as clickable
                        cards. Clicking one clears the search and scrolls to that
                        section. This gives immediate visual feedback that the
                        search is working, and lets users jump directly to the
                        article they need. */}
                    {hasSearch && !noResults && (
                        <div className="max-w-lg mx-auto mt-3 text-left">
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-2 text-center">
                                {visibleSections.length} article{visibleSections.length !== 1 ? 's' : ''} found — click to open:
                            </p>
                            <div className="space-y-1.5 max-h-64 overflow-y-auto custom-scrollbar">
                                {visibleSections.map(s => (
                                    <button
                                        key={s.id}
                                        onClick={() => handleResultClick(s.id)}
                                        className="w-full flex items-start gap-3 p-3 rounded-lg bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 hover:border-primary-300 dark:hover:border-primary-700 hover:shadow-sm transition-all text-left group"
                                    >
                                        <div className="w-8 h-8 rounded-full bg-primary-50 dark:bg-primary-900/20 flex items-center justify-center flex-shrink-0 group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors">
                                            <svg className="w-4 h-4 text-primary-600 dark:text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-4.5a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 9.75v4.5m15 0v3a2.25 2.25 0 01-2.25 2.25H6.75A2.25 2.25 0 014.5 17.25v-3m15 0H4.5" />
                                            </svg>
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                                                {s.title}
                                            </p>
                                            <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                                                {s.subtitle}
                                            </p>
                                            <p className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-widest mt-0.5">
                                                {s.category}
                                            </p>
                                        </div>
                                        <svg className="w-4 h-4 text-slate-300 dark:text-zinc-600 group-hover:text-primary-400 flex-shrink-0 mt-1" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                        </svg>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {noResults && (
                        <p className="text-xs text-slate-400 dark:text-zinc-500 mt-2">
                            No articles match "{searchQuery}"
                        </p>
                    )}
                    {!hasSearch && (
                        <p className="text-xs text-slate-400 dark:text-zinc-500 mt-2">
                            Searches PracticePro documentation only.
                        </p>
                    )}
                </header>

                {/* Quick Access Cards — balanced columns for the actual card count */}
                <div className={`grid gap-6 mb-8 ${quickAccessGridColumns(hasLegalFeatures ? 3 : 2)}`}>
                    <button
                        onClick={() => handleCardClick('getting-started')}
                        className={`${cardAccent.bg} p-6 rounded-lg border ${cardAccent.border} hover:shadow-lg transition-all text-left group hover:-translate-y-1 flex flex-col h-full`}
                    >
                        <div className={`w-12 h-12 ${cardAccent.icon} rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform`}>
                            <HelpCircleIcon className="w-6 h-6" />
                        </div>
                        <h3 className={`font-bold text-lg mb-2 text-slate-900 dark:text-white ${cardAccent.hover}`}>Getting Started</h3>
                        <p className="text-sm text-slate-600 dark:text-zinc-400 flex-1">{isProperty ? 'New to PracticePro Atrium? Learn the basics of setting up your portfolio and managing properties.' : isVega ? 'New to PracticePro Vega? Learn the basics of setting up your firm and managing cases.' : 'New to PracticePro? Learn the basics of setting up your workspace and managing your records.'}</p>
                    </button>

                    <button
                        onClick={() => handleCardClick('aloa-tips')}
                        className={`${cardAccent.bg} p-6 rounded-lg border ${cardAccent.border} hover:shadow-lg transition-all text-left group hover:-translate-y-1 flex flex-col h-full`}
                    >
                        <div className={`w-12 h-12 ${cardAccent.icon} rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform`}>
                            <ZapIcon className="w-6 h-6" />
                        </div>
                        <h3 className={`font-bold text-lg mb-2 text-slate-900 dark:text-white ${cardAccent.hover}`}>AI &amp; Voice</h3>
                        {/* PRODUCT BOUNDARY: legal AI features (ALOA Vox, DraftPro,
                            Research Studio, ALDIA) are only named on legal
                            workspaces — pure Atrium sees its ARIA assistant. */}
                        <p className="text-sm text-slate-600 dark:text-zinc-400 flex-1">{isProperty ? `${assistantName} — your AI assistant, in one place.` : hasLegalFeatures ? `${assistantName}, ALOA Vox, DraftPro, Research Studio and ALDIA — every AI feature in one place.` : `${assistantName} — your AI assistant, in one place.`}</p>
                    </button>

                    {/* PRODUCT BOUNDARY: the DraftPro card is the legal
                        drafting editor's quick link — hidden for pure Atrium. */}
                    {hasLegalFeatures && (
                    <button
                        onClick={() => handleCardClick('draftpro-editor')}
                        className={`${cardAccent.bg} p-6 rounded-lg border ${cardAccent.border} hover:shadow-lg transition-all text-left group hover:-translate-y-1 flex flex-col h-full`}
                    >
                        <div className={`w-12 h-12 ${cardAccent.icon} rounded-full flex items-center justify-center mb-4 group-hover:scale-110 transition-transform`}>
                            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125" /></svg>
                        </div>
                        <h3 className={`font-bold text-lg mb-2 text-slate-900 dark:text-white ${cardAccent.hover}`}>DraftPro</h3>
                        <p className="text-sm text-slate-600 dark:text-zinc-400 flex-1">AI-powered document editor with watermarks, focus mode, and legal formatting.</p>
                    </button>
                    )}
                </div>

                {/* Category navigation — derived from the VISIBLE catalogue, so it
                    only ever lists categories this product can actually read. */}
                {!hasSearch && categoryNav.length > 0 && (
                    <nav aria-label="Help categories" className="max-w-[860px] mx-auto mb-4">
                        <div className="hidden md:flex flex-wrap gap-2">
                            {categoryNav.map((c) => (
                                <Button
                                    key={c.category}
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleCardClick(c.firstId)}
                                    className="bg-surface dark:bg-zinc-800"
                                >
                                    {c.category}
                                    <span className="text-slate-400 dark:text-zinc-500">({c.count})</span>
                                </Button>
                            ))}
                        </div>
                        <details className="md:hidden rounded-lg border border-slate-200 dark:border-zinc-700 bg-surface dark:bg-zinc-800 px-4 py-3">
                            <summary className="text-sm font-semibold text-slate-800 dark:text-zinc-100 cursor-pointer">Browse categories</summary>
                            <div className="mt-3 flex flex-col gap-1">
                                {categoryNav.map((c) => (
                                    <div key={c.category} className="flex items-center justify-between rounded-md">
                                        <Button variant="ghost" size="sm" onClick={() => handleCardClick(c.firstId)}>{c.category}</Button>
                                        <span className="text-slate-400 dark:text-zinc-500">{c.count}</span>
                                    </div>
                                ))}
                            </div>
                        </details>
                    </nav>
                )}

                {/* Security & Access Architecture — quick link card moved to
                    the BOTTOM of the page (owner brief 2026-12-15): the topic
                    is the LAST Help Center item, styled consistently with the
                    topic cards above (see the card after the article list). */}

                <div ref={accordionRef} className="bg-white dark:bg-zinc-900 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-800 p-6 sm:p-8 max-w-[860px] mx-auto help-article">
                    <Accordion>

                        {/* ── Category: Getting Started ── */}
                        {!hasSearch && (
                            <div className="pt-0 pb-1 flex items-center gap-2">
                                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Getting Started</p>
                                <div className="flex-1 h-px bg-slate-100 dark:bg-zinc-800" />
                            </div>
                        )}

                        <AccordionItem
                            id="getting-started"
                            title={isProperty ? 'Getting Started with PracticePro Atrium' : isVega ? 'Getting Started with PracticePro Vega' : 'Getting Started with Your Workspace'}
                            isOpen={isSectionOpen('getting-started')}
                            onToggle={() => handleSectionToggle('getting-started')}
                        >
                            <div className="space-y-6">
                                {gettingStartedVariant === 'atrium' ? (
                                    <>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What is PracticePro Atrium?</h4>
                                            <p>PracticePro Atrium is a property management system designed to help property owners, property managers and real estate professionals manage estates, properties, units, residents, leases, rent, service charges, maintenance, communications and estate operations.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Initial estate/property setup</h4>
                                            <p>Begin in <strong>Properties</strong>: add the estate or property, then add its units and the residents named on each lease. Set rent and service-charge details in <strong>Accounts</strong>, and the estate's operating details in <strong>Operations</strong>.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Understanding the dashboard</h4>
                                            <p><strong>Home</strong> brings together your portfolio snapshot, outstanding tasks, rent and service-charge position, upcoming lease dates and recent maintenance activity, so you can see what needs attention before opening a property.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Managing properties and units</h4>
                                            <p>Open <strong>Properties</strong> to manage estates, properties and units. Each unit carries its own lease, resident and billing history. The Units tab supports search, filters and an expired-lease view.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Managing residents and leases</h4>
                                            <p><strong>Residents</strong> holds the people living in or occupying a unit. Record lease start and end dates, keep contact details current, and invite residents to the <strong>Residents' Portal</strong> so they can see invoices, request maintenance and manage visitor access themselves.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Understanding billing and service charges</h4>
                                            <p><strong>Accounts</strong> records rent, service charges and receipts. The Revenue Monitor shows arrears and the ledger, and automatic reminders help keep collection on schedule. Service charges cover shared estate costs such as security, waste and utilities.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Managing estate operations</h4>
                                            <p><strong>Operations</strong> is the estate's working cadence: maintenance, vendor and contractor supervision, gatehouse and visitor access, staff passes and the security log. Property managers, facilities managers and chief security officers share one workspace with role-aware checklists.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Getting assistance</h4>
                                            <p>Search this Help Center or ask <strong>{assistantName}</strong> from the in-app assistant. For account or billing help, use the in-app Support option or contact your account manager.</p>
                                        </div>
                                    </>
                                ) : gettingStartedVariant === 'workspace' ? (
                                    <>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Getting started with your workspace</h4>
                                            <p>Your workspace combines the task areas you are entitled to. Use the navigation to move between them; the Help Center explains each task in practical terms.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Understanding the dashboard</h4>
                                            <p><strong>Home</strong> brings together outstanding tasks, upcoming dates, recent activity and the records you work with most, so you can see what needs attention before opening a record.</p>
                                        </div>
                                        {hasPropertyFeatures && (
                                            <div>
                                                <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Properties and residents</h4>
                                                <p>Use <strong>Properties</strong> for estates, properties, units and leases, <strong>Residents</strong> for the people occupying them, and <strong>Accounts</strong> for rent, service charges and receipts.</p>
                                            </div>
                                        )}
                                        {hasLegalFeatures && (
                                            <div>
                                                <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Clients and matters</h4>
                                                <p>Use <strong>Clients</strong> for the people and organisations you work with, <strong>Matters</strong> for the work itself, and <strong>Documents</strong> / <strong>DraftPro</strong> for drafting and file management.</p>
                                            </div>
                                        )}
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Tasks, calendar and operations</h4>
                                            <p><strong>Tasks</strong> and <strong>Calendar</strong> keep deadlines and hearings visible. <strong>Operations</strong> holds the estate working cadence — maintenance, vendors, gatehouse and visitor access — where your workspace includes it.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Documents, billing and AI</h4>
                                            <p><strong>Documents</strong> stores and links files, <strong>Accounts</strong> records invoices and payments, and <strong>{assistantName}</strong> helps with drafting, analysis and everyday questions.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Getting assistance</h4>
                                            <p>Search this Help Center or ask <strong>{assistantName}</strong>. For account or billing help, use the in-app Support option or contact your account manager.</p>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What is PracticePro Vega?</h4>
                                            <p>PracticePro Vega is a legal practice management system designed to help law firms manage clients, legal matters, documents, drafting, tasks, court processes, billing, research and legal-office workflows.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Initial firm setup</h4>
                                            <p>Complete your firm details in <strong>Settings</strong>, add team members, and set your letterhead or branding. Create your first clients, then open matters for the work you handle.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Understanding the dashboard</h4>
                                            <p><strong>Home</strong> brings together active matters, your tasks, upcoming deadlines and recent activity, so you can see what needs attention before opening a matter.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Managing clients and matters</h4>
                                            <p><strong>Clients</strong> holds the people and organisations you act for. <strong>Matters</strong> is the central record for each piece of work: parties, documents, tasks, notes and court information.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Documents and DraftPro</h4>
                                            <p><strong>Documents</strong> stores and links files to matters. <strong>DraftPro</strong> is the built-in drafting editor with formatting, watermarks and AI drafting assistance.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Tasks and court workflows</h4>
                                            <p><strong>Tasks</strong> and <strong>Calendar</strong> keep filings, hearings and deadlines visible. Litigation tracking follows a court process from preparation through filing, service and proof.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Billing and trust workflows</h4>
                                            <p><strong>Accounts</strong> records billable time, invoices and payments. Trust accounting is available for client funds: deposits, withdrawals and transfers stay in an auditable ledger.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Research and AI assistance</h4>
                                            <p><strong>Research</strong> supports chronologies, legal matrices and grounded case work. <strong>{assistantName}</strong>, DraftPro and ALDIA help with drafting, analysis and everyday questions.</p>
                                        </div>
                                        <div>
                                            <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Getting assistance</h4>
                                            <p>Search this Help Center or ask <strong>{assistantName}</strong>. For account or billing help, use the in-app Support option or contact your account manager.</p>
                                        </div>
                                    </>
                                )}
                            </div>
                        </AccordionItem>
                        {/* ── Category: Core Workflows · Matters, Records & Operations ── */}
                        {!hasSearch && (
                            <div className="pt-6 pb-1 flex items-center gap-2">
                                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Core Workflows · Matters, Records & Operations</p>
                                <div className="flex-1 h-px bg-slate-100 dark:bg-zinc-800" />
                            </div>
                        )}

                        {hasLegalFeatures && <AccordionItem
                            id="litigation-tracking"
                            title="Litigation Tracking"
                            isOpen={isSectionOpen('litigation-tracking')}
                            onToggle={() => handleSectionToggle('litigation-tracking')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Overview</h4>
                                    <p>Track the status of court processes throughout their lifecycle from preparation to proof of service.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Document Status Pipeline</h4>
                                    <ul className="space-y-2">
                                        <li className="p-3 border-l-4 border-slate-400 bg-slate-50 dark:bg-slate-800 rounded-r">
                                            <strong>1. Preparation:</strong> Document is being drafted and prepared
                                        </li>
                                        <li className="p-3 border-l-4 border-blue-500 bg-blue-50 dark:bg-blue-900/20 rounded-r">
                                            <strong>2. Filing:</strong> Document has been filed at court
                                        </li>
                                        <li className="p-3 border-l-4 border-orange-500 bg-orange-50 dark:bg-orange-900/20 rounded-r">
                                            <strong>3. Service:</strong> Document has been served on the opposing party
                                        </li>
                                        <li className="p-3 border-l-4 border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20 rounded-r">
                                            <strong>4. Proof of Service:</strong> Proof of service has been filed
                                        </li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">How to Track</h4>
                                    <ol className="list-decimal pl-5 space-y-2 marker:text-slate-500">
                                        <li>Mark a document as a <strong>Court Process</strong> when creating/editing it (toggle in the document form).</li>
                                        <li>Navigate to the document detail view and select the <strong>Litigation Pipeline</strong> tab.</li>
                                        <li>Click the status buttons to update the document's progress through the pipeline.</li>
                                        <li>The visual timeline will update automatically.</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Filing Deadlines</h4>
                                    <p className="text-sm">When you mark a document as a court process, the app automatically calculates filing deadlines based on the court's procedural rules. These appear in your Calendar and on the Dashboard.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What Starts a Clock — and What Doesn't</h4>
                                    <p className="text-sm">Deadlines are process-aware, not one-size-fits-all:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Civil processes</strong> (Writ of Summons, Motions, Originating Summonses) start the civil response clocks — e.g. the Statement of Defence window after a Writ is served.</li>
                                        <li><strong>Criminal instruments</strong> (Charge Sheet, First Information Report) start NO civil response clock — the process moves arraignment → plea → bail → trial instead, and the matter view shows the criminal posture rather than a reply deadline.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Court, State &amp; Division at Intake</h4>
                                    <p className="text-sm">When opening a litigation matter you pick the <strong>Court</strong>, then the <strong>State</strong>, then the exact <strong>Judicial Division</strong> (or <strong>Magisterial District</strong> for magistrate courts) that appears in the formal heading — Lagos is never assumed to be Ikeja. Choosing <strong>Other Court / State</strong> reveals clean custom inputs for the court name, state/division and suit/appeal number. You also record the firm's <strong>capacity</strong> (Claimant / Applicant, Defendant / Applicant, Appellant / Applicant, Respondent / Applicant — or Other for third-party, interested-party or multi-capacity postures), which drives the party lines in every draft.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Fast Actions from the Matters List</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Stage pill (INTAKE, REVIEW, …)</strong> — click it on any matter card to move the matter to the next workflow stage without opening the full view.</li>
                                        <li><strong>Endorsements are court records</strong> — deleting one always asks for confirmation (the endorsement's date, appearances and summary, with a permanent-record warning) — never a one-click delete.</li>
                                    </ul>
                                </div>
                            </div>
                        </AccordionItem>}

                        <AccordionItem
                            id="notes-backlinks"
                            title="Notes & [[ ]] Mentions"
                            isOpen={isSectionOpen('notes-backlinks')}
                            onToggle={() => handleSectionToggle('notes-backlinks')}
                        >
                            <div className="space-y-4 text-slate-600 dark:text-zinc-300">
                                <div>
                                    <h4 className="font-bold text-lg mb-2">Notes & Endorsements</h4>
                                    <p className="text-sm mb-2">Notes are free-form text entries you can create from several places:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Practice Notes</strong> — notebooks and pages in your firm library (Research &amp; Knowledge → Practice Notes)</li>
                                        <li><strong>Matter Endorsements tab</strong> — notes attached to a specific matter (team discussion, case strategy, etc.)</li>
                                        <li><strong>Save to Note form</strong> — capture voice-dictated or typed notes from the AI assistant</li>
                                    </ul>
                                </div>

                                <div>
                                    {/* D10 (doc 04 §13, 2026-12-18): this article promised a
                                        "Mentioned In" panel on entity detail pages. No such panel
                                        exists (findBacklinks has zero callers) and the old
                                        standalone Notes view was retired into Practice Notes
                                        (D4). The copy now describes only what runs. */}
                                    <h4 className="font-bold text-lg mb-2">Linking Notes to Entities — [[ ]] Mentions</h4>
                                    <p className="text-sm mb-2">
                                        Mentions let you connect a note to matters, contacts, properties, and documents without leaving the note. When you reference an entity in a note using the <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 font-mono text-xs">[[Entity Name]]</code> syntax, the name becomes a clickable link inside the note.
                                    </p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mb-3">
                                        <li>The entity name becomes a clickable link inside the note</li>
                                        <li>There is no reverse <strong>"Mentioned In"</strong> list on the entity's page yet — the link works from the note to the entity, not the other way round</li>
                                    </ul>
                                    <p className="text-sm mb-2"><strong>How to create a mention:</strong></p>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm mb-3">
                                        <li>Open any note (Practice Notes in Research &amp; Knowledge, a Matter's Endorsements tab, or the Save to Note form)</li>
                                        <li>Type two open brackets: <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 font-mono text-xs">[[</code></li>
                                        <li>Type the name of the matter, contact, property, or document you want to link to</li>
                                        <li>Close with two closing brackets: <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 font-mono text-xs">]]</code></li>
                                    </ol>
                                    <div className="bg-slate-50 dark:bg-zinc-800 rounded-lg p-3 text-sm border border-slate-200 dark:border-zinc-700 mb-3">
                                        <p className="font-mono text-xs text-slate-500 dark:text-zinc-400 mb-1">Example in a note:</p>
                                        <p className="text-sm">Discussed the claim in [[Adegbenro v. State Bank of Nigeria]] with [[John Doe]] today. Need to review the [[Lease Agreement - Lekki Phase 1]] before the hearing.</p>
                                    </div>
                                    <p className="text-sm text-slate-500 dark:text-zinc-400">
                                        To find every note that mentions an entity today, use global search — notes are included in the results.
                                    </p>
                                </div>
                            </div>
                        </AccordionItem>

                        <AccordionItem
                            id="notes-research"
                            title="Practice Notes & AI Notes"
                            isOpen={isSectionOpen('notes-research')}
                            onToggle={() => handleSectionToggle('notes-research')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Practice Notes (everyone)</h4>
                                    <p className="text-sm">Practice Notes is your firm knowledge base: notebooks, pages and sub-pages. Click a notebook that holds a single note and it opens <strong>directly in the editor</strong> — no empty middle column. Multi-page notebooks show a <strong>Pages in …</strong> column you can <strong>collapse</strong> for full-width reading (the edge control between the columns).</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mt-2">
                                        <li><strong>Save to Note</strong> (from the assistant chat) saves into your firm library — the drawer says <strong>SAVE NOTE → Save to your firm library</strong>, and the button reads <strong>Save Note</strong> (a real loading state; a stuck save clears itself within 20 seconds with an honest error).</li>
                                        <li>Deleted a parent page? Its sub-pages are automatically promoted to the top level so nothing goes invisible.</li>
                                        <li>Pages order by their order field; missing values are treated as 0.</li>
                                    </ul>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">AI Notes (legal-tier)</h4>
                                    <p className="text-sm">The <strong>AI Notes</strong> tab (legal-capable firms) is the NotebookLM-style workspace: add sources (files, web pages, pasted text), ask grounded questions with citations, and run synthesis tools (Chronology, Case Brief, Pleading Digest, Legal Matrix, Gap Analysis, Adversarial). Studio results carry an <strong>AI-generated</strong> badge; the Studio's Save targets your documents. The Contract Analyzer stays a separate tab.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        <AccordionItem
                            id="messaging"
                            title="Messaging & Compose"
                            isOpen={isSectionOpen('messaging')}
                            onToggle={() => handleSectionToggle('messaging')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Unified Messaging</h4>
                                    <p className="text-sm mb-2">The Messages page is your unified inbox for all communications:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Conversations:</strong> Two-way chat threads with {hasLegalFeatures ? 'clients' : ''} {hasLegalFeatures && hasPropertyFeatures ? 'and ' : ''}{hasPropertyFeatures ? 'residents' : ''} via the portal</li>
                                        {hasPropertyFeatures && <li><strong>WhatsApp & Email Inbox:</strong> Inbound messages from residents via email appear here for response; WhatsApp-channel sends are composed in-app and shared to WhatsApp with one tap</li>}
                                        <li><strong>Sent:</strong> The record of every message your firm has sent — email, WhatsApp, portal and in-app — with delivery status and the reason for any failure</li>
                                        <li><strong>Notices:</strong> Post announcements visible to {hasPropertyFeatures ? 'residents' : 'clients'} on their portal</li>
                                        <li><strong>Scheduled:</strong> View and manage scheduled/automated messages</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">New Message (Bulk Messaging)</h4>
                                    <p className="text-sm mb-2">The New Message button opens one composer for every message you send:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        {hasLegalFeatures && <li><strong>Clients tab:</strong> Send to legal clients (hidden for pure property firms)</li>}
                                        {hasPropertyFeatures && <li><strong>Residents tab:</strong> Send to residents/tenants (hidden for pure legal firms)</li>}
                                        <li><strong>Team tab:</strong> Send to internal team members</li>
                                        <li><strong>Message Templates:</strong> {hasPropertyFeatures ? 'Rent reminders, late notices, payment receipts, lease renewals, maintenance updates' : 'Custom messages, document requests, appointment reminders'}</li>
                                        <li><strong>Channels:</strong> WhatsApp, Email, or Portal notification</li>
                                        <li><strong>Bulk Send:</strong> Each recipient gets a personalized message — use "Select All" to message everyone at once</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Role Filter</h4>
                                    <p className="text-sm">The conversation list has role filter pills that adapt to your product:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        {hasLegalFeatures && !hasPropertyFeatures && <li><strong>Clients:</strong> All + Clients</li>}
                                        {hasPropertyFeatures && !hasLegalFeatures && <li><strong>Residents:</strong> All + Residents</li>}
                                        {isUnified && <li><strong>Both:</strong> All, Clients, Residents and Team pills</li>}
                                    </ul>
                                </div>
                            </div>
                        </AccordionItem>

                        {hasPropertyFeatures && <AccordionItem
                            id="property-management"
                            title="Property Management"
                            isOpen={isSectionOpen('property-management')}
                            onToggle={() => handleSectionToggle('property-management')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Managing Properties</h4>
                                    <p>Track properties owned by clients or linked to matters including rental properties, disputed land, and properties for sale. Each property has units (individual apartments/office spaces) that can be leased to residents.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Property Tracking Features</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Rent Payment History:</strong> Track rent payments, due dates, and overdue amounts per unit</li>
                                        <li><strong>Maintenance Records:</strong> Log and track property maintenance issues with status tracking</li>
                                        <li><strong>Lease Expiry Alerts:</strong> Get notified before leases expire</li>
                                        <li><strong>Service Charge Tracking:</strong> Track service charge equivalent (SCE) costs for maintenance, security, and utilities</li>
                                        <li><strong>Event Timeline:</strong> Visual timeline of all property-related events</li>
                                        <li><strong>Minimum Vend:</strong> Track minimum electricity purchase requirements per unit</li>
                                    </ul>
                                </div>

                                <div className="space-y-1">
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Property Automations</h4>
                                    <p className="mb-2 text-sm">Set up automatic notifications in <strong>Settings → Automation</strong> or via the Revenue Monitor:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li>Rent due reminders (7 days before)</li>
                                        <li>Lease expiry warnings (60 days before)</li>
                                        <li>Maintenance task auto-creation</li>
                                        <li>Rent overdue follow-ups (after grace period)</li>
                                        <li>Service charge alerts</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Document Linking</h4>
                                    <p className="text-sm">When creating a new document, you can link it to a matter (legal case) and, where your workspace manages properties, to a property as well. Pure Atrium workspaces see only the Property dropdown; pure Vega workspaces see only the Matter dropdown.</p>
                                </div>
                            </div>
                        </AccordionItem>}

                        {hasPropertyFeatures && <AccordionItem
                            id="revenue-engine"
                            title={
                                <div className="flex items-center gap-2">
                                    Revenue Monitor (Atrium)
                                </div>
                            }
                            isOpen={isSectionOpen('revenue-engine')}
                            onToggle={() => handleSectionToggle('revenue-engine')}
                        >
                            <div className="space-y-6">
                                <div className="p-4 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg border border-emerald-100 dark:border-emerald-800/30">
                                    <h4 className="font-bold text-emerald-900 dark:text-emerald-100 mb-2 flex items-center gap-2 text-lg">
                                        <ShieldCheckIcon className="w-5 h-5" />
                                        The Philosophy of Atrium
                                    </h4>
                                    <p className="text-emerald-800 dark:text-emerald-200 text-sm leading-relaxed">
                                        Atrium isn't just property management; it's a <strong>Revenue Monitor</strong>. It is designed to secure landlord cash flow by treating every unit as a critical financial asset. The monitor enforces payment discipline through transparency and automated oversight.
                                    </p>
                                </div>

                                <div className="grid sm:grid-cols-2 gap-4">
                                    <div className="p-4 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                        <h5 className="font-bold text-slate-900 dark:text-white mb-2">Immutable Ledger</h5>
                                        <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                                            Every rent collection and service charge payment is recorded in an immutable ledger with unique transaction hashes. This prevents record tampering and ensures audit-grade financial clarity for property owners.
                                        </p>
                                    </div>
                                    <div className="p-4 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                        <h5 className="font-bold text-slate-900 dark:text-white mb-2">Defaulter Dashboard</h5>
                                        <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                                            Identify revenue at risk instantly. The dashboard highlights residents who have crossed the grace period, allowing managers to trigger recovery processes or restriction notices with one click.
                                        </p>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-3">Core Workflows</h4>
                                    <div className="space-y-3">
                                        <div className="flex items-start gap-3 p-3 bg-slate-50 dark:bg-zinc-800/50 rounded-lg">
                                            <div className="w-6 h-6 bg-blue-100 dark:bg-blue-900/30 rounded flex items-center justify-center text-blue-600 dark:text-blue-400 text-2xs font-bold shrink-0">01</div>
                                            <div>
                                                <strong className="block text-sm text-slate-900 dark:text-zinc-100">Rent Synchronization</strong>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400">Link resident payments to bank statements. The engine automatically reconciles deposits and marks periods as 'Paid' or 'Defaulted'.</p>
                                            </div>
                                        </div>
                                        <div className="flex items-start gap-3 p-3 bg-slate-50 dark:bg-zinc-800/50 rounded-lg">
                                            <div className="w-6 h-6 bg-emerald-100 dark:bg-emerald-900/30 rounded flex items-center justify-center text-emerald-600 dark:text-emerald-400 text-2xs font-bold shrink-0">02</div>
                                            <div>
                                                <strong className="block text-sm text-slate-900 dark:text-zinc-100">SCE Tracking (Service Charge Equivalent)</strong>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400">Break down maintenance and utility costs into the SCE framework. This allows you to justify resident contributions based on real-time operational expenses like security and cleaning.</p>
                                            </div>
                                        </div>
                                        <div className="flex items-start gap-3 p-3 bg-slate-50 dark:bg-zinc-800/50 rounded-lg">
                                            <div className="w-6 h-6 bg-purple-100 dark:bg-purple-900/30 rounded flex items-center justify-center text-purple-600 dark:text-purple-400 text-2xs font-bold shrink-0">03</div>
                                            <div>
                                                <strong className="block text-sm text-slate-900 dark:text-zinc-100">Automated Bridge</strong>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400">Connect the engine to WhatsApp and SMS. The Atrium Bridge sends rent reminders before due dates and escalating late notices if the grace period expires.</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-4 p-4 border-l-4 border-amber-500 bg-amber-50 dark:bg-amber-900/10 rounded-r-xl">
                                    <p className="text-xs text-amber-800 dark:text-amber-200">
                                        <strong>Pro Tip:</strong> Use the 'Revenue Monitor' navigation tab to see a firm-wide view of all properties. If the shield icon turns red, you have critical defaulters requiring immediate attention.
                                    </p>
                                </div>
                            </div>
                        </AccordionItem>}

                        {hasPropertyFeatures && <AccordionItem
                            id="operations-cadence"
                            title="Estate Operations (PM · FM · CSO)"
                            isOpen={isSectionOpen('operations-cadence')}
                            onToggle={() => handleSectionToggle('operations-cadence')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What the page is for</h4>
                                    <p className="text-sm">Operations (in the sidebar) answers one question: <strong>what has to happen at this estate, and when?</strong> The page opens on the work — the recurring duties for this week, this month, this quarter and this year — and keeps the reference material (who does what, how alerts travel) collapsed below it. There are no separate PM and FM pages: it is one workspace, and the filter pills decide what you see.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Tick it off, then it resets itself</h4>
                                    <p className="text-sm">Every checklist item has a tick box. A tick counts for <strong>the current period only</strong> — tick something on Monday and it stays ticked until the week ends, then clears on its own when the next week starts (the same for month, quarter and year). Each cycle shows <em>2 of 4 done</em> and a progress bar, so a walk of the estate tells you what is left.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Turn a duty into a task (with the exact dates)</h4>
                                    <p className="text-sm">Every item has a <strong>Create task</strong> button. The task arrives already filled in — the checklist item as the title with the <strong>exact period window</strong> ("Week of 14–20 Dec", "December 2026", "Q4 2026 (Oct–Dec)"), the window named in full in the description, the <strong>due date set to the period's last day</strong>, and you as the assignee. Assignment is scoped to <strong>internal staff only</strong> — operational tasks never land on clients or residents. Once a task exists for an item's current period, the row reads <strong>Task active</strong> and leaves the due queue; when the task is completed (anywhere in the app), the period is satisfied and the next occurrence appears with fresh dates.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Your own routines (custom templates)</h4>
                                    <p className="text-sm">When the built-in checks don't cover an estate-specific duty, add it: <strong>Custom checklist templates → New template</strong> — a name, a sentence on how it's done, who owns it (PM / FM / CSO / Shared) and how often (weekly to annual). Custom items appear in the cadence exactly like the built-ins: tickable per period, convertible to tasks, counted in the progress bars. Templates belong to one estate; edit or remove them from the same panel.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Who to contact (and the resident directory)</h4>
                                    <p className="text-sm">Tag a contact with an estate role — <strong>Property Manager, Facilities Manager, Chief Security Officer, Gatehouse or Maintenance Lead</strong> — inside Contacts (open the contact → <strong>Estate operations role</strong>): one estate, phone, WhatsApp, duty hours. The people appear on the Estate Operations page under <strong>Your people on this estate</strong> for one-tap call or WhatsApp. Roles you flag <em>show in the Residents' Portal Estate Directory</em> appear to residents with the same one-tap actions — and <strong>only the role block</strong> (name, role, phones, duty hours) is published; contact notes and staff records stay internal.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Filtering by role</h4>
                                    <p className="text-sm">The pills — <strong>Everyone · PM · FM · Shared</strong> — narrow the list to one area. The page opens on your own role if you have set one (choose a pill once and it is remembered on your profile). Shared and security duties appear under both PM and FM, because they are the handoffs between the two; the <strong>Shared</strong> pill shows only those.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Who runs the estate</h4>
                                    <p className="text-sm">Each estate is set to either <strong>Two leads</strong> (the property manager and the facilities manager each own their area, with equal standing) or <strong>One operator</strong> (one person or team covers both roles — common on smaller estates). Changing it is logged with the actor, timestamp and estate scope.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Who does what</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Property manager (PM):</strong> service charge and rent, billing, arrears and owner reports; leasing, vetting, renewals, rent reviews and disputes; Nigerian tenancy compliance (e.g. Lagos State Tenancy Law 2011) and statutory notices; CapEx planning.</li>
                                        <li><strong>Facilities manager (FM):</strong> preventive and emergency maintenance (generators, transformers, lifts, HVAC, plumbing, water treatment); vendor and contractor supervision, including guards; fire and hydrant readiness, drills, electrical and fuel safety, gatehouse, access and CCTV; utilities and common areas.</li>
                                        <li><strong>Security (CSO):</strong> guards report to the CSO — or directly to the facilities manager where there is no CSO. The CSO looks after access, the gatehouse, visitor and staff passes and the incident log, and takes resident, rule or contract issues to the property manager. Both PM and FM receive urgent security and emergency alerts.</li>
                                    </ul>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Notification routing</h4>
                                    <p className="text-sm">Delivery rides each user's own channels (in-app, email, WhatsApp) and event toggles — set yours in Settings → Notifications. Property-manager alerts: leases, billing, arrears, statutory timelines, owner reports. Facilities alerts: maintenance and plant alerts, vendor SLAs, safety reminders, gatehouse escalations. Both: estate-wide emergencies, security incidents, cross-domain escalations, overdue checklist items.</p>
                                </div>
                            </div>
                        </AccordionItem>}

                        {hasPropertyFeatures && <AccordionItem
                            id="units-workflows"
                            title="Units Tab Workflows"
                            isOpen={isSectionOpen('units-workflows')}
                            onToggle={() => handleSectionToggle('units-workflows')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">The work-first console</h4>
                                    <p className="text-sm">Open a property → <strong>Units</strong>. Rows are sorted by what needs you (attention first); the health dot summarizes each unit. <strong>Console</strong> and <strong>Cards</strong> are two views of the same list; your choice is remembered.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Search — press /</h4>
                                    <p className="text-sm">Press <kbd className="px-1 py-0.5 rounded bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 font-mono">/</kbd> anywhere (outside a text field) to jump into search — it covers unit names/numbers, occupant names, status, lease dates and the derived <em>expired</em> state. A zero-result search keeps the console on screen with inline Clear actions — it never swaps the page for an empty state.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Filters live in the ⋮ menu</h4>
                                    <p className="text-sm">Secondary filters (Occupied, Vacant, Maintenance, Listed, <strong>Expired leases</strong>, ● Action, ◐ Watch) live in the three-dots menu next to <strong>+ Add Unit</strong>; the trigger carries a count badge while filters are active.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Expired leases</h4>
                                    <p className="text-sm">Tap the <strong>Expired</strong> chip on a property card to jump straight to that property's Units tab with the expired-lease filter applied, the first expired unit highlighted — and a <strong>“N more expired below”</strong> pointer while more exist further down the list.</p>
                                </div>
                            </div>
                        </AccordionItem>}

                        <AccordionItem
                            id="portals"
                            title="Client & Resident Portals"
                            isOpen={isSectionOpen('portals')}
                            onToggle={() => handleSectionToggle('portals')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Self-Service Portals</h4>
                                    <p className="text-sm">PracticePro includes self-service portals for your {hasLegalFeatures ? 'clients' : ''} {hasLegalFeatures && hasPropertyFeatures ? 'and ' : ''}{hasPropertyFeatures ? 'residents' : ''} to access information and interact with your {isProperty ? 'agency' : 'firm'} without needing to call or email.</p>
                                </div>

                                {hasLegalFeatures && (
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Client Portal</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Case Tracking:</strong> Clients can view the status of their matters</li>
                                        <li><strong>Document Access:</strong> View documents shared with them by the firm</li>
                                        <li><strong>Invoices & Billing:</strong> View and pay invoices online</li>
                                        <li><strong>Messaging:</strong> Send messages to the firm directly from the portal</li>
                                        <li><strong>Intake:</strong> New clients can complete intake forms online</li>
                                    </ul>
                                </div>
                                )}

                                {hasPropertyFeatures && (
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Resident Portal</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Rent Status:</strong> View rent balance, payment history, and due dates</li>
                                        <li><strong>Maintenance Requests:</strong> Submit and track maintenance tickets</li>
                                        <li><strong>Notices:</strong> View notices posted by the property manager</li>
                                        <li><strong>Lease Information:</strong> View lease terms and expiry dates</li>
                                        <li><strong>Messaging:</strong> Send messages to the property manager</li>
                                    </ul>
                                </div>
                                )}

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Inviting Portal Users</h4>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm">
                                        <li>Go to Settings → Portal Access</li>
                                        <li>Choose {hasLegalFeatures && hasPropertyFeatures ? 'Client Portal or Resident Portal' : hasLegalFeatures ? 'Client Portal' : 'Resident Portal'}</li>
                                        <li>Enter the person's email and select their {hasLegalFeatures ? 'matter' : 'unit'}</li>
                                        <li>They'll receive an invitation email with a link to set up their password</li>
                                        <li>Once they log in, they can access the portal at your firm's PracticePro URL</li>
                                    </ol>
                                </div>
                            </div>
                        </AccordionItem>

                        {hasLegalFeatures && <AccordionItem
                            id="trust-accounting"
                            title="Trust Accounting"
                            isOpen={isSectionOpen('trust-accounting')}
                            onToggle={() => handleSectionToggle('trust-accounting')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Trust Ledger</h4>
                                    <p className="text-sm">Track client funds held in trust with a dedicated trust accounting ledger. Available as a tab within the Matter detail view (Accounts section).</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Trust Transactions</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Deposits:</strong> Record client money received into the trust account</li>
                                        <li><strong>Withdrawals:</strong> Record disbursements from trust (e.g., paying counsel fees)</li>
                                        <li><strong>Transfers:</strong> Transfer funds from trust to operating account</li>
                                        <li><strong>Running Balance:</strong> Real-time trust balance per matter</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Enabling Trust Accounting</h4>
                                    <p className="text-sm">Trust accounting can be toggled on/off in Settings → Firm Details. When enabled, a Trust tab appears in each matter's Accounts section.</p>
                                </div>
                            </div>
                        </AccordionItem>}

                        {hasLegalFeatures && <AccordionItem
                            id="enterprise-jurisdiction"
                            title={
                                <div className="flex items-center gap-2">
                                    Enterprise Jurisdiction & Intake
                                </div>
                            }
                            isOpen={isSectionOpen('enterprise-jurisdiction')}
                            onToggle={() => handleSectionToggle('enterprise-jurisdiction')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Procedural Intelligence</h4>
                                    <p>The Matter Intake Wizard is powered by a procedural intelligence engine. Entering a specific Court Jurisdiction and Legal Action combination dynamically checks statutory rules and provides hints.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Granular Party Representation</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Specific Clients:</strong> When checking into a matter with multiple Claimants or Defendants, you can granularly select which specific parties your firm represents via the checkboxes.</li>
                                        <li><strong>Representative Capacity:</strong> Mark parties as suing or defending in a representative capacity (e.g. as liquidator or executor).</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">{assistantName} Hints & Checklists</h4>
                                    <p className="text-sm">During intake, {assistantName} will offer inline hints (e.g., verifying if the selected court is proper given the territory, or warning about required pre-action notices for certain parties).</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Jurisdiction Configuration</h4>
                                    <p className="text-sm">The procedural rules engine is designed to be jurisdiction-adaptive. While it currently ships with rules for Nigerian courts, the system can be adapted to other jurisdictions by updating the procedural rules configuration. This ensures the app works across different legal systems without code changes.</p>
                                </div>
                            </div>
                        </AccordionItem>}
                        {/* ── Category: AI & Voice · Vox, DraftPro & Assistants ── */}
                        {!hasSearch && (
                            <div className="pt-6 pb-1 flex items-center gap-2">
                                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">AI & Voice · Vox, DraftPro & Assistants</p>
                                <div className="flex-1 h-px bg-slate-100 dark:bg-zinc-800" />
                            </div>
                        )}

                        <AccordionItem
                            id="aloa-tips"
                            title={`${assistantName} — Your AI Assistant`}
                            isOpen={isSectionOpen('aloa-tips')}
                            onToggle={() => handleSectionToggle('aloa-tips')}
                        >
                            <div className="space-y-6">
                                <div className="flex items-start gap-4 bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-lg">
                                    <ZapIcon className="w-6 h-6 text-emerald-600 flex-shrink-0 mt-1" />
                                    <div>
                                        <h4 className="font-bold text-emerald-800 dark:text-emerald-200">What is {assistantName}?</h4>
                                        <p className="text-emerald-700 dark:text-emerald-300 text-sm mt-1">{assistantName} is your AI-powered {isProperty ? 'assistant and portfolio manager' : 'paralegal and practice manager'}. It drafts documents, checks team schedules, takes dictation notes, and organizes your {isProperty ? 'agency' : 'firm'}'s data.</p>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg mb-2">Key Capabilities</h4>
                                    <ul className="grid sm:grid-cols-2 gap-4">
                                        <li className="p-3 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                            <strong className="block mb-1 text-primary-600">Team Scheduling</strong>
                                            "Who is free next week for a meeting?"
                                        </li>
                                        <li className="p-3 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                            <strong className="block mb-1 text-primary-600">Task Delegation</strong>
                                            "Create a task for John to trace the title documents."
                                        </li>
                                        <li className="p-3 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                            <strong className="block mb-1 text-primary-600">Contextual Insight</strong>
                                            "What do I have to do in this matter?" (While viewing a matter)
                                        </li>
                                        <li className="p-3 border border-slate-200 dark:border-zinc-700 rounded-lg">
                                            <strong className="block mb-1 text-primary-600">Drafting</strong>
                                            {isProperty ? '"Draft a notice to the resident regarding lease renewal terms."' : '"Draft a letter to the opposing counsel for adjournment."'}
                                        </li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg mb-2">The Integrated Note Taker (Voice Dictation)</h4>
                                    <p className="mb-2">{assistantName} includes a powerful dictation engine for note-taking directly within its chat panel.</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Voice Dictation:</strong> Click the microphone icon to record your thoughts — speech is transcribed into text automatically.</li>
                                        <li><strong>Append, Don't Overwrite:</strong> As you speak, transcribed text is appended to your note (not replaced). Keep talking — your words build up naturally.</li>
                                        <li><strong>Quick Save:</strong> Use the "Save to Matter" feature to instantly store your typed or dictated memo into a Matter's Endorsements tab or a notebook.</li>
                                        <li><strong>Zero Layout Shift:</strong> Open {assistantName} securely over any screen, take your voice notes, and close it without losing your place in the app.</li>
                                    </ul>
                                    <p className="mt-2 text-xs text-slate-500 dark:text-zinc-400">Note: Voice dictation requires microphone permission. On the Android app, you'll see a permission dialog the first time you tap the mic. On web, your browser will prompt for mic access.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg mb-2">{isProperty ? "Portfolio Brain (RAG)" : "Firm-Wide Brain (RAG)"}</h4>
                                    <p className="text-sm">{assistantName} constantly {isProperty ? "reads your portfolio documents and delivers localized answers" : "reads your firm's case files and delivers localized legal answers"}. You can search across your knowledge base simply by chatting with it, and it will cross-reference your specific uploaded documents to generate accurate results.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg mb-2">On-Demand Briefings</h4>
                                    <p className="text-sm">Get an instant snapshot of your practice. Ask {assistantName} "Give me a daily briefing" to receive your urgent tasks, {isProperty ? 'upcoming inspections and deadlines' : 'upcoming court appearances'}, financial highlights, and recent notes securely packaged together.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg mb-2">File Attachments in Chat</h4>
                                    <p className="text-sm">You can attach documents, images, and PDFs directly in your chat with {assistantName}. The AI will analyze the attached file and answer questions about its contents. Attachments appear as thumbnails or file chips in the chat.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        {/* PRODUCT BOUNDARY: ALOA Vox is legal-only — the
                            whole guide (and its index title) is hidden for
                            pure Atrium. */}
                        {hasLegalFeatures && (<AccordionItem
                            id="quick-capture-voice"
                            title="ALOA Vox & Voice Guide"
                            isOpen={isSectionOpen('quick-capture-voice')}
                            onToggle={() => handleSectionToggle('quick-capture-voice')}
                        >
                            <div className="space-y-4">
                                {/* ALOA BUTTON SHORTCUT (2026-11-28): the FAB's
                                    tap vs long-press contract — one physical
                                    button, two doors. Kept as a standalone
                                    callout so it survives searches for
                                    "shortcut", "hold" and "auto record". */}
                                <div className="rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-900/10 px-4 py-3">
                                    <p className="text-sm font-bold text-primary-800 dark:text-primary-300 mb-1 flex items-center gap-2">
                                        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 15l-2 5L9 9l11-4-5 2zM4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                                        Shortcut: tap ALOA to chat — press and hold to record
                                    </p>
                                    <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                        <strong>Tap</strong> the round ALOA button to open your AI
                                        copilot. <strong>Press and hold</strong> it (about half a
                                        second) to jump straight into <strong>ALOA Vox</strong> with
                                        recording already running — no second tap needed. When you
                                        stop, the take is triaged as usual, so one recording can be
                                        routed or reused as a note, task, question, Legal Pad entry or
                                        Court session without re-dictating.
                                    </p>
                                </div>
                                <p className="text-sm text-slate-600 dark:text-slate-300">
                                    ALOA ALOA Vox turns spoken dictation into structured firm
                                    records — matters, diary entries, endorsements, property
                                    notes, expenses, drafts and more. Questions stay
                                    strictly read-only (“What's my schedule today?” never
                                    creates an entry). Everything below works
                                    on mobile, desktop and inside the ALOA panel.
                                </p>
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-4 py-3">
                                    <p className="text-sm font-bold text-slate-800 dark:text-white mb-1">Dictate straight into a drafting section</p>
                                    <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                        In the New Matter form's <strong>Process-Specific Details</strong>, every drafting
                                        field (Reliefs Sought, Grounds of the Motion, Draft Grounds of Appeal, Brief Facts)
                                        carries a <strong>Vox</strong> button. Speak the section, press stop, and it formats
                                        into the correct Nigerian form for THAT section — motion prayers become
                                        numbered "AN ORDER of this Honourable Court…" prayers; grounds become concise
                                        numbered propositions; pleadings become numbered material-fact paragraphs; depositions
                                        become first-person numbered paragraphs — never mixing one section's style into another.
                                        The formatted text lands in the field for you to review and edit in place before drafting.
                                    </p>
                                </div>
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-4 py-3">
                                    <p className="text-sm font-bold text-slate-800 dark:text-white mb-1">Smart Clean vs Verbatim</p>
                                    <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                        Every capture keeps two tiers: the <strong>Verbatim</strong> transcript
                                        (your exact words, never edited) and the <strong>Smart Clean</strong> /
                                        formatted tier (filler words stripped, professional wording, format matched
                                        to the destination — diary entries get one-line action summaries, case
                                        notes get paragraphs or bullets). Toggle the tier on the capture card
                                        before saving.
                                    </p>
                                </div>
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 px-4 py-3">
                                    <p className="text-sm font-bold text-slate-800 dark:text-white mb-1">Start in ALOA Vox (mobile)</p>
                                    <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                        By default the app opens the full workspace on every device. If you want
                                        your phone to open straight into the ALOA Vox voice capture screen, flip
                                        on <strong>ALOA Vox (Mobile)</strong> in Settings → Preferences →
                                        Startup View — or use the switch inside ALOA Vox's own ⚙ menu on a
                                        phone. It only affects mobile launches, is saved per device, and can be
                                        changed at any time.
                                    </p>
                                </div>
                                <VoiceTipsPanel bare />
                            </div>
                        </AccordionItem>)}

                        {hasLegalFeatures && (<AccordionItem
                            id="draftpro-editor"
                            title={
                                <div className="flex items-center gap-2">
                                    DraftPro Document Editor
                                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/30 text-3xs text-amber-700 dark:text-amber-400 font-bold uppercase tracking-wider">Beta</span>
                                </div>
                            }
                            isOpen={isSectionOpen('draftpro-editor')}
                            onToggle={() => handleSectionToggle('draftpro-editor')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What is DraftPro?</h4>
                                    <p>DraftPro is PracticePro's built-in {isProperty ? 'document editor' : 'legal document editor'} with AI-powered drafting assistance. Create professional {isProperty ? 'documents' : 'legal documents'} without leaving the app — then save to a {isProperty ? 'property' : 'matter'}, print, or copy to your preferred word processor.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Key Features</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Rich Text Editing:</strong> Format text, add lists, tables, and headers with the MS Word-style ribbon toolbar</li>
                                        <li><strong>AI Drafting:</strong> Use {assistantName} to generate entire documents from a prompt — text streams live onto the page</li>
                                        <li><strong>AI Redraft:</strong> Regenerate an existing document with improvement instructions. Your previous content is saved automatically and can be restored if the redraft doesn't meet your needs</li>
                                        <li><strong>Auto-Format:</strong> {!isProperty ? 'Apply Nigerian legal formatting rules (uppercase headings, numbered paragraphs) with one click' : 'Apply formatting rules with one click'}</li>
                                        <li><strong>Placeholder Guardrails:</strong> Printing is blocked until every blank placeholder is filled — so you never accidentally send an incomplete document</li>
                                        <li><strong>Smart Fill:</strong> Auto-fill all placeholders from matter/property data with one click</li>
                                        <li><strong>Template System:</strong> Start from pre-built {isProperty ? 'professional templates' : 'legal templates'} or save your own</li>
                                        <li><strong>Watermarks:</strong> Add DRAFT, CONFIDENTIAL, WITHOUT PREJUDICE, or PRIVATE & CONFIDENTIAL watermarks to every page</li>
                                        <li><strong>Page Numbers:</strong> Fully configurable — toggle on/off, choose position (center/right/left), format (Page X of Y, Page X, -X-, X only), and starting page number</li>
                                        <li><strong>Focus Mode:</strong> Press <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 font-mono text-xs">F11</code> to hide the ribbon for distraction-free drafting</li>
                                        <li><strong>Line Spacing:</strong> Single (1.0), 1.5, or Double (2.0) spacing — applies to the entire document</li>
                                        <li><strong>Zoom Presets:</strong> Choose from 50%–200% presets, or use <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 font-mono text-xs">Ctrl+=</code> / <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 font-mono text-xs">Ctrl+-</code> / <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 font-mono text-xs">Ctrl+0</code> keyboard shortcuts</li>
                                        <li><strong>True Page Pagination:</strong> A4 page sheets with real page breaks, page numbers, and letterhead support</li>
                                        <li><strong>Letterhead Designer:</strong> Design your firm's letterhead with logo, firm name, and address — appears on every page</li>
                                        <li><strong>Print Preview:</strong> Click the Preview button to see a live A4 print-ready preview with margins, typography, and page breaks before printing</li>
                                        <li><strong>DOCX Export:</strong> Download your document as a .docx file that opens in Microsoft Word or Google Docs — formatting is preserved</li>
                                        <li><strong>Auto-Save:</strong> Your work is saved automatically as you type</li>
                                        <li><strong>Export Options:</strong> Print to PDF, export as DOCX, or copy to Word/Google Docs with formatting preserved</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Keyboard Shortcuts</h4>
                                    <div className="grid sm:grid-cols-2 gap-2 text-sm">
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Ctrl+S</kbd> Save</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Ctrl+Enter</kbd> Page Break</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Ctrl+=</kbd> Zoom In</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Ctrl+-</kbd> Zoom Out</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Ctrl+0</kbd> Reset Zoom</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">F11</kbd> Focus Mode</div>
                                        <div className="flex items-center gap-2"><kbd className="px-2 py-1 text-xs bg-slate-100 dark:bg-zinc-800 rounded border border-slate-300 dark:border-zinc-600">Esc</kbd> Close Modal</div>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">How to Use</h4>
                                    <ol className="list-decimal pl-5 space-y-2 marker:text-slate-500">
                                        <li>Click <strong>DraftPro</strong> in the Documents page to open the editor.</li>
                                        <li>Choose a template or start from scratch.</li>
                                        <li>Use the ribbon toolbar for formatting, or click <strong>Redraft</strong> in the DraftPro AI group to generate content with AI.</li>
                                        <li>Fill any placeholder blanks using <strong>Smart Fill</strong> — printing is blocked until they are all resolved.</li>
                                        <li>Add a watermark (DRAFT, CONFIDENTIAL, etc.) from the File group if needed.</li>
                                        <li>When finished, save to a {isProperty ? 'property' : 'matter'}, print to PDF, or copy and paste into your preferred word processor. Bold, italic, underline, and font formatting are preserved.</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Copying to Word or Google Docs</h4>
                                    <p className="text-sm text-slate-600 dark:text-dim-400">Select the text you want, copy it (Ctrl+C / Cmd+C), and paste directly into Word or Google Docs. Your formatting — bold, italic, underline, font family, and font size — is carried over cleanly. No need to use "Paste Plain Text" — just paste normally.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Multi-Part Nigerian Processes (the Writ's Backing Sheet)</h4>
                                    <p className="text-sm text-slate-600 dark:text-dim-400">Multi-part processes assemble in true Nigerian anatomy: the <strong>Writ of Summons</strong> prints as a two-sided instrument — the face carries the court heading, Judicial Division, Suit No., parties, the command to enter an appearance and the address for service, and its <strong>reverse (backing sheet) carries the Endorsement of Claim</strong>, separated by a real page break so preview, PDF and DOCX exports show the duplex pairing exactly as the sheet prints. Frontloaded companions (Statement of Claim, List of Witnesses, Written Statements on Oath, List of Documents) each start on their own page as distinct, fully headed instruments with their own jurat/signature blocks.</p>
                                </div>
                            </div>
                        </AccordionItem>)}

                        {hasLegalFeatures && (<AccordionItem
                            id="research-guide"
                            title="Research Studio"
                            isOpen={isSectionOpen('research-guide')}
                            onToggle={() => handleSectionToggle('research-guide')}
                        >
                            <div className="space-y-6">
                                <div className="flex items-start gap-4 bg-amber-50 dark:bg-amber-900/20 p-4 rounded-lg">
                                    <SparklesIcon className="w-6 h-6 text-amber-600 flex-shrink-0 mt-1" />
                                    <div>
                                        <h4 className="font-bold text-amber-800 dark:text-amber-200">What is Research Studio?</h4>
                                        <p className="text-amber-700 dark:text-amber-300 text-sm mt-1">{isProperty ? 'An AI-powered workspace for analyzing property documents, generating reports, and preparing management briefs.' : 'An AI-powered workspace for analyzing case files, generating chronologies, and preparing legal arguments.'}</p>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Research Notebooks</h4>
                                    <p className="text-sm">Organize your research into notebooks. Each notebook can contain sources (documents, web pages, case law), analysis, and AI-generated insights.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Key Features</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Chronology Builder:</strong> Automatically generate a timeline of events from your documents</li>
                                        {!isProperty && <li><strong>Legal Matrix:</strong> Maps facts found in your documents to legal elements (IRAC format)</li>}
                                        {!isProperty && <li><strong>Discovery Gaps:</strong> Analyzes your file to identify missing evidence or logical inconsistencies</li>}
                                        <li><strong>Audio Briefing:</strong> Generates a podcast-style {isProperty ? 'audio summary of your documents' : 'audio summary of your case file'} for listening on the go</li>
                                        <li><strong>Source Management:</strong> Upload and organize source documents within each notebook</li>
                                    </ul>
                                </div>
                            </div>
                        </AccordionItem>)}

                        {hasLegalFeatures && (<AccordionItem
                            id="aldia-analysis"
                            title="ALDIA Document Analysis"
                            isOpen={isSectionOpen('aldia-analysis')}
                            onToggle={() => handleSectionToggle('aldia-analysis')}
                        >
                            <div className="space-y-6">
                                <div className="flex items-start gap-4 bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-lg">
                                    <SparklesIcon className="w-6 h-6 text-indigo-600 flex-shrink-0 mt-1" />
                                    <div>
                                        <h4 className="font-bold text-indigo-800 dark:text-indigo-200">What is ALDIA?</h4>
                                        <p className="text-indigo-700 dark:text-indigo-300 text-sm mt-1">{isProperty ? 'ALDIA (Advanced Legal Document Intelligence Agent) analyzes your property documents' : 'ALDIA (Advanced Legal Document Intelligence Agent) analyzes your legal documents'} for risk, compliance, and key metadata extraction.</p>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">How to Use</h4>
                                    <ol className="list-decimal pl-5 space-y-2 marker:text-slate-500">
                                        <li>Navigate to <strong>Documents</strong> and select any document.</li>
                                        <li>Click the <strong>ALDIA Analysis</strong> tab in the document detail view.</li>
                                        <li>Click <strong>Analyze Document</strong> to start the AI analysis.</li>
                                        <li>Review the executive summary, risk scores, and extracted metadata.</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Analysis Features</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Risk Analysis:</strong> {isProperty ? 'Commercial, compliance, and operational risk scores' : 'Legal, commercial, compliance, and operational risk scores'} (1-10)</li>
                                        <li><strong>Metadata Extraction:</strong> {isProperty ? 'Parties, dates, and key terms' : 'Parties, dates, governing law, jurisdiction'}</li>
                                        <li><strong>{isProperty ? 'Stakeholder Detection' : 'Opposing Counsel Detection'}:</strong> Automatically extracts {isProperty ? 'stakeholder' : 'opposing counsel'} contact information for quick saving</li>
                                        <li><strong>Data Protection:</strong> Identifies PII and assesses data protection compliance</li>
                                        {!isProperty && <li><strong>RPC Guardian:</strong> Ethical compliance check against professional conduct rules</li>}
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Save {isProperty ? 'Stakeholder' : 'Opposing Counsel'}</h4>
                                    <p>When ALDIA detects {isProperty ? 'stakeholder' : 'opposing counsel'} contact information in a document, you'll see a <strong>"Save to Contacts"</strong> button. Click it to automatically create a contact with the extracted details.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Analysis States You Can Trust</h4>
                                    <p className="text-sm text-slate-600 dark:text-dim-400">A document is marked <strong>indexed</strong> (the text is searchable) and <strong>analyzed</strong> (ALDIA finished) as two separate facts — if the AI pass fails, the document honestly shows <strong>"Analysis failed — Retry"</strong> rather than pretending everything worked, and one click re-runs it. Documents also convert automatically for preview (iPhone <strong>.heic/.heif</strong> photos arrive as usable JPEGs), <strong>rotate</strong> from the viewer for clean printing, and <strong>download through an authorised link</strong> with a clean filename. Deletion is permission-guarded: only admins, the uploader or the matter's team can remove a document.</p>
                                </div>
                            </div>
                        </AccordionItem>)}

                        {hasLegalFeatures && (<AccordionItem
                            id="ai-research-mode"
                            title={`${assistantName} — Research Mode & AI Engine`}
                            isOpen={isSectionOpen('ai-research-mode')}
                            onToggle={() => handleSectionToggle('ai-research-mode')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Engine Modes</h4>
                                    <p className="text-sm mb-3">{assistantName} has four operating modes. Click the mode badge in the chat header to cycle through them:</p>
                                    <ul className="space-y-2 text-sm">
                                        <li className="p-2 border-l-4 border-emerald-400 bg-emerald-50 dark:bg-emerald-900/10 rounded-r"><strong>Auto (green):</strong> {assistantName} automatically chooses the best mode for each query. Best for general use.</li>
                                        <li className="p-2 border-l-4 border-amber-400 bg-amber-50 dark:bg-amber-900/10 rounded-r"><strong>Flash (amber):</strong> Fast responses using a lighter model. Best for quick questions and simple tasks.</li>
                                        <li className="p-2 border-l-4 border-purple-400 bg-purple-50 dark:bg-purple-900/10 rounded-r"><strong>Pro (purple):</strong> Deeper analysis using the most capable model. Best for complex drafting and strategy.</li>
                                        <li className="p-2 border-l-4 border-blue-400 bg-blue-50 dark:bg-blue-900/10 rounded-r"><strong>Research (blue):</strong> Multi-step reasoning with citations, jurisdiction detection, and anti-hallucination guardrails. Best for legal research and cross-border analysis.</li>
                                    </ul>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2">Your mode preference is saved and persists across sessions.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Dynamic Reasoning States</h4>
                                    <p className="text-sm">In Research mode, the static "Thinking…" indicator is replaced with real-time status messages that cycle every few seconds:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mt-2">
                                        <li>Researching… analyzing your query in depth</li>
                                        <li>Cross-referencing legal frameworks…</li>
                                        <li>Evaluating jurisdictional implications…</li>
                                        <li>Synthesizing analysis…</li>
                                    </ul>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2">This sets expectations for the longer processing time in Research mode.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Live Web Querying</h4>
                                    <p className="text-sm mb-2">Paste any URL into the {assistantName} chat and the AI will:</p>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm">
                                        <li>Fetch the web page content server-side</li>
                                        <li>Extract the main text (stripping scripts, ads, navigation)</li>
                                        <li>Read and analyze the content in context</li>
                                        <li>Answer your questions about the page</li>
                                    </ol>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2">If a page is behind a paywall or requires login, {assistantName} will ask you to paste the text directly.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Citations & Jurisdiction Guardrails</h4>
                                    <p className="text-sm mb-2">Research mode enforces strict rules:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Jurisdiction Detection:</strong> Identifies the governing jurisdiction before answering. For cross-border matters, explicitly states which jurisdiction's frameworks are being applied.</li>
                                        <li><strong>Citation Required:</strong> Legal assertions are cited with inline references [1], [2] and a sources list at the end.</li>
                                        <li><strong>No Hallucination:</strong> If uncertain about a statute or case, {assistantName} says "I am not certain — please verify" rather than fabricating.</li>
                                        <li><strong>Anti-Laziness:</strong> When specific analysis is requested, provides detailed analysis of THAT provision — not generic overviews.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Citation Formatting</h4>
                                    <p className="text-sm">Citations can be formatted in multiple styles:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mt-1">
                                        <li><strong>Nigerian Supreme Court</strong> — default for Nigerian practice</li>
                                        <li><strong>Bluebook</strong> — US legal standard</li>
                                        <li><strong>OSCOLA</strong> — UK/Oxford standard</li>
                                        <li><strong>Plain</strong> — simple numbered references</li>
                                    </ul>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2">The citation style is auto-detected based on your jurisdiction.</p>
                                </div>
                            </div>
                        </AccordionItem>)}
                        {/* ── Category: Notifications & Reminders ── */}
                        {!hasSearch && (
                            <div className="pt-6 pb-1 flex items-center gap-2">
                                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Notifications & Reminders</p>
                                <div className="flex-1 h-px bg-slate-100 dark:bg-zinc-800" />
                            </div>
                        )}

                        <AccordionItem
                            id="notifications-reminders"
                            title="Notifications & Reminders"
                            isOpen={isSectionOpen('notifications-reminders')}
                            onToggle={() => handleSectionToggle('notifications-reminders')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">The Notification Center</h4>
                                    <p className="text-sm mb-2">The bell in the top bar is your Notification Center. Everything that needs your attention lands here and stays until you read or dismiss it — a reminder is never a toast that disappears after five seconds.</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Platform Notices:</strong> announcements and system alerts from PracticePro (updates, security, broadcasts).</li>
                                        <li><strong>Firm Notices:</strong> messages and activity from your team, clients and residents.</li>
                                        <li>The red dot on the bell shows unread items; the count appears when you open the panel.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Event Reminders That Actually Fire</h4>
                                    <p className="text-sm mb-2">When you create an event (court hearing, inspection, meeting, filing deadline) and turn on <strong>Notifications</strong>, the reminder fires at the lead time you choose — for example 30 minutes or 1 day before:</p>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li>A <strong>persistent notification</strong> appears in the Notification Center with the event title, time and context.</li>
                                        <li>On mobile, a <strong>device notification</strong> shows in your phone's notification shade — even if the app is closed.</li>
                                        <li>On web, a <strong>browser notification</strong> appears if you've enabled device notifications (see below).</li>
                                    </ol>
                                    <p className="text-sm mt-2">Recurring events remind you once per occurrence. Missed while the app was closed? The reminder still lands the next time you open PracticePro (within 24 hours of its due time).</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Quick Actions on Reminders</h4>
                                    <p className="text-sm mb-2">Reminder notifications carry action buttons so one-off reminders are never silently missed:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Open</strong> — jump straight to the event (or its matter's task list).</li>
                                        <li><strong>Snooze</strong> — push the reminder back by your default snooze duration (10 minutes, 30 minutes or 1 hour).</li>
                                        <li><strong>Done</strong> — mark the reminder complete and clear it.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Device Notifications</h4>
                                    <p className="text-sm">On the Android app, allow notifications when prompted (or via Settings → Notifications → Reminders &amp; Device Notifications → Enable). On web, click <strong>Enable</strong> in the same place and accept your browser's permission prompt. Device notifications cover reminders, deadlines, hearing dates, completed AI drafts and analysis results, task and matter updates, payments and receipts, and messages.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Choosing What You're Notified About</h4>
                                    <p className="text-sm">Go to <strong>Settings → Notifications</strong> to tune everything in one place:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Notify me about</strong> — toggle whole categories: Reminders &amp; Deadlines, AI Drafts &amp; Analysis, Matters &amp; Tasks, Payments &amp; Billing, Messages.</li>
                                        <li><strong>Default reminder lead time</strong> — pre-fills every new event you create.</li>
                                        <li><strong>Snooze duration</strong> — what the Snooze quick action uses.</li>
                                        <li><strong>My In-App Notifications</strong> — per-user toggles for messages, assignments and task activity.</li>
                                        <li><strong>Email Notifications</strong> — firm-wide email delivery per event type (admins).</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Proving an Email Actually Arrived</h4>
                                    <p className="text-sm mb-2">A WhatsApp message sent outside the 24-hour customer window is <strong>skipped by design</strong> (Meta bars free-form messages there) and carried instead by the <strong>email fallback</strong>. Every one of these lands in <strong>Messages → Sent</strong> as two rows: the skipped WhatsApp row (with its reason) and the fallback email row (with its delivery receipt). Automated fallback copies also reach the firm's owner/admin inbox.</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Template tools:</strong> <strong>Settings → Firm/Portfolio Details → Communications</strong> creates missing WhatsApp templates, re-submits a rejected one, and auto-maps them — with a per-template progress summary (nothing hangs silently).</li>
                                    </ul>
                                </div>
                            </div>
                        </AccordionItem>
                        {/* ── Category: Account, Settings & Troubleshooting ── */}
                        {!hasSearch && (
                            <div className="pt-6 pb-1 flex items-center gap-2">
                                <p className="text-2xs font-black text-slate-400 dark:text-zinc-500 uppercase tracking-widest">Account, Settings & Troubleshooting</p>
                                <div className="flex-1 h-px bg-slate-100 dark:bg-zinc-800" />
                            </div>
                        )}

                        <AccordionItem
                            id="admin-guide"
                            title="Admin Guide & Settings"
                            isOpen={isSectionOpen('admin-guide')}
                            onToggle={() => handleSectionToggle('admin-guide')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Firm Settings</h4>
                                    <p className="text-sm">Access via <strong>Settings</strong> in the sidebar. Key sections:</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mt-2">
                                        <li><strong>Profile:</strong> Your personal preferences and defaults</li>
                                        <li><strong>Firm Details:</strong> Firm name, address, logo, letterhead designer, AI settings (API key)</li>
                                        <li><strong>Subscription:</strong> Plan management and billing</li>
                                        <li><strong>Security:</strong> Two-factor authentication, session management</li>
                                        <li><strong>Templates:</strong> Document templates and clause library</li>
                                        <li><strong>{hasLegalFeatures ? 'Practice' : 'Portfolio'} Blueprint{hasLegalFeatures && hasPropertyFeatures ? ' & Portfolio Blueprint' : ''}:</strong> Re-run anytime from <strong>Settings → Help</strong> — pre-configures matter workflows, categories, event types and checklists for the {hasLegalFeatures ? 'practice areas' : 'property types'}{hasLegalFeatures && hasPropertyFeatures ? ' or portfolio types' : ''} you select</li>
                                        <li><strong>Portal Access:</strong> {hasLegalFeatures ? 'Client Portal' : ''} {hasLegalFeatures && hasPropertyFeatures ? 'and ' : ''}{hasPropertyFeatures ? 'Resident Portal' : ''} invites and settings</li>
                                        <li><strong>Agents &amp; Knowledge:</strong> Capabilities are selected automatically for the work at hand — you do not pick skills for ordinary tasks. Open Settings → Agents &amp; Knowledge to see what is available, how often each capability has actually been used, which knowledge sources are approved, and (for administrators) the registry, pipeline and quality tools. Knowledge items you save go through approval before they become reusable firm knowledge.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Inviting Team Members</h4>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm">
                                        <li>Go to Settings → scroll to the Users section</li>
                                        <li>Click "Add User" — enter their name and email</li>
                                        <li>Share the invite code with them, or they'll receive an email</li>
                                        <li>They authenticate using their email and set up a password</li>
                                        <li>Assign their role: {isProperty ? 'Manager, Staff, or Portfolio Administrator' : 'Lawyer, Paralegal, or Firm Administrator'}</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Letterhead Designer</h4>
                                    <p className="text-sm">Design your firm's letterhead in Settings → Firm Details → Letterhead. Add your logo, firm name, and address. The letterhead appears on every page when printing from DraftPro.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">AI API Key</h4>
                                    <p className="text-sm">To use AI features (drafting, analysis, voice dictation), configure your Gemini API key in Settings → Firm Details → AI Settings. You can get a free key from Google AI Studio. The key is stored securely and used for all AI operations across the app.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        <AccordionItem
                            id="security-2fa"
                            title="Security & 2FA"
                            isOpen={isSectionOpen('security-2fa')}
                            onToggle={() => handleSectionToggle('security-2fa')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Two-Factor Authentication (2FA)</h4>
                                    <p className="text-sm mb-2">Enable 2FA in Settings → Security for an extra verification step during login. When enabled, a warning message appears with recovery instructions.</p>
                                    <div className="p-3 bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-800/30 rounded-lg">
                                        <p className="text-xs text-amber-700 dark:text-amber-300">
                                            <strong>Locked out?</strong> If you lose access to your 2FA device, contact your firm administrator. Admins can disable 2FA for your account from Settings → Account Recovery. Consider enabling biometric login on the mobile app as a backup.
                                        </p>
                                    </div>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Admin: Disabling 2FA for Users</h4>
                                    <ol className="list-decimal pl-5 space-y-1 text-sm">
                                        <li>Go to Settings → Account Recovery</li>
                                        <li>Search for the user by email</li>
                                        <li>Click the "Disable 2FA" button (amber)</li>
                                        <li>Confirm the action</li>
                                        <li>The user can now log in with just their password</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Biometric Login (Mobile App)</h4>
                                    <p className="text-sm">On the Android APK, enable biometric authentication (fingerprint or Face ID) in Settings → Security. This provides a convenient backup if 2FA is enabled — you can use biometrics to log in even with 2FA on.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Content Protection</h4>
                                    <p className="text-sm">The app uses FLAG_SECURE on Android to prevent screenshots at the OS level — same technology used by banking apps. WebView debugging is disabled in production builds.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        <AccordionItem
                            id="apk-updates"
                            title="App Updates & APK Installs (Android)"
                            isOpen={isSectionOpen('apk-updates')}
                            onToggle={() => handleSectionToggle('apk-updates')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">How updates arrive</h4>
                                    <p className="text-sm">The app checks for new builds every 10 minutes. When one is ready, a card appears at the bottom of the screen — tap <strong>Download Update</strong> and the file downloads in your browser. Tap the downloaded file (or the download notification) to install it. Android asks you to allow installs from that source the first time.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">"Failed to extract" or "Can't open file" on install</h4>
                                    <p className="text-sm mb-2">That error almost always means the download did not finish — the file is incomplete. An APK is a ZIP archive whose index sits at the very <strong>end</strong> of the file, so a cut-off download can never be opened or installed, no matter how many times you tap it.</p>
                                    <ul className="list-disc pl-5 space-y-1 text-sm mt-2">
                                        <li><strong>Check the file size:</strong> it must match the size shown on the update card (about 25 MB). A smaller file is a broken download — delete it and download again.</li>
                                        <li><strong>Use a stable Wi-Fi connection</strong> and a full browser (Chrome or Samsung Internet). Avoid "data saver"/proxy browsers such as Opera Mini — they re-compress downloads and can corrupt APK files.</li>
                                        <li><strong>Free up storage</strong> — a nearly full phone can fail mid-download or mid-install.</li>
                                        <li>Advanced users can verify the file's <strong>SHA-256 fingerprint</strong> against the one published on the release page (linked from the download).</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Install blocked or "App not installed"</h4>
                                    <p className="text-sm">If Android blocks the install, allow installs from your browser: <strong>Settings → Apps → (your browser) → Install unknown apps → Allow from this source</strong>. "App not installed" with a fully downloaded file usually means the older version is still running — close the app completely, check free storage, then tap the file again.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        {/* ── Security & Access Architecture — the LAST topic
                            (owner brief 2026-12-15): the "how it works" /
                            architecture & shipping reference for SentryPass.
                            The actionable controls (Sentry Reports, Gatehouse
                            Stations, Staff Passes, SentryPass Portal/CSO)
                            live in Settings → Security & Access; the
                            cross-link at the bottom of this section points
                            there. Property-only, like the feature. */}
                        <AccordionItem
                            id="pwa-updates-push"
                            title="PWA Installs, What's New & Push Notifications"
                            isOpen={isSectionOpen('pwa-updates-push')}
                            onToggle={() => handleSectionToggle('pwa-updates-push')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Install to your home screen (PWA)</h4>
                                    <p className="text-sm">In a browser (Chrome, Safari…), the app offers <strong>Add PracticePro {isProperty ? 'Atrium' : isUnified ? 'PracticePro' : 'Vega'} to Home Screen</strong> — residents and clients get their own <strong>Residents' / Clients' Portal</strong> installs. Each surface installs under its own stable identity: switching workspaces or themes inside the app never changes an installed app's name or logo.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Staying current</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm">
                                        <li><strong>Web:</strong> the app checks its version in the background and offers a one-tap refresh when a new build ships.</li>
                                        <li><strong>Android APK:</strong> the same check compares your installed build and offers the update banner with a download button.</li>
                                        <li><strong>What's New:</strong> after an update, a quiet floater summarizes the release — also on demand from Settings → Help &amp; Updates → Changelog.</li>
                                    </ul>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Push notifications</h4>
                                    <p className="text-sm">On the APK, push rides Firebase channels (messages, tasks/deadlines, signups, general). You can verify your own setup end-to-end with <strong>Send Test Push</strong> in Settings → Notifications (founder app: Push Diagnostics). The web app uses the in-app Notification Center — there is no web-push service worker by design.</p>
                                </div>
                            </div>
                        </AccordionItem>

                        {hasPropertyFeatures && <AccordionItem
                            id="gate-log-retention"
                            title="Gate Log Retention & Resident History"
                            isOpen={isSectionOpen('gate-log-retention')}
                            onToggle={() => handleSectionToggle('gate-log-retention')}
                        >
                            <div className="space-y-6">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">The 90-day window</h4>
                                    <p className="text-sm">Security &amp; gatehouse logs (visitor passes, check-ins/outs, staff passes) are retained for <strong>90 days by default</strong> — configurable per estate between <strong>30 and 180 days</strong> in Settings → Security &amp; Access. A daily job purges concluded records past the window, and every purge batch is audit-logged. This is our NDPA 2023 storage-limitation posture.</p>
                                </div>
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What residents can clear</h4>
                                    <p className="text-sm">Residents can clear <strong>their own pass-history view</strong> in the Residents' Portal at any time (Visitors → Clear history). That hides the passes from <em>their</em> list only — it never deletes or edits the estate's security log, which follows the retention policy above.</p>
                                </div>
                            </div>
                        </AccordionItem>}

                        {hasPropertyFeatures && <AccordionItem
                            id="security-architecture"
                            title="Visitor Access & Security"
                            isOpen={isSectionOpen('security-architecture')}
                            onToggle={() => handleSectionToggle('security-architecture')}
                        >
                            <div className="space-y-6 text-slate-600 dark:text-zinc-300">
                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">How visitor passes work</h4>
                                    <p className="text-sm mb-2">Residents create a visitor pass from the <strong>Visitors</strong> tab in their Residents' Portal: the visitor's name and phone number, and how long the pass should stay valid. They share the code with the visitor, who gives it to the gatekeeper on arrival.</p>
                                    <p className="text-sm">At the gatehouse, the gatekeeper enters the code (or scans the pass details). The terminal shows the visitor's name, the host and the unit, and the gatekeeper approves entry. Every check-in and check-out is recorded with a timestamp.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Expiry, revocation and repeat visits</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Expiry:</strong> each pass is valid for the window the resident chose. Expired codes are rejected at the gate.</li>
                                        <li><strong>Revocation:</strong> a resident can revoke an active pass at any time; a revoked code stops working immediately.</li>
                                        <li><strong>Reuse:</strong> a pass is tied to its visitor and validity window. For a repeat visit, create a new pass.</li>
                                        <li><strong>Grace period:</strong> a short grace window (set by the estate admin) allows for a visitor who arrives slightly outside the window.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">What the gatehouse can see</h4>
                                    <p className="text-sm">The gatehouse screen shows only what is needed for entry: the visitor's name, the host's name and the unit number. It never shows financial data, messages or other residents' passes. If the estate has more than one gatehouse station, each station can be given its own PIN, and station sessions are validated on every gate action.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Audit trail and retention</h4>
                                    <p className="text-sm">Pass creation, verification, check-in, check-out and revocation are logged for the estate admin to review. The security log follows the estate's retention policy — by default 90 days, configurable between 30 and 180 days in Settings. Residents can clear their own pass-history view without deleting the estate's security log.</p>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Turning visitor access on</h4>
                                    <ol className="list-decimal pl-5 space-y-2 text-sm marker:text-slate-500">
                                        <li><strong>Enable it</strong> — the estate admin turns visitor access on in Settings → Portal Access → Security &amp; Access, and sets the default expiry and grace period.</li>
                                        <li><strong>Prepare the gatehouse</strong> — open the gatehouse page on the tablet or phone at the gate. The page is designed for gatekeeper use and does not require a PracticePro account.</li>
                                        <li><strong>Residents create passes</strong> — residents open the Visitors tab in their portal, enter the visitor details and share the code.</li>
                                        <li><strong>Verify at the gate</strong> — the gatekeeper enters the code, checks the visitor name, host and unit, and approves entry.</li>
                                        <li><strong>Review the log</strong> — the estate admin reviews entries, exits and revocations from the security reports.</li>
                                    </ol>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Privacy &amp; Data Protection</h4>
                                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-zinc-300">
                                        <li><strong>Minimum data sharing:</strong> the gatekeeper sees only the visitor name, host and unit needed for entry.</li>
                                        <li><strong>No cross-resident visibility:</strong> residents see and revoke only their own passes.</li>
                                        <li><strong>Right to revoke:</strong> residents can revoke any active pass at any time; revoked codes are rejected immediately.</li>
                                        <li><strong>Audit trail:</strong> gate activity is logged for security investigations and dispute resolution.</li>
                                    </ul>
                                </div>

                                <div>
                                    <h4 className="font-bold text-lg text-slate-800 dark:text-white mb-2">Where to configure</h4>
                                    <p className="text-sm mb-3">The controls for everything described above live in Settings, not here:</p>
                                    <Button
                                        variant="bare"
                                        size="sm"
                                        onClick={() => navigateTo('settings', null, { settingsTargetId: 'security-access' })}
                                        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-zinc-600 px-4 py-2 text-sm font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
                                    >
                                        Open Security &amp; Access in Settings
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                        </svg>
                                    </Button>
                                </div>
                            </div>
                                                </AccordionItem>}
                                            </Accordion>

                    {/* No results → ALOA fallback offer */}
                    {noResults && (
                        <div className="mt-8 max-w-lg mx-auto">
                            <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-700 p-8 text-center">
                                <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-slate-100 dark:bg-zinc-800 flex items-center justify-center">
                                    <SearchIcon className="w-7 h-7 text-slate-300 dark:text-zinc-600" />
                                </div>
                                <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                                    No articles found for "{searchQuery}"
                                </p>
                                <p className="text-xs text-slate-400 dark:text-zinc-500 mb-5">
                                    Try different keywords, or ask {assistantName} for personalized help.
                                </p>
                            </div>
                            <button
                                onClick={handleAskAloa}
                                disabled={isAskingAloa}
                                className="mt-4 w-full rounded-2xl p-[2px] bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500 hover:from-blue-600 hover:via-indigo-600 hover:to-purple-600 transition-all disabled:opacity-60"
                            >
                                <div className="rounded-2xl bg-white dark:bg-zinc-900 px-6 py-4 flex items-center gap-4">
                                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center flex-shrink-0">
                                        <SparklesIcon className="w-5 h-5 text-white" />
                                    </div>
                                    <div className="text-left flex-1">
                                        <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                            Ask {assistantName} about "{searchQuery}"
                                            <span className="text-3xs uppercase tracking-wider font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-1.5 py-0.5 rounded">AI Help</span>
                                        </p>
                                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                            Get a personalized answer from the AI assistant — it knows every feature in PracticePro.
                                        </p>
                                    </div>
                                    <svg className="w-5 h-5 text-slate-300 dark:text-zinc-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                    </svg>
                                </div>
                            </button>
                        </div>
                    )}
                </div>

                {/* Visitor Access & Security — the LAST Help Center item
                    (owner brief 2026-12-15): styled consistently with the
                    topic cards at the top (same card pattern: tinted
                    background, icon circle, title + description), placed
                    AFTER the article list so every core topic comes first.
                    Opens and scrolls to the visitor-access reference
                    section above. VMS ENTITLEMENT (2026-11-27): hidden on
                    legal-only (Vega) workspaces — visitor access is an
                    Atrium estate-operations add-on. */}
                {hasPropertyFeatures && (
                <div className="mt-12">
                    <Button
                        variant="bare"
                        onClick={() => handleCardClick('security-architecture')}
                        className="w-full bg-slate-50 dark:bg-zinc-800/60 p-6 rounded-lg border border-slate-200 dark:border-zinc-700 hover:shadow-lg transition-all text-left group hover:-translate-y-0.5 flex items-center gap-4"
                    >
                        <div className="w-12 h-12 bg-slate-200 dark:bg-zinc-700 rounded-full flex items-center justify-center text-slate-600 dark:text-zinc-300 flex-shrink-0 group-hover:scale-110 transition-transform">
                            <ShieldCheckIcon className="w-6 h-6" />
                        </div>
                        <div className="flex-1">
                            <h3 className="font-bold text-lg mb-1 text-slate-900 dark:text-white">Visitor Access &amp; Security</h3>
                            <p className="text-sm text-slate-600 dark:text-zinc-400">How visitor passes work at the gate, what the gatehouse can see, and how to turn visitor access on.</p>
                        </div>
                        <svg className="w-5 h-5 text-slate-400 dark:text-zinc-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                    </Button>
                </div>
                )}
            </div>
        </div>
    );
};
export default HelpView;
