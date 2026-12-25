import React from 'react';
import { ZapIcon, ScalesIcon, OfficeBuildingIcon } from '../../../constants';

/**
 * AtriumWhyRunOn — /atrium's own capability-attestation band
 * ("The Well-Kept Estate").
 *
 * The composition pass: the three equal cards become the RULED REGISTER —
 * full-width attestation rows on hairlines (icon chip, fixed title
 * column, body right), the ledger form this page's money register
 * deserves. Every claim still maps to shipped behaviour (W3 honest
 * marketing: no invented personas, no star ratings). Warm sage ground,
 * white content — never a cold gray.
 *
 * Extracted from the retired shared WhyRunOnSection (Pass B): atrium
 * branch only, now living in an Atrium-owned file.
 */

const WHY_RUN_ON: Array<{
    title: string;
    body: string;
    Icon: React.ComponentType<{ className?: string }>;
}> = [
    {
        title: 'Collections that run themselves',
        body: "Invoices, receipts and defaulter tracking are automatic — payments map to the right unit, ledgers update instantly, receipts generate without a phone call.",
        Icon: ZapIcon,
    },
    {
        title: "Every state's tenancy law, applied",
        body: 'ARIA applies the tenancy law of the state where each property is located — the notice-to-quit framework is built in and computed when a notice is served, with the Lagos statute encoded in the corpus and every other state\'s notice carrying a verification flag against the current statute before service.',
        Icon: ScalesIcon,
    },
    {
        title: "Residents served, not chased",
        body: "The Residents' Portal answers 'where is my receipt?' before it is asked — payments, maintenance requests and notices in one place.",
        Icon: OfficeBuildingIcon,
    },
];

export const AtriumWhyRunOn: React.FC = () => {
    return (
        <section
            className="py-16 sm:py-20 lg:py-28"
            style={{ background: 'var(--color-sage)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="mb-10 md:mb-14 max-w-3xl">
                    <h2 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight text-slate-900 mb-4">
                        Why portfolios run on Atrium
                    </h2>
                    <p className="text-lg text-slate-600 max-w-2xl">
                        How Atrium helps Nigerian property managers and owners keep collections on schedule.
                    </p>
                </div>

                {/* The ruled register — attestation rows on hairlines */}
                <div className="max-w-5xl mx-auto border-y border-slate-300/50 divide-y divide-slate-300/50">
                    {WHY_RUN_ON.map((c, i) => (
                        <div key={i} className="at-ledger-row grid grid-cols-1 md:grid-cols-[auto_minmax(0,240px)_minmax(0,1fr)] gap-x-8 gap-y-3 md:gap-y-0 py-7 md:py-9 items-start">
                            <div className="w-11 h-11 flex items-center justify-center rounded-xl bg-white border border-slate-200/70 shadow-sm text-emerald-600">
                                <c.Icon className="w-5 h-5" />
                            </div>
                            <h3 className="font-display font-bold text-lg text-slate-900 tracking-tight leading-snug md:pt-1">
                                {c.title}
                            </h3>
                            <p className="text-slate-600 text-sm md:text-[0.9375rem] leading-[1.75] md:pt-1">
                                {c.body}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};
