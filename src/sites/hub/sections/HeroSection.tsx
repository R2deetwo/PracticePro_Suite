import React from 'react';
import { ChevronDownIcon } from '../../../constants';
import { Button } from '../../../components/ui';
import { HeroRibbons } from '../../../components/HeroRibbons';

/**
 * HubHero — the light editorial hero, decluttered (2026-12-12, the
 * four-chunk owner direction).
 *
 * The parent-company pass rebuilt this hero as the asymmetric split —
 * copy left, the tabbed Atrium/Vega/Komplete ECOSYSTEM SWITCHER box
 * right. The declutter brief the same day retired BOTH the box and the
 * ALL-CAPS infrastructure eyebrow above the headline:
 * "eliminate visual clutter and let the light-mode editorial hero
 * breathe," preserving the clean light background and the visual
 * polish of the design-skills pass.
 *
 * What the hero is now:
 *   - the owner-supplied copy, word for word (the R42 brief): the
 *     headline with its emphasis span, the foundation sub-copy, both
 *     CTAs;
 *   - HeroRibbons — the plain-2D-canvas silk ribbons (owner-supplied
 *     implementation, R55), re-inked for the light ground (deep emerald,
 *     normal blend), owning the right half of the ivory canvas alone —
 *     the hero's only exhibit, now unobstructed;
 *   - R72's docked ticker geometry: the hero still cedes exactly 3rem so
 *     hero + MarqueeStrip fill the first viewport together;
 *   - the entrance stagger (r42-hero / hero-stagger).
 *
 * The product routes live where they already were: the nav's Products
 * dropdown and the close strip's institutional pathway (Explore Atrium /
 * Explore Vega / Ask about Komplete) — the hero sells the company, not
 * the catalogue.
 */

/** The hero ground — the warm off-white canvas the brief pins. The name
 * keeps the R53 lineage; the value is the 2026-12-12 ivory. */
const HUB_HERO_GROUND = '#F7F8F6';

/**
 * HubHero — the light editorial hero.
 *
 * Layers, back to front:
 *   first child — the ribbon canvas (absolute inset-0, pointer-events-none),
 *   z-20 — the copy column on the left; the ribbons breathe on the right.
 */
export const HubHero: React.FC<{
    onContactSales: () => void;
    scrollTo: (id: string) => void;
}> = ({ onContactSales, scrollTo }) => {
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

            {/* Layer 3 (z-20) — the copy column; the right of the canvas
                belongs to the ribbons alone (the switcher box is retired). */}
            <div className="hero-stagger relative z-20 container mx-auto px-4 sm:px-6 pt-28 pb-20 sm:pt-32 sm:pb-24 w-full">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center max-w-6xl mx-auto">
                    {/* The copy column — the owner's brief, word for word. */}
                    <div className="lg:col-span-7">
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
