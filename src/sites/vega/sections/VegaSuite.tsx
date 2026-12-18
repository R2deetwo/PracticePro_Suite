import React, { useState } from 'react';
import { ArrowsExpandIcon } from '../../../constants';
import { Button } from '../../../components/ui';
import { VegaAppShot } from './VegaAppShot';
import { TaskBoardPreview } from './TaskBoardPreview';
import { AppShotLightbox, type LightboxGroup } from './AppShotLightbox';

/**
 * VegaSuite — the WORKFLOW EXPLORER (2026-12-12 chambers rebuild;
 * strobe-fixed + exhibit-accurate the same day, the four-chunk brief).
 *
 * The owner's brief: "Build a clickable 4-stage workflow explorer where
 * visitors step through real chambers work — 01 Matter & Appellate
 * Hierarchy, 02 Court Mode & Vox, 03 ALOA & DraftPro, 04 RPC Rule 23
 * Financial & Trust Integrity" — replacing static feature cards with the
 * actual sequence of chambers work. The R56 hub's four instruments
 * (Matter Management, Smart Documents & DraftPro, Time & Billing, Team
 * Workflows) re-form as STAGES in that working order, numbered because
 * the work really is a sequence; Court Mode & Vox joins as its own stage.
 *
 * THE STROBE FIX (the four-chunk brief, 2026-12-12): the rail's old
 * contract switched stages on EVERY mouseenter — moving the cursor
 * across the rail (or scrolling under the sticky rail) fired a rapid
 * switch→reset→swap chain that read as strobing. The rail now speaks
 * HOVER INTENT: entering an arm starts a 160ms dwell timer; leaving the
 * arm or the rail cancels it; a click commits instantly and cancels any
 * pending dwell. A pass-through never switches — selection is
 * deterministic, and the stage panel + exhibit cross-fade (keyed
 * animate-fade-in) instead of hard-swapping.
 *
 * EXHIBIT ACCURACY (the four-chunk brief): every stage shows REAL
 * captures of exactly what its title names — stage 02 carries the Court
 * Mode endorsement composer (courtmode-composer.jpg, the detected-date
 * chip capture), the matter chronology its entries feed, the Vox
 * recording surface and the court diary (no more lone generic diary
 * shot); stage 03 carries the ALOA panel capture alongside DraftPro's
 * editor; every exhibit is registered in PAGE_GROUPS so the lightbox
 * opens on the exhibit you clicked — never an unrelated screen.
 *
 * Every stage carries the REAL captures (R28 owner direction, kept: "use
 * stuff from the app so we are not showing false images") with the exhibit
 * selector so a visitor can page the views without leaving the stage — the
 * captures wearing the CollabPresence overlay on every standard-header
 * view (editor.jpg opts out — the DraftPro toolbar is not the app header);
 * the task exhibits still render as the interactive Kanban and per-counsel
 * table (2026-11-22). The lightbox gallery walks the app's page order
 * (R78), shared with the whole page.
 *
 * Claims truth (2026-11-22 audit): the appellate chain is the Round-57
 * data model (appeal number, who appealed, posture, linked parent file);
 * trust accounting is the shipped TrustAccountTab (per-client
 * reconciliation, anti-commingling, financial audit log); Court Mode is
 * the shipped endorsement composer and adjourned-date synthesis. Nothing
 * below is a roadmap item.
 */

type Shot = {
    src: string;
    alt: string;
    /** The short chip label (the exhibit selector + the lightbox title). */
    label: string;
    /** Render the interactive TaskBoardPreview instead of a static capture. */
    preview?: 'taskboard' | 'teamtasks';
};

type Stage = {
    id: string;
    num: string;
    /** The stage's working title (the explorer rail's display line). */
    title: string;
    /** The instrument name — the R56 tab vocabulary, kept. */
    label: string;
    headline: string;
    desc: string;
    features: { title: string; detail: string }[];
    shots: Shot[];
};

