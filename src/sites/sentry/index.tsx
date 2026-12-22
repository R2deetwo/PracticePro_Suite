import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSiteChrome } from '../shared/useSiteChrome';
import { useSiteScroll } from '../shared/useSiteScroll';
import { useContactSales } from '../shared/useSignupOpener';
import { useSignupOpener } from '../shared/useSignupOpener';
import ContactSalesDrawer from '../shared/ContactSalesDrawer';
import { GateIcon, ArrowLeftIcon, ExternalLinkIcon, ShieldCheckIcon } from '../../constants';
// CENTRAL EMAIL REGISTRY (2026-12-22): footer contact from the registry.
import { supportAddress } from '../../config/functionalContacts';

import { SITE_OVERLAY_FOCUS, Z_CLASS } from '../../overlays/constants';
import { SENTRY_TIERS } from '../../constants/sentryPlans';
import { formatSentryNgn } from '../../constants/sentryPlans';
import {
    SentryHowItWorks,
    SentryRealGates,
    SentryRecords,
    SentryPricing,
    SentryComparison,
    SentryPaths,
    SentryFaq,
    SentryFinalCTA,
} from './SentryLanding';

/**
 * SentrySite — /visitormanagement, the third public product (audit
 * remediation 2026-12-18; owner decisions D-S1, D-S3; COMMERCIAL REDESIGN
 * Phase 4, 2026-12-20 — S-DEC-9).
 *
 * What this page IS: SENTRY's own commercial landing — standalone visitor
 * management and access control, SELF-SERVE: a prospect registers, starts the
 * 30-day trial and stands up a facility without contacting anyone. Plans and
 * prices are read from the server-authoritative catalogue
 * (src/constants/sentryPlans.ts → convex/sentryTiers.ts), never hardcoded.
 * The Atrium add-on path is presented separately, with its own economics
 * preserved verbatim.
 *
 * What this page is NOT:
 *   - NOT the /sentry route — that stays the live gatehouse/CSO operations
 *     portal (bookmarked by estate tablets; moving it would break live
 *     estate operations, the one breaking change this plan refuses to make).
 *   - NOT the external sentry.mytripp.app — its provenance is unverified
 *     (owner decision D-S2: do not adopt, modify or redirect it).
 *
 * Chrome: the gatehouse dark register (the portal's slate-950). No SENTRY
 * brand assets exist yet, so the wordmark carries the identity and the
 * company favicon stays. useSiteChrome('sentry') runs in passthrough — the
 * generated shell's Sentry title/OG persist at runtime.
 */

const SENTRY_NAV_SECTIONS: { label: string; id: string }[] = [
    { label: 'How It Works', id: 'how' },
    { label: 'Offline & Devices', id: 'gates' },
    { label: 'Audit Trail', id: 'records' },
    { label: 'Plans', id: 'pricing' },
    { label: 'Compare', id: 'compare' },
    { label: 'FAQ', id: 'faq' },
];

