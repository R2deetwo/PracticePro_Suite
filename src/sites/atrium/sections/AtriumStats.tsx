import React from 'react';

/**
 * AtriumStats — /atrium's own stat band ("The Well-Kept Estate" register).
 *
 * The sage section break between the photography hero and the features
 * grid. The composition pass: four left-aligned LEDGER COLUMNS — each
 * fact opens with a short emerald rule, the value sits in the tabular
 * mono the receipts use, the label below it — the register look, not a
 * centered scoreboard. Content is always visible (no scroll reveal).
 *
 * Extracted verbatim from the retired shared StatsDemarcator (Pass B):
 * the atrium branch only, now living in an Atrium-owned file.
 */

const ATRIUM_STATS = [
    // 2026-11-23 claims audit (owner direction): no unproven metrics — the
    // uptime SLA and the infinite-range unit stat are retired. "Monitored
    // around the clock" is true (ALOA X and the health watchdog sweep
    // continuously; an uptime percentage returns when a public status page
    // is linked). The NDPA line uses the aligned-safeguards phrasing —
    // no certification is claimed.
    // AUDIT REMEDIATION P0.5 (2026-12-18): the old unit-floor targeting stat
    // had no basis in the product (the Starter tier manages UP TO 10 units,
    // so the number quietly excluded the small landlord the page elsewhere
    // welcomes). Replaced with the enforced plan ladder from
    // src/constants/tiers.ts. COMMERCIAL RESET 2026-12-22: Starter includes
    // 20 units (cap 35), Growth 60 (cap 120), Pro 250 (cap 500 with the
    // additional-unit rate), Enterprise custom beyond — the enforced span a
    // self-serve portfolio covers is 20-500. Grounded in code, not marketing.
    { value: '20-500', label: 'Units per Portfolio' },
    { value: 'End-to-End', label: 'Rent Collection' },
    { value: 'Monitored', label: 'Around the Clock' },
    { value: 'NDPA 2023', label: 'Aligned Safeguards' },
];

export const AtriumStats: React.FC = () => {
    return (
        <section
            className="w-full py-12 sm:py-16 lg:py-20 px-4 sm:px-6"
            style={{ background: 'var(--color-sage)' }}
        >
            <div className="max-w-6xl mx-auto">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-8 md:gap-x-10">
                    {ATRIUM_STATS.map((s, i) => (
                        <div key={i} className="at-statcol">
                            <p
                                className="font-mono nums-tabular font-bold whitespace-nowrap text-xl sm:text-2xl md:text-[1.7rem] leading-tight"
                                style={{ color: 'var(--color-ink)' }}
                            >
                                {s.value}
                            </p>
                            <p className="leading-snug text-xs md:text-sm text-slate-600 mt-1.5">
                                {s.label}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};