const STAGES: Stage[] = [
    {
        id: 'matters',
        num: '01',
        title: 'Matter & Appellate Hierarchy',
        label: 'Matter Management',
        headline: 'Every file — from originating process to final appeal.',
        desc: 'Suit numbers, court divisions and party designations tracked in one record — with the lower and appellate files linked, court rule templates attached, and documents, parties and deadlines in the same workspace.',
        features: [
            {
                title: 'The matters ledger',
                detail: 'Every case with its client, stage and court — filterable, searchable, always current.',
            },
            {
                title: 'The appellate chain',
                detail: 'Appeal numbers, who appealed and the posture, with the parent file linked — the High Court file and its Court of Appeal child stay one family, and the chip on each file says which tier it is.',
            },
            {
                title: 'Deadlines by the right rules',
                detail: 'Record the service of any court process and the response windows are computed under the matter\u2019s Civil Procedure Rules — the governing rule cited on every entry.',
            },
            {
                title: 'Contacts & parties',
                detail: 'Party grouping, witness tracking and counsel records, auto-linked to matters and documents.',
            },
        ],
        shots: [
            {
                src: '/assets/landing/app/matters-ledger.jpg',
                alt: "Vega matters ledger — every case with its client, stage and court",
                label: 'Ledger',
            },
            {
                src: '/assets/landing/app/contacts.jpg',
                alt: 'Vega contacts — a contact record with details, relationships and activity',
                label: 'Contacts',
            },
        ],
    },
    {
        id: 'court-mode',
        num: '02',
        title: 'Court Mode & Vox',
        label: 'Court Mode & ALOA Vox',
        headline: 'In court, on the record — without dropped dates.',
        desc: 'A distraction-free courtroom workspace for appearance days: log the endorsement and the order from the bar, and the next adjourned date computes itself into the diary. Back in chambers, voice capture turns consultations into transcripts.',
        features: [
            {
                title: 'Court Mode',
                detail: 'The standard Nigerian courtroom endorsement, composed in seconds — court sat, matter adjourned, orders recorded. The next adjourned date synthesizes into the diary; matters that would clash never slip through.',
            },
            {
                title: 'The court diary',
                detail: 'Hearings, filings and firm events in one calendar — with automated WhatsApp reminders 7 · 3 · 1 days before each hearing.',
            },
            {
                title: 'ALOA Vox™ voice workspace',
                detail: 'Fast dictation for drafting, plus session capture that turns consultations and interviews into speaker-labelled transcripts, file notes, action lists and issue maps. Pro tier and above.',
            },
        ],
        shots: [
            {
                src: '/assets/landing/app/courtmode-composer.jpg',
                alt: 'Court Mode endorsement composer — the courtroom entry with the detected next date and its Falls on a Saturday chip',
                label: 'Endorsement composer',
            },
            {
                src: '/assets/landing/app/chronology.jpg',
                alt: 'Vega matter chronology — the endorsement feed synthesized into the matter’s timeline',
                label: 'Matter chronology',
            },
            {
                src: '/assets/landing/app/vox-recording.jpg',
                alt: 'ALOA Vox session capture — the voice recording surface with its speaker-labelled timer',
                label: 'Vox recording',
            },
            {
                src: '/assets/landing/app/calendar.jpg',
                alt: 'Vega calendar — hearings and firm events in one diary',
                label: 'Court diary',
            },
        ],
    },
    {
        id: 'documents',
        num: '03',
        title: 'ALOA & DraftPro',
        label: 'Smart Documents & DraftPro',
        headline: 'Drafting built for Nigerian legal documents.',
        desc: 'A4 pagination, Nigerian legal fonts, placeholder guardrails that block printing until every blank is filled — and DraftPro\u2019s AI contract analysis and redlining built in.',
        features: [
            {
                title: 'The DraftPro editor',
                detail: 'Rich-text drafting with court-specific formatting — draft, save to a matter, print, or copy to Word.',
            },
            {
                title: 'AI contract analysis',
                detail: 'DraftPro reads every commercial agreement, flags the toxic clauses instantly, and redlines them to Nigerian-law-compliant drafts.',
            },
            {
                title: 'Document vault & research',
                detail: 'Version history, access controls and full-text search across every filing — plus a research studio with statute lookup.',
            },
        ],
        shots: [
            {
                src: '/assets/landing/app/editor-r81.jpg',
                alt: 'DraftPro editor — a statement of claim under drafting, with the legal tools ribbon',
                label: 'Editor',
            },
            {
                src: '/assets/landing/app/vega-aloa.jpg',
                alt: 'The ALOA panel docked open — welcome and matter-grounded suggestions over the financials view',
                label: 'ALOA panel',
            },
            {
                src: '/assets/landing/app/documents.jpg',
                alt: 'Vega document vault — filings and drafts organized by matter',
                label: 'Vault',
            },
            {
                src: '/assets/landing/app/research.jpg',
                alt: 'Vega Research Studio — notebooks, sources and the Argument Lab',
                label: 'Research',
            },
        ],
    },
    {
        id: 'billing',
        num: '04',
        title: 'Money & Trust Integrity',
        label: 'Time & Billing',
        headline: 'Fees that follow the Order — trust that stays trust.',
        desc: 'Naira-first invoicing with bank-transfer flows and land-documentation fee notes computed under the Remuneration Order 2023 — with client funds held separate from the chambers\u2019 account, reconciled to the kobo.',
        features: [
            {
                title: 'Invoicing & receipts',
                detail: 'NGN invoices with naira-first bank transfer flows — receipts reconciled against the ledger.',
            },
            {
                title: 'Billing on the Scale',
                detail: 'Land-documentation fee notes computed under the Remuneration Order 2023, with the derivation shown on every fee note.',
            },
            {
                title: 'Trust accounting under RPC Rule 23',
                detail: 'Client money reconciled per client and held apart from the chambers\u2019 operating account — every movement in the financial audit log, every balance kobo-exact. Appearance fees and retainers stay where they belong.',
            },
            {
                title: 'The financial dashboard',
                detail: 'Retainer cycles, outstanding balances and the practice\u2019s earnings — visible at a glance.',
            },
        ],
        shots: [
            {
                src: '/assets/landing/app/billing.jpg',
                alt: 'Vega billing — invoices, receipts and the financial dashboard',
                label: 'Billing',
            },
            {
                src: '/assets/landing/app/invoice-bank.jpg',
                alt: 'A Vega invoice with naira bank transfer details',
                label: 'Invoice',
            },
            {
                src: '/assets/landing/app/analytics.jpg',
                alt: 'Vega analytics — the practice\u2019s earnings and matter load',
                label: 'Analytics',
            },
        ],
    },
    {
        id: 'team',
        num: '05',
        title: 'The whole team, one workspace.',
        label: 'Team Workflows',
        headline: 'Everyone in at once.',
        desc: 'Work assigned per counsel, the firm calendar kept current, and the file discusses itself in matter notes.',
        features: [
            {
                title: 'Work assigned per counsel',
                detail: 'Assignments, due dates and matter links ride every task row — shared files can carry co-assignees, and nobody works from a stale list.',
            },
            {
                title: 'Roles and visibility',
                detail: 'Role-based access controls decide who sees what — partners, counsel and clerks each work from their own vantage on the same matters.',
            },
            {
                title: 'The file discusses itself',
                detail: 'Matter notes keep the discussion with the matter — every entry time-stamped and attributed.',
            },
        ],
        shots: [
            {
                src: '/assets/landing/app/tasks-status.jpg',
                alt: 'Vega task board — a kanban of To Do, In Progress and Done columns, each card carrying its matter, due date, priority and assignees',
                label: 'Task board',
                preview: 'taskboard',
            },
            {
                src: '/assets/landing/app/tasks-team.jpg',
                alt: 'Vega team tasks — work assigned per counsel, with overlapping co-assignee avatars on shared files',
                label: 'Team tasks',
                preview: 'teamtasks',
            },
            {
                src: '/assets/landing/app/matter-notes.jpg',
                alt: 'Vega matter notes — the discussion kept with the matter',
                label: 'Notes',
            },
        ],
    },
];

