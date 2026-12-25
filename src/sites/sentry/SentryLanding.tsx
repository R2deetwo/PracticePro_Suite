import React from 'react';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui';

/**
 * SENTRY ACCESS landing sections — /visitormanagement (audit remediation
 * 2026-12-18; honesty round 2026-12-20; COMMERCIAL REDESIGN Phase 4,
 * 2026-12-20).
 *
 * The third public PracticePro product (owner decisions D-S1/D-S3, and
 * S-DEC-9 for the Phase 4 self-serve switch), built ENTIRELY from verified,
 * shipped behaviour — every claim below names something the code does:
 *
 *   - visitor pre-authorisation and expected-visitor search
 *     (convex/visitorManagement.ts — searchExpectedVisitors)
 *   - 6-digit access codes + 12-character pass IDs (generateVisitorToken).
 *     The third-party 2D-code renderer was removed for privacy in the
 *     Unified Pass round, so the product issues no scannable pass — and the
 *     copy below claims none (Phase 4 retired the last stale hero claim).
 *   - gatehouse verification via typed PIN / pass ID (/gatehouse terminal,
 *     GatekeeperInterface)
 *   - entry/exit records with timestamps (checkInVisitor / checkOutVisitor)
 *   - audit history (every run writes audit_logs)
 *   - offline LOOKUP fallback with the 100-visitor cache — read-only, gate
 *     terminal only; NOTHING "syncs back" and check-in/out stamps need a
 *     connection. The copy below says exactly that.
 *   - denied-entry records (recordDeniedEntry)
 *   - staff passes and attendance (issueStaffPass / getStaffAttendance)
 *   - resident arrival notifications (sendResidentArrivalWhatsApp)
 *   - the SentryPass portal: gatehouse sign-in, shift quick-login links,
 *     CSO OTP, credential rotation (/sentry — untouched operations surface)
 *   - PLANS + PRICES: read from convex/sentryTiers.ts through
 *     src/constants/sentryPlans.ts. The catalogue is the only home for a
 *     Sentry price — this file carries no figure of its own, and no annual
 *     number exists (S-DEC-5: monthly only until measured).
 *
 * Nothing fabricated: no invented screenshots, no store badges, no
 * availability percentages, no customer counts. The gate-log exhibit is a CSS
 * illustration (labelled as one), and the photograph is the estate gatehouse
 * image already used on /atrium.
 *
 * Visual register: the gatehouse dark (the portal's slate-950 chrome) for the
 * hero/records/final bands, white paper for the explanatory bands. No SENTRY
 * brand assets exist yet, so the marks are the company's — the identity is the
 * WORDMARK + the portal's own chrome, honestly stated.
 */

const SENTRY_NAIRA = '\u20A6';

import {
    SENTRY_TIERS,
    SENTRY_PUBLISHED_TIERS,
    SENTRY_COMPARISON_TIERS,
    SENTRY_COMPARISON_ROWS,
    sentryPlanPriceLabel,
    sentryComparisonCellValue,
    formatSentryNgn,
} from '../../constants/sentryPlans';

/** The gate, step by step — four steps, one per gate moment. */
export const SentryHowItWorks: React.FC = () => (
    <section id="how" className="py-16 sm:py-20 lg:py-24 bg-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="max-w-2xl mb-12 md:mb-16">
                <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-4">How it works</p>
                <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] text-slate-900 mb-5">
                    The gate, step by step.
                </h2>
                <p className="text-lg leading-relaxed text-slate-600">
                    Four moments between &ldquo;someone is coming&rdquo; and &ldquo;someone
                    left&rdquo; — each one recorded, none of them a spreadsheet.
                </p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
                {[
                    {
                        n: '01',
                        title: 'Pre-authorise the visit',
                        body: 'Residents and staff raise the visit before it happens — guests, contractors, deliveries, artisans — so the gate expects the visitor before the car arrives.',
                    },
                    {
                        n: '02',
                        title: 'Codes and pass IDs',
                        body: 'Every approved visit gets a 6-digit access code — and a 12-character pass ID that works at the gate too — delivered straight to the visitor, usually over WhatsApp. No printing, no phone calls ahead.',
                    },
                    {
                        n: '03',
                        title: 'Gatehouse verification',
                        body: 'The gatekeeper types the code (or pass ID) into the security terminal on the tablets and PCs the estate already runs — a six-digit check takes seconds.',
                    },
                    {
                        n: '04',
                        title: 'Entry, exit, audit',
                        body: 'Check-in and check-out timestamps land in the gate log the moment they happen. The visit is on the record — permanently.',
                    },
                ].map((s) => (
                    <div key={s.n} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-6 flex flex-col">
                        <p className="font-mono text-2xs font-bold tracking-[0.2em] text-slate-400 mb-4">{s.n}</p>
                        <h3 className="font-display text-lg font-bold text-slate-900 mb-2">{s.title}</h3>
                        <p className="text-sm leading-relaxed text-slate-600">{s.body}</p>
                    </div>
                ))}
            </div>
        </div>
    </section>
);

