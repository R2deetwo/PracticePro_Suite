import React from 'react';
import { DocumentIcon, OfficeBuildingIcon, ShieldCheckIcon, SparklesIcon } from '../../../constants';

/**
 * AtriumFeatures — /atrium's own features grid ("The Well-Kept Estate").
 *
 * The composition pass: the uniform card wall becomes a RAIL — each
 * category is a two-column band with its label column pinned on desktop
 * (icon chip, name, honest capability count) while its cards pass in a
 * two-column grid on the right; on mobile the label stacks above the
 * cards. Every card states its case up front (copy always visible);
 * hover lifts the card 2px — the motion layer, nothing expands.
 *
 * Atrium's accent is its registered emerald via the token system —
 * never the moss brand ramp. Copy is the shipped Atrium feature copy,
 * verbatim. Extracted from the retired shared FeaturesSection (Pass B):
 * atrium branch only, now living in an Atrium-owned file.
 */

type FeatureItem = {
    title: string;
    desc: string;
};

type FeatureCategory = {
    category: string;
    Icon: React.ComponentType<{ className?: string }>;
    items: FeatureItem[];
};

const ATRIUM_FEATURE_CATEGORIES: FeatureCategory[] = [
    {
        category: 'Property Management',
        Icon: OfficeBuildingIcon,
        items: [
            { title: 'Property Portfolio', desc: 'Manage residential, commercial, and mixed-use properties from a single dashboard. Track occupancy, upload photos, organize by location, and link to tenancy records.' },
            { title: 'Resident Management', desc: 'Complete resident profiles with KYC fields, lease agreements, and communication history. Manage resident lifecycles from application through to departure.' },
            { title: "Residents' Portal", desc: "Self-service portal where residents view SC/MV payment status, download rent receipts, and log maintenance tickets directly into your workflow." },
            { title: 'Revenue Monitor', desc: 'Real-time defaulter dashboard, rent collection tracking, and portfolio-level financial analytics. Know which residents are overdue and which properties are underperforming.' },
        ],
    },
    {
        category: 'Rent & Collections',
        Icon: DocumentIcon,
        items: [
            { title: 'Rent Collection', desc: 'Collect rent in Naira with payment reminders, receipt generation, and payment tracking. Generate invoices and track status at a glance.' },
            { title: 'Service Charge Tracking', desc: 'Itemized SC (Service Charge) and MV (Minimum Vend) tracking per unit. Monitor payment status, flag defaulters, and generate compliance-ready financial reports.' },
            { title: 'WhatsApp Share', desc: 'Compose rent reminders and demand notices in Atrium, then share them to WhatsApp with one tap — the message opens pre-written to the right number; you review and send. Automated notices also go out by email and to the residents\' portal.' },
            { title: 'Lease Management', desc: 'Lease expiry alerts and calendar integration. Send renewal notices and rent review communications. Never miss a critical date again.' },
        ],
    },
    {
        category: 'Maintenance & Operations',
        Icon: ShieldCheckIcon,
        items: [
            { title: 'Sentry Pass', desc: 'Generate 6-digit visitor access codes for guests, contractors, and delivery personnel. Gatekeepers verify codes at the security terminal via PIN or QR code scan. Full audit trail with check-in/check-out timestamps. Includes offline fallback for unreliable gatehouse connectivity.' },
            { title: 'Maintenance Tickets', desc: 'Residents log issues directly into your workflow via the portal. Categorize by plumbing, electrical, structural, or other. Track status from open to resolved.' },
            { title: 'Expense Tracking', desc: 'Log maintenance costs, service charges, and utility bills per property. Track income vs. expenses with cash flow visualizations.' },
            { title: 'Estate Administration Documents', desc: 'Streamline property administration, manage tenancy records, and generate standard estate management administrative documents with precision.' },
        ],
    },
    {
        category: 'Estate Community',
        Icon: SparklesIcon,
        items: [
            { title: 'Amenity Booking', desc: 'Let residents book shared amenities — gym, pool, clubhouse, meeting rooms — directly from their portal. Admin defines slot duration, operating hours, and approval rules. Conflict detection prevents double-bookings. Perfect for estates where amenity scheduling is currently a phone-call bottleneck.' },
            { title: 'Estate Bulletin', desc: 'Post community announcements — estate meetings, holiday hours, social events, security alerts. Distinct from operational notices (rent reminders, SC updates). Pinned posts surface to the top. Optional event metadata (date, time, location). Scope visibility to specific properties or estate-wide.' },
            { title: 'Service Provider Directory', desc: 'Curate a list of vetted plumbers, electricians, cleaners, gardeners, and security vendors. Residents browse and contact directly — you stay out of the middle. Admin marks providers as "Verified" based on track record. Internal admin notes (not shown to residents) help you track why a provider was added.' },
        ],
    },
    {
        category: 'AI & Research',
        Icon: SparklesIcon,
        items: [
            { title: 'ARIA AI Copilot', desc: 'Your portfolio\'s always-on property intelligence — ask questions about your properties, get instant revenue insights, analyze defaulter patterns, research Nigerian property law, and surface insights from your portfolio data. Built for Nigerian property management.' },
            // AUDIT REMEDIATION P0.2 (2026-12-18): the Research Studio card was
            // REMOVED from this public page. Research Studio is gated to
            // legal-product workspaces in the application (FeatureGuard /
            // productAccess.ts) — no purchasable Atrium plan exposes it, so
            // advertising it here promised a capability Atrium buyers cannot
            // use. The underlying functionality is untouched (in-app legal
            // surfaces keep Research Studio; see src/components/research/).
        ],
    },
];

