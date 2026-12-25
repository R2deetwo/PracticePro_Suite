import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon } from '../../../constants';
import { Z_CLASS } from '../../../overlays/constants';
import {
    ATRIUM_TIERS,
    annualSavingsPct,
    computeAtriumQuote,
    DISPLAY_TIER_IDS,
    type AtriumBillingCycle,
    type AtriumQuote,
    type TierId,
} from '../../../constants/tiers';

/**
 * AtriumPricing — the restored pricing band (COMMERCIAL RESET 2026-12-22).
 *
 * RECOVERY RECORD (the owner brief, Part 6): the original calculator was
 * `src/components/marketing/atrium/AtriumPricing.tsx` — introduced in
 * 48cb8294 ("feat(design): Atrium Pass B — 'The Well-Kept Estate'
 * page-specific rebuild") and deleted in 50114874 ("feat(brand): product
 * identity for Vega & Atrium — tier-free pages", owner direction R21:
 * "remove all the custom tiers … pricing is sales-led now"). It was
 * recovered from that commit and rebuilt HERE rather than replaced from
 * scratch, keeping its structure: warm rounded-card register, emerald
 * Most-Popular treatment, the SCE framing, the interactive calculator
 * modal, and the #pricing anchor the nav keys on.
 *
 * WHAT CHANGED AND WHY (owner brief Parts 3/4/6/7):
 *   • ANNUAL FIRST — the band renders the annual subscription as the
 *     primary model (the pricing exercise's commercial direction); the
 *     monthly toggle remains as the deliberate alternative. The old
 *     hardcoded "Save 20%" badge LIED for Atrium (monthly = annual ÷ 10
 *     saves 16.7%, not 20%) — the badge is now computed per tier from the
 *     matrix via annualSavingsPct (TRS-14 rule).
 *   • ONE PRICING CALCULATION — every estimate on this page comes from
 *     computeAtriumQuote() in src/constants/tiers.ts, the same matrix the
 *     server-side payment catalogue mirrors (convex/planCatalog.ts, pinned
 *     by tests). The website cannot contradict checkout.
 *   • THE CALCULATOR IS A SALES TOOL (owner's words): it recommends the
 *     right plan, shows what is included, and when two plans can both host
 *     the portfolio it explains the difference instead of just picking the
 *     cheapest.
 *   • OVERAGE HONESTY — additional-unit rates are published for
 *     transparency, but the estimate labels them "from the first overage
 *     invoice" because overage billing is Stage 2 (tracked, unbilled) until
 *     the Paystack invoicing paths ship (doc 05 §4, C-C). The enforced truth
 *     today is the ladder + hard caps; the copy says exactly that.
 *   • OPTIONAL SERVICES — onboarding/implementation bands and the Sentry
 *     Access add-on are listed honestly as separately-contracted services.
 *     Collection Operations / commissions / per-visitor charges are NOT
 *     here (the brief forbids activating them; estate money is never
 *     PracticePro revenue).
 *   • The Komplete banner is NOT here — it renders on Vega only
 *     (unchanged rule from the original file's header).
 */

const TIER_DESCRIPTIONS: Record<TierId, string> = {
    Core: 'For individual landlords & micro-agents',
    Growth: 'For professional estate managers',
    Pro: 'For large-scale estate portfolios',
    Enterprise: 'For institutions & 500+ unit portfolios',
};

const TIER_CTAS: Record<TierId, string> = {
    Core: 'Start with Starter',
    Growth: 'Choose Growth',
    Pro: 'Choose Pro',
    Enterprise: 'Contact Sales',
};

const fmtN = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

// ─── CALCULATOR MODAL (restored, refined) ─────────────────────────────────
// The original was a slider-based SCE calculator. The rebuild keeps the
// slider + presets and upgrades the output: recommended plan, annual
// subscription price, included capacity, the additional-unit line (when
// applicable), total estimated annual cost, the annual-subscription monthly
// equivalent, and the effective per-unit cost — every number from the
// canonical quote engine.