export const SentrySite: React.FC = () => {
    const navigate = useNavigate();
    useSiteChrome('sentry');
    const { scrollRef, activeSection, scrollTo } = useSiteScroll(
        ['home', 'how', 'gates', 'records', 'pricing', 'compare', 'paths', 'faq']
    );
    const {
        isContactDrawerOpen,
        contactDrawerSource,
        contactDrawerPrefill,
        contactDrawerVariant,
        openContactSales,
        closeContactSales,
    } = useContactSales();

    // Phase 4 (S-DEC-9): the standalone product is SELF-SERVE. The primary
    // CTA opens the Sentry-scoped signup modal — a Sentry organisation is
    // created with its 30-day trial already active (Phase 1, S-DEC-4), so a
    // prospect registers → trials → runs a gate without a sales call. The
    // enquiry drawer stays for the demo route and the Enterprise tier.
    const openSignup = useSignupOpener('sentry');
    const trial = () => openSignup();
    const enquire = () => openContactSales('Sentry Landing');

    useEffect(() => {
        document.body.classList.add('site-sentry');
        return () => document.body.classList.remove('site-sentry');
    }, []);

    // Same-tab product navigation (the hijack-fix rule, 2026-12-15).
    const openProductPage = (p: 'vega' | 'atrium' | 'sentry') => {
        navigate(p === 'vega' ? '/vega' : p === 'atrium' ? '/atrium' : '/visitormanagement');
    };

    const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
    const [productsOpen, setProductsOpen] = React.useState(false);
    const productsRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        if (!productsOpen) return;
        const onPointerDown = (e: PointerEvent) => {
            if (productsRef.current && !productsRef.current.contains(e.target as Node)) setProductsOpen(false);
        };
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setProductsOpen(false); };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [productsOpen]);

    const handleNavClick = (fn: () => void) => {
        setMobileMenuOpen(false);
        fn();
    };

    const navLinkCls = 'text-slate-300 hover:text-white hover:bg-white/10';

    return (
        <div
            ref={scrollRef}
            className="h-[100dvh] w-full overflow-y-auto font-sans scroll-smooth md:[scrollbar-gutter:stable] bg-white text-slate-900"
            style={{ colorScheme: 'light' }}
            data-public-page
        >
            <header className={`fixed top-0 left-0 right-0 ${Z_CLASS.shellHeader} transition-all duration-300 pt-safe z-40`}>
                <div className="absolute inset-0 backdrop-blur-md border-b border-white/10 bg-slate-950/85" />
                <div className="relative container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
                    {/* Wordmark + back-to-hub breadcrumb */}
                    <div className="flex items-center gap-3">
                        <button
                            onClick={() => navigate('/')}
                            aria-label="Sentry — a PracticePro product, back to all products"
                            className="flex items-center gap-2.5 group"
                        >
                            <span className="w-8 h-8 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white group-hover:scale-105 transition-transform">
                                <GateIcon className="w-4.5 h-4.5" />
                            </span>
                            <span className="text-lg font-bold tracking-tight font-display text-white">
                                Sentry
                            </span>
                        </button>
                        <button
                            onClick={() => navigate('/')}
                            className="hidden md:flex items-center gap-1 pl-3 border-l h-7 text-2xs font-black uppercase tracking-widest border-white/15 text-slate-400 hover:text-white transition-colors"
                            aria-label="Back to all products"
                        >
                            <ArrowLeftIcon className="w-3 h-3" />
                            <span>All Products</span>
                        </button>
                    </div>

                    {/* Desktop links */}
                    <nav className="hidden lg:flex items-center gap-1 relative" aria-label="Main navigation">
                        <div className="relative" ref={productsRef}>
                            <button
                                onClick={() => setProductsOpen(o => !o)}
                                aria-expanded={productsOpen}
                                aria-haspopup="true"
                                className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1 transition-all duration-200 ${navLinkCls}`}
                            >
                                Products
                                <svg className={`w-4 h-4 ml-0.5 opacity-60 transition-transform ${productsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                            </button>
                            {productsOpen && (
                                <div className="absolute top-full left-0 pt-1 w-[220px]">
                                    <div className="border rounded-lg shadow-xl flex flex-col p-1 bg-white border-slate-200">
                                        {[
                                            { key: 'vega', label: 'Vega — Legal Practice' },
                                            { key: 'atrium', label: 'Atrium — Property Management' },
                                            { key: 'sentry', label: 'Sentry — Visitor Management', current: true },
                                        ].map((p) => (
                                            <button
                                                key={p.key}
                                                onClick={() => { openProductPage(p.key as 'vega' | 'atrium' | 'sentry'); setProductsOpen(false); }}
                                                className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 ${p.current ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}
                                            >
                                                <span className="flex-1">{p.label}</span>
                                                <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                        {SENTRY_NAV_SECTIONS.map((s) => (
                            <button
                                key={s.id}
                                onClick={() => scrollTo(s.id)}
                                className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                                    activeSection === s.id ? 'text-white' : navLinkCls
                                }`}
                            >
                                {s.label}
                            </button>
                        ))}
                        <button
                            onClick={trial}
                            className="ml-2 px-5 py-2 rounded-full text-sm font-bold text-slate-950 bg-white hover:bg-slate-100 transition-all duration-150 active:scale-[0.98]"
                        >
                            Start free trial
                        </button>
                    </nav>

                    {/* Mobile hamburger */}
                    <button
                        onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                        className="lg:hidden flex items-center justify-center w-10 h-10 rounded-lg text-white hover:bg-white/10 transition-all duration-150"
                        aria-label="Toggle menu"
                        aria-expanded={mobileMenuOpen}
                    >
                        {mobileMenuOpen ? (
                            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                        ) : (
                            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
                        )}
                    </button>
                </div>

                {/* Mobile overlay menu */}
                {mobileMenuOpen && (
                    <div className={`lg:hidden fixed inset-0 top-[calc(4rem+env(safe-area-inset-top,0px))] ${Z_CLASS.shellMenu} overflow-y-auto bg-slate-950`}>
                        <nav className="container mx-auto px-4 py-6 flex flex-col gap-1" aria-label="Mobile navigation">
                            <button
                                onClick={() => handleNavClick(() => navigate('/'))}
                                className="w-full text-left px-4 py-3 mb-2 rounded-lg text-sm font-semibold flex items-center gap-3 text-slate-300 hover:bg-white/10"
                            >
                                <ArrowLeftIcon className="w-5 h-5 opacity-70" /> All Products
                            </button>
                            <div className="mb-2">
                                <p className="text-2xs font-bold uppercase tracking-wider text-slate-500 px-4 py-2">Products</p>
                                <button onClick={() => handleNavClick(() => openProductPage('vega'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 text-slate-300 hover:bg-white/10">
                                    Vega — For Law Firms <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                                </button>
                                <button onClick={() => handleNavClick(() => openProductPage('atrium'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 text-slate-300 hover:bg-white/10">
                                    Atrium — For Property Managers <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                                </button>
                                <button onClick={() => handleNavClick(() => openProductPage('sentry'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 bg-white/10 text-white">
                                    Sentry — For Visitor Management
                                </button>
                            </div>
                            {SENTRY_NAV_SECTIONS.map((s) => (
                                <button key={s.id} onClick={() => handleNavClick(() => scrollTo(s.id))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-300 hover:bg-white/10">
                                    {s.label}
                                </button>
                            ))}
                            <button onClick={() => handleNavClick(trial)} className="w-full py-3 mt-2 rounded-lg text-sm font-bold text-slate-950 bg-white hover:bg-slate-100 transition-all">
                                Start 30-day free trial
                            </button>
                            <a href="/sentry" className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-400 hover:bg-white/10">
                                SentryPass Portal — sign in
                            </a>
                        </nav>
                    </div>
                )}
            </header>

            {/* Skip link */}
            <a
                href="#main-content"
                className={`sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:${SITE_OVERLAY_FOCUS} focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:rounded-lg focus:bg-white focus:text-slate-950`}
            >
                Skip to content
            </a>

            <main id="main-content" className="animate-swap-in pt-16">
                {/* ── Hero — the gatehouse dark ── */}
                <section id="home" aria-labelledby="sentry-hero-heading" className="relative bg-slate-950 text-white overflow-hidden">
                    <div className="absolute inset-0" aria-hidden="true">
                        <img
                            src="/assets/landing/atrium-gatehouse.jpg"
                            alt=""
                            className="w-full h-full object-cover opacity-25"
                        />
                        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/70 via-slate-950/85 to-slate-950" />
                    </div>
                    <div className="relative container mx-auto px-4 sm:px-6 max-w-7xl pt-16 pb-16 md:pt-24 md:pb-24">
                        <div className="max-w-3xl">
                            <p className="font-mono text-2xs uppercase tracking-[0.18em] text-slate-400 mb-6">
                                SENTRY · BY PRACTICEPRO
                            </p>
                            <h1
                                id="sentry-hero-heading"
                                className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.1] mb-6"
                            >
                                Every visitor,{' '}
                                <span className="text-emerald-400">expected</span>.
                            </h1>
                            <p className="text-lg leading-[1.7] text-slate-300 max-w-xl mb-8">
                                Visitor pre-authorisation, 6-digit access codes and 12-character
                                pass IDs, gatehouse verification, and entry/exit records with a full
                                audit history — for estates, offices and organisations. Start on a
                                30-day free trial and subscribe to a plan in-app.
                            </p>
                            <div className="flex flex-col sm:flex-row gap-4 mb-4">
                                <button
                                    onClick={trial}
                                    className="px-8 py-4 rounded-full text-base font-bold text-slate-950 bg-white hover:bg-slate-100 transition-all duration-150 active:scale-[0.98]"
                                >
                                    Start 30-day free trial
                                </button>
                                <button
                                    onClick={() => scrollTo('pricing')}
                                    className="px-8 py-4 rounded-full text-base font-bold border border-white/30 text-white hover:border-white hover:bg-white/10 transition-all duration-150 active:scale-[0.98]"
                                >
                                    See plans
                                </button>
                                <button
                                    onClick={enquire}
                                    className="px-6 py-4 rounded-full text-base font-semibold text-slate-300 hover:text-white transition-colors duration-150"
                                >
                                    Book a demo
                                </button>
                            </div>
                            <p className="text-sm text-slate-400">
                                No card required for the trial · plans start at {formatSentryNgn(SENTRY_TIERS.starter.priceNgn as number)}/month · already on Atrium? Add Sentry as an add-on.
                            </p>
                        </div>

                        {/* The verification exhibit — CSS illustration (honest
                            exhibit pattern; labelled, not a fake capture) */}
                        <div className="mt-12 md:mt-16 max-w-md">
                            <div
                                className="rounded-2xl border border-white/10 bg-slate-900/80 backdrop-blur p-6 shadow-elevation-2"
                                aria-label="Illustration — a Sentry visitor pass being verified at the gatehouse terminal"
                            >
                                <p className="font-mono text-2xs uppercase tracking-widest text-slate-500 mb-3">
                                    Gatehouse terminal — illustration
                                </p>
                                <p className="font-mono nums-tabular text-3xl font-semibold tracking-[0.2em] text-white">
                                    48 29 17
                                </p>
                                <div className="flex items-center gap-2 mt-3">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
                                    <p className="font-mono text-2xs font-semibold uppercase tracking-wider text-emerald-400">
                                        Pass valid · expires 6:00 PM
                                    </p>
                                </div>
                                <p className="font-mono text-2xs tracking-wider text-slate-400 mt-2">
                                    VISITOR · T. ADEYEMI · UNIT B14
                                </p>
                            </div>
                        </div>
                    </div>
                </section>

                <SentryHowItWorks />
                <SentryRealGates />
                <SentryRecords />
                <SentryPricing onTrial={trial} onEnquire={enquire} />
                <SentryComparison />
                <SentryPaths onEnquire={enquire} onTrial={trial} />
                <SentryFaq />
                <SentryFinalCTA onEnquire={enquire} onTrial={trial} />
            </main>

            {/* Footer — the Sentry register with the portal kept distinct
                from marketing (the audit's footer treatment). */}
            <footer className="bg-slate-950 border-t border-white/5 py-10 md:py-14 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-14 text-slate-300">
                <div className="container mx-auto px-4 sm:px-6">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-6 md:gap-10 mb-10">
                        <div>
                            <div className="flex items-center gap-2.5 mb-4">
                                <span className="w-7 h-7 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white">
                                    <GateIcon className="w-4 h-4" />
                                </span>
                                <span className="flex flex-col leading-none">
                                    <span className="text-white font-bold text-lg font-display">Sentry</span>
                                    <span className="font-mono text-2xs tracking-[0.18em] text-slate-400 mt-1">BY PRACTICEPRO</span>
                                </span>
                            </div>
                            <p className="text-slate-500 text-sm leading-relaxed max-w-xs">
                                Visitor management and access control for estates and
                                organisations — pre-authorisation, codes, gatehouse verification
                                and a gate log that remembers. From Lagos, for businesses anywhere.
                            </p>
                        </div>
                        <div>
                            <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Product</p>
                            <div className="flex flex-col gap-2.5">
                                <button onClick={() => scrollTo('how')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">How It Works</button>
                                <button onClick={() => scrollTo('pricing')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Plans &amp; Pricing</button>
                                <button onClick={() => scrollTo('compare')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Compare Plans</button>
                                <a href="/sentry" className="text-slate-500 hover:text-slate-300 text-sm transition-colors">SentryPass Portal (sign-in)</a>
                            </div>
                        </div>
                        <div>
                            <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Other Products</p>
                            <div className="flex flex-col gap-2.5">
                                <button onClick={() => navigate('/vega')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Vega — Legal Practice</button>
                                <button onClick={() => navigate('/atrium')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Atrium — Property Management</button>
                                <button onClick={() => navigate('/')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">PracticePro Systems</button>
                            </div>
                        </div>
                        <div>
                            <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Company</p>
                            <div className="flex flex-col gap-2.5">
                                <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Privacy Policy</button>
                                <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Terms of Service</button>
                                <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Cookie Policy</button>
                                <button onClick={enquire} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Contact Sales</button>
                                <a href={`mailto:${supportAddress()}`} className="text-slate-500 hover:text-slate-300 text-sm transition-colors">Email Us</a>
                            </div>
                        </div>
                    </div>
                    <div className="border-t border-white/5 pt-6 flex flex-col md:flex-row items-center justify-between gap-3">
                        <p className="text-xs text-slate-500">© {new Date().getFullYear()} PracticePro Systems Limited, Lagos, Nigeria</p>
                        <p className="text-xs text-slate-500 flex items-center gap-1.5">
                            <ShieldCheckIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            Powered by PracticePro
                        </p>
                    </div>
                </div>
            </footer>

            {/* Mobile sticky CTA — self-serve trial first, plans second. */}
            <div className={`md:hidden fixed bottom-0 inset-x-0 ${Z_CLASS.shellDock} backdrop-blur-md border-t px-4 py-3 flex gap-2 shadow-[0_-4px_12px_rgba(0,0,0,0.4)] bg-slate-950/95 border-white/10 z-30`}>
                <button
                    onClick={trial}
                    className="flex-[1.5] py-3 rounded-lg text-sm font-semibold transition-colors bg-white text-slate-950 hover:bg-slate-100 active:bg-slate-200"
                >
                    Start 30-day free trial
                </button>
                <button
                    onClick={() => scrollTo('pricing')}
                    className="flex-1 py-3 rounded-lg border border-white/20 text-slate-200 text-sm font-semibold"
                >
                    Plans
                </button>
            </div>

            <ContactSalesDrawer
                isOpen={isContactDrawerOpen}
                onClose={closeContactSales}
                source={contactDrawerSource}
                initialMessage={contactDrawerPrefill}
                variant={contactDrawerVariant}
                product="sentry"
            />
        </div>
    );
};