export const AtriumFeatures: React.FC = () => {
    // Descriptions are always on: a feature card that hides its own copy
    // until hover reads as a wall of labels, and the copy is the argument.
    const accentColorValue = 'rgb(var(--color-atrium-emerald))';
    const accentShadow = 'rgb(var(--color-atrium-emerald) / 0.15)';

    return (
        <section id="features" className="py-16 sm:py-20 lg:py-28" style={{ background: 'var(--color-paper)' }}>
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                {/* Header — left-aligned, the intro beside the argument */}
                <div className="mb-12 md:mb-16 max-w-3xl">
                    <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight mb-5 leading-[1.12]" style={{ color: 'var(--color-ink)' }}>
                        Property Management &amp;<br />Revenue Operations
                    </h2>
                    <p className="text-lg max-w-2xl leading-relaxed text-slate-600">
                        From rent collection to defaulter management, Atrium covers every aspect of your property portfolio — residents, maintenance, and financials.
                    </p>
                </div>

                {/* Feature categories — each a rail band: pinned label column,
                    cards passing on the right */}
                <div className="space-y-14 md:space-y-16">
                    {ATRIUM_FEATURE_CATEGORIES.map((cat) => {
                        return (
                            <div
                                key={cat.category}
                                className="grid grid-cols-1 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)] gap-x-10 gap-y-6"
                            >
                                {/* The label column — pins on desktop */}
                                <div className="at-rail__label lg:pr-2">
                                    <div className="flex lg:flex-col lg:items-start items-center gap-3 lg:gap-4">
                                        <div
                                            className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0"
                                            style={{ backgroundColor: `${accentColorValue}15`, color: accentColorValue }}
                                        >
                                            <cat.Icon className="w-5 h-5" />
                                        </div>
                                        <div className="flex flex-col items-start">
                                            <h3 className="font-display text-xl lg:text-2xl font-bold tracking-tight leading-tight" style={{ color: 'var(--color-ink)' }}>
                                                {cat.category}
                                            </h3>
                                            <p className="text-xs font-semibold text-slate-400 mt-1.5 lg:mt-2">
                                                {cat.items.length} {cat.items.length === 1 ? 'capability' : 'capabilities'}
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* The cards — every one states its case */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                    {cat.items.map((item) => {
                                        return (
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
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
};
