import React from 'react';
import { ExternalLinkIcon } from '../../../constants';

/**
 * AtriumSentryPass — the gatehouse moment for /atrium.
 *
 * Photography-led band (the companion piece to the golden-hour hero): a
 * warm photograph of an estate gatehouse, with a small verification
 * exhibit sliding over its corner — a 6-digit pass code being checked at
 * the terminal. Copy is the shipped Sentry Pass feature copy (kept
 * verbatim); the band only art-directs it. Rounded-2xl frames, soft
 * shadows, clay warmth, emerald only for the verified state — never a
 * dark section. Presentational only, zero raw form elements.
 */

export const AtriumSentryPass: React.FC = () => {
    const buildSha = (import.meta as any).env?.VITE_BUILD_SHA || Date.now();
    return (
        <section
            aria-labelledby="atrium-sentry-heading"
            className="py-20 md:py-28"
            style={{ background: 'var(--color-paper)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                <div className="grid lg:grid-cols-12 gap-12 lg:gap-16 items-center">
                    {/* Left — the photograph, framed warm; the frame stays
                        fixed and the photograph steps 1.02 inside it on
                        hover (the motion layer) */}
                    <div className="lg:col-span-7 order-first">
                        <div className="relative mb-6 md:mb-8">
                            <div className="at-zoom rounded-2xl overflow-hidden shadow-elevation-2 border border-white/60">
                                <img
                                    src={`/assets/landing/atrium-gatehouse.jpg?v=${buildSha}`}
                                    alt="An estate gatehouse at a Nigerian residential community — the security terminal where visitor passes are verified"
                                    className="w-full aspect-[16/10] object-cover"
                                    loading="lazy"
                                />
                            </div>

                            {/* Verification exhibit — slides over the photo's corner */}
                            <div
                                className="absolute -bottom-6 right-4 md:-right-6 w-[240px] rounded-2xl bg-white border border-atrium-clay/25 shadow-elevation-2 p-5"
                                aria-label="Exhibit — a Sentry Pass visitor code being verified at the gatehouse terminal"
                            >
                                <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-3">
                                    Gatehouse terminal
                                </p>
                                <p className="font-mono nums-tabular text-2xl font-semibold tracking-[0.2em] text-slate-900">
                                    48 29 17
                                </p>
                                <div className="flex items-center gap-2 mt-3">
                                    <span className="w-2 h-2 rounded-full bg-atrium-emerald" aria-hidden="true" />
                                    <p className="font-mono text-2xs font-semibold uppercase tracking-wider text-emerald-700">
                                        Pass valid · expires 6:00 PM
                                    </p>
                                </div>
                                <p className="font-mono text-2xs tracking-wider text-slate-400 mt-2">
                                    VISITOR · T. ADEYEMI · UNIT B14
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Right — framing copy (feature copy kept verbatim).
                        AUDIT REMEDIATION (2026-12-18, P1/D-S1/D-S3): Sentry is
                        now a standalone product with its own landing surface —
                        the band presents BOTH commercial paths (standalone
                        enquiry; Atrium add-on) and links the marketing page.
                        The /sentry portal link stays in the footer as the
                        sign-in door; /visitormanagement is the product story. */}
                    <div className="lg:col-span-5">
                        <p className="at-kicker mb-5">
                            Sentry visitor management
                        </p>
                        <h2
                            id="atrium-sentry-heading"
                            className="font-display text-3xl md:text-4xl font-bold tracking-tight leading-[1.15] mb-6"
                            style={{ color: 'var(--color-ink)' }}
                        >
                            Every visitor, <span className="at-ruled">expected</span>.
                        </h2>
                        <p className="text-base md:text-lg leading-[1.7] text-slate-600 mb-6">
                            Generate 6-digit visitor access codes (plus a pass ID that works at
                            the gate) for guests, contractors, and delivery personnel.
                            Gatekeepers verify codes at the security terminal. Full audit trail
                            with check-in/check-out timestamps, and an offline lookup cache
                            (last 100) for unreliable gatehouse connectivity — anything outside
                            the cache fails safe until the connection returns.
                        </p>
                        <p className="text-sm leading-relaxed text-slate-500 mb-4">
                            <strong className="text-slate-700">Sentry is also available standalone</strong> — an
                            estate or organisation can run the gate without Atrium. For Atrium
                            subscribers it slots straight in: residents raise visits from the
                            portal, and the gate log sits beside the rest of the estate&rsquo;s operations.
                        </p>
                        {/* D-S7: the activation gate and the 50-unit cap are real
                            entitlement behaviour (firms.vmsEnabled granted by
                            founder review — tests/unit/vmsEntitlement.test.ts;
                            up to 50 units per the in-app add-on panel) and are
                            disclosed on every surface that sells the add-on. */}
                        <p className="text-sm leading-relaxed text-slate-500 mb-6">
                            The add-on is &#8358;7,500/month after a 30-day trial, available to every plan. Activation follows a brief setup review, and it covers up to 50 units (larger estates: custom quote).
                        </p>
                        <div className="flex flex-wrap items-center gap-4 mb-8">
                            <a
                                href="/visitormanagement"
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 transition-all duration-150 active:scale-[0.98]"
                            >
                                Explore Sentry
                                <ExternalLinkIcon className="w-3.5 h-3.5" />
                            </a>
                            <span className="text-2xs font-mono uppercase tracking-widest text-slate-400">
                                SentryPass Portal — sign in via the footer
                            </span>
                        </div>
                        <div className="flex flex-wrap gap-6">
                            <div>
                                <p className="font-mono nums-tabular text-2xl font-semibold text-atrium-emerald">
                                    100
                                </p>
                                <p className="text-sm text-slate-500 mt-1">visitors cached offline</p>
                            </div>
                            <div>
                                <p className="font-mono nums-tabular text-2xl font-semibold text-atrium-emerald">
                                    30 days
                                </p>
                                <p className="text-sm text-slate-500 mt-1">free trial, then &#8358;7,500/mo</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};
