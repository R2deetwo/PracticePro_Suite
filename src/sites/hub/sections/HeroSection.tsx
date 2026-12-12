import React, { useState } from 'react';
import { ChevronDownIcon } from '../../../constants';
import { Button } from '../../../components/ui';
import { VegaMark, AtriumMark, KompleteMark } from '../../../components/marketing/brand/ProductMarks';
import { HeroRibbons } from '../../../components/HeroRibbons';

/**
 * HubHero — the light editorial rebuild (2026-12-12, the parent-company
 * pass).
 *
 * The owner's brief for the parent page: "Design this like a flagship
 * technology company — calm, authoritative, and product-led … a Bold,
 * high-contrast editorial headline on the left … on the right, a live,
 * interactive Ecosystem Switcher letting visitors toggle between Atrium,
 * Vega, and Komplete to inspect real product previews directly above the
 * fold." The visual direction is pinned: light-first editorial surfaces on
 * a soft warm off-white canvas, deep charcoal ink, 1px architectural
 * hairlines, brand emerald accents. The R53 navy ground retires with this
 * brief — the constant keeps its name (HUB_HERO_GROUND) and takes the
 * ivory value.
 *
 * What survives from the owner-refined hero:
 *   - the owner-supplied copy, word for word (the R42 brief): the
 *     "End-to-End Digital Infrastructure" tag, the headline with its
 *     emphasis span, the foundation sub-copy, both CTAs;
 *   - HeroRibbons — the plain-2D-canvas silk ribbons (owner-supplied
 *     implementation, R55), re-inked for the light ground (deep emerald
 *     lines, normal blend — no additive glow on ivory);
 *   - R72's docked ticker geometry: the hero still cedes exactly 3rem so
 *     hero + MarqueeStrip fill the first viewport together;
 *   - the entrance staggers (r42-hero / hero-stagger / r42-card-in).
 *
 * The FeaturedSolutionsCard (Vega + Atrium, 330px, floating bottom-right)
 * retires into the ECOSYSTEM SWITCHER — the same honest product story
 * (correct names, real captures, each row opens its own page in a new
 * tab) upgraded to an interactive three-way exhibit with Komplete joining
 * as the unified suite (R29 register: "the two together", never a third
 * product).
 */

/** The hero ground — the warm off-white canvas the brief pins. The name
 * keeps the R53 lineage; the value is the 2026-12-12 ivory. */
const HUB_HERO_GROUND = '#F7F8F6';

// ─── The Ecosystem Switcher ────────────────────────────────────────────────
// Three surfaces, one switch. Vega and Atrium carry REAL captures from the
// live products (the W7 rule — real screens, never mock-ups) and open their
// own pages in a new tab (R21). Komplete has no page of its own: it is the
// two products on one workspace, so its exhibit is the two systems' dashboards
// side by side under the Komplete mark, and its action opens the conversation
// (the honest entry — the footer's signup wiring was retired by owner
// direction, 2026-11-23).

type EcosystemEntry = {
    id: 'atrium' | 'vega' | 'komplete';
    name: string;
    line: string;
    desc: string;
    img?: string;
    alt?: string;
    /** Komplete's exhibit: the two dashboards side by side. */
    pair?: [string, string];
    route?: string;
    cta: string;
};

const ECOSYSTEM: EcosystemEntry[] = [
    {
        id: 'atrium',
        name: 'Atrium',
        line: 'Property Management OS',
        desc: 'Estates, tenants, rent and receipts in one well-kept system.',
        img: '/assets/landing/work/atrium-page.jpg',
        alt: 'Atrium — the property management workspace',
        route: '/atrium',
        cta: 'Explore Atrium',
    },
    {
        id: 'vega',
        name: 'Vega',
        line: 'Legal Practice OS',
        desc: 'Matters, drafting, court-rule diaries and billing for law firms.',
        img: '/assets/landing/work/vega-page-r74.jpg',
        alt: 'Vega — the legal practice workspace',
        route: '/vega',
        cta: 'Explore Vega',
    },
    {
        id: 'komplete',
        name: 'Komplete',
        line: 'The unified suite',
        desc: 'For firms that litigate and keep property — Vega and Atrium on one workspace.',
        pair: ['/assets/landing/work/vega-demo-dashboard.jpg', '/assets/landing/work/atrium-demo-dashboard.jpg'],
        cta: 'Ask about Komplete',
    },
];

