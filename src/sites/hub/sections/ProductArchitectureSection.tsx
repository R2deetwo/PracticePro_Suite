import React, { useState } from 'react';
import { Button } from '../../../components/ui';
import { useScrollReveal } from '../hooks';
import { VegaMark, AtriumMark, KompleteMark } from '../../../components/marketing/brand/ProductMarks';

/**
 * ProductArchitectureSection — the architectural blueprint (2026-12-12,
 * the parent-company pass).
 *
 * The owner's brief: "Use an interactive tabbed/stacked architectural
 * blueprint layout comparing Atrium (property, rent cycles, service
 * charges, ARIA) vs. Vega (litigation, multi-tier appeals, Court Mode,
 * RPC Rule 23, ALOA) vs. Komplete (unified workspace), with clear routing
 * to each dedicated product page" — explicitly NOT a card grid.
 *
 * The composition: an index rail on the left (the three surfaces, chosen
 * like drawings from a register), and the active surface's SHEET on the
 * right — a hairline-ruled subsystem register in the drafting-paper
 * register the page's close already owns (corner ticks, mono element
 * codes). Every subsystem row states something the product does today —
 * the 2026-11-22 claims-audit rule — so the register doubles as the
 * honest spec.
 *
 * R21 (routing): Vega and Atrium open their own pages in a new tab;
 * Komplete — the two together, never a third product (R29) — opens the
 * conversation, because that is its honest entry.
 */

type Subsystem = { code: string; name: string; runs: string };

type Architecture = {
    id: 'atrium' | 'vega' | 'komplete';
    name: string;
    role: string;
    premise: string;
    Mark: React.ComponentType<{ className?: string }>;
    systems: Subsystem[];
    route?: string;
    routeLabel?: string;
};

const ARCHITECTURES: Architecture[] = [
    {
        id: 'atrium',
        name: 'Atrium',
        role: 'Property Management OS',
        premise: 'The operating system for Nigerian property portfolios — the estate, its money and its people, kept well.',
        Mark: AtriumMark,
        systems: [
            { code: 'AT-01', name: 'Property & tenancy records', runs: 'Every unit, lease and tenant kept current — the portfolio\u2019s single source of truth.' },
            { code: 'AT-02', name: 'Rent cycles & arrears', runs: 'Invoicing, collections, defaulter tracking and automatic receipts — rent recorded the moment it lands.' },
            { code: 'AT-03', name: 'Service charges & financials', runs: 'Estates\u2019 outgoings and the portfolio\u2019s money on one ledger, reconciled per estate.' },
            { code: 'AT-04', name: 'ARIA — the estate\u2019s assistant', runs: 'Resident requests, status answers and workflow hand-offs, handled by Atrium\u2019s AI.' },
            { code: 'AT-05', name: 'Residents\u2019 portal', runs: 'Self-service for the people who live and work in the portfolio — receipts, requests, any hour, any phone.' },
        ],
        route: '/atrium',
        routeLabel: 'Explore Atrium',
    },
    {
        id: 'vega',
        name: 'Vega',
        role: 'Legal Practice OS',
        premise: 'The operating system for Nigerian law practices — the matters, the diary and the money of a chambers, kept to standard.',
        Mark: VegaMark,
        systems: [
            { code: 'VG-01', name: 'Matters & litigation records', runs: 'Every file by court, division and stage — suit numbers, parties and documents in one record.' },
            { code: 'VG-02', name: 'Multi-tier appeals', runs: 'Appeal numbers, who appealed and the posture, with the parent file linked — the chain from High Court to Court of Appeal kept in one family.' },
            { code: 'VG-03', name: 'Court Mode', runs: 'Distraction-free appearance logging — endorsements, orders and next adjourned dates computed into the diary.' },
            { code: 'VG-04', name: 'Deadlines by the right rules', runs: 'Record the service of any process; the response window computes under the matter\u2019s Civil Procedure Rules, the rule cited on every entry.' },
            { code: 'VG-05', name: 'ALOA & DraftPro', runs: 'Nigerian court-formatted drafting, contract analysis and matter-grounded research — the copilot that knows the file.' },
            { code: 'VG-06', name: 'RPC Rule 23 trust accounting', runs: 'Client funds held separate from the chambers\u2019 account — reconciled per client, every movement in the audit log.' },
        ],
        route: '/vega',
        routeLabel: 'Explore Vega',
    },
    {
        id: 'komplete',
        name: 'Komplete',
        role: 'The unified suite',
        premise: 'Vega and Atrium on one workspace — for the firms that litigate and keep property, and want the practice and the portfolio in one terminal.',
        Mark: KompleteMark,
        systems: [
            { code: 'KP-01', name: 'One login, both systems', runs: 'Vega\u2019s chambers and Atrium\u2019s estate on a single workspace — the practice and the portfolio in one terminal.' },
            { code: 'KP-02', name: 'One subscription', runs: 'A single flat-rate plan covering both products — simpler to buy, simpler to run.' },
            { code: 'KP-03', name: 'One support line', runs: 'The same team runs, monitors and supports both systems — one accountable partner for the firm\u2019s software.' },
        ],
        routeLabel: 'Ask about Komplete',
    },
];