const UNIT_PRESETS = [10, 20, 50, 100, 250, 500];

const QuoteCalculatorModal: React.FC<{
    quote: AtriumQuote;
    cycle: AtriumBillingCycle;
    onCycleChange: (c: AtriumBillingCycle) => void;
    units: number;
    onUnitsChange: (u: number) => void;
    onClose: () => void;
    onSignup: () => void;
}> = ({ quote, cycle, onCycleChange, units, onUnitsChange, onClose, onSignup }) => {
    // Portal at document.body — escapes any transformed parent (the original's fix).
    return createPortal(
        <div
            className={`fixed inset-0 ${Z_CLASS.modal} flex items-end sm:items-center justify-center sm:p-4`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="atrium-quote-title"
        >
            <div
                className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
                onClick={onClose}
                aria-hidden="true"
            />
            <div className="relative w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col">
                {/* Header */}
                <div className="flex-shrink-0 px-4 sm:px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-4">
                    <div>
                        <h3 id="atrium-quote-title" className="font-display text-lg font-bold text-slate-900">
                            Estimate your Atrium subscription
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Same numbers as checkout — one pricing source, no guesswork.
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                        aria-label="Close calculator"
                    >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                </div>

                {/* Body */}
                <div className="px-4 sm:px-6 py-5 space-y-5">
                    {/* Units input */}
                    <div>
                        <div className="flex items-baseline justify-between mb-2">
                            <label htmlFor="quote-units" className="text-sm font-bold text-slate-700">
                                Units you manage
                            </label>
                            <span className="font-display nums-tabular text-2xl font-extrabold text-slate-900">
                                {units.toLocaleString('en-NG')}
                            </span>
                        </div>
                        <input
                            id="quote-units"
                            type="range"
                            min={1}
                            max={600}
                            step={1}
                            value={units}
                            onChange={(e) => onUnitsChange(Number(e.target.value))}
                            className="w-full accent-emerald-600"
                            aria-valuenow={units}
                            aria-valuemin={1}
                            aria-valuemax={600}
                        />
                        <div className="flex flex-wrap gap-1.5 mt-3">
                            {UNIT_PRESETS.map((n) => (
                                <button
                                    key={n}
                                    onClick={() => onUnitsChange(n)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
                                        units === n
                                            ? 'bg-emerald-600 text-white shadow-sm'
                                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                >
                                    {n}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Cycle toggle — annual first (the primary commercial model) */}
                    <div className="flex items-center justify-between p-3 bg-emerald-50/60 rounded-lg border border-emerald-100">
                        <div>
                            <p className="text-sm font-semibold text-slate-700">Billing</p>
                            <p className="text-xs text-slate-500">Annual upfront is the primary model — monthly is the flexibility alternative.</p>
                        </div>
                        <div className="flex bg-white p-1 rounded-lg border border-slate-200 shadow-sm">
                            <button
                                onClick={() => onCycleChange('annual')}
                                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                                    cycle === 'annual'
                                        ? 'bg-emerald-600 text-white shadow-sm'
                                        : 'text-slate-500 hover:text-slate-700'
                                }`}
                            >
                                Annual
                            </button>
                            <button
                                onClick={() => onCycleChange('monthly')}
                                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                                    cycle === 'monthly'
                                        ? 'bg-emerald-600 text-white shadow-sm'
                                        : 'text-slate-500 hover:text-slate-700'
                                }`}
                            >
                                Monthly
                            </button>
                        </div>
                    </div>

                    {/* Per-tier estimates */}
                    <div className="space-y-2.5">
                        {quote.tiers.map((t) => {
                            const isRecommended = t.tierId === quote.recommended;
                            const custom = t.basePrice === null;
                            return (
                                <div
                                    key={t.tierId}
                                    className={`rounded-lg border p-4 transition-all ${
                                        isRecommended
                                            ? 'border-emerald-500 bg-emerald-50/40 shadow-md'
                                            : t.upgradeRequired
                                            ? 'border-slate-200 bg-slate-50/60 opacity-70'
                                            : 'border-slate-200 bg-white'
                                    }`}
                                >
                                    <div className="flex items-start justify-between gap-3 mb-1.5">
                                        <div className="flex items-center gap-2">
                                            <h4 className="font-display font-bold text-slate-900 text-sm">{t.label}</h4>
                                            {isRecommended && (
                                                <span className="px-2 py-0.5 bg-emerald-600 text-white text-2xs font-black uppercase tracking-wider rounded-full">
                                                    Recommended
                                                </span>
                                            )}
                                            {t.upgradeRequired && (
                                                <span className="px-2 py-0.5 bg-slate-200 text-slate-500 text-2xs font-bold uppercase tracking-wider rounded-full">
                                                    Beyond this plan
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-sm font-bold text-slate-900 nums-tabular whitespace-nowrap">
                                            {custom ? 'Custom' : `${fmtN(t.basePrice as number)}${cycle === 'annual' ? '/yr' : '/mo'}`}
                                        </p>
                                    </div>
                                    <p className="text-xs text-slate-500 mb-2">
                                        {ATRIUM_TIERS[t.tierId].maxUnits === null
                                            ? 'Unlimited units'
                                            : `Includes ${ATRIUM_TIERS[t.tierId].maxUnits} units${ATRIUM_TIERS[t.tierId].forcedUpgradeCap ? ` · hard cap ${ATRIUM_TIERS[t.tierId].forcedUpgradeCap}` : ''}`}
                                    </p>
                                    {!custom && !t.upgradeRequired && (
                                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 mt-2 text-xs">
                                            <p className="text-slate-500">
                                                <span className="block text-2xs uppercase tracking-wider font-bold text-slate-400 mb-0.5">Estimated first-year total</span>
                                                <span className="font-bold text-slate-900 nums-tabular">{fmtN(t.estimatedAnnualTotal as number)}</span>
                                            </p>
                                            <p className="text-slate-500">
                                                <span className="block text-2xs uppercase tracking-wider font-bold text-slate-400 mb-0.5">Monthly equivalent</span>
                                                <span className="font-bold text-slate-900 nums-tabular">{fmtN(t.monthlyEquivalent as number)}<span className="font-normal text-slate-400">/mo</span></span>
                                            </p>
                                            <p className="text-slate-500">
                                                <span className="block text-2xs uppercase tracking-wider font-bold text-slate-400 mb-0.5">Per unit / month</span>
                                                <span className="font-bold text-slate-900 nums-tabular">{fmtN(t.perUnitMonthly as number)}<span className="font-normal text-slate-400">/unit</span></span>
                                            </p>
                                        </div>
                                    )}
                                    {t.overageUnits > 0 && !t.upgradeRequired && (
                                        <p className="text-xs font-semibold text-amber-600 mt-2">
                                            + {fmtN(t.overageMonthly)}/mo for {t.overageUnits} unit{t.overageUnits === 1 ? '' : 's'} beyond the {ATRIUM_TIERS[t.tierId].maxUnits} included
                                            <span className="font-normal text-amber-500"> — additional-unit billing starts with the first overage invoice (units are tracked until then; the plan hard cap still applies).</span>
                                        </p>
                                    )}
                                    {t.upgradeRequired && (
                                        <p className="text-xs text-slate-500 mt-1">
                                            This plan's {ATRIUM_TIERS[t.tierId].forcedUpgradeCap}-unit hard cap cannot host {units.toLocaleString('en-NG')} units.
                                        </p>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* When two plans fit, explain the difference — a sales tool,
                        not just a maths widget (owner's words). */}
                    {(() => {
                        const fitting = quote.tiers.filter((t) => t.fits && t.estimatedAnnualTotal !== null);
                        if (fitting.length < 2) return null;
                        const [lower, higher] = fitting;
                        const extra = ATRIUM_TIERS[higher.tierId].features.filter((f) =>
                            !ATRIUM_TIERS[lower.tierId].features.includes(f)
                        ).slice(0, 3);
                        return (
                            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                                <p className="text-xs font-bold text-slate-700 mb-1.5">
                                    {lower.label} and {higher.label} can both host {units.toLocaleString('en-NG')} units — the difference:
                                </p>
                                <p className="text-xs text-slate-600 leading-relaxed">
                                    {higher.label} costs {fmtN((higher.estimatedAnnualTotal as number) - (lower.estimatedAnnualTotal as number))} more per year and adds{' '}
                                    {extra.length > 0
                                        ? extra.join('; ').toLowerCase()
                                        : `the ${higher.label} capacity band and feature set`}
                                    {ATRIUM_TIERS[higher.tierId].maxUsers === null && ATRIUM_TIERS[lower.tierId].maxUsers !== null
                                        ? ' — and it lifts the seat limit, so your team can grow without another upgrade.'
                                        : '.'}
                                </p>
                            </div>
                        );
                    })()}

                    {/* How to read the numbers */}
                    <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                        <p className="text-xs font-bold text-slate-700 mb-2">Reading the numbers</p>
                        <ul className="space-y-1.5 text-xs text-slate-600 leading-relaxed list-disc list-inside">
                            <li>The <strong>monthly equivalent</strong> is the annual subscription spread across twelve months — a framing device, not a separate payment option.</li>
                            <li><strong>Per unit / month</strong> is the same amount divided across your units — many estates recover it as a line on the service-charge budget.</li>
                            <li>The estimate follows the selected configuration; Enterprise and bespoke services are quoted individually.</li>
                        </ul>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex-shrink-0 px-4 sm:px-6 py-4 border-t border-slate-100 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 rounded-b-2xl">
                    <p className="text-xs text-slate-500 text-center sm:text-left">
                        {units.toLocaleString('en-NG')} units · {cycle === 'annual' ? 'Annual billing' : 'Monthly billing'} · Estimate, not an invoice
                    </p>
                    <div className="flex gap-2 w-full sm:w-auto">
                        <button
                            onClick={onClose}
                            className="flex-1 sm:flex-none px-4 py-2.5 rounded-lg text-sm font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
                        >
                            Close
                        </button>
                        <button
                            onClick={() => { onClose(); onSignup(); }}
                            className="flex-1 sm:flex-none px-5 py-2.5 rounded-lg text-sm font-bold text-white bg-atrium-emerald hover:bg-emerald-700 shadow-sm transition-all active:scale-[0.98]"
                        >
                            Get Started
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};

// ─── SCROLL REVEAL (the original's observer, kept) ────────────────────────

function useScrollReveal<T extends HTMLElement = HTMLDivElement>() {
    const ref = useRef<T>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        if (!('IntersectionObserver' in window)) {
            el.classList.add('is-visible');
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    observer.unobserve(entry.target);
                }
            });
        }, {
            threshold: 0.15,
            rootMargin: '0px 0px -60px 0px',
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    return ref;
}

// ─── THE PRICING BAND ─────────────────────────────────────────────────────

export const AtriumPricing: React.FC<{
    onSignup: () => void;
    onContactSales: (source: string) => void;
}> = ({ onSignup, onContactSales }) => {
    const [cycle, setCycle] = useState<AtriumBillingCycle>('annual'); // ANNUAL FIRST
    const [calcOpen, setCalcOpen] = useState(false);
    const [calcUnits, setCalcUnits] = useState(50);
    const [calcCycle, setCalcCycle] = useState<AtriumBillingCycle>('annual');
    const [isHoveringArea, setIsHoveringArea] = useState(false);

    const calcQuote = useMemo(() => computeAtriumQuote(calcUnits, calcCycle), [calcUnits, calcCycle]);

    const headerRef = useScrollReveal<HTMLDivElement>();
    const gridRef = useScrollReveal<HTMLDivElement>();
    const servicesRef = useScrollReveal<HTMLDivElement>();

    return (
        <section
            id="pricing"
            aria-labelledby="atrium-pricing-heading"
            className="py-20 md:py-28"
            style={{ background: 'var(--color-paper)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                {/* Header */}
                <div ref={headerRef} className="scroll-reveal text-center mb-10 md:mb-16">
                    <h2
                        id="atrium-pricing-heading"
                        className="font-display text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight mb-4 leading-[1.12]"
                        style={{ color: 'var(--color-ink)' }}
                    >
                        Pricing that follows your portfolio.
                    </h2>
                    <p className="text-slate-500 max-w-2xl mx-auto text-lg leading-relaxed mb-6">
                        One annual subscription for the whole operation — units, residents,
                        service charges, payments and the portal. Annual billing is the
                        primary model; monthly stays available when you need flexibility.
                    </p>

                    {/* Billing toggle — annual is the default and first */}
                    <div className="flex items-center justify-center gap-4 mb-6">
                        <span className={`text-sm font-bold ${cycle === 'annual' ? 'text-slate-900' : 'text-slate-400'}`}>Annual</span>
                        <button
                            onClick={() => setCycle(cycle === 'annual' ? 'monthly' : 'annual')}
                            className="relative w-16 h-9 bg-slate-200 rounded-full transition-colors"
                            aria-label="Toggle billing cycle"
                        >
                            <div className={`absolute top-1 left-1 w-7 h-7 bg-white rounded-full shadow-md transition-transform duration-300 ${cycle === 'monthly' ? 'translate-x-7' : ''}`} />
                        </button>
                        <span className={`text-sm font-bold ${cycle === 'monthly' ? 'text-slate-900' : 'text-slate-400'}`}>Monthly</span>
                        <span className="text-2xs font-black uppercase px-2 py-0.5 bg-emerald-100 text-emerald-600 rounded-full border border-emerald-200">
                            Annual saves {annualSavingsPct(ATRIUM_TIERS.Core)}%
                        </span>
                    </div>

                    {/* 30-day money-back guarantee — the real policy (ToS §12.3) */}
                    <div className="flex justify-center mb-6">
                        <div className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-50 border border-emerald-200 rounded-full">
                            <svg className="w-4 h-4 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                            <span className="text-sm font-semibold text-emerald-700">30-day money-back guarantee on annual plans</span>
                        </div>
                    </div>

                    <div
                        className="flex flex-col sm:flex-row justify-center items-center mt-2 gap-3 relative"
                    >
                        {/* SCE explanation tooltip — desktop hover; the framing is
                            honest: annual subscription equivalent, NOT a payment option. */}
                        <div
                            className="group relative"
                            onMouseEnter={() => setIsHoveringArea(true)}
                            onMouseLeave={() => setIsHoveringArea(false)}
                        >
                            <span className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-sm font-semibold border border-emerald-200 whitespace-nowrap cursor-help">
                                Cost shown per unit<span className="text-emerald-500 font-bold">*</span>
                            </span>
                            <div
                                className={`absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-80 max-w-[90vw] rounded-lg bg-slate-900 px-4 py-3 text-xs leading-relaxed text-white shadow-2xl transition-all duration-300 pointer-events-none ${
                                    isHoveringArea ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
                                }`}
                            >
                                <strong className="block mb-1">What is this number?</strong>
                                Your annual Atrium subscription divided across the units you manage — the effective cost per unit per month. Many estates carry it as a line in the service-charge budget. It is an annual subscription equivalent, not a monthly payment option, and it is not an additional fee charged to your residents.
                                <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-l-transparent border-r-transparent border-t-slate-900" />
                            </div>
                        </div>

                        {/* Calculator button — always visible, full-width on mobile */}
                        <button
                            onClick={() => setCalcOpen(true)}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 sm:py-2.5 rounded-full bg-emerald-600 text-white text-sm font-bold border border-emerald-700 hover:bg-emerald-700 active:scale-95 transition-all duration-200 whitespace-nowrap shadow-md hover:shadow-lg touch-target"
                        >
                            <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                            <span>Calculate your plan</span>
                        </button>
                    </div>
                </div>

                {/* Tier grid — every figure from the matrix (ATRIUM_TIERS) */}
                <div
                    ref={gridRef}
                    className="scroll-reveal scroll-reveal-stagger grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 lg:gap-8 items-stretch pb-6 max-w-6xl mx-auto"
                >
                    {DISPLAY_TIER_IDS.map((id) => {
                        const tier = ATRIUM_TIERS[id];
                        const isEnterprise = id === 'Enterprise';
                        const price = isEnterprise
                            ? 'Custom'
                            : cycle === 'annual'
                                ? tier.annualPriceDisplay
                                : tier.monthlyPriceDisplay;
                        const per = isEnterprise ? '' : cycle === 'annual' ? 'Per Annum' : '/mo';
                        const perUnit = !isEnterprise && tier.scePer
                            ? (cycle === 'annual'
                                ? tier.scePer
                                : tier.monthlyPrice && tier.maxUnits
                                    ? `${fmtN(tier.monthlyPrice / tier.maxUnits)}/mo`
                                    : '')
                            : '';
                        const savings = annualSavingsPct(tier);
                        return (
                            <div
                                key={id}
                                className={`group rounded-3xl sm:rounded-[40px] border p-5 sm:p-8 md:p-10 flex flex-col relative bg-white ${
                                    tier.recommended
                                        ? 'border-2 border-emerald-500 shadow-elevation-2 lg:-translate-y-4'
                                        : 'border-slate-200 shadow-lg shadow-slate-900/5 hover:shadow-2xl hover:border-emerald-300'
                                }`}
                            >
                                {tier.recommended && (
                                    <div className="absolute -top-4 left-1/2 -translate-x-1/2 px-6 py-2 text-2xs font-black uppercase tracking-wide-label shadow-md z-20 whitespace-nowrap bg-emerald-600 text-white rounded-full">
                                        Most Popular
                                    </div>
                                )}
                                {id === 'Growth' && savings && (
                                    <div className="absolute -top-3 right-6 px-3 py-1 text-2xs font-black uppercase tracking-wide shadow-sm z-20 whitespace-nowrap bg-white text-emerald-700 border border-emerald-200 rounded-full">
                                        Annual saves {savings}%
                                    </div>
                                )}

                                <h3 className="font-display text-xl font-bold mb-1 text-slate-900">{tier.label}</h3>
                                <p className="text-sm mb-6 text-slate-500">{TIER_DESCRIPTIONS[id]}</p>

                                {/* Price */}
                                <div className="flex items-baseline gap-1 mb-2">
                                    <span className="font-display nums-tabular text-4xl font-extrabold tracking-tight text-slate-900">{price}</span>
                                    <span className="text-sm text-slate-500">{per}</span>
                                </div>

                                {/* Per-unit framing — annual subscription equivalent */}
                                {perUnit && (
                                    <p className="text-xs mb-2 text-slate-500">
                                        <span className="font-semibold">~{perUnit}</span> per unit/mo (annual subscription equivalent*)
                                    </p>
                                )}

                                <div className="mb-6" />

                                {/* Features — the no-repetition model: baseLine +
                                    incremental list, exactly as the matrix holds them */}
                                {tier.baseLine && (
                                    <p className="text-sm font-bold text-slate-700 mb-3">{tier.baseLine}</p>
                                )}
                                <ul className="space-y-3.5 mb-8 flex-1">
                                    {tier.features.map((f, i) => (
                                        <li key={i} className="flex items-start gap-3">
                                            <CheckIcon className="w-4 h-4 mt-0.5 flex-shrink-0 text-emerald-600" />
                                            <span className="text-sm leading-snug text-slate-700">{f}</span>
                                        </li>
                                    ))}
                                </ul>

                                {/* CTA */}
                                <button
                                    onClick={isEnterprise ? () => onContactSales('Enterprise Pricing CTA') : () => onSignup()}
                                    className={`w-full py-3.5 rounded-lg font-bold text-sm transition-all active:scale-[0.98] shadow-md ${
                                        tier.recommended
                                            ? 'bg-atrium-emerald text-white hover:bg-emerald-700'
                                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                    }`}
                                >
                                    {TIER_CTAS[id]}
                                </button>
                            </div>
                        );
                    })}
                </div>

                {/* Overage honesty note — what is enforced today vs what bills later */}
                <p className="text-center text-slate-400 text-xs max-w-3xl mx-auto mb-10 -mt-2">
                    Additional-unit rates apply beyond each plan's included units, up to the plan's hard cap; they appear on your first overage invoice once overage billing activates — units are always tracked and never silently blocked, and existing units are never affected. *The per-unit figure is the annual subscription spread across your units — a framing device, not a separate payment.
                </p>

                {/* ── Optional services — the itemised, honest revenue layer ── */}
                <div ref={servicesRef} className="scroll-reveal max-w-6xl mx-auto mb-12">
                    <h3 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 mb-2 text-center">
                        Included with every plan — and the services that are optional
                    </h3>
                    <p className="text-sm text-slate-500 text-center max-w-2xl mx-auto mb-6">
                        Core estate operations are part of the subscription — we do not split
                        ordinary workflows into paid modules. A few genuinely separate services
                        are priced on their own, each clearly contracted before any charge.
                    </p>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* Guided onboarding */}
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Optional · one-off</p>
                            <h4 className="font-display font-bold text-slate-900 mb-1">Guided onboarding</h4>
                            <p className="text-sm text-slate-600 mb-3">
                                A working session with our team: estate configuration, unit and
                                resident register setup, workflow walkthrough, go-live check.
                            </p>
                            <p className="text-sm font-bold text-slate-900">From ₦150,000</p>
                        </div>
                        {/* Full implementation */}
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Optional · one-off</p>
                            <h4 className="font-display font-bold text-slate-900 mb-1">Full implementation</h4>
                            <p className="text-sm text-slate-600 mb-3">
                                Data migration, historical records, staff training and
                                multi-estate configuration — for teams moving from spreadsheets
                                or another system.
                            </p>
                            <p className="text-sm font-bold text-slate-900">From ₦450,000</p>
                        </div>
                        {/* Custom integration */}
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                            <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Optional · one-off</p>
                            <h4 className="font-display font-bold text-slate-900 mb-1">Custom integrations</h4>
                            <p className="text-sm text-slate-600 mb-3">
                                Bespoke connections — accounting tools, registries, enterprise
                                systems — built and wired by PracticePro's engineering team.
                            </p>
                            <p className="text-sm font-bold text-slate-900">From ₦250,000</p>
                        </div>
                        {/* Sentry Access — the preserved distinction */}
                        <div className="rounded-2xl border border-atrium-clay/25 bg-white p-5 shadow-sm">
                            <p className="font-mono text-2xs uppercase tracking-widest text-slate-400 mb-2">Optional add-on</p>
                            <h4 className="font-display font-bold text-slate-900 mb-1">Sentry Access</h4>
                            <p className="text-sm text-slate-600 mb-3">
                                Visitor & gate management for the estate: passes, gatehouse
                                terminal, logs and the CSO portal. Its own product, its own
                                subscription — never charged per visitor or pass.
                            </p>
                            <p className="text-sm font-bold text-slate-900">₦7,500/month</p>
                        </div>
                    </div>
                    <p className="text-xs text-slate-400 text-center mt-4">
                        Onboarding, implementation and integration services are scoped and contracted with you before any charge — talk to sales. Sentry Access is a separate PracticePro product with its own terms.
                    </p>
                </div>

                {/* Footnote */}
                <p className="text-center text-slate-400 text-xs">
                    Start free. Starter and Growth plans include a 30-day trial. Framework compliant with NDPA 2023.
                </p>
            </div>

            {/* Calculator modal */}
            {calcOpen && (
                <QuoteCalculatorModal
                    quote={calcQuote}
                    cycle={calcCycle}
                    onCycleChange={setCalcCycle}
                    units={calcUnits}
                    onUnitsChange={setCalcUnits}
                    onClose={() => setCalcOpen(false)}
                    onSignup={onSignup}
                />
            )}
        </section>
    );
};
