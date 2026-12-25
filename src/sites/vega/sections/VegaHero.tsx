import React from 'react';
import { HeroVideo } from '../../../components/HeroVideo';

/**
 * VegaHero — the chambers-first landing page.
 *
 * The owner's brief: "Crisp headline focused on running chambers,
 * litigation diaries, and client trust accounting without dropped dates or
 * scattered files."
 *
 * The composition keeps the owner-refined video band (R70: the clip is the
 * landing-page background at EVERY width, flush under the header, the copy
 * seated at 11.5vw into the band, the wrapper min-h'd to the band's box)
 * and keeps the hero focused on its headline and CTA.
 *
 * The ONE honest primary CTA ("Get Started", Vega-scoped signup) is kept;
 * the trial microcopy pill rides below it.
 */

export const VegaHero: React.FC<{
    /** The primary CTA node (Vega-styled button), passed in by the site index. */
    cta: React.ReactNode;
}> = ({ cta }) => (
    <section id="home" className="relative overflow-hidden bg-white">
        {/* ── The copy — riding ON the band at EVERY width (R70, held).
            The wrapper is sized to AT LEAST the band's box (4rem + safe-area
            = the band's flush-under-header offset, Task 97; 56.25vw = the
            16:9 band height at any width) so whatever follows the hero
            always starts past the band foot; min-h, not h, because at
            narrow widths the content is TALLER than the band — it runs on
            past the foot onto the section's white. The copy is top-anchored
            into the band at 11.5vw — R69's measured seat. ── */}
        <div className="relative z-10 px-4 sm:px-6 pt-[calc(4rem+env(safe-area-inset-top,0px)+11.5vw)] min-h-[calc(4rem+env(safe-area-inset-top,0px)+56.25vw)]">
            <div className="max-w-7xl mx-auto">
                <div className="grid grid-cols-1 items-start">
                    <div className="max-w-3xl">
                        <h1
                            className="font-display text-[2.5rem] sm:text-6xl lg:text-[4rem] font-semibold leading-[1.05] tracking-tight text-slate-900 mb-6 max-w-2xl"
                            data-vg-reveal
                            style={{ '--vg-d': '90ms' } as React.CSSProperties}
                        >
                            Run the chambers{' '}
                            <span className="text-[#1E3A8A]">
                                without dropped dates or scattered files.
                            </span>
                        </h1>

                        {/* Sub-copy — the chambers framing carries the diary
                            and the trust ledger; the one-system story, R49
                            DraftPro keeps. */}
                        <p
                            className="text-base md:text-lg leading-[1.75] text-slate-800 max-w-xl mb-9"
                            data-vg-reveal
                            style={{ '--vg-d': '150ms' } as React.CSSProperties}
                        >
                            Litigation diaries, court-rule deadlines and client trust
                            accounting — with DraftPro&trade; drafting and naira billing — one
                            light, fast workspace that runs the whole practice, with every
                            hearing reminder fired on schedule.
                        </p>

                        {/* The primary CTA — Get Started (Vega-scoped signup). */}
                        <div
                            className="flex flex-col sm:flex-row items-start sm:items-center gap-4 mb-5"
                            data-vg-reveal
                            style={{ '--vg-d': '210ms' } as React.CSSProperties}
                        >
                            {cta}
                        </div>

                        {/* R67: the trial microcopy rides on an opaque white
                            pill — its video backdrop at this depth is
                            near-black (worst-frame patch lum 0.003), so
                            slate-600 on solid white (6.98:1, deterministic)
                            is the only reliable carry. */}
                        <p
                            className="inline-block rounded-full border border-slate-200 bg-white px-5 py-1.5 font-mono text-2xs tracking-widest text-slate-600"
                            data-vg-reveal
                            style={{ '--vg-d': '270ms' } as React.CSSProperties}
                        >
                            START FREE · GROWTH INCLUDES A 30-DAY TRIAL · DRAFTPRO INCLUDED
                        </p>
                    </div>
                </div>
            </div>
        </div>

        {/* ── The clip playlist — the full-bleed band (absolute) behind the
            split above, at EVERY width (R70, held). Below the band foot the
            section ends and the workflow explorer begins directly. ── */}
        <HeroVideo />
    </section>
);
