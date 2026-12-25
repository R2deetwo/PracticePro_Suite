/**
 * AboutSection — the W18 who-we-are, restored + the people restored.
 *
 * R33 (owner: "you have started removing human beings from the sites
 * … we need to do a personalization so we are selling to real people"):
 * the section carries the team's photograph again — faces beside the
 * facts. R62: the copy tightens by owner direction ("the second and
 * third paragraphs are not necessary… i certainly dont want to have
 * the issue of vega and atrium over flogged it seems desparate") —
 * the product roll-call and the vendor-vs-partner musing retire; one
 * tightened paragraph keeps the credibility point (we run our own
 * systems in production) without naming names. The at-a-glance
 * systems enumeration retires with it.
 */
import React from 'react';
import { Button } from '../../../components/ui';
import { useScrollReveal } from '../hooks';
import { MapPinIcon, ShieldCheckIcon, ZapIcon } from '../../../constants';

// ─── WHO WE ARE (corporate hub) — about the company ────────────────────────
// Where "Lagos, Nigeria" legitimately lives: not as a top-of-page eyebrow,
// but as the company's identity — a software company that runs its own
// products in production, which is the credibility pitch for client builds.

const ABOUT_FACTS: Array<{
    text: string;
    Icon: React.ComponentType<{ className?: string }>;
}> = [
    {
        text: 'Payments, messaging, portals and AI automation shipping today, not planned',
        Icon: ZapIcon,
    },
    {
        text: 'NDPA 2023-aligned data handling, encrypted in transit and at rest',
        Icon: ShieldCheckIcon,
    },
    {
        text: 'Working with businesses across Nigeria and beyond — wherever a process needs a system',
        Icon: MapPinIcon,
    },
];

