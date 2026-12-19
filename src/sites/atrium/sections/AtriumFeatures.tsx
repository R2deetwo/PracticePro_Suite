import React from 'react';
import { DocumentIcon, OfficeBuildingIcon, ShieldCheckIcon, SparklesIcon } from '../../../constants';

/**
 * AtriumFeatures — /atrium's own features grid ("The Well-Kept Estate").
 *
 * AUDIT REMEDIATION P1.3 (2026-12-18): the page used to sell a 17-card
 * capability inventory across five technical categories. The composition
 * now sells FOUR OUTCOMES — Get paid · Run the estate · Serve residents ·
 * Access & security — each introduced by one short sentence, with the
 * specialised remainder (ARIA's deep-research tooling) in a lower
 * "More capabilities" grid. EVERY capability is retained verbatim; nothing
 * was deleted because it moved lower. Research Studio is gone (P0.2 —
 * legal-gated in the app; never purchasable by an Atrium buyer).
 *
 * The composition pass kept: each band is a two-column rail with its label
 * pinned on desktop; every card states its case up front; hover lifts 2px.
 * Atrium's accent is its registered emerald via the token system — never
 * the moss brand ramp. (Also repaired here: the rail's lg grid template had
 * been emitting an invalid `grid-cols-inmax(...)` class since the
 * composition pass, so the desktop pin silently never applied.)
 */

type FeatureItem = {
    title: string;
    desc: string;
};

type OutcomeBand = {
    id: string;
    outcome: string;
    intro: string;
    Icon: React.ComponentType<{ className?: string }>;
    items: FeatureItem[];
};

const ATRIUM_OUTCOME_BANDS: OutcomeBand[] = [
    {
        id: 'get-paid',
        outcome: 'Get paid',
        intro: 'Collect rent and service charges, chase defaulters early, and see every naira in real time.',
        Icon: DocumentIcon,
        items: [
            { title: 'Rent Collection', desc: 'Collect rent in Naira with payment reminders, receipt generation, and payment tracking. Generate invoices and track status at a glance.' },
            { title: 'Service Charge Tracking', desc: 'Itemized SC (Service Charge) and MV (Minimum Vend) tracking per unit. Monitor payment status, flag defaulters, and generate compliance-ready financial reports.' },
            { title: 'Revenue Monitor', desc: 'Real-time defaulter dashboard, rent collection tracking, and portfolio-level financial analytics. Know which residents are overdue and which properties are underperforming.' },
            { title: 'WhatsApp Share', desc: 'Compose rent reminders and demand notices in Atrium, then share them to WhatsApp with one tap — the message opens pre-written to the right number; you review and send. Automated notices also go out by email and to the residents\' portal.' },
        ],
    },
    {
        id: 'run-the-estate',
        outcome: 'Run the estate',
        intro: 'The daily operations of a portfolio — properties, leases, maintenance and spending — without the paper chase.',
        Icon: OfficeBuildingIcon,
        items: [
            { title: 'Property Portfolio', desc: 'Manage residential, commercial, and mixed-use properties from a single dashboard. Track occupancy, upload photos, organize by location, and link to tenancy records.' },
            { title: 'Lease Management', desc: 'Lease expiry alerts and calendar integration. Send renewal notices and rent review communications. Never miss a critical date again.' },
            { title: 'Maintenance Tickets', desc: 'Residents log issues directly into your workflow via the portal. Categorize by plumbing, electrical, structural, or other. Track status from open to resolved.' },
            { title: 'Expense Tracking', desc: 'Log maintenance costs, service charges, and utility bills per property. Track income vs. expenses with cash flow visualizations.' },
            { title: 'Estate Administration Documents', desc: 'Streamline property administration, manage tenancy records, and generate standard estate management administrative documents with precision.' },
        ],
    },
    {
        id: 'serve-residents',
        outcome: 'Serve residents',
        intro: 'Self-service that answers residents\u2019 questions before they become phone calls.',
        Icon: SparklesIcon,
        items: [
            { title: "Residents' Portal", desc: "Self-service portal where residents view SC/MV payment status, download rent receipts, and log maintenance tickets directly into your workflow." },
            { title: 'Resident Management', desc: 'Complete resident profiles with KYC fields, lease agreements, and communication history. Manage resident lifecycles from application through to departure.' },
            { title: 'Amenity Booking', desc: 'Let residents book shared amenities — gym, pool, clubhouse, meeting rooms — directly from their portal. Admin defines slot duration, operating hours, and approval rules. Conflict detection prevents double-bookings. Perfect for estates where amenity scheduling is currently a phone-call bottleneck.' },
            { title: 'Estate Bulletin', desc: 'Post community announcements — estate meetings, holiday hours, social events, security alerts. Distinct from operational notices (rent reminders, SC updates). Pinned posts surface to the top. Optional event metadata (date, time, location). Scope visibility to specific properties or estate-wide.' },
            { title: 'Service Provider Directory', desc: 'Curate a list of vetted plumbers, electricians, cleaners, gardeners, and security vendors. Residents browse and contact directly — you stay out of the middle. Admin marks providers as "Verified" based on track record. Internal admin notes (not shown to residents) help you track why a provider was added.' },
        ],
    },
    {
        id: 'access-security',
        outcome: 'Access & security',
        intro: 'The gate, on the record — as a standalone product or as part of your Atrium estate.',
        Icon: ShieldCheckIcon,
        items: [
            { title: 'Sentry — Visitor Management', desc: 'Visitor pre-authorisation, 6-digit access codes, gatehouse verification, and a full audit trail with check-in/check-out timestamps — with an offline lookup cache for gates where the internet drops. Sentry is available standalone — estates can run it without Atrium — and Atrium subscribers add it as an add-on: ₦7,500/month after a 30-day trial, activation after a brief setup review, up to 50 units.' },
        ],
    },
];