const EcosystemSwitcher: React.FC<{
    onOpenProduct: (p: 'vega' | 'atrium') => void;
    onKomplete: () => void;
}> = ({ onOpenProduct, onKomplete }) => {
    const [active, setActive] = useState(0);
    const entry = ECOSYSTEM[active];

    const activate = (id: EcosystemEntry['id']) => {
        setActive(ECOSYSTEM.findIndex((e) => e.id === id));
    };

    return (
        <div className="hub-switcher bg-white rounded-lg border border-[#11181C]/10 shadow-[0_1px_2px_rgba(17,24,28,0.04),0_12px_32px_-16px_rgba(17,24,28,0.18)] overflow-hidden">
            {/* The switch rail — a segmented control on a hairline, the
                active segment carrying the ink ground. */}
            <div
                role="tablist"
                aria-label="The PracticePro ecosystem"
                className="flex border-b border-[#11181C]/10"
            >
                {ECOSYSTEM.map((e) => {
                    const on = ECOSYSTEM[active].id === e.id;
                    return (
                        <button
                            key={e.id}
                            role="tab"
                            aria-selected={on}
                            aria-controls="hub-switcher-panel"
                            id={`hub-switcher-tab-${e.id}`}
                            onClick={() => activate(e.id)}
                            className={`relative flex-1 flex items-center justify-center gap-2 px-3 py-3.5 text-sm font-semibold transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600 ${
                                on
                                    ? 'bg-[#11181C] text-white'
                                    : 'bg-white text-slate-600 hover:bg-slate-50 hover:text-[#11181C]'
                            }`}
                        >
                            {e.id === 'atrium' && <AtriumMark className="w-[18px] h-[18px] flex-shrink-0" />}
                            {e.id === 'vega' && <VegaMark className="w-[18px] h-[18px] flex-shrink-0" />}
                            {e.id === 'komplete' && <KompleteMark className="w-[18px] h-[18px] flex-shrink-0" />}
                            <span>{e.name}</span>
                        </button>
                    );
                })}
            </div>

            {/* The exhibit — the real capture for the active surface. */}
            <div
                id="hub-switcher-panel"
                role="tabpanel"
                aria-labelledby={`hub-switcher-tab-${entry.id}`}
                className="p-3 sm:p-4"
            >
                <figure className="relative rounded-md overflow-hidden border border-[#11181C]/10 bg-slate-50">
                    {entry.pair ? (
                        /* Komplete: the two systems, side by side on one
                            workspace — Vega's dashboard left, Atrium's right,
                            a hairline seam between them. */
                        <div className="grid grid-cols-2 gap-px bg-[#11181C]/10">
                            {entry.pair.map((src, i) => (
                                <img
                                    key={src}
                                    src={src}
                                    alt={i === 0 ? 'Vega dashboard on the Komplete workspace' : 'Atrium dashboard on the Komplete workspace'}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-cover object-top aspect-[16/10]"
                                />
                            ))}
                        </div>
                    ) : (
                        <img
                            key={entry.img}
                            src={entry.img}
                            alt={entry.alt}
                            loading="lazy"
                            decoding="async"
                            className="w-full aspect-[16/10] object-cover object-top"
                        />
                    )}
                </figure>

                {/* The line under the exhibit — name, role, the honest route. */}
                <div className="flex items-start justify-between gap-4 pt-3.5 pb-1 px-1">
                    <div className="min-w-0">
                        <p className="flex items-baseline gap-2">
                            <span className="font-display text-[15px] font-semibold text-[#11181C]">{entry.name}</span>
                            <span className="font-mono text-2xs uppercase tracking-widest text-primary-700">{entry.line}</span>
                        </p>
                        <p className="block text-[13px] leading-[1.5] text-slate-600 mt-1">{entry.desc}</p>
                    </div>
                    {entry.route ? (
                        <Button
                            variant="bare"
                            onClick={() => onOpenProduct(entry.id === 'vega' ? 'vega' : 'atrium')}
                            className="flex-shrink-0 inline-flex items-center rounded-full border border-[#11181C]/15 px-3.5 py-1.5 text-xs font-semibold text-[#11181C] hover:border-primary-600 hover:text-primary-700 transition-colors active:scale-[0.98]"
                            aria-label={`${entry.name} — opens its page in a new tab`}
                        >
                            {entry.cta}
                        </Button>
                    ) : (
                        <Button
                            variant="bare"
                            onClick={onKomplete}
                            className="flex-shrink-0 inline-flex items-center rounded-full border border-[#11181C]/15 px-3.5 py-1.5 text-xs font-semibold text-[#11181C] hover:border-primary-600 hover:text-primary-700 transition-colors active:scale-[0.98]"
                            aria-label="Ask us about Komplete"
                        >
                            {entry.cta}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
};

/**
 * HubHero — the light editorial hero.
 *
 * Layers, back to front:
 *   first child — the ribbon canvas (absolute inset-0, pointer-events-none),
 *   z-20 — the asymmetric split: the copy column left, the switcher right.
 */
export const HubHero: React.FC<{
    onContactSales: () => void;
    scrollTo: (id: string) => void;
    onOpenProduct?: (p: 'vega' | 'atrium') => void;
}> = ({ onContactSales, scrollTo, onOpenProduct }) => {
    const openProduct = (p: 'vega' | 'atrium') => {
        if (onOpenProduct) onOpenProduct(p);
        else window.open(p === 'vega' ? '/vega' : '/atrium', '_blank', 'noopener,noreferrer');
    };

    // R72: min-h is the viewport minus the ticker's 3rem base bar —
    // hero + docked MarqueeStrip fill the first page exactly.
    return (
        <section
            id="home"
            className="relative overflow-hidden min-h-[calc(100dvh-3rem)] flex items-center r42-hero"
            style={{ background: HUB_HERO_GROUND }}
        >
            {/* Layer 0 — the hairline ribbons: two 64-line silk ribbons on
                the right, deep emerald on the ivory ground (light-tone
                draw: normal blend, no additive glow). Plain 2D canvas. */}
            <HeroRibbons ground={HUB_HERO_GROUND} />

            {/* Layer 3 (z-20) — the asymmetric split. */}
            <div className="hero-stagger relative z-20 container mx-auto px-4 sm:px-6 pt-28 pb-20 sm:pt-32 sm:pb-24 w-full">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center max-w-6xl mx-auto">
                    {/* The copy column — the owner's brief, word for word. */}
                    <div className="lg:col-span-7">
                        <p className="inline-flex items-center gap-2.5 mb-8">
                            <span className="inline-flex rounded-full h-2 w-2 bg-primary-600" aria-hidden="true" />
                            <span className="font-mono text-2xs sm:text-xs font-medium uppercase tracking-[0.22em] text-primary-700">
                                End-to-End Digital Infrastructure
                            </span>
                        </p>

                        <h1 className="font-display text-[2.5rem] sm:text-5xl md:text-[3.4rem] leading-[1.05] tracking-[-0.025em] mb-7 text-[#11181C]">
                            We design, build, and run{' '}
                            <span className="text-primary-700">custom business solutions.</span>
                        </h1>

                        <p className="text-lg md:text-xl leading-[1.7] text-slate-600 mb-10 max-w-xl">
                            From custom software and system integrations to domain management and
                            operational tech—we build and manage the complete digital foundation
                            your business needs.
                        </p>

                        <div className="flex flex-col sm:flex-row gap-4 sm:items-center">
                            <Button
                                variant="bare"
                                onClick={onContactSales}
                                className="relative inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full font-semibold text-sm text-white bg-[#11181C] hover:bg-black shadow-lg shadow-[#11181C]/20 transition-all duration-300 active:scale-[0.97]"
                            >
                                Talk to Us
                            </Button>
                            <Button
                                variant="bare"
                                onClick={() => scrollTo('ourWork')}
                                className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full font-semibold text-sm text-[#11181C] bg-white border border-[#11181C]/15 hover:border-[#11181C]/35 hover:bg-slate-50 transition-all duration-300 active:scale-[0.97]"
                            >
                                See what we&apos;ve built
                            </Button>
                        </div>
                    </div>

                    {/* The switcher column — the live ecosystem exhibit. */}
                    <div className="lg:col-span-5 r42-card-in">
                        <EcosystemSwitcher
                            onOpenProduct={openProduct}
                            onKomplete={onContactSales}
                        />
                    </div>
                </div>
            </div>

            {/* Scroll cue — it rests (no bob); ink-quiet on the light ground. */}
            <Button
                variant="bare"
                onClick={() => scrollTo('whatWeDo')}
                aria-label="Scroll to what we do"
                className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 p-2 text-slate-400 hover:text-primary-700 transition-colors"
            >
                <ChevronDownIcon className="w-6 h-6" />
            </Button>
        </section>
    );
};