/** R69: the suite's exhibits as lightbox groups — also consumed by the
 *  page-wide gallery. Kept for the suite's own tab vocabulary (tests pin
 *  it); the R78 lightbox walks PAGE_GROUPS (the app's page order). */
export const SUITE_GROUPS: LightboxGroup[] = STAGES.map((t) => ({
    id: t.id,
    label: t.label,
    exhibits: t.shots,
}));

/** The dashboard exhibit — the gallery's Overview. */
const DASHBOARD_EXHIBIT = {
    src: '/assets/landing/app/dashboard.jpg',
    alt: 'Vega dashboard — the practice at a glance: matters, hearings, billing and tasks',
    label: 'Dashboard',
};

/** R78 (owner spec 2026-11-22): the multi-screen preview navigation in
 *  LOGICAL PAGE ORDER — "Overview / Dashboard, Matters, Tasks, Documents,
 *  Contacts, Financials" under a clear section label. Both the suite and
 *  the lightbox consume this one gallery.
 *  2026-12-12 (the four-chunk brief): a COURT MODE & VOX group joins
 *  after Matters — the endorsement composer, the chronology its entries
 *  feed, the Vox recording surface and the diary — so every suite
 *  exhibit has a gallery home and the lightbox opens on the exact
 *  capture you clicked, never an unrelated screen. The ALOA panel
 *  capture (over the financials view) registers with the Financials
 *  group — the page it was captured on. */