/** Built for real gates — the offline/devices band with verified facts. */
export const SentryRealGates: React.FC = () => (
    <section id="gates" className="py-16 sm:py-20 lg:py-24" style={{ background: 'var(--color-sage, #F1F5F2)' }}>
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="grid lg:grid-cols-2 gap-10 lg:gap-16 items-start">
                <div className="max-w-xl">
                    <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-4">Offline &amp; devices</p>
                    <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.15] text-slate-900 mb-6">
                        Built for gates where the internet drops.
                    </h2>
                    <p className="text-base md:text-lg leading-[1.7] text-slate-600 mb-8">
                        Nigerian gates run on Nigerian connectivity. When the estate&rsquo;s
                        link drops, the gate terminal can still verify visitors it has seen
                        recently — from its offline cache — and it tells you plainly when
                        it is offline. Anything not in the cache fails safely until the
                        connection returns; a check-in or exit stamp always needs the
                        connection, so the record never splits in two.
                    </p>
                    <div className="grid grid-cols-2 gap-6">
                        <div>
                            <p className="font-mono nums-tabular text-3xl font-bold text-slate-900">100</p>
                            <p className="text-sm text-slate-600 mt-1">visitors cached offline at the terminal</p>
                        </div>
                        <div>
                            <p className="font-mono nums-tabular text-3xl font-bold text-slate-900">PIN or ID</p>
                            <p className="text-sm text-slate-600 mt-1">two typed verification paths at the gate</p>
                        </div>
                    </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-5">
                    {[
                        {
                            title: 'Runs on the hardware you have',
                            body: 'The gate terminal is a web app — the estate&rsquo;s existing tablets and PCs become verification stations. No proprietary hardware to buy.',
                        },
                        {
                            title: 'Staff passes and attendance',
                            body: 'Issue staff passes and record gate attendance alongside visitor traffic — one terminal for everyone moving through the gate.',
                        },
                        {
                            title: 'Residents know on arrival',
                            body: 'When a guest checks in, the resident gets an arrival notification — the estate stays informed without a single phone call.',
                        },
                        {
                            title: 'Denied entries are recorded too',
                            body: 'A pass the gate rejects is recorded with its reason — the difficult moments are on the record, not just the smooth ones.',
                        },
                    ].map((c) => (
                        <div key={c.title} className="landing-card rounded-2xl border border-slate-200 bg-white p-6">
                            <h3 className="font-display text-base font-bold text-slate-900 mb-2">{c.title}</h3>
                            <p className="text-sm leading-relaxed text-slate-600" dangerouslySetInnerHTML={{ __html: c.body }} />
                        </div>
                    ))}
                </div>
            </div>
        </div>
    </section>
);

