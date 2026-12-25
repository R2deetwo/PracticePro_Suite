import React from 'react';
import { EstateExplorer } from './estate/EstateExplorer';
import { EstatePhoneExplorer } from './estate/EstatePhoneExplorer';

/**
 * AtriumEstate — the "Estate, at a glance" band for /atrium.
 *
 * R40 carried two live captures (laptop + phone). R41 owner direction
 * took it further: "I need you to figure out how we can do it so the
 * users or the potential customers can look at this and just almost
 * play around with it… hover… click on one of the properties… also be
 * able to click on units, and when they open the unit, they should be
 * able to see the menu… if you click on more, it should show you the
 * rest… even if it's in this small space… also on the phone."
 *
 * So the band now runs the workspace itself (both frames are the
 * estateChrome replica on the app's own demo estate): the laptop frame
 * on the left, the phone frame on the right — a proper screen, edge to
 * edge, no letterboxing. Interactive BY OWNER DIRECTION (R41); labelled
 * honestly as an interactive preview, never as a capture.
 *
 * AUDIT REMEDIATION P1-7 / 9.4 (2026-12-18): the visible copy names the
 * interactive preview; below md the desktop frame collapses away (its
 * properties panel is hidden there, which left an empty laptop with no
 * path into the demo) and the handset carries the experience alone; the
 * handset renders at the largest size its column affords — the real
 * 390px width from md up — instead of a fixed 0.72 scale that broke the
 * 44px touch floor.
 *
 * The colour semantics the page teaches elsewhere (emerald settled,
 * amber due, rose overdue) remain the app's own.
 */
export const AtriumEstate: React.FC = () => {
    // AUDIT REMEDIATION 9.4 (2026-12-18): fit-to-container handset scale.
    // The measuring wrapper spans the column (w-full through the figure),
    // so the bezel's shrink-wrap cannot make the measurement circular.
    // useLayoutEffect so the first paint already carries the right size.
    const phoneWrapRef = React.useRef<HTMLDivElement>(null);
    const [phoneScale, setPhoneScale] = React.useState(1);
    React.useLayoutEffect(() => {
        const el = phoneWrapRef.current;
        if (!el) return;
        const BEZEL_PX = 20; // the handset bezel's 10px padding, both sides
        const compute = () => {
            const next = Math.max(0.6, Math.min(1, (el.clientWidth - BEZEL_PX) / 390));
            setPhoneScale((prev) => (Math.abs(prev - next) > 0.001 ? next : prev));
        };
        compute();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', compute);
            return () => window.removeEventListener('resize', compute);
        }
        const ro = new ResizeObserver(compute);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return (
        <section
            aria-labelledby="atrium-estate-heading"
            className="py-20 md:py-28"
            style={{ background: 'var(--color-paper)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                {/* Section head — warm, human, unhurried */}
                <div className="max-w-2xl mb-10 md:mb-14">
                    <p className="at-kicker mb-5">
                        Revenue Monitor
                    </p>
                    <h2
                        id="atrium-estate-heading"
                        className="font-display text-3xl md:text-4xl font-bold tracking-tight leading-[1.15] mb-6"
                        style={{ color: 'var(--color-ink)' }}
                    >
                        The estate, at a glance.
                    </h2>
                    <p className="text-base md:text-lg leading-[1.7] text-slate-600">
                        Every unit, every tenant, every lease — the portfolio as it actually
                        stands. What follows is an interactive preview: the app itself, running
                        on a real demo estate — the workspace on the laptop-sized screen, the
                        manager&rsquo;s app on the phone. Click into them — open a property,
                        open a unit, pull its menu. No dashboards to build, no spreadsheets
                        to reconcile; the moment a lease ends or a unit turns over, this
                        view already knows. On small screens the handset carries the
                        preview; the workspace joins it from tablet widths up.
                    </p>
                </div>

                {/* The desk — one raised surface carrying both live frames:
                    the workspace and the handset sit on the same sheet,
                    the way they sit on the manager's actual table. */}
                <div className="at-desk p-4 sm:p-6 md:p-8">
                    <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-center">
                        {/* Left — the WORKSPACE, playable. Collapses below
                            md (audit 9.4): the properties panel is hidden
                            there, which left an empty laptop with no path
                            into the demo. */}
                        <div className="hidden md:block lg:col-span-7">
                            <figure className="m-0">
                                <div className="rounded-xl overflow-hidden border border-slate-200/80 bg-white shadow-elevation-2 h-[440px] sm:h-[520px] lg:h-[560px]">
                                    <EstateExplorer />
                                </div>
                                {/* The deck — a thin base under the screen */}
                                <div className="mx-auto mt-2.5 h-2 w-1/4 rounded-full bg-white/85 border border-slate-200/70" aria-hidden="true" />
                            </figure>
                        </div>

                        {/* Right — the PHONE: a proper screen, no void.
                            The bezel shrink-wraps the screen (w-fit); the
                            scale is measured from the column (audit 9.4), so
                            the handset renders at its real 390px layout from
                            md up and fits smaller widths below. */}
                        <div className="lg:col-span-5 flex flex-col items-center">
                            <figure className="m-0 w-full flex flex-col items-center">
                                <div ref={phoneWrapRef} className="w-full flex justify-center">
                                    {/* The handset — a dark bezel hugging the running app */}
                                    <div className="w-fit rounded-[2.2rem] bg-slate-900 p-[10px] shadow-[0_24px_48px_-20px_rgb(28_25_23/0.5)]">
                                        <div className="rounded-[1.6rem] overflow-hidden bg-white">
                                            <EstatePhoneExplorer scale={phoneScale} />
                                        </div>
                                    </div>
                                </div>
                            </figure>
                        </div>
                    </div>
                </div>

                {/* The reading — what the statuses mean, in the app's own coding */}
                <div className="mt-12 md:mt-14 max-w-4xl mx-auto border-t border-slate-200/80 pt-6">
                    <p className="text-sm leading-[1.8] text-slate-600 text-center">
                        <span className="font-semibold text-slate-800">Occupied</span> units carry
                        their tenant, phone and lease end; <span className="font-semibold text-slate-800">vacant</span>{' '}
                        and <span className="font-semibold text-slate-800">maintenance</span> units read
                        as operations, not money trouble; rent due dates and service-charge
                        states sit on each card — the same colour coding the{' '}
                        <span className="font-semibold text-atrium-emerald">default monitor</span> and the
                        residents&rsquo; portal use, so everyone in the estate reads the same ledger.
                    </p>
                </div>
            </div>
        </section>
    );
};