const shot = (stageId: string, src: string) => {
    const t = STAGES.find((x) => x.id === stageId)!;
    return t.shots.find((s) => s.src === src)!;
};
export const PAGE_GROUPS: LightboxGroup[] = [
    {
        id: 'overview',
        label: 'Overview',
        exhibits: [DASHBOARD_EXHIBIT],
    },
    {
        id: 'matters',
        label: 'Matters',
        exhibits: [{ ...shot('matters', '/assets/landing/app/matters-ledger.jpg'), label: 'Matters' }],
    },
    {
        id: 'court-mode',
        label: 'Court Mode & Vox',
        exhibits: [
            { ...shot('court-mode', '/assets/landing/app/courtmode-composer.jpg'), label: 'Endorsement composer' },
            { ...shot('court-mode', '/assets/landing/app/chronology.jpg'), label: 'Matter chronology' },
            { ...shot('court-mode', '/assets/landing/app/vox-recording.jpg'), label: 'Vox recording' },
            { ...shot('court-mode', '/assets/landing/app/calendar.jpg'), label: 'Court diary' },
        ],
    },
    {
        id: 'tasks',
        label: 'Tasks',
        exhibits: [
            { ...shot('team', '/assets/landing/app/tasks-status.jpg'), label: 'Task board' },
            { ...shot('team', '/assets/landing/app/tasks-team.jpg'), label: 'Team tasks' },
        ],
    },
    {
        id: 'documents',
        label: 'Documents',
        exhibits: [
            { ...shot('documents', '/assets/landing/app/editor-r81.jpg'), label: 'DraftPro editor' },
            { ...shot('documents', '/assets/landing/app/documents.jpg'), label: 'Document vault' },
            { ...shot('documents', '/assets/landing/app/research.jpg'), label: 'Research' },
        ],
    },
    {
        id: 'contacts',
        label: 'Contacts',
        exhibits: [{ ...shot('matters', '/assets/landing/app/contacts.jpg'), label: 'Contacts' }],
    },
    {
        id: 'financials',
        label: 'Financials',
        exhibits: [
            { ...shot('billing', '/assets/landing/app/billing.jpg'), label: 'Billing' },
            { ...shot('billing', '/assets/landing/app/invoice-bank.jpg'), label: 'Invoice' },
            { ...shot('documents', '/assets/landing/app/vega-aloa.jpg'), label: 'ALOA panel' },
            { ...shot('billing', '/assets/landing/app/analytics.jpg'), label: 'Analytics' },
        ],
    },
    {
        id: 'team',
        label: 'Team',
        exhibits: [
            { ...shot('team', '/assets/landing/app/matter-notes.jpg'), label: 'Matter notes' },
        ],
    },
];

