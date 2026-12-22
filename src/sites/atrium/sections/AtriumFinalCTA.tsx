import React from 'react';
import { ATRIUM_TIERS } from '../../../constants/tiers';

/**
 * AtriumFinalCTA — /atrium's own closing band ("The Well-Kept Estate").
 *
 * No dark bands: the close is the warmest sage panel on the page, ink
 * headline, emerald solid primary, ink-outline secondary. The estate
 * stays well-lit to the last frame. The deliberate opposite of Vega's
 * ink colophon.
 *
 * The composition pass: the close becomes the notice board's framed
 * notice — a white panel inside a hairline emerald frame (.at-close-
 * frame), centered, the page's quiet full stop. The trial terms read
 * as sentences, not dot-joined fragments.
 *
 * Extracted from the retired shared FinalCTASection (Pass B): atrium
 * branch only, now living in an Atrium-owned file.
 */

export const AtriumFinalCTA: React.FC<{ onSignup: () => void; onContactSales: () => void }> = ({ onSignup, onContactSales }) => {
    return (
        <section
            className="py-20 md:py-28"
            style={{ background: 'var(--color-sage)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="at-close-frame max-w-3xl mx-auto">
                    <div className="rounded-[1.6rem] bg-white px-6 py-12 md:px-12 md:py-16 text-center shadow-elevation-2">
                        <h2 className="font-display text-3xl md:text-5xl font-extrabold tracking-tight text-slate-900">
                            Ready to stop managing chaos?
                        </h2>
                        <p className="text-lg mt-4 max-w-2xl mx-auto text-slate-600">
                            Run a tighter portfolio — start free, decide in 30 days.
                        </p>
                        <div className="flex flex-col sm:flex-row gap-4 justify-center mt-9">
                            {/* TASK 54: no-arg invocation — never leak the click event
                                into the product override. */}
                            <button
                                onClick={() => onSignup()}
                                className="px-8 py-4 rounded-sm font-semibold transition-all shadow-lg bg-atrium-emerald text-white hover:bg-emerald-700 active:scale-[0.98]"
                            >
                                Get Started
                            </button>
                            <button
                                onClick={onContactSales}
                                className="px-8 py-4 rounded-sm font-semibold transition-all bg-transparent border-2 border-slate-900/70 text-slate-900 hover:bg-slate-900/5 active:scale-[0.98]"
                            >
                                Talk to Sales
                            </button>
                        </div>
                        <p className="text-sm mt-7 text-slate-500">
                            Start free — no credit card. Starter and Growth plans include a 30-day trial.
                        </p>
                        {/* 2026-11-23 (owner direction): the starting-price anchor
                            (annual-first — the primary commercial model) and the
                            money-back line surfaced next to the CTA instead of
                            buried in the FAQ. Figure DERIVED from ATRIUM_TIERS.Core
                            in src/constants/tiers.ts — a price change updates this
                            line automatically (commercial reset 2026-12-22). */}
                        <p className="text-sm mt-1.5 text-slate-500">
                            Portfolios start at {ATRIUM_TIERS.Core.annualPriceDisplay}/year (up to {ATRIUM_TIERS.Core.maxUnits} units) · 30-day money-back guarantee on annual plans
                        </p>
                    </div>
                </div>
            </div>
        </section>
    );
};