export const AboutSection: React.FC<{ onContactSales: () => void }> = ({ onContactSales }) => {
    // W10: the section settles in as a cascade — eyebrow, headline and each
    // paragraph arrive in sequence, then the facts card rises after the
    // copy (the old single-block reveal read as bland).
    const leftRef = useScrollReveal<HTMLDivElement>();
    const cardRef = useScrollReveal<HTMLDivElement>();
    return (
        <section id="about" className="py-16 sm:py-24" style={{ background: 'var(--color-paper)' }}>
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16 max-w-6xl mx-auto items-center">
                    <div ref={leftRef} className="w9-reveal-stagger">
                        <p className="text-xs sm:text-xs font-bold uppercase tracking-[0.3em] mb-4" style={{ color: 'var(--color-moss)' }}>
                            Who we are
                        </p>
                        <h2 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight text-slate-900 mb-6">
                            Built in Lagos.
                            <br />
                            Run in production.
                        </h2>
                            <p className="text-slate-600 leading-[1.75] mb-5">
                                PracticePro Systems is a software company based in Lagos, Nigeria. We build
                                the systems businesses use to manage their affairs — the daily operating
                                software that tracks the work, moves the money, talks to the customers and
                                keeps the records straight.
                            </p>
                            <p className="text-slate-600 leading-[1.75]">
                                We run our own systems in production every working day, so the
                                foundations a client build stands on — payments, messaging, portals,
                                automation, security — are already live, not on a roadmap. And when a
                                business needs something that doesn&apos;t exist yet, we build that too.
                            </p>
                    </div>
                    {/* Lagos identity card — brand-tinted architectural visual.
                        Replaces the former team photograph (removed per owner
                        direction: no stock/unaffiliated people presented as
                        staff). Keeps the same visual slot and scrim treatment. */}
                    <div ref={cardRef} className="w9-reveal flex flex-col" style={{ '--w9-d': '420ms' } as React.CSSProperties}>
                        <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-sm mb-6">
                            {/* Lagos skyline — inline SVG, no external asset needed */}
                            <div className="w-full h-64 sm:h-72 bg-gradient-to-br from-slate-900 via-primary-900 to-emerald-900 flex items-end overflow-hidden">
                                <svg
                                    viewBox="0 0 800 320"
                                    xmlns="http://www.w3.org/2000/svg"
                                    preserveAspectRatio="xMidYMax meet"
                                    className="w-full absolute inset-0 h-full object-cover opacity-40"
                                    aria-hidden="true"
                                >
                                    {/* Skyline silhouette — stylised Lagos high-rises */}
                                    <rect x="30"  y="140" width="40"  height="180" fill="currentColor" className="text-emerald-400"/>
                                    <rect x="35"  y="100" width="30"  height="40"  fill="currentColor" className="text-emerald-400"/>
                                    <rect x="80"  y="80"  width="55"  height="240" fill="currentColor" className="text-primary-400"/>
                                    <rect x="88"  y="40"  width="10"  height="40"  fill="currentColor" className="text-primary-300"/>
                                    <rect x="145" y="110" width="45"  height="210" fill="currentColor" className="text-emerald-500"/>
                                    <rect x="200" y="60"  width="70"  height="260" fill="currentColor" className="text-primary-500"/>
                                    <rect x="215" y="20"  width="12"  height="40"  fill="currentColor" className="text-primary-300"/>
                                    <rect x="280" y="120" width="38"  height="200" fill="currentColor" className="text-slate-400"/>
                                    <rect x="328" y="90"  width="52"  height="230" fill="currentColor" className="text-emerald-400"/>
                                    <rect x="390" y="50"  width="65"  height="270" fill="currentColor" className="text-primary-400"/>
                                    <rect x="400" y="10"  width="10"  height="40"  fill="currentColor" className="text-primary-300"/>
                                    <rect x="465" y="130" width="40"  height="190" fill="currentColor" className="text-slate-400"/>
                                    <rect x="515" y="70"  width="58"  height="250" fill="currentColor" className="text-emerald-500"/>
                                    <rect x="583" y="100" width="45"  height="220" fill="currentColor" className="text-primary-400"/>
                                    <rect x="638" y="140" width="35"  height="180" fill="currentColor" className="text-slate-400"/>
                                    <rect x="683" y="80"  width="60"  height="240" fill="currentColor" className="text-emerald-400"/>
                                    <rect x="693" y="40"  width="10"  height="40"  fill="currentColor" className="text-primary-300"/>
                                    <rect x="753" y="120" width="47"  height="200" fill="currentColor" className="text-primary-500"/>
                                    {/* Waterline */}
                                    <rect x="0" y="300" width="800" height="20" fill="currentColor" className="text-primary-900" opacity="0.5"/>
                                </svg>
                                {/* Subtle grid overlay — product-craft texture */}
                                <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,0.1) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,0.1) 1px,transparent 1px)', backgroundSize: '40px 40px' }} />
                            </div>
                            {/* Scrim — same legibility treatment as the former photo */}
                            <div
                                className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-5 pt-14"
                                aria-hidden="true"
                            />
                            <div className="absolute inset-x-0 bottom-0 p-5">
                                <p className="text-white text-sm font-bold tracking-tight">
                                    Built in Lagos, Nigeria
                                </p>
                                <p className="text-white/85 text-xs leading-relaxed mt-1">
                                    Software that runs real legal and property operations —
                                    built, operated and improved in Lagos every working day.
                                </p>
                            </div>
                        </div>
                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 sm:p-10 flex flex-col flex-1">
                            <p className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-6">PracticePro Systems at a glance</p>
                            <ul className="space-y-6 flex-1">
                                {ABOUT_FACTS.map((f, i) => (
                                    <li key={i} className="flex items-start gap-4">
                                        <span className="w-9 h-9 rounded-lg bg-primary-50 text-primary-600 flex items-center justify-center flex-shrink-0">
                                            <f.Icon className="w-5 h-5" />
                                        </span>
                                        <span className="text-sm leading-[1.7] text-slate-700">{f.text}</span>
                                    </li>
                                ))}
                            </ul>
                            <div className="border-t border-slate-100 mt-8 pt-6">
                                <Button
                                    variant="bare"
                                    onClick={onContactSales}
                                    className="text-sm font-semibold text-primary-600 hover:text-primary-700 transition-colors min-h-[2rem] inline-flex items-center gap-1.5"
                                >
                                    Talk to us <span aria-hidden="true">→</span>
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};
