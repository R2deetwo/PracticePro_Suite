import React from 'react';
import { ScalesIcon, LockClosedIcon, KeyIcon } from '../../../constants';

/**
 * AtriumTrust — /atrium's own trust strip ("The Well-Kept Estate").
 *
 * The quiet compliance strip between the stats band and the features
 * grid: rounded icon coins on white, the estate's papers-in-order feel.
 * Content is always visible (no scroll reveal — the strip is a seam,
 * not a scene). Extracted verbatim from the retired shared
 * TrustBadgesStrip (Pass B).
 */

const BADGES = [
    // 2026-11-23 claims audit (owner direction): no certification claim
    // ("Compliant") and no orphan asterisk — encryption is stated plainly.
    // Matches the Vega trust strip's aligned-safeguards phrasing.
    { label: 'NDPA 2023-Aligned Safeguards', Icon: ScalesIcon },
    { label: 'TLS 1.3 In Transit', Icon: LockClosedIcon },
    { label: 'Data Encrypted at Rest', Icon: KeyIcon },
];

export const AtriumTrust: React.FC = () => {
    return (
        <div className="bg-white border-y border-slate-200/60 py-5 px-4 sm:px-6">
            <div className="container mx-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-3 sm:gap-x-6 md:gap-x-10">
                {BADGES.map((b, i) => (
                    <div key={i} className="flex items-center gap-2.5">
                        <div className="trust-badge-icon w-8 h-8 rounded-full bg-emerald-50/70 border border-emerald-200/50 flex items-center justify-center">
                            <b.Icon className="w-4 h-4 text-emerald-700/80" />
                        </div>
                        <span className="text-2xs sm:text-xs font-semibold text-slate-600 tracking-wide whitespace-nowrap">
                            {b.label}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
};
