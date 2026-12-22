import React from 'react';
import { ArrowLeftIcon, ExternalLinkIcon, GateIcon } from '../../constants';
import { VegaMark, AtriumMark } from '../../components/marketing/brand/ProductMarks';
import { PrimaryButton } from '../shared/ctas';
// CENTRAL EMAIL REGISTRY (2026-12-22): footer contact from the registry.
import { supportAddress } from '../../config/functionalContacts';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayFocusTrap } from '../../hooks/useOverlayFocusTrap';
/**
 * AtriumShell — /atrium's chrome (P0 split). A copy of the shared
 * NavBar/Footer/MobileStickyCTA/WhatsAppFAB from LandingPage.tsx with
 * every branch resolved to the ATRIUM surface (productChosen=true,
 * activeProduct='atrium', onVega=false — light chrome, emerald accents).
 * No activeProduct ternaries remain.
 */

const navLinkCls = 'text-slate-600 hover:text-slate-900 hover:bg-slate-100';
const navLinkActiveCls = 'text-primary-700';
const menuItemCls = 'text-slate-700 hover:bg-slate-50';
const vegaItemCls = 'text-slate-600 hover:bg-slate-50 hover:text-slate-900';
const atriumItemCls = 'bg-emerald-50 text-emerald-700';

export const AtriumNavBar: React.FC<{
    activeSection: string;
    scrollTo: (id: string) => void;
    onLogin: () => void;
    onSignup: () => void;
    onResources: () => void;
    onContactSales: () => void;
    onOpenProduct: (p: 'vega' | 'atrium' | 'sentry') => void;
    onBackToHub: () => void;
}> = ({ activeSection, scrollTo, onLogin, onSignup, onResources, onContactSales, onOpenProduct, onBackToHub }) => {
    const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
    // AUDIT REMEDIATION P2-12 (2026-12-18): shared focus trap on the
    // mobile sheet (see src/hooks/useFocusTrap.ts).
    const menuRef = React.useRef<HTMLDivElement>(null);
    useOverlayFocusTrap(menuRef, mobileMenuOpen);
    // Products dropdown — click-toggle (not hover) so iPad/tablet touch users
    // can open it. Outside-pointer closes, Escape closes, choosing closes.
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

    // W8: the fluid nav — a single pill that morphs between the section links.
    const navRef = React.useRef<HTMLElement>(null);
    const pillRef = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        const movePill = () => {
            const nav = navRef.current, pill = pillRef.current;
            if (!nav || !pill) return;
            const btn = nav.querySelector<HTMLElement>(`[data-nav-id="${activeSection}"]`);
            if (!btn || btn.getBoundingClientRect().width === 0) {
                pill.classList.remove('is-live');
                return;
            }
            const nb = nav.getBoundingClientRect();
            const bb = btn.getBoundingClientRect();
            pill.style.width = `${Math.round(bb.width)}px`;
            pill.style.transform = `translate(${Math.round(bb.left - nb.left)}px, -50%)`;
            pill.classList.add('is-live');
        };
        movePill();
        window.addEventListener('resize', movePill);
        return () => window.removeEventListener('resize', movePill);
    }, [activeSection, productsOpen, mobileMenuOpen]);

    const handleNavClick = (fn: () => void) => {
        setMobileMenuOpen(false);
        fn();
    };

    return (
    <header className={`fixed top-0 left-0 right-0 ${Z_CLASS.shellHeader} transition-all duration-300 pt-safe`}>
        {/* Glass layer — light on /atrium. R73 (the silk pass): blur-xl →
            blur-md (see the Vega/Hub shells — the fixed nav's backdrop
            re-blurs every scroll frame; half the radius, same glass). */}
        <div className="absolute inset-0 backdrop-blur-md border-b transition-colors duration-500 bg-white/80 border-slate-200/60" />

        <div className="relative container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
            {/* Product lockup + back-to-hub breadcrumb */}
            <div className="flex items-center gap-3">
                <button
                    onClick={onBackToHub}
                    aria-label="Atrium — a PracticePro product, back to all products"
                    className="flex items-center gap-2.5 group"
                >
                    <AtriumMark className="h-8 w-8 group-hover:scale-105 transition-transform" />
                    <span className="flex flex-col items-start leading-none">
                        <span className="text-lg font-bold tracking-tight font-display text-slate-900">
                            Atrium
                        </span>
                    </span>
                </button>
                <button
                    onClick={onBackToHub}
                    className="hidden md:flex items-center gap-1 pl-3 border-l h-7 text-2xs font-black uppercase tracking-widest transition-colors border-slate-200 text-slate-400 hover:text-primary-500"
                    aria-label="Back to all products"
                >
                    <ArrowLeftIcon className="w-3 h-3" />
                    <span>All Products</span>
                </button>
            </div>

            {/* Desktop Links — shown on lg+ (1024px+). */}
            <nav ref={navRef} className="hidden lg:flex items-center gap-1 relative" aria-label="Main navigation">
                <div ref={pillRef} className="w8-nav-pill" aria-hidden="true" />
                {/* Products dropdown — click-toggle. */}
                <div className="relative" ref={productsRef}>
                    <button
                        onClick={() => setProductsOpen(o => !o)}
                        aria-expanded={productsOpen}
                        aria-haspopup="true"
                        className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1 transition-all duration-200 ${navLinkCls}`}
                    >
                        Products
                        <svg aria-hidden="true" className={`w-4 h-4 ml-0.5 opacity-60 transition-transform ${productsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    </button>
                    {productsOpen && (
                        <div className="absolute top-full left-0 pt-1 w-[210px]">
                            <div className="border rounded-lg shadow-xl flex flex-col p-1 bg-white border-slate-200">
                                <button
                                    onClick={() => { onOpenProduct('vega'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 ${vegaItemCls}`}
                                >
                                    <VegaMark className="w-4 h-4" />
                                    <span className="flex-1">Vega</span>
                                    <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                </button>
                                <button
                                    onClick={() => { onOpenProduct('atrium'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 ${atriumItemCls}`}
                                >
                                    <AtriumMark className="w-4 h-4" />
                                    <span className="flex-1">Atrium</span>
                                    <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                </button>
                                {/* AUDIT REMEDIATION (2026-12-18, D-S3): Sentry
                                    joins the product triangle on every surface —
                                    the strict-isolation rule below is superseded. */}
                                <button
                                    onClick={() => { onOpenProduct('sentry'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 ${vegaItemCls}`}
                                >
                                    <GateIcon className="w-4 h-4" />
                                    <span className="flex-1">Sentry</span>
                                    <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
                <button
                    onClick={() => scrollTo('features')}
                    data-nav-id="features"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                        activeSection === 'features'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Features
                </button>
                <button
                    onClick={() => scrollTo('howItWorks')}
                    data-nav-id="howItWorks"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                        activeSection === 'howItWorks'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    How It Works
                </button>
                {/* COMMERCIAL RESET 2026-12-22: the pricing band is back (restored
                    from the pre-R21 page) — the nav keys on it again. */}
                <button
                    onClick={() => scrollTo('pricing')}
                    data-nav-id="pricing"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                        activeSection === 'pricing'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Pricing
                </button>
                <button
                    onClick={onResources}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${navLinkCls}`}
                >
                    Resources
                </button>
                <button
                    onClick={onContactSales}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${navLinkCls}`}
                >
                    Contact
                </button>
            </nav>

            {/* Right Actions — Log In / Get Started on product pages. One
                honest primary CTA (2026-11-25): the same Atrium-scoped signup
                the hero opens — the competing trial-button label is retired. */}
            <div className="flex items-center gap-2">
                <div className="hidden lg:block h-4 w-px mx-1 bg-slate-200" />
                <button
                    onClick={onLogin}
                    className="hidden lg:block px-4 py-2 text-sm font-semibold transition-colors text-slate-700 hover:text-primary-600"
                >
                    Log In
                </button>
                {/* TASK 54: invoke with NO arguments. */}
                <PrimaryButton
                    onClick={() => onSignup()}
                    tone="atrium"
                    className="!px-3 !py-2 sm:!px-3 sm:!py-1.5 !rounded-sm !text-xs sm:!text-2xs ml-1 lg:ml-2 lg:!text-sm lg:!px-5 lg:!py-2.5 lg:!rounded-sm"
                >
                    Get Started
                </PrimaryButton>

                {/* Mobile hamburger button — shown below lg (1024px). */}
                <button
                    onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                    className="lg:hidden flex items-center justify-center w-10 h-10 rounded-lg transition-colors text-slate-700 hover:bg-slate-100"
                    aria-label="Toggle menu"
                    aria-expanded={mobileMenuOpen}
                >
                    {mobileMenuOpen ? (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    ) : (
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
                    )}
                </button>
            </div>
        </div>

        {/* Mobile overlay menu — shown below lg (1024px). */}
        {mobileMenuOpen && (
            <div ref={menuRef} tabIndex={-1} className={`lg:hidden fixed inset-0 top-[calc(4rem+env(safe-area-inset-top,0px))] ${Z_CLASS.shellMenu} overflow-y-auto bg-white`}>
                <nav className="container mx-auto px-4 py-6 flex flex-col gap-1" aria-label="Mobile navigation">
                    {/* Back-to-hub affordance — mobile users need a way back. */}
                    <button
                        onClick={() => handleNavClick(onBackToHub)}
                        className={`w-full text-left px-4 py-3 mb-2 rounded-lg text-sm font-semibold flex items-center gap-3 ${menuItemCls}`}
                    >
                        <ArrowLeftIcon className="w-5 h-5 opacity-70" /> All Products
                    </button>
                    <div className="mb-2">
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-400 px-4 py-2">Products</p>
                        <button onClick={() => handleNavClick(() => onOpenProduct('vega'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 ${vegaItemCls}`}>
                            <VegaMark className="w-5 h-5" /> Vega — For Law Firms <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('atrium'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 ${atriumItemCls}`}>
                            <AtriumMark className="w-5 h-5" /> Atrium — For Property Managers <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('sentry'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 ${vegaItemCls}`}>
                            <GateIcon className="w-5 h-5" /> Sentry — For Visitor Management <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                    </div>
                    <button onClick={() => handleNavClick(() => scrollTo('features'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Features</button>
                    <button onClick={() => handleNavClick(() => scrollTo('howItWorks'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>How It Works</button>
                    <button onClick={() => handleNavClick(() => scrollTo('pricing'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Pricing</button>
                    <button onClick={() => handleNavClick(onResources)} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Resources</button>
                    <button onClick={() => handleNavClick(onContactSales)} className={`w-full text-left px-4 py-3 rounded-sm text-sm font-semibold ${menuItemCls}`}>Contact</button>
                    <div className="h-px my-3 bg-slate-200" />
                    <button onClick={() => handleNavClick(onLogin)} className={`w-full text-left px-4 py-3 rounded-sm text-sm font-semibold ${menuItemCls}`}>Log In</button>
                    <PrimaryButton onClick={() => handleNavClick(onSignup)} className="!w-full !py-3 !rounded-sm !text-sm mt-2">
                        Get Started
                    </PrimaryButton>
                    <p className="text-2xs text-slate-400 text-center mt-4">Start free · Starter and Growth plans include a 30-day trial</p>
                </nav>
            </div>
        )}
    </header>
    );
};

export const AtriumFooter: React.FC<{
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick: () => void;
    onUsageClick: () => void;
    onResources: () => void;
    onContactSales: () => void;
}> = ({ onPrivacyClick, onTermsClick, onCookieClick, onUsageClick, onResources, onContactSales }) => (
    <footer className="bg-slate-950 border-t border-white/5 py-10 md:py-16 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-16">
        <div className="container mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 md:gap-10 mb-12">
                {/* Brand — the product's own mark; the company as attribution. */}
                <div>
                    <div className="flex items-center gap-2.5 mb-4">
                        <AtriumMark className="h-7 w-7" />
                        <span className="flex flex-col leading-none">
                            <span className="text-white font-bold text-lg font-display">
                                Atrium
                            </span>
                            <span className="font-mono text-2xs tracking-[0.18em] text-slate-400 mt-1">BY PRACTICEPRO</span>
                        </span>
                    </div>
                    <p className="text-slate-500 text-sm leading-relaxed max-w-xs">We design, build and run the systems businesses manage their affairs with — Vega for law firms, Atrium for property portfolios, Sentry for the gate, and custom commissions for clients. From Lagos, for businesses anywhere.</p>
                </div>
                {/* Product */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Product</p>
                    <div className="flex flex-col gap-2.5">
                        <button onClick={() => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' })} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Features</button>
                        <button onClick={() => document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth' })} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Pricing</button>
                        <button onClick={onResources} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Resources</button>
                        {/* ROUND 9: Changelog routes to the Resources page. */}
                        <button onClick={onResources} className="text-slate-500 hover:text-slate-300 text-sm text-left transition-colors">Changelog</button>
                    </div>
                </div>
                {/* Portals */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Portals</p>
                    <div className="flex flex-col gap-2.5">
                        <a href="/portal/tenant/login" className="text-slate-500 hover:text-slate-300 text-sm transition-colors">Residents' Portal</a>
                        {/* SENTRY PORTAL: the gatehouse/CSO entry — kept distinct
                            from marketing per the audit. AUDIT REMEDIATION
                            (2026-12-18, D-S3): the 2026-12-15 strict-isolation
                            comment ("Atrium landing page ONLY — never the hub,
                            never Vega") is SUPERSEDED by the owner's three-product
                            direction: Sentry is now a public product discoverable
                            from every surface (hub, Vega, Sentry, footers), while
                            this portal link remains the sign-in door. The marketing
                            link below points at the new /visitormanagement
                            landing; /sentry itself is unchanged operations. */}
                        <a href="/sentry" className="text-slate-500 hover:text-slate-300 text-sm transition-colors">SentryPass Portal (sign-in)</a>
                        <a href="/visitormanagement" className="text-slate-500 hover:text-slate-300 text-sm transition-colors">Sentry — Visitor Management</a>
                    </div>
                </div>
                {/* Company */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Company</p>
                    <div className="flex flex-col gap-1">
                        <a href="/privacy-policy" onClick={(e) => { e.preventDefault(); onPrivacyClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Privacy Policy</a>
                        <a href="/terms-of-service" onClick={(e) => { e.preventDefault(); onTermsClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Terms of Service</a>
                        <a href="/cookie-policy" onClick={(e) => { e.preventDefault(); onCookieClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Cookie Policy</a>
                        <a href="/usage-policy" onClick={(e) => { e.preventDefault(); onUsageClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Usage Policy</a>
                        <button onClick={onContactSales} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] text-left flex items-center">Contact Sales</button>
                        <a href={`mailto:${supportAddress()}`} className="text-slate-500 hover:text-slate-300 text-sm cursor-pointer transition-colors min-h-[2rem] flex items-center">Email Us</a>
                        <button onClick={onResources} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] text-left flex items-center">Security</button>
                    </div>
                </div>
            </div>
            {/* The close — mirrors the Vega footer's 2026-11-22 cleanup: one
                clean © line, no cross-sell button, no built-by line, no
                NDPA/TLS strip (the product trust bands carry the
                aligned-safeguards statement; the hub footer keeps the
                company-level one). */}
            <div className="flex items-center">
                <p className="text-xs text-slate-400">© {new Date().getFullYear()} PracticePro Systems Limited, Lagos, Nigeria</p>
            </div>
        </div>
    </footer>
);

/** Mobile sticky bottom CTA — the light bar with emerald primary. */
export const AtriumMobileStickyCTA: React.FC<{ onSignup: () => void; onContactSales: () => void }> = ({ onSignup, onContactSales }) => (
    <div className={`md:hidden fixed bottom-0 inset-x-0 ${Z_CLASS.shellDock} backdrop-blur-md border-t px-4 py-3 flex gap-2 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] bg-white/95 border-slate-200`}>
        <button
            onClick={onContactSales}
            className="flex-1 py-3 rounded-lg border text-sm font-semibold transition-colors border-slate-300 text-slate-700 hover:bg-slate-50 active:bg-slate-100"
        >
            Talk to Sales
        </button>
        {/* TASK 54: no-arg invocation — never leak the click event into the
            product override. Atrium's primary is its own emerald — never
            the moss brand ramp. */}
        <button
            onClick={() => onSignup()}
            className="flex-[1.5] py-3 rounded-lg text-sm font-semibold transition-colors bg-atrium-emerald hover:bg-emerald-700 active:bg-emerald-800 text-white"
        >
            Get Started
        </button>
    </div>
);