export const ProductArchitectureSection: React.FC<{ onContactSales: () => void }> = ({ onContactSales }) => {
    const [active, setActive] = useState(0);
    const headRef = useScrollReveal<HTMLDivElement>();
    const bodyRef = useScrollReveal<HTMLDivElement>();
    const arch = ARCHITECTURES[active];

    return (
        <section id="architecture" className="py-16 sm:py-24 bg-white relative">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 relative">
                {/* The head — left-aligned, no eyebrow: the register speaks
                    for itself. */}
                <div ref={headRef} className="w9-reveal max-w-3xl mb-12 md:mb-16">
                    <h2 className="font-display text-3xl sm:text-4xl md:text-[2.9rem] leading-[1.08] tracking-[-0.02em] font-bold text-[#11181C] mb-5">
                        One company. Two products. One suite.
                    </h2>
                    <p className="text-lg text-slate-600 leading-[1.75]">
                        Atrium runs the property portfolio. Vega runs the law practice. Komplete
                        runs both on one workspace. Walk the register — every subsystem below is
                        in the product today.
                    </p>
                </div>

                <div ref={bodyRef} className="w9-reveal grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 max-w-6xl mx-auto items-start">
                    {/* The index rail — the register's drawings. Sticky on
                        desktop; a segmented rail on mobile. */}
                    <div
                        role="tablist"
                        aria-label="The product register"
                        className="lg:col-span-4 lg:sticky lg:top-24 min-w-0"
                    >
                        <div className="flex lg:flex-col gap-2 lg:gap-0 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
                            {ARCHITECTURES.map((a, i) => {
                                const on = i === active;
                                return (
                                    <button
                                        key={a.id}
                                        role="tab"
                                        aria-selected={on}
                                        aria-controls="architecture-panel"
                                        id={`architecture-tab-${a.id}`}
                                        onClick={() => setActive(i)}
                                        className={`flex-shrink-0 lg:flex-shrink lg:w-full text-left lg:border-t border-[#11181C]/10 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 rounded-lg lg:rounded-none ${
                                            on
                                                ? 'bg-[#11181C]/[0.04] lg:bg-transparent'
                                                : 'hover:bg-slate-50 lg:hover:bg-transparent'
                                        }`}
                                    >
                                        <div className="flex items-start gap-3.5 px-4 py-4 lg:px-1 lg:py-5">
                                            <span
                                                className={`mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0 transition-colors duration-200 ${
                                                    on ? 'bg-primary-600' : 'bg-slate-300'
                                                }`}
                                                aria-hidden="true"
                                            />
                                            <a.Mark className="w-6 h-6 flex-shrink-0" />
                                            <span className="min-w-0">
                                                <span className={`block font-display text-[15px] font-semibold tracking-tight ${on ? 'text-[#11181C]' : 'text-slate-500'}`}>
                                                    {a.name}
                                                </span>
                                                <span className="block text-xs text-slate-500 mt-0.5 whitespace-nowrap lg:whitespace-normal">
                                                    {a.role}
                                                </span>
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* The sheet — the active surface's subsystem register,
                        framed like a drawing with corner ticks. */}
                    <div
                        id="architecture-panel"
                        role="tabpanel"
                        aria-labelledby={`architecture-tab-${arch.id}`}
                        className="lg:col-span-8 min-w-0"
                    >
                        <div className="relative border border-[#11181C]/[0.12] bg-white">
                            {/* Corner ticks — the drafting register's marks. */}
                            {['top-0 left-0 border-t border-l', 'top-0 right-0 border-t border-r', 'bottom-0 left-0 border-b border-l', 'bottom-0 right-0 border-b border-r'].map((pos) => (
                                <span key={pos} className={`absolute w-3.5 h-3.5 border-[#11181C]/40 ${pos}`} aria-hidden="true" />
                            ))}

                            {/* The sheet head — premise + route. */}
                            <div className="px-6 sm:px-9 pt-8 pb-6 border-b border-[#11181C]/10 flex flex-col sm:flex-row sm:items-start gap-5 sm:gap-8 justify-between">
                                <div className="max-w-xl">
                                    <p className="flex items-baseline gap-2.5 mb-2.5">
                                        <arch.Mark className="w-6 h-6" />
                                        <span className="font-display text-xl font-semibold text-[#11181C] tracking-tight">{arch.name}</span>
                                        <span className="font-mono text-2xs uppercase tracking-widest text-primary-700">{arch.role}</span>
                                    </p>
                                    <p className="text-[15px] leading-[1.7] text-slate-600">{arch.premise}</p>
                                </div>
                                {arch.route ? (
                                    <Button
                                        variant="bare"
                                        onClick={() => window.open(arch.route, '_blank', 'noopener,noreferrer')}
                                        className="flex-shrink-0 inline-flex items-center rounded-full bg-[#11181C] text-white px-5 py-2.5 text-sm font-semibold hover:bg-black transition-colors active:scale-[0.98]"
                                        aria-label={`${arch.name} — opens its page in a new tab`}
                                    >
                                        {arch.routeLabel}
                                    </Button>
                                ) : (
                                    <Button
                                        variant="bare"
                                        onClick={onContactSales}
                                        className="flex-shrink-0 inline-flex items-center rounded-full bg-[#11181C] text-white px-5 py-2.5 text-sm font-semibold hover:bg-black transition-colors active:scale-[0.98]"
                                        aria-label="Ask us about Komplete"
                                    >
                                        {arch.routeLabel}
                                    </Button>
                                )}
                            </div>

                            {/* The subsystem register — hairline-ruled rows. */}
                            <div className="px-6 sm:px-9 divide-y divide-[#11181C]/[0.08]">
                                {arch.systems.map((s) => (
                                    <div key={s.code} className="grid sm:grid-cols-[7rem_1fr] gap-x-6 gap-y-1 py-5">
                                        <span className="font-mono text-2xs font-medium tracking-[0.14em] text-primary-700 pt-1" aria-hidden="true">
                                            {s.code}
                                        </span>
                                        <div>
                                            <h3 className="font-display text-[15px] sm:text-base font-semibold text-[#11181C] tracking-tight mb-1">
                                                {s.name}
                                            </h3>
                                            <p className="text-sm leading-[1.65] text-slate-600">{s.runs}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};