/** Flat index of an exhibit src in the page-ordered gallery — the
 *  lightbox open key for any capture. */
export function pageIndexOf(src: string): number {
    return PAGE_GROUPS.flatMap((g) => g.exhibits).findIndex((e) => e.src === src);
}

export const VegaSuite: React.FC<{ onSignup?: () => void }> = ({ onSignup }) => {
    const [active, setActive] = useState(0);
    const [shot, setShot] = useState(0);
    // R69: the lightbox — a flat index across every stage's exhibits.
    const [lightbox, setLightbox] = useState<number | null>(null);

    // THE STROBE FIX (2026-12-12, the four-chunk brief): hover speaks
    // HOVER INTENT, not instant activation. Entering an arm starts a
    // 160ms dwell timer; leaving the arm (or the rail) cancels it; a
    // click commits instantly and cancels any pending dwell. A cursor
    // passing across the rail — or the rail sliding under the cursor
    // while the page scrolls — never fires the switch→reset→swap chain
    // that used to strobe. One timer, one commit path, deterministic.
    const dwellTimer = React.useRef<number | null>(null);
    const clearDwell = React.useCallback(() => {
        if (dwellTimer.current !== null) {
            window.clearTimeout(dwellTimer.current);
            dwellTimer.current = null;
        }
    }, []);
    React.useEffect(() => clearDwell, [clearDwell]);

    const commitStage = (i: number) => {
        clearDwell();
        if (active !== i) {
            setActive(i);
            setShot(0);
        }
    };
    const armHoverIntent = (i: number) => {
        if (i === active) return;
        clearDwell();
        dwellTimer.current = window.setTimeout(() => {
            dwellTimer.current = null;
            setActive(i);
            setShot(0);
        }, 160);
    };

    const stage = STAGES[active];
    const exhibit = stage.shots[shot] ?? stage.shots[0];
    // R78: the lightbox walks the page-ordered gallery — open at the
    // current exhibit's position in PAGE_GROUPS (by src, so the stage
    // vocabulary and the page vocabulary never drift apart).
    const openLightboxAt = (src: string) => setLightbox(Math.max(0, pageIndexOf(src)));

    return (
        <section
            id="suite"
            aria-labelledby="vega-suite-heading"
            className="py-20 md:py-28 bg-slate-50 border-t border-slate-200/70"
        >
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                {/* Section head — no eyebrow pill (owner, R80): the heading
                    leads. */}
                <div className="max-w-3xl mb-12 md:mb-16" data-vg-reveal>
                    <h2
                        id="vega-suite-heading"
                        className="font-display text-3xl md:text-4xl lg:text-5xl font-semibold leading-[1.12] tracking-tight text-slate-900 mb-5"
                    >
                        One workspace.{' '}
                        <span className="text-[#1E3A8A]">Every workflow.</span>
                    </h2>
                    <p className="text-base md:text-lg leading-[1.75] text-slate-600">
                        The chambers&rsquo; work, in the order it actually happens — every capture
                        below is the live product, not a mockup, and the two exhibits carrying
                        the Preview chip are live walkthroughs you operate, not captures. Walk
                        the stages, page the exhibits.
                    </p>
                </div>

                <div className="grid lg:grid-cols-12 gap-10 lg:gap-14 items-start" data-vg-reveal>
                    {/* The stage rail — the sequence of chambers work, numbered
                        because the work really is a sequence. Click commits
                        instantly; hover needs intent (a 160ms dwell — see the
                        strobe note above) so pass-throughs and scroll-crossings
                        never switch. */}
                    <div
                        role="tablist"
                        aria-label="The chambers workflow"
                        aria-orientation="vertical"
                        className="lg:col-span-4 lg:sticky lg:top-24 min-w-0"
                        onMouseLeave={clearDwell}
                    >
                        <div className="flex lg:flex-col gap-2 lg:gap-0 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
                            {STAGES.map((t, i) => {
                                const on = i === active;
                                return (
                                    <button
                                        key={t.id}
                                        role="tab"
                                        id={`vega-tab-${t.id}`}
                                        aria-selected={on}
                                        aria-controls="vega-suite-panel"
                                        onClick={() => commitStage(i)}
                                        onMouseEnter={() => armHoverIntent(i)}
                                        onMouseLeave={clearDwell}
                                        className={`flex-shrink-0 lg:flex-shrink lg:w-full text-left lg:border-t border-slate-200/80 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1E3A8A] rounded-lg lg:rounded-none ${
                                            on ? 'bg-white lg:bg-transparent' : 'hover:bg-white/70 lg:hover:bg-transparent'
                                        }`}
                                    >
                                        <div className="flex items-baseline gap-3.5 px-4 py-3.5 lg:px-1 lg:py-5">
                                            <span
                                                className={`font-mono text-xs font-semibold tracking-widest transition-colors duration-200 ${
                                                    on ? 'text-[#1E3A8A]' : 'text-slate-400'
                                                }`}
                                                aria-hidden="true"
                                            >
                                                {t.num}
                                            </span>
                                            <span className="min-w-0">
                                                <span className={`block font-display text-[15px] font-semibold tracking-tight ${on ? 'text-slate-900' : 'text-slate-500'}`}>
                                                    {t.title}
                                                </span>
                                                <span className="block text-xs text-slate-400 mt-0.5 whitespace-nowrap lg:whitespace-normal">
                                                    {t.label}
                                                </span>
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* The active stage's panel — argument left, the live
                        capture right. Both columns cross-fade on a switch
                        (keyed animate-fade-in): the sheet chrome stays put
                        while the content settles — no hard swap. */}
                    <div
                        id="vega-suite-panel"
                        role="tabpanel"
                        aria-labelledby={`vega-tab-${stage.id}`}
                        className="lg:col-span-8 min-w-0 grid md:grid-cols-2 gap-8 md:gap-10 items-start bg-white border border-slate-200/70 rounded-2xl p-6 md:p-8"
                    >
                        <div key={`stage-${stage.id}`} className="animate-fade-in min-w-0">
                            <p className="flex items-baseline gap-3 mb-4">
                                <span className="font-mono text-xs font-semibold tracking-widest text-[#1E3A8A]" aria-hidden="true">
                                    {stage.num}
                                </span>
                                <span className="font-mono text-2xs font-medium uppercase tracking-[0.16em] text-slate-400">
                                    {stage.label}
                                </span>
                            </p>
                            <h3 className="font-display text-2xl md:text-3xl font-semibold leading-[1.2] tracking-tight text-slate-900 mb-4">
                                {stage.headline}
                            </h3>
                            <p className="text-base leading-[1.75] text-slate-600 mb-8">{stage.desc}</p>
                            <ul className="divide-y divide-slate-200/70 border-t border-slate-200/70">
                                {stage.features.map((f) => (
                                    <li key={f.title} className="py-4">
                                        <span className="block font-semibold text-slate-900 text-[15px] mb-1">
                                            {f.title}
                                        </span>
                                        <span className="block text-sm leading-[1.65] text-slate-600">
                                            {f.detail}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        <div className="min-w-0">
                            {/* The exhibit selector — page the views. The
                                chips persist across pages; only the exhibit
                                below them cross-fades. */}
                            {stage.shots.length > 1 && (
                                <div className="flex flex-wrap gap-2 mb-4" aria-label="Exhibits">
                                    {stage.shots.map((s, i) => (
                                        <button
                                            key={s.src}
                                            onClick={() => setShot(i)}
                                            aria-pressed={shot === i}
                                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all duration-150 active:scale-[0.98] ${
                                                shot === i
                                                    ? 'bg-indigo-600 border-indigo-600 text-white'
                                                    : 'bg-white border-slate-200 text-slate-500 hover:border-indigo-300 hover:text-indigo-700'
                                            }`}
                                        >
                                            {s.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                            {/* 2026-11-22: the task exhibits render as interactive
                                TaskBoardPreview exhibits (the Kanban and the
                                per-counsel table) in a compact seat; every other
                                exhibit stays the REAL capture in the sheet
                                chrome, with the presence overlay and the expand
                                affordance. */}
                            {/* The exhibit itself — keyed by src so paging
                                cross-fades (the sheet chrome and the chips
                                stay put); the stage switch fades both
                                columns via the stage key above. */}
                            {exhibit.preview ? (
                                <figure key={`shot-${exhibit.src}`} className="animate-fade-in">
                                    <div className="vg-shot">
                                        <div className="relative" style={{ containerType: 'inline-size', aspectRatio: '4 / 3' }}>
                                            <TaskBoardPreview view={exhibit.preview} compact />
                                            <Button
                                                variant="bare"
                                                onClick={() => openLightboxAt(exhibit.src)}
                                                aria-label={`Expand the ${exhibit.label} view — open the full gallery`}
                                                className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border border-slate-200 bg-white/95 text-[#1E3A8A] hover:border-[#1E3A8A] hover:bg-[#1E3A8A]/10 shadow-sm transition-all active:scale-[0.98]"
                                            >
                                                <ArrowsExpandIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                                Expand
                                            </Button>
                                        </div>
                                    </div>
                                    <figcaption className="sr-only">{exhibit.alt}</figcaption>
                                </figure>
                            ) : (
                                <div key={`shot-${exhibit.src}`} className="animate-fade-in">
                                    <VegaAppShot
                                        src={exhibit.src}
                                        alt={exhibit.alt}
                                        label={exhibit.label}
                                        onSignup={onSignup}
                                        onExpand={() => openLightboxAt(exhibit.src)}
                                        collab={exhibit.src !== '/assets/landing/app/editor-r81.jpg'}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* R78 (owner spec): the See All action — the full app-view
                    gallery in page order, opened at the current stage's
                    exhibit. ui/Button (the ADR-0004 ratchet). */}
                <div className="mt-10 md:mt-12 flex" data-vg-reveal>
                    <Button
                        variant="bare"
                        onClick={() => openLightboxAt(exhibit.src)}
                        aria-label="See all app views — open the full gallery"
                        className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-sm font-semibold border border-[#1E3A8A]/25 bg-white text-[#1E3A8A] hover:border-[#1E3A8A] hover:bg-[#1E3A8A]/10 transition-all duration-200 active:scale-[0.98]"
                    >
                        <ArrowsExpandIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        See All
                    </Button>
                </div>
            </div>

            {/* R69: the expanded gallery — every exhibit one click away,
                ←/→/Escape on the keys. R78: the walk is PAGE_GROUPS — the
                app's own page order under the visible "App views" label. */}
            {lightbox !== null && (
                <AppShotLightbox
                    groups={PAGE_GROUPS}
                    index={lightbox}
                    onNavigate={setLightbox}
                    onClose={() => setLightbox(null)}
                    onSignup={onSignup}
                />
            )}
        </section>
    );
};
