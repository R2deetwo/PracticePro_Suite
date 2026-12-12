import React from 'react';

/**
 * VegaInstitutional — "Institutional & Cross-Border Readiness"
 * positioning band (2026-11-22 owner spec).
 *
 * PLACEMENT: between the trust band (Why firms run on Vega) and pricing —
 * the "why invest in higher operational standards" beat right before the
 * plans are shown. It slots into the R56 six-band rhythm as a quiet
 * seventh band without touching its neighbours.
 *
 * TONE GUARDRAILS (owner spec):
 *   - Measured, composed, peer-to-peer. No hype, no urgency, no lecture —
 *     never imply the reader's current setup is inadequate.
 *   - The word "RPC" appears NOWHERE in this band (the professional-rules
 *     specifics live with the product surfaces — VegaTrust and ALOA's
 *     product knowledge — not in this positioning copy).
 *   - Core theme: ambitious firms invest in higher operational standards
 *     not merely to type faster, but to be READY — for demanding
 *     institutional clients, vendor/due-diligence expectations, and
 *     cross-border instructions.
 *
 * Design (2026-12-12 taste elevation): the page's own tokens — white
 * ground with the border-t hairline (the why-nigeria/pricing family),
 * navy headline accent, and the pillars as an EDITORIAL STRIP: three
 * hairline-divided columns with mono markers, no card boxes, no drawn
 * icons, generous padding, reveal machinery (data-vg-reveal) with the
 * standard stagger.
 */

const PILLARS: Array<{
    id: string;
    kicker: string;
    title: string;
    body: string;
}> = [
    {
        id: 'due_diligence',
        kicker: 'Due diligence',
        title: 'Client & Cross-Border Due Diligence',
        body: 'Keep matter records, segregated client accounting, and access controls organized so external reviews and cross-border instructions never catch your team off guard.',
    },
    {
        id: 'matter_governance',
        kicker: 'Matter governance',
        title: 'Matter Governance Without Micromanagement',
        body: 'Give partners and team leads a clean, reliable view of active matters, milestones, and accountability without hovering over every desk.',
    },
    {
        id: 'data_privacy',
        kicker: 'Data privacy',
        title: 'Data Privacy & Operational Discipline',
        body: 'Pair structured data-privacy practices with disciplined day-to-day workflows that reflect how modern commercial practices operate.',
    },
];

export const VegaInstitutional: React.FC = () => (
    <section
        id="institutional-readiness"
        aria-labelledby="vega-institutional-heading"
        className="py-20 md:py-28 bg-white border-t border-slate-200/70"
    >
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            {/* Section head — the muted register. The eyebrow pill is
                retired (2026-12-12): the owner removed the pills across
                this page in R80 ("they make it too clear that it's an
                AI") — this band's pill was the last one standing. The
                heading leads, the mono kicker rides BELOW as a hairline
                marker. */}
            <div className="max-w-3xl mb-10 md:mb-14" data-vg-reveal>
                <h2
                    id="vega-institutional-heading"
                    className="font-display text-3xl md:text-4xl lg:text-5xl font-semibold leading-[1.12] tracking-tight text-slate-900 mb-5"
                >
                    Built for the standards your most demanding clients{' '}
                    <span className="text-[#1E3A8A]">already expect.</span>
                </h2>
                <p className="text-base md:text-lg leading-[1.75] text-slate-600">
                    Institutional-grade client accounting, matter governance, and data
                    privacy — ready before your next cross-border instruction asks
                    for it.
                </p>
            </div>

            {/* The three quiet pillars — an editorial strip: hairline
                spines between columns, no card boxes, mono markers (the
                drawn generic icons retire with the boxes). Generous
                padding, no badges, no bullet walls. */}
            <div className="grid md:grid-cols-3 md:divide-x md:divide-slate-200/80">
                {PILLARS.map((p, i) => (
                    <div
                        key={p.id}
                        data-vg-reveal
                        style={{ '--vg-d': `${90 + i * 70}ms` } as React.CSSProperties}
                        className="py-6 md:py-0 md:px-8 first:md:pl-0 last:md:pr-0 first:pt-0 last:pb-0"
                    >
                        <p
                            className="font-mono text-2xs font-semibold uppercase tracking-[0.18em] text-slate-400 mb-4"
                        >
                            {String(i + 1).padStart(2, '0')} · {p.kicker}
                        </p>
                        <h3 className="text-base md:text-lg font-semibold leading-snug text-slate-900 mb-2.5">
                            {p.title}
                        </h3>
                        <p className="text-sm leading-[1.75] text-slate-600">
                            {p.body}
                        </p>
                    </div>
                ))}
            </div>
        </div>
    </section>
);
