import React, { useState } from 'react';
import { HeroVideo } from '../../../components/HeroVideo';

/**
 * VegaHero — the courtroom-anchored rebuild (2026-12-12 chambers pass).
 *
 * The owner's brief: "Crisp headline focused on running chambers,
 * litigation diaries, and client trust accounting without dropped dates or
 * scattered files — paired with an interactive Live Matter & Courtroom
 * Preview (showing High Court → Court of Appeal chaining, endorsements,
 * and next adjourned dates)."
 *
 * The composition keeps the owner-refined video band (R70: the clip is the
 * landing-page background at EVERY width, flush under the header, the copy
 * seated at 11.5vw into the band, the wrapper min-h'd to the band's box)
 * and reshapes the copy seat from centred to an ASYMMETRIC SPLIT: the
 * headline and CTA on the left, the LIVE MATTER PREVIEW on the right — a
 * white docket sheet that reads over the band at any depth (it is opaque,
 * so it needs no veil of its own).
 *
 * The preview is the page's Preview-chip register (the same honesty the
 * suite and the why-Nigeria band carry): it demonstrates the REAL matter
 * model — suit number, court, party designations, the Round-57 appeal
 * chain (the High Court file and its Court of Appeal child), the Court
 * Mode endorsement feed and the synthesized next adjourned date. The chain
 * nodes are clickable: tapping Court of Appeal flips the docket to the
 * appellate file. Sample data, clearly chipped as a preview; the fields
 * are the product's own.
 *
 * The ONE honest primary CTA ("Get Started", Vega-scoped signup) is kept;
 * the trial microcopy pill rides in the copy column.
 */

type DocketFace = {
    court: string;
    fileLabel: string;
    fileNo: string;
    parties: string;
    posture: [string, string];
    parent?: string;
    entries: { date: string; text: string }[];
    nextLabel: string;
};

const HC_FACE: DocketFace = {
    court: 'High Court of Lagos State',
    fileLabel: 'Suit No.',
    fileNo: 'LD/2453/2024',
    parties: 'Okonkwo v. Meridian Motors Ltd.',
    posture: ['Claimant', 'Defendant'],
    entries: [
        { date: '12 Dec', text: 'Court sat. Claimant\u2019s counsel cross-examined PW-1; hearing continues.' },
        { date: '28 Nov', text: 'Further amended statement of defence filed and served.' },
    ],
    nextLabel: 'Thu 21 Jan 2027 \u00b7 9:00 am \u00b7 Court 7',
};

const CA_FACE: DocketFace = {
    court: 'Court of Appeal, Lagos Division',
    fileLabel: 'Appeal No.',
    fileNo: 'CA/LAG/2026/118',
    parties: 'Okonkwo v. Meridian Motors Ltd.',
    posture: ['Appellant', 'Respondent'],
    parent: 'from LD/2453/2024 (High Court)',
    entries: [
        { date: '03 Dec', text: 'Record of appeal transmitted; briefs to be filed within the computed window.' },
        { date: '17 Nov', text: 'Notice of appeal filed by the claimant against the interlocutory ruling.' },
    ],
    nextLabel: 'Tue 9 Feb 2027 \u00b7 10:00 am \u00b7 Panel 2',
};

