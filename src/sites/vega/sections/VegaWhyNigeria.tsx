import React from 'react';

/**
 * VegaWhyNigeria — R56: "Built for Nigerian practice", the differentiator
 * band. One section carries what used to be three deep-dives plus the ALOA
 * exhibit:
 *
 *   - VegaCourtRules  — "The firm diary that keeps itself": the Court
 *     Rules Agent computing deadlines under each state's Civil Procedure
 *     Rules, the chronology it keeps, the 7 · 3 · 1 reminder cadence.
 *   - VegaRegulatory  — "Stop manual statutory checks. Cross-reference
 *     every draft": the Compliance engine's exact section citations
 *     (CAMA 2020, Labour Act, FCCPA 2018, Lagos Tenancy Law).
 *   - VegaAIDrafting  — ALOA, the AI copilot: the running workspace and
 *     the draw-out, in real captures.
 *
 * 2026-12-12 — the taste elevation (the same pass the Atrium page
 * received): the uniform three-card row read as a template. The section
 * now composes as a CHAMBERS DOCKET — the Court Rules Agent leads as the
 * dominant column with its computation ledger as a structured exhibit
 * (the recorded event, the computed window and the rule cited on every
 * entry — demo data under the page's quiet Preview chip), and the two
 * supporting pillars sit as ruled entries beside it. Owner copy kept
 * verbatim; only the composition changed.
 *
 * Light ruled surfaces on the white ground: delicate slate rules,
 * indigo interactive accents, navy headline accents (R56 palette).
 */

const LEDGER_ROWS: Array<{
    event: string;
    detail: string;
    window: string;
    cite: string;
}> = [
    {
        event: 'Originating process served',
        detail: 'Recorded against the matter, 12 May',
        window: 'Response window computed',
        cite: 'Lagos · HCCPR 2019',
    },
    {
        event: 'Motion on notice filed',
        detail: 'Chronology updated, 28 May',
        window: 'Return date recorded',
        cite: 'FCT · rule cited on entry',
    },
    {
        event: 'Hearing listed',
        detail: 'Court 3, 17 Jun',
        window: 'Reminder cadence armed',
        cite: '7 · 3 · 1 · WhatsApp',
    },
    {
        event: 'Notice of appeal',
        detail: 'Filed against judgment, 02 Jul',
        window: 'Appellate period computed',
        cite: 'Appellate · rule cited on entry',
    },
];

const SUPPORT_PILLARS = [
    {
        id: 'regulatory',
        kicker: 'The compliance engine',
        title: 'Stop manual statutory checks. Cross-reference every draft.',
        body: 'The compliance engine runs deterministic checks on every draft — jurisdiction routing, limitation periods, frontloading and signature requirements — and verifies citations against the legal corpus, returning “unverifiable” rather than a guess when a source is not yet in it. Included with the Enterprise plan.',
        points: [
            'Jurisdiction routing · limitation periods · frontloading · signature compliance',
            'Citation checks against the legal corpus — no invented sections',
            'Included with the Enterprise plan.',
        ],
    },
    {
        id: 'aloa',
        kicker: 'ALOA — AI copilot',
        title: 'ALOA — the AI copilot, in the running workspace.',
        body: 'Powered by ALOA, built for Nigerian law: the deadline computer, the drafting studio and the research desk — one copilot that already knows the matter, locus classicus and all. Client data never trains a model.',
        points: [
            'The deadline computer',
            'The drafting studio',
            'The draw-out — ALOA thinking through a problem',
        ],
    },
];