/** Specialised tools below the outcome story — deep capability, kept and
 *  honest, but not the reason most buyers arrive. */
const MORE_CAPABILITIES: FeatureItem[] = [
    { title: 'ARIA AI Copilot', desc: 'Your portfolio\'s always-on property intelligence — ask questions about your properties, get instant revenue insights, analyze defaulter patterns, research Nigerian property law, and surface insights from your portfolio data. Built for Nigerian property management.' },
];

export const AtriumFeatures: React.FC = () => {
    // Descriptions are always on: a feature card that hides its own copy
    // until hover reads as a wall of labels, and the copy is the argument.
    const accentColorValue = 'rgb(var(--color-atrium-emerald))';
    const accentShadow = 'rgb(var(--color-atrium-emerald) / 0.15)';

    const renderCard = (item: FeatureItem) => (
        <div
            key={item.title}
            className="landing-card feature-card"
            style={{
                '--feature-accent': accentColorValue,
                '--feature-accent-shadow': accentShadow,
                '--border-card-hover': `${accentColorValue}66`,
            } as React.CSSProperties}
        >
            <h4 className="font-display text-base font-bold text-slate-900 pr-4">
                {item.title}
            </h4>
            <div className="feature-card__desc">
                <p className="text-sm leading-relaxed text-slate-600">
                    {item.desc}
                </p>
            </div>
        </div>
    );

    return (
        <section id="features" className="py-16 sm:py-20 lg:py-28" style={{ background: 'var(--color-paper)' }}>
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                {/* Header — left-aligned, the intro beside the argument */}
                <div className="mb-12 md:mb-16 max-w-3xl">
                    <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight mb-5 leading-[1.12]" style={{ color: 'var(--color-ink)' }}>
                        Run the estate.<br />Get the rent.
                    </h2>
                    <p className="text-lg max-w-2xl leading-relaxed text-slate-600">
                        Atrium is the operating system for a Nigerian property portfolio —
                        what it collects, how it runs, how it serves its residents, and who
                        passes through the gate.
                    </p>
                </div>

                {/* The outcome bands — each a rail: pinned label column,
                    cards passing on the right, one intro sentence per band */}
                <div className="space-y-14 md:space-y-16">
                    {ATRIUM_OUTCOME_BANDS.map((band) => {
                        return (
                            <div
                                key={band.id}
                                className="grid grid-cols-1 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)] gap-x-10 gap-y-6"
                            >
                                {/* The label column — pins on desktop */}
                                <div className="at-rail__label lg:pr-2">
                                    <div className="flex lg:flex-col lg:items-start items-center gap-3 lg:gap-4">
                                        <div
                                            className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0"
                                            style={{ backgroundColor: `${accentColorValue}15`, color: accentColorValue }}
                                        >
                                            <band.Icon className="w-5 h-5" />
                                        </div>
                                        <div className="flex flex-col items-start">
                                            <h3 className="font-display text-xl lg:text-2xl font-bold tracking-tight leading-tight" style={{ color: 'var(--color-ink)' }}>
                                                {band.outcome}
                                            </h3>
                                            <p className="text-xs font-medium text-slate-500 mt-1.5 lg:mt-3 leading-relaxed max-w-[24ch]">
                                                {band.intro}
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* The cards — every one states its case */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                    {band.items.map(renderCard)}
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* More capabilities — the specialised remainder, below the
                    outcome story. Kept verbatim; deliberately lower on the
                    page without being deleted (P1.3). */}
                <div className="mt-14 md:mt-16 pt-10 md:pt-12 border-t border-slate-200/70">
                    <div className="mb-8 max-w-2xl">
                        <h3 className="font-display text-2xl font-bold tracking-tight" style={{ color: 'var(--color-ink)' }}>
                            More capabilities
                        </h3>
                        <p className="text-sm text-slate-500 mt-2 leading-relaxed">
                            Specialised tools for operators who want them — included with the
                            features above.
                        </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {MORE_CAPABILITIES.map(renderCard)}
                    </div>
                </div>
            </div>
        </section>
    );
};