/** The Live Matter & Courtroom Preview — the docket sheet. */
const MatterPreview: React.FC = () => {
    const [face, setFace] = useState<'hc' | 'ca'>('hc');
    const docket = face === 'hc' ? HC_FACE : CA_FACE;

    return (
        <div className="relative bg-white border border-slate-200/80 rounded-2xl shadow-[0_24px_60px_-24px_rgba(15,23,42,0.35)] overflow-hidden">
            {/* The docket head — the Preview chip (the page's exhibit
                honesty register) and the chain. */}
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-200/70">
                <div className="flex items-center justify-between gap-3 mb-4">
                    <span className="inline-block rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-2xs tracking-widest text-slate-600">
                        PREVIEW
                    </span>
                    <span className="font-mono text-2xs tracking-widest text-slate-400">
                        LIVE MATTER
                    </span>
                </div>
                {/* The chain — High Court to Court of Appeal. Click a node to
                    flip the docket to that file (the Round-57 model: the two
                    files are one family). */}
                <div role="group" aria-label="The appeal chain — switch the file">
                    <div className="flex items-center gap-2.5">
                        {([
                            { key: 'hc' as const, label: 'High Court' },
                            { key: 'ca' as const, label: 'Court of Appeal' },
                        ]).map((node, i) => {
                            const on = face === node.key;
                            return (
                                <React.Fragment key={node.key}>
                                    {i === 1 && (
                                        <span className="flex-1 min-w-6 h-px bg-slate-300" aria-hidden="true" />
                                    )}
                                    <button
                                        type="button"
                                        aria-pressed={on}
                                        onClick={() => setFace(node.key)}
                                        className={`rounded-full px-4 py-1.5 text-xs font-semibold border transition-all duration-200 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A8A] ${
                                            on
                                                ? 'bg-[#1E3A8A] border-[#1E3A8A] text-white'
                                                : 'bg-white border-slate-200 text-slate-500 hover:border-[#1E3A8A]/50 hover:text-[#1E3A8A]'
                                        }`}
                                    >
                                        {node.label}
                                    </button>
                                </React.Fragment>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* The docket body — the active file's face. */}
            <div className="px-5 sm:px-6 py-5" key={face}>
                <p className="text-sm text-slate-500 mb-1.5">{docket.court}</p>
                <p className="font-mono text-lg font-semibold tracking-tight text-slate-900 mb-1">
                    {docket.fileLabel} {docket.fileNo}
                </p>
                <p className="font-display text-base font-semibold text-slate-900 tracking-tight mb-2">
                    {docket.parties}
                </p>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                    <span className="rounded-full bg-[#1E3A8A]/10 border border-[#1E3A8A]/25 px-3 py-0.5 text-xs font-semibold text-[#1E3A8A]">
                        {docket.posture[0]}
                    </span>
                    <span className="text-slate-300 text-xs" aria-hidden="true">v</span>
                    <span className="rounded-full bg-slate-100 border border-slate-200 px-3 py-0.5 text-xs font-semibold text-slate-600">
                        {docket.posture[1]}
                    </span>
                    {docket.parent && (
                        <span className="text-xs text-slate-400 italic">{docket.parent}</span>
                    )}
                </div>

                {/* The endorsements — the Court Mode feed. */}
                <div className="border-t border-slate-200/70 pt-4 mt-3">
                    <p className="font-mono text-2xs tracking-[0.16em] text-slate-400 mb-3">
                        ENDORSEMENTS
                    </p>
                    <ul className="space-y-3">
                        {docket.entries.map((e) => (
                            <li key={e.date} className="flex gap-3.5">
                                <span className="font-mono text-2xs font-semibold text-slate-400 pt-0.5 w-12 flex-shrink-0">
                                    {e.date}
                                </span>
                                <span className="text-[13px] leading-[1.6] text-slate-600">{e.text}</span>
                            </li>
                        ))}
                    </ul>
                </div>

                {/* The next adjourned date — the diary's synthesis. */}
                <div className="border-t border-slate-200/70 pt-4 mt-4 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-2xs tracking-[0.16em] text-slate-400">
                        NEXT ADJOURNED DATE
                    </span>
                    <span className="inline-block rounded-lg bg-slate-900 px-3 py-1.5 font-mono text-xs font-semibold text-white">
                        {docket.nextLabel}
                    </span>
                </div>
            </div>
        </div>
    );
};

export const VegaHero: React.FC<{
    /** The primary CTA node (Vega-styled button), passed in by the site index. */
    cta: React.ReactNode;
}> = ({ cta }) => (
    <section id="home" className="relative overflow-hidden bg-white">
        {/* ── The split — riding ON the band at EVERY width (R70, held).
            The wrapper is sized to AT LEAST the band's box (4rem + safe-area
            = the band's flush-under-header offset, Task 97; 56.25vw = the
            16:9 band height at any width) so whatever follows the hero
            always starts past the band foot; min-h, not h, because at
            narrow widths the content is TALLER than the band — it runs on
            past the foot onto the section's white. The copy is top-anchored
            into the band at 11.5vw — R69's measured seat. The 2026-12-12
            rebuild seats the copy LEFT and the live matter preview RIGHT. ── */}
        <div className="relative z-10 px-4 sm:px-6 pt-[calc(4rem+env(safe-area-inset-top,0px)+11.5vw)] min-h-[calc(4rem+env(safe-area-inset-top,0px)+56.25vw)]">
            <div className="max-w-7xl mx-auto">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
                    {/* The copy — left column, left-aligned. */}
                    <div className="lg:col-span-7">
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
                            hearing reminder fired on time.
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
                            NO CREDIT CARD · 30-DAY TRIAL · DRAFTPRO INCLUDED
                        </p>
                    </div>

                    {/* The live matter preview — right column, the white
                        docket sheet over the band. */}
                    <div
                        className="lg:col-span-5 w-full max-w-md lg:max-w-none lg:justify-self-end"
                        data-vg-reveal
                        style={{ '--vg-d': '240ms' } as React.CSSProperties}
                    >
                        <MatterPreview />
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