export const VegaWhyNigeria: React.FC = () => (
    <section
        id="why-nigeria"
        aria-labelledby="vega-why-heading"
        className="py-20 md:py-28 bg-white border-t border-slate-200/70"
    >
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            {/* Section head — R80: the eyebrow pill is gone (owner: "The
                next pill is built for Nigerian practice. Get rid of that
                pill."), the heading leads. */}
            <div className="max-w-3xl mb-10 md:mb-14" data-vg-reveal>
                <h2
                    id="vega-why-heading"
                    className="font-display text-3xl md:text-4xl lg:text-5xl font-semibold leading-[1.12] tracking-tight text-slate-900 mb-5"
                >
                    The rules are Nigerian.{' '}
                    <span className="text-[#1E3A8A]">So is the system.</span>
                </h2>
                <p className="text-base md:text-lg leading-[1.75] text-slate-600">
                    Generic practice tools stop at matter lists. Vega carries the
                    statutes, the court rules and the naira — the instruments, in miniature.
                </p>
            </div>

            {/* The chambers docket — the Court Rules Agent leads with its
                computation ledger; the two supporting pillars sit as ruled
                entries beside it (no uniform card row). */}
            <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 lg:items-start">
                {/* ── The dominant pillar: the Court Rules Agent ── */}
                <div className="lg:col-span-7" data-vg-reveal style={{ '--vg-d': '90ms' } as React.CSSProperties}>
                    <p className="font-mono text-2xs font-medium uppercase tracking-[0.18em] text-indigo-600 mb-3">
                        The Court Rules Agent
                    </p>
                    <h3 className="font-display text-2xl md:text-3xl font-semibold leading-[1.2] tracking-tight text-slate-900 mb-4">
                        The firm diary that keeps itself.
                    </h3>
                    <p className="text-sm md:text-[15px] leading-[1.75] text-slate-600 mb-7">
                        For every matter, the Court Rules Agent cites the governing Civil
                        Procedure Rules of the matter’s state — all 36 states and the FCT.
                        Record the service of a process and the filing and response windows
                        are computed under the matter’s court — built-in for the Lagos, FCT
                        and Federal High Courts and the appellate periods, one manual entry
                        for any other court — with the rule cited on every entry, and a
                        provisional chronology kept updated as filings land and dates move.
                        Every computed period asks you to confirm your division’s practice
                        before you rely on it. Reminders fire on the
                        7 · 3 · 1 cadence to assigned counsel, by WhatsApp.
                    </p>

                    {/* The computation ledger — the agent's own surface, in
                        miniature: the recorded event, the computed window,
                        the rule cited on every entry. Demo chronology under
                        the page's quiet Preview chip. */}
                    <figure className="m-0">
                        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                            {/* Card head — the matter strip. */}
                            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-200/80 bg-slate-50/70">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="font-mono text-2xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                                        Adeyemi v. Larra Ltd.
                                    </span>
                                </div>
                                <span className="flex-shrink-0 inline-flex items-center gap-1.5">
                                    <span className="font-mono text-2xs font-semibold uppercase tracking-[0.14em] text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-full px-2.5 py-0.5">
                                        Preview
                                    </span>
                                </span>
                            </div>
                            {/* The entries — the recorded event, the computed
                                window, the rule cited. */}
                            <ul className="divide-y divide-slate-200/80">
                                {LEDGER_ROWS.map((r) => (
                                    <li
                                        key={r.event}
                                        className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4"
                                    >
                                        <div className="min-w-0 sm:w-[38%]">
                                            <p className="text-[13px] font-semibold leading-snug text-slate-900">
                                                {r.event}
                                            </p>
                                            <p className="font-mono text-2xs tracking-wide text-slate-400 mt-0.5">
                                                {r.detail}
                                            </p>
                                        </div>
                                        <div className="min-w-0 flex-1 flex items-center justify-between gap-3">
                                            <p className="text-[13px] leading-snug text-slate-700">
                                                <span className="inline-block h-1.5 w-1.5 rounded-full bg-indigo-500 mr-2 align-middle" aria-hidden="true" />
                                                {r.window}
                                            </p>
                                            <span className="flex-shrink-0 font-mono text-2xs font-medium tracking-wide text-slate-500 bg-slate-100 border border-slate-200 rounded-full px-2.5 py-1">
                                                {r.cite}
                                            </span>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                            {/* The cadence strip — the 7 · 3 · 1 reminders. */}
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-5 py-3 border-t border-slate-200/80 bg-slate-50/70">
                                <span className="font-mono text-2xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                                    Reminders
                                </span>
                                <span className="flex items-center gap-1.5">
                                    {['7 days', '3 days', '1 day'].map((d) => (
                                        <span
                                            key={d}
                                            className="font-mono text-2xs font-semibold tracking-wide text-indigo-700 bg-white border border-indigo-200 rounded-full px-2.5 py-1"
                                        >
                                            {d}
                                        </span>
                                    ))}
                                </span>
                                <span className="text-2xs text-slate-500">
                                    before each hearing
                                </span>
                            </div>
                        </div>
                        <figcaption className="sr-only">
                            The Court Rules Agent's chronology — recorded events, computed
                            windows and the rule cited on every entry (demo matter).
                        </figcaption>
                    </figure>
                </div>

                {/* ── The supporting pillars — ruled entries, no boxes ── */}
                <div className="lg:col-span-5 lg:border-l lg:border-slate-200/80 lg:pl-10 xl:pl-12 divide-y divide-slate-200/80" data-vg-reveal style={{ '--vg-d': '200ms' } as React.CSSProperties}>
                    {SUPPORT_PILLARS.map((p) => (
                        <div key={p.id} className={p.id === 'regulatory' ? 'pb-8 lg:pb-9' : 'pt-8 lg:pt-9'}>
                            <p className="font-mono text-2xs font-medium uppercase tracking-[0.18em] text-indigo-600 mb-3">
                                {p.kicker}
                            </p>
                            <h3 className="font-display text-xl md:text-2xl font-semibold leading-[1.25] tracking-tight text-slate-900 mb-3">
                                {p.title}
                            </h3>
                            <p className="text-sm leading-[1.7] text-slate-600 mb-5">{p.body}</p>
                            <ul className="space-y-2.5">
                                {p.points.map((pt) => (
                                    <li key={pt} className="flex items-start gap-2.5 text-sm text-slate-700 leading-[1.6]">
                                        <span
                                            className="mt-[7px] inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full bg-indigo-500"
                                            aria-hidden="true"
                                        />
                                        <span>{pt}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    </section>
);