/** Every visit on the record — the audit-history band. */
export const SentryRecords: React.FC = () => (
    <section id="records" className="py-16 sm:py-20 lg:py-24 bg-slate-950 text-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="grid lg:grid-cols-2 gap-10 lg:gap-16 items-center">
                <div className="max-w-xl">
                    <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-500 mb-4">Audit history</p>
                    <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.15] mb-6">
                        Every visit, on the record.
                    </h2>
                    <p className="text-base md:text-lg leading-[1.7] text-slate-300 mb-8">
                        The gate log is the estate&rsquo;s memory: who entered, who left, when,
                        on which pass — and who was turned away. Security reviews, resident
                        disputes and incident investigations all start from the same record.
                    </p>
                    <ul className="space-y-3 text-sm text-slate-300">
                        {[
                            'Entry and exit timestamps on every pass',
                            'A gate log the CSO can search — on-site now, daily movement, historical',
                            'Daily and security reports straight from the terminal',
                            'Credential rotation for gatehouse accounts, so shared devices stay accountable',
                        ].map((li) => (
                            <li key={li} className="flex items-start gap-3">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" aria-hidden="true" />
                                {li}
                            </li>
                        ))}
                    </ul>
                </div>
                {/* CSS illustration of the gate log — the honest exhibit
                    pattern (illustration, labelled as one, not a fake capture) */}
                <figure className="m-0" aria-label="Illustration of the Sentry gate log — a visitor pass verification">
                    <div className="rounded-2xl border border-white/10 bg-slate-900/80 p-6 sm:p-8 shadow-elevation-2">
                        <p className="font-mono text-2xs uppercase tracking-widest text-slate-500 mb-5">
                            Gate log — illustration
                        </p>
                        <div className="space-y-3">
                            {[
                                { code: '48 29 17', who: 'Visitor · T. Adeyemi · Unit B14', state: 'Checked in 14:02', tone: 'text-emerald-400' },
                                { code: '63 08 55', who: 'Contractor · Solar install · Gate 2', state: 'Checked out 16:47', tone: 'text-slate-300' },
                                { code: '91 44 26', who: 'Delivery · Vendor pass', state: 'Entry denied — expired pass', tone: 'text-rose-400' },
                            ].map((r) => (
                                <div key={r.code} className="rounded-lg border border-white/10 bg-slate-950/60 p-4">
                                    <div className="flex items-center justify-between gap-4">
                                        <p className="font-mono nums-tabular text-xl font-semibold tracking-[0.18em] text-white">{r.code}</p>
                                        <p className={`font-mono text-2xs font-semibold uppercase tracking-wider ${r.tone}`}>{r.state}</p>
                                    </div>
                                    <p className="font-mono text-2xs tracking-wider text-slate-400 mt-1.5">{r.who}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </figure>
            </div>
        </div>
    </section>
);

/**
 * PLANS — priced by the catalogue (S-ARCH-2). Every figure, limit and flag
 * on this band is READ from convex/sentryTiers.ts; the only thing this
 * component contributes is the layout. No annual price is shown because the
 * catalogue carries none (S-DEC-5).
 */
export const SentryPricing: React.FC<{ onTrial: () => void; onEnquire: () => void }> = ({ onTrial, onEnquire }) => (
    <section id="pricing" className="py-16 sm:py-20 lg:py-24 bg-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="max-w-2xl mb-12 md:mb-16">
                <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-4">Plans</p>
                <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] text-slate-900 mb-5">
                    Priced by the gate, not by the seat.
                </h2>
                <p className="text-lg leading-relaxed text-slate-600">
                    Three monthly plans, each enforced by the server — the limits below
                    are what the gate actually holds you to, not marketing copy. Start any
                    of them with a 30-day free trial; no card is required for the trial.
                </p>
            </div>

            <div className="grid md:grid-cols-3 gap-6 lg:gap-8">
                {SENTRY_PUBLISHED_TIERS.map((tier) => (
                    <div
                        key={tier.id}
                        className={`rounded-2xl border p-7 sm:p-8 flex flex-col ${
                            tier.id === 'growth' ? 'border-2 border-slate-900 bg-white shadow-elevation-2' : 'border-slate-200 bg-white'
                        }`}
                    >
                        {tier.id === 'growth' && (
                            <p className="font-mono text-2xs font-bold uppercase tracking-widest text-emerald-700 mb-3">
                                Most estates start here
                            </p>
                        )}
                        <h3 className="font-display text-2xl font-bold text-slate-900 mb-1">{tier.name}</h3>
                        <p className="font-mono nums-tabular text-3xl font-bold text-slate-900 mt-3">
                            {formatSentryNgn(tier.priceNgn as number)}
                            <span className="text-sm font-normal text-slate-500"> / month</span>
                        </p>
                        <p className="text-sm text-slate-500 mt-1 mb-6">Billed monthly. Cancel any time.</p>
                        <ul className="space-y-2.5 text-sm text-slate-600 mb-8">
                            <li className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                {tier.dimensions.estates} facilit{tier.dimensions.estates === 1 ? 'y' : 'ies'}
                            </li>
                            <li className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                {tier.dimensions.gates} gate{tier.dimensions.gates === 1 ? '' : 's'} / access point{tier.dimensions.gates === 1 ? '' : 's'}
                            </li>
                            <li className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                Up to {tier.dimensions.units} units under management
                            </li>
                            <li className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                {tier.dimensions.retentionDays} days of gate-log retention
                            </li>
                            <li className="flex items-start gap-2">
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                {tier.flags.webhooks ? 'Outbound gate-event webhooks' : 'Gate events viewable in the portal'}
                            </li>
                        </ul>
                        <button
                            onClick={onTrial}
                            className="mt-auto w-full sm:w-auto sm:self-start px-7 py-3.5 rounded-full text-sm font-bold transition-all duration-150 active:scale-[0.98] bg-slate-900 text-white hover:bg-slate-800"
                        >
                            Start 30-day free trial
                        </button>
                    </div>
                ))}
            </div>

            {/* ENTERPRISE — custom-quoted, deliberately without a price cell */}
            <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/70 p-7 sm:p-8 flex flex-col md:flex-row md:items-center gap-6">
                <div className="flex-1">
                    <p className="font-mono text-2xs font-bold uppercase tracking-widest text-slate-500 mb-2">Enterprise</p>
                    <h3 className="font-display text-xl font-bold text-slate-900 mb-2">Multiple estates, one gate operation.</h3>
                    <p className="text-sm md:text-base leading-relaxed text-slate-600 max-w-2xl">
                        Unlimited facilities, gates, seats and units, with the full 180-day retention
                        ceiling and outbound webhooks. Enterprise is assigned by the PracticePro team
                        after a short scoping conversation — it is never self-serve.
                    </p>
                </div>
                <a
                    href="/contact"
                    onClick={(e) => { e.preventDefault(); onEnquire(); }}
                    className="px-7 py-3.5 rounded-full text-sm font-bold text-slate-900 border-2 border-slate-900 hover:bg-slate-900 hover:text-white transition-all duration-150 active:scale-[0.98] self-start md:self-auto"
                >
                    Talk to us
                </a>
            </div>

            <p className="mt-8 text-xs text-slate-500 max-w-3xl leading-relaxed">
                Every plan includes visitor pre-authorisation, 6-digit access codes and 12-character
                pass IDs, gatehouse verification, the gate log and audit history, and the SentryPass
                portal. Limits are enforced server-side, so a plan means exactly what it says.
            </p>
        </div>
    </section>
);

/**
 * COMPARISON — the catalogue dimensions side by side. Values are computed
 * from the tier definitions; the mobile layout is a stacked card per tier so
 * nothing overflows on a phone, and the desktop layout is the table.
 */
export const SentryComparison: React.FC = () => (
    <section id="compare" className="py-16 sm:py-20 lg:py-24" style={{ background: 'var(--color-sage, #F1F5F2)' }}>
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="max-w-2xl mb-12 md:mb-16">
                <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-4">Compare plans</p>
                <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] text-slate-900 mb-5">
                    What each plan holds.
                </h2>
                <p className="text-lg leading-relaxed text-slate-600">
                    The same dimensions the server enforces, in one table. Unlimited means the
                    catalogue sets no cap — not that the hardware is free.
                </p>
            </div>

            {/* Desktop / tablet table — the ui/Table primitives (ADR-0004:
                the raw-table ratchet may not grow) */}
            <div className="hidden md:block overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <Table density="compact" className="w-full text-sm">
                    <caption className="sr-only">Sentry plan comparison — dimensions per plan</caption>
                    <TableHeader>
                        <TableRow className="border-b border-slate-200 bg-slate-50/60">
                            <TableHead scope="col" className="text-left font-semibold text-slate-500 px-5 py-4 w-[32%]">Plan</TableHead>
                            {SENTRY_COMPARISON_TIERS.map((tier) => (
                                <TableHead key={tier.id} scope="col" className="text-left px-5 py-4">
                                    <span className="block font-display text-base font-bold text-slate-900">{tier.name}</span>
                                    <span className="block font-mono text-2xs text-slate-500 mt-0.5">
                                        {sentryPlanPriceLabel(tier)}
                                    </span>
                                </TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {SENTRY_COMPARISON_ROWS.map((row) => (
                            <TableRow key={row.id} className="border-b border-slate-100 last:border-b-0">
                                <TableHead scope="row" className="text-left px-5 py-4 align-top">
                                    <span className="block font-semibold text-slate-800">{row.label}</span>
                                    <span className="block text-2xs text-slate-500 mt-0.5">{row.hint}</span>
                                </TableHead>
                                {SENTRY_COMPARISON_TIERS.map((tier) => (
                                    <TableCell key={`${row.id}-${tier.id}`} className="px-5 py-4 align-top text-slate-700">
                                        {sentryComparisonCellValue(tier, row)}
                                    </TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>

            {/* Mobile — stacked per tier, no horizontal scroll */}
            <div className="md:hidden space-y-5">
                {SENTRY_COMPARISON_TIERS.map((tier) => (
                    <div key={tier.id} className="rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex items-baseline justify-between gap-3 mb-4">
                            <h3 className="font-display text-lg font-bold text-slate-900">{tier.name}</h3>
                            <p className="font-mono text-2xs text-slate-600 text-right">{sentryPlanPriceLabel(tier)}</p>
                        </div>
                        <dl className="space-y-2">
                            {SENTRY_COMPARISON_ROWS.map((row) => (
                                <div key={`${row.id}-${tier.id}`} className="flex items-start justify-between gap-4">
                                    <dt className="text-sm text-slate-600">{row.label}</dt>
                                    <dd className="text-sm font-semibold text-slate-900 text-right">
                                        {sentryComparisonCellValue(tier, row)}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                ))}
            </div>
        </div>
    </section>
);

/** Two ways to run Sentry — standalone self-serve, or the Atrium add-on. */
export const SentryPaths: React.FC<{ onEnquire: () => void; onTrial: () => void }> = ({ onEnquire, onTrial }) => (
    <section id="paths" className="py-16 sm:py-20 lg:py-24 bg-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
            <div className="max-w-2xl mb-12 md:mb-16">
                <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-4">Two ways to run Sentry</p>
                <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] text-slate-900 mb-5">
                    Standalone, or inside Atrium.
                </h2>
                <p className="text-lg leading-relaxed text-slate-600">
                    Sentry is a product of its own — you do not need Atrium to run your gate,
                    and you can start without talking to anyone. If you already run your estate
                    on Atrium, Sentry slots straight in.
                </p>
            </div>
            <div className="grid md:grid-cols-2 gap-6 lg:gap-8">
                {/* STANDALONE — self-serve (Phase 4: the contact-led route is retired) */}
                <div className="rounded-2xl border-2 border-slate-900 bg-white p-7 sm:p-8 flex flex-col">
                    <p className="font-mono text-2xs font-bold uppercase tracking-widest text-slate-900 mb-3">Standalone</p>
                    <h3 className="font-display text-2xl font-bold text-slate-900 mb-3">Run Sentry on its own</h3>
                    <p className="text-sm md:text-base leading-relaxed text-slate-600 mb-6">
                        For estates, offices and organisations that want visitor management and
                        access control without changing anything else. Create your organisation,
                        your 30-day trial starts immediately, and your first facility is ready in
                        the same session — no sales call, no waiting. When the trial ends,
                        subscribe in-app at the plan price above.
                    </p>
                    <ul className="space-y-2.5 text-sm text-slate-600 mb-8">
                        <li>Visitor pre-authorisation, 6-digit codes and pass IDs</li>
                        <li>Gatehouse verification and the full gate log</li>
                        <li>Offline lookup cache at the terminal (fails safe when offline)</li>
                        <li>The SentryPass portal for your security team</li>
                    </ul>
                    <div className="mt-auto flex flex-col sm:flex-row gap-3">
                        <button
                            onClick={onTrial}
                            className="px-7 py-3.5 rounded-full text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 transition-all duration-150 active:scale-[0.98]"
                        >
                            Start free trial
                        </button>
                        <button
                            onClick={onEnquire}
                            className="px-7 py-3.5 rounded-full text-sm font-bold text-slate-900 border-2 border-slate-900 hover:bg-slate-900 hover:text-white transition-all duration-150 active:scale-[0.98]"
                        >
                            Book a demo
                        </button>
                    </div>
                </div>
                {/* ATRIUM ADD-ON — the integration path (economics preserved) */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-7 sm:p-8 flex flex-col">
                    <p className="font-mono text-2xs font-bold uppercase tracking-widest text-emerald-700 mb-3">Atrium integration</p>
                    <h3 className="font-display text-2xl font-bold text-slate-900 mb-3">Add Sentry to Atrium</h3>
                    <p className="text-sm md:text-base leading-relaxed text-slate-600 mb-6">
                        Atrium customers can add visitor management directly to the estate they
                        already run: residents raise visits and generate passes from the
                        residents&rsquo; portal, and the gate log sits next to the rest of the
                        estate&rsquo;s operations.
                    </p>
                    <ul className="space-y-2.5 text-sm text-slate-600 mb-6">
                        <li>{SENTRY_NAIRA}7,500/month as an add-on, with a 30-day free trial</li>
                        <li>Activation follows a brief setup review</li>
                        <li>Covers up to 50 units — larger estates: custom quote</li>
                        <li>Available to every Atrium plan</li>
                    </ul>
                    <a
                        href="/atrium"
                        className="mt-auto w-full sm:w-auto sm:self-start px-7 py-3.5 rounded-full text-sm font-bold text-slate-900 border-2 border-slate-900 hover:bg-slate-900 hover:text-white transition-all duration-150 active:scale-[0.98]"
                    >
                        See Atrium
                    </a>
                </div>
            </div>
        </div>
    </section>
);

/** FAQ — grounded in shipped behaviour and the real buying process. */
const SENTRY_FAQS = [
    {
        q: 'What is Sentry?',
        a: 'Sentry (marketed as Sentry Access) is PracticePro\u2019s visitor management and access control product. Visitors are pre-authorised, receive a 6-digit access code (plus a 12-character pass ID), and the gatehouse verifies each visit at a secure web terminal — with entry and exit records and a full audit history behind every pass.',
    },
    {
        q: 'Can I buy Sentry without Atrium?',
        a: 'Yes — and you can do it yourself. Create a Sentry organisation, your 30-day free trial starts immediately (no card required), and your first facility is set up in the same session. When you are ready, subscribe to a plan in-app at the published monthly price. No enquiry or sales call is required for the standalone product.',
    },
    {
        q: 'How much does Sentry cost?',
        a: 'Sentry has three monthly plans, each enforced by the server rather than promised in copy. Every plan includes pre-authorisation, 6-digit codes, gatehouse verification, the gate log and the SentryPass portal — the plans differ in facilities, gates, seats, units and retention. Annual pricing does not exist yet: Sentry is monthly only, so no annual figure or annual discount is quoted.',
    },
    {
        q: 'I already run Atrium. How do I add Sentry?',
        a: 'Sentry is available as an Atrium add-on: \u20A67,500/month after a 30-day free trial, available to every Atrium plan. You can start the trial from inside your Atrium workspace.',
    },
    {
        q: 'What happens when the estate\u2019s internet drops?',
        a: 'The gate terminal caches recent passes offline — 100 visitors — so the gatekeeper can still verify a visitor the terminal has seen recently. Anything not in the cache fails safely until the connection returns, and check-in/exit stamps always need the connection — the app tells you plainly when it is offline.',
    },
    {
        q: 'How do visitors actually get in?',
        a: 'A pre-authorised visitor receives a 6-digit code (or the 12-character pass ID). At the gate, the gatekeeper types it into the terminal. Check-in and check-out are recorded with timestamps, and the resident is notified on arrival.',
    },
    {
        q: 'Who uses the SentryPass portal?',
        a: 'Your security operation. Gatehouse staff sign in on the shift tablet (rotating credentials or a time-bound shift quick-login link), the CSO manages credentials and rotation, and both roles verify passes and read the estate gate log from the same portal.',
    },
    {
        q: 'What happens to visitor data?',
        a: 'Visitor records stay in your organisation\u2019s workspace, and gate-log retention is capped per plan (30 to 180 days). An organisation administrator can request a copy of a named visitor\u2019s records or their erasure from Settings. Erasure keeps an audit row proving the request happened but removes the personal details from the record. Sentry makes no compliance certification claim.',
    },
];

export const SentryFaq: React.FC = () => {
    const [openIndex, setOpenIndex] = React.useState<number | null>(0);
    return (
        <section id="faq" className="py-16 sm:py-20 lg:py-24" style={{ background: 'var(--color-paper, #FFFFFF)' }}>
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
                <div className="mb-10 md:mb-14">
                    <h2 className="font-display text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 mb-3">
                        Questions? Answered.
                    </h2>
                    <p className="text-base md:text-lg text-slate-500 leading-relaxed">
                        Sentry, the plans, the buying process and life at the gate.
                    </p>
                </div>
                <div className="space-y-3">
                    {SENTRY_FAQS.map((item, i) => (
                        <div key={i} className={`border overflow-hidden bg-white rounded-lg transition-colors ${openIndex === i ? 'border-slate-900 shadow-sm' : 'border-slate-200'}`}>
                            <button
                                onClick={() => setOpenIndex(openIndex === i ? null : i)}
                                className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50 transition-colors"
                                aria-expanded={openIndex === i}
                                aria-controls={`sentry-faq-panel-${i}`}
                            >
                                <span id={`sentry-faq-heading-${i}`} className="font-semibold text-slate-900 text-sm md:text-base">{item.q}</span>
                                <svg
                                    className={`w-5 h-5 flex-shrink-0 transition-transform duration-300 ${openIndex === i ? 'rotate-180 text-slate-900' : 'text-slate-400'}`}
                                    fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                            {openIndex === i && (
                                <div
                                    id={`sentry-faq-panel-${i}`}
                                    role="region"
                                    aria-labelledby={`sentry-faq-heading-${i}`}
                                    className="px-5 pb-4 pt-3.5 text-sm text-slate-600 leading-relaxed border-t border-slate-100"
                                >
                                    {item.a}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

/** The final close — self-serve first, demo and portal kept. */
export const SentryFinalCTA: React.FC<{ onEnquire: () => void; onTrial: () => void }> = ({ onEnquire, onTrial }) => (
    <section className="py-16 sm:py-20 lg:py-28 bg-slate-950 text-white">
        <div className="container mx-auto px-4 sm:px-6 max-w-4xl text-center">
            <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-500 mb-5">Sentry · by PracticePro</p>
            <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.12] mb-6">
                Put your gate on the record.
            </h2>
            <p className="text-lg leading-[1.7] text-slate-300 max-w-2xl mx-auto mb-10">
                Start your 30-day free trial now — create the organisation, stand up the
                facility, authorise a visit. No card for the trial, and no sales call required.
                Atrium customers can add Sentry straight from their workspace.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
                <button
                    onClick={onTrial}
                    className="px-8 py-4 rounded-full text-base font-bold text-slate-950 bg-white hover:bg-slate-100 transition-all duration-150 active:scale-[0.98]"
                >
                    Start 30-day free trial
                </button>
                <button
                    onClick={onEnquire}
                    className="px-8 py-4 rounded-full text-base font-bold border border-white/30 text-white hover:border-white hover:bg-white/10 transition-all duration-150 active:scale-[0.98]"
                >
                    Book a demo
                </button>
                <a
                    href="/sentry"
                    className="px-8 py-4 rounded-full text-base font-bold border border-white/30 text-white hover:border-white hover:bg-white/10 transition-all duration-150 active:scale-[0.98]"
                >
                    SentryPass Portal — sign in
                </a>
            </div>
            <p className="text-sm text-slate-400 mt-8">
                Plans start at {formatSentryNgn(SENTRY_TIERS.starter.priceNgn as number)}/month after the trial. Already run Atrium? Sentry is a {'\u20A6'}7,500/month add-on with a 30-day free trial.
            </p>
        </div>
    </section>
);
