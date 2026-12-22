import React from 'react';
import { ExternalLinkIcon, GateIcon } from '../../constants';
import { VegaMark, AtriumMark } from '../../components/marketing/brand/ProductMarks';
import { PrimaryButton } from '../shared/ctas';
import { vegaSiteConfig } from './siteConfig';
// CENTRAL EMAIL REGISTRY (2026-12-22): footer contact from the registry.
import { supportAddress } from '../../config/functionalContacts';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayFocusTrap } from '../../hooks/useOverlayFocusTrap';
/**
 * VegaShell — /vega's chrome (P0 split). A copy of the shared
 * NavBar/Footer/MobileStickyCTA/WhatsAppFAB from LandingPage.tsx with
 * every branch resolved to the VEGA surface (productChosen=true,
 * activeProduct='vega', onVega=true).
 *
 * R56 light-enterprise register: the masthead is WHITE GLASS on the
 * white page — slate links, navy accents, cool hairlines. The footer
 * joins the light system (white stock, slate type, navy accents). No
 * activeProduct ternaries remain.
 *
 * TOP-LEFT BEHAVIOR (owner, 2026-11-22): the Vega mark is THIS PAGE's
 * brand — clicking it RELOADS the current page (window.location.reload)
 * and NEVER routes back to the PracticePro hub; the "← ALL PRODUCTS"
 * breadcrumb is retired from both the desktop masthead and the mobile
 * sheet. Cross-product discovery keeps its two honest homes: the
 * Products dropdown and the footer.
 */

// R30 motion pass — every chrome affordance carries press feedback
// (active:scale-[0.98] over 150ms, the Kowalski press-down) and fast
// spring transitions. Reveals are origin-aware (.menu-in/.menu-in-top).
const navLinkCls = 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70 active:scale-[0.98]';
const navLinkActiveCls = 'text-[#1E3A8A] active:scale-[0.98]';
const menuItemCls = 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98] transition-all duration-150';
const vegaItemCls = 'bg-indigo-50 text-indigo-700';
const atriumItemCls = 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98] transition-all duration-150';

export const VegaNavBar: React.FC<{
    activeSection: string;
    scrollTo: (id: string) => void;
    onLogin: () => void;
    onSignup: () => void;
    onResources: () => void;
    onContactSales: () => void;
    onOpenProduct: (p: 'vega' | 'atrium' | 'sentry') => void;
}> = ({ activeSection, scrollTo, onLogin, onSignup, onResources, onContactSales, onOpenProduct }) => {
    const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
    // AUDIT REMEDIATION P2-12 (2026-12-18): the mobile sheet traps focus,
    // returns it to the opener on close, and locks the page's inner
    // scroller behind it (shared hook — src/hooks/useFocusTrap.ts).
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
        {/* Glass layer — white glass on the white page (R56) */}
        {/* R73 (the silk pass): blur-xl → blur-md — at 90% white the radius
            difference is invisible, and the fixed nav's backdrop re-blurs on
            every scroll frame, so halving the radius halves one of the most
            recurring compositor costs on the page. */}
        <div className="absolute inset-0 backdrop-blur-md border-b transition-colors duration-500 bg-white/90 border-slate-200/80" />

        <div className="relative container mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
            {/* Product lockup — the page's OWN brand (2026-11-22): the
                mark reloads the current page; it never routes back to the
                PracticePro hub, and the "← ALL PRODUCTS" breadcrumb is
                retired (the Products dropdown and the footer carry
                cross-product discovery instead). */}
            <div className="flex items-center gap-3">
                <button
                    onClick={() => window.location.reload()}
                    aria-label="Vega — reload this page"
                    className="flex items-center gap-2.5 group"
                >
                    <VegaMark className="h-8 w-8 group-hover:scale-105 active:scale-[0.98] transition-transform duration-150" />
                    <span className="flex flex-col items-start leading-none">
                        <span className="text-lg font-bold tracking-tight font-display text-slate-900">
                            Vega
                        </span>
                    </span>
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
                        className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1 transition-all duration-150 ${navLinkCls}`}
                    >
                        Products
                        <svg aria-hidden="true" className={`w-4 h-4 ml-0.5 opacity-60 transition-transform duration-150 ${productsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    </button>
                    {productsOpen && (
                        <div className="absolute top-full left-0 pt-1.5 w-[210px] menu-in origin-top-left">
                            <div className="border rounded-2xl shadow-lg shadow-slate-900/10 flex flex-col p-1 bg-white border-slate-200">
                                <button
                                    onClick={() => { onOpenProduct('vega'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 ${vegaItemCls}`}
                                >
                                    <VegaMark className="w-4 h-4" />
                                    <span className="flex-1">Vega</span>
                                    <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                </button>
                                <button
                                    onClick={() => { onOpenProduct('atrium'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 ${atriumItemCls}`}
                                >
                                    <AtriumMark className="w-4 h-4" />
                                    <span className="flex-1">Atrium</span>
                                    <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40" />
                                </button>
                                {/* AUDIT REMEDIATION (2026-12-18, D-S3): Sentry
                                    joins the product triangle on every surface. */}
                                <button
                                    onClick={() => { onOpenProduct('sentry'); setProductsOpen(false); }}
                                    className={`px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 ${vegaItemCls}`}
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
                    onClick={() => scrollTo('suite')}
                    data-nav-id="suite"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                        activeSection === 'suite'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    The Suite
                </button>
                {/* ALOA Vox (owner spec 2026-11-22): the voice-workspace band
                    gets its own nav anchor between the suite and the
                    practice-areas band. */}
                <button
                    onClick={() => scrollTo('vox')}
                    data-nav-id="vox"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                        activeSection === 'vox'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Vox
                </button>
                {/* AUDIT REMEDIATION P1-8 (2026-12-18): the two orphaned
                    bands (why-nigeria, institutional-readiness) join the
                    nav/scroll-spy so the menu matches the page, and the
                    practice-areas label reads as what the band is — the
                    target-band/segments story — not a jurisdiction list.
                    Anchor ids unchanged. */}
                <button
                    onClick={() => scrollTo('why-nigeria')}
                    data-nav-id="why-nigeria"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                        activeSection === 'why-nigeria'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Why Nigeria
                </button>
                <button
                    onClick={() => scrollTo('practice-areas')}
                    data-nav-id="practice-areas"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                        activeSection === 'practice-areas'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Solutions
                </button>
                <button
                    onClick={() => scrollTo('institutional-readiness')}
                    data-nav-id="institutional-readiness"
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                        activeSection === 'institutional-readiness'
                            ? navLinkActiveCls
                            : navLinkCls
                    }`}
                >
                    Institutions
                </button>
                {/* R40 simplification: the How It Works nav item retired with
                    the procedure band — the suite and the pullouts carry the
                    how-it-works story now. */}
                <button
                    onClick={onResources}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${navLinkCls}`}
                >
                    Resources
                </button>
                <button
                    onClick={onContactSales}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${navLinkCls}`}
                >
                    Contact
                </button>
            </nav>

            {/* Right Actions — Log In / Get Started on product pages. One
                honest primary CTA (2026-11-25): the same Vega-scoped signup the
                hero opens — the competing trial-button label is retired. */}
            <div className="flex items-center gap-2">
                <div className="hidden lg:block h-4 w-px mx-1 bg-slate-200" />
                <button
                    onClick={onLogin}
                    className="hidden lg:block px-4 py-2 text-sm font-semibold transition-all duration-150 active:scale-[0.98] text-slate-600 hover:text-[#1E3A8A]"
                >
                    Log In
                </button>
                {/* TASK 54: invoke with NO arguments — passing the handler
                    directly leaked the click event into openSignup's
                    productOverride. */}
                <PrimaryButton
                    onClick={() => onSignup()}
                    tone="vega"
                    className="!px-3 !py-2 sm:!px-3 sm:!py-1.5 !rounded-full !text-xs sm:!text-2xs ml-1 lg:ml-2 lg:!text-sm lg:!px-5 lg:!py-2.5"
                >
                    Get Started
                </PrimaryButton>

                {/* Mobile hamburger button — shown below lg (1024px). */}
                <button
                    onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                    className="lg:hidden flex items-center justify-center w-10 h-10 rounded-lg transition-all duration-150 active:scale-[0.98] text-slate-700 hover:bg-slate-100"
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

        {/* Mobile overlay menu — shown below lg (1024px). R56: the white
            sheet, slate type — the same stock as the page. */}
        {mobileMenuOpen && (
            <div ref={menuRef} tabIndex={-1} className={`lg:hidden fixed inset-0 top-[calc(4rem+env(safe-area-inset-top,0px))] ${Z_CLASS.shellMenu} overflow-y-auto bg-white menu-in-top origin-top`}>
                <nav className="container mx-auto px-4 py-6 flex flex-col gap-1" aria-label="Mobile navigation">
                    <div className="mb-2">
                        <p className="text-2xs font-bold uppercase tracking-wider text-slate-600 px-4 py-2">Products</p>
                        <button onClick={() => handleNavClick(() => onOpenProduct('vega'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 transition-all duration-150 active:scale-[0.98] ${vegaItemCls}`}>
                            <VegaMark className="w-5 h-5" /> Vega — For Law Firms <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('atrium'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 transition-all duration-150 active:scale-[0.98] ${atriumItemCls}`}>
                            <AtriumMark className="w-5 h-5" /> Atrium — For Property Managers <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('sentry'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold flex items-center gap-3 transition-all duration-150 active:scale-[0.98] ${vegaItemCls}`}>
                            <GateIcon className="w-5 h-5" /> Sentry — For Visitor Management <ExternalLinkIcon className="w-3.5 h-3.5 opacity-40 ml-auto" />
                        </button>
                    </div>
                    <button onClick={() => handleNavClick(() => scrollTo('suite'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>The Suite</button>
                    <button onClick={() => handleNavClick(() => scrollTo('vox'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>ALOA Vox</button>
                    <button onClick={() => handleNavClick(() => scrollTo('why-nigeria'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Why Nigeria</button>
                    <button onClick={() => handleNavClick(() => scrollTo('practice-areas'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Solutions</button>
                    <button onClick={() => handleNavClick(() => scrollTo('institutional-readiness'))} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Institutional readiness</button>
                    <button onClick={() => handleNavClick(onResources)} className={`w-full text-left px-4 py-3 rounded-lg text-sm font-semibold ${menuItemCls}`}>Resources</button>
                    <button onClick={() => handleNavClick(onContactSales)} className={`w-full text-left px-4 py-3 rounded-sm text-sm font-semibold ${menuItemCls}`}>Contact</button>
                    <div className="h-px my-3 bg-slate-200" />
                    <button onClick={() => handleNavClick(onLogin)} className={`w-full text-left px-4 py-3 rounded-sm text-sm font-semibold ${menuItemCls}`}>Log In</button>
                    <PrimaryButton onClick={() => handleNavClick(onSignup)} className="!w-full !py-3 !rounded-full !text-sm mt-2">
                        Get Started
                    </PrimaryButton>
                    <p className="text-2xs text-slate-400 text-center mt-4">Start free · Growth plans include a 30-day trial</p>
                </nav>
            </div>
        )}
    </header>
    );
};

export const VegaFooter: React.FC<{
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick: () => void;
    onUsageClick: () => void;
    onResources: () => void;
    onContactSales: () => void;
}> = ({ onPrivacyClick, onTermsClick, onCookieClick, onUsageClick, onResources, onContactSales }) => (
    <footer className="bg-white border-t border-slate-200 py-10 md:py-16 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-16">
        <div className="container mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 md:gap-10 mb-12">
                {/* Brand — the product's own lockup, mirroring the
                    header (mark + wordmark horizontal), with the company
                    attribution seated below, aligned to the mark's start
                    (2026-11-22 footer cleanup). */}
                <div>
                    <div className="mb-4">
                        <div className="flex items-center gap-2.5">
                            <VegaMark className="h-8 w-8" />
                            <span className="text-lg font-bold tracking-tight font-display text-slate-900">
                                Vega
                            </span>
                        </div>
                        <p className="font-mono text-2xs tracking-[0.18em] text-slate-500 mt-2">by PracticePro</p>
                    </div>
                    <p className="text-slate-600 text-sm leading-relaxed max-w-xs">We design, build and run the systems businesses manage their affairs with — Vega for law firms, Atrium for property portfolios, Sentry for the gate, and custom commissions for clients. From Lagos, for businesses anywhere.</p>
                </div>
                {/* Product */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Product</p>
                    <div className="flex flex-col gap-2.5">
                        <button onClick={() => document.getElementById('suite')?.scrollIntoView({ behavior: 'smooth' })} className="text-slate-600 hover:text-slate-900 text-sm text-left transition-colors">Features</button>
                        <button onClick={onResources} className="text-slate-600 hover:text-slate-900 text-sm text-left transition-colors">Resources</button>
                        {/* ROUND 9: Changelog routes to the Resources page. */}
                        <button onClick={onResources} className="text-slate-600 hover:text-slate-900 text-sm text-left transition-colors">Changelog</button>
                    </div>
                </div>
                {/* Portals */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Portals</p>
                    <div className="flex flex-col gap-2.5">
                        <a href={vegaSiteConfig.portal.client} className="text-slate-600 hover:text-slate-900 text-sm transition-colors">Client Portal</a>
                    </div>
                </div>
                {/* Company */}
                <div>
                    <p className="font-mono text-slate-400 text-xs font-medium uppercase tracking-widest mb-4">Company</p>
                    <div className="flex flex-col gap-1">
                        <a href="/privacy-policy" onClick={(e) => { e.preventDefault(); onPrivacyClick(); }} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] flex items-center">Privacy Policy</a>
                        <a href="/terms-of-service" onClick={(e) => { e.preventDefault(); onTermsClick(); }} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] flex items-center">Terms of Service</a>
                        <a href="/cookie-policy" onClick={(e) => { e.preventDefault(); onCookieClick(); }} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] flex items-center">Cookie Policy</a>
                        <a href="/usage-policy" onClick={(e) => { e.preventDefault(); onUsageClick(); }} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] flex items-center">Usage Policy</a>
                        <button onClick={onContactSales} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] text-left flex items-center">Contact Sales</button>
                        <a href={`mailto:${supportAddress()}`} className="text-slate-600 hover:text-slate-900 text-sm cursor-pointer transition-colors min-h-[2rem] flex items-center">Email Us</a>
                        <button onClick={onResources} className="text-slate-600 hover:text-slate-900 text-sm transition-colors min-h-[2rem] text-left flex items-center">Security</button>
                    </div>
                </div>
            </div>
            {/* The close — one clean line, no divider rules above or
                below (2026-11-22 footer cleanup): the redundant
                built-by attribution and the NDPA/TLS strip are retired;
                the © ends the page, left-aligned with the columns
                above. */}
            <div className="flex items-center">
                <p className="text-xs text-slate-500">© {new Date().getFullYear()} PracticePro Systems Limited, Lagos, Nigeria</p>
            </div>
        </div>
    </footer>
);

/** Mobile sticky bottom CTA — R56: the white bar with the navy pill. */
export const VegaMobileStickyCTA: React.FC<{ onSignup: () => void; onContactSales: () => void }> = ({ onSignup, onContactSales }) => (
    <div className={`md:hidden fixed bottom-0 inset-x-0 ${Z_CLASS.shellDock} backdrop-blur-md border-t px-4 py-3 flex gap-2 shadow-[0_-4px_16px_rgb(15_23_42/0.08)] bg-white/95 border-slate-200`}>
        <button
            onClick={onContactSales}
            className="flex-1 py-3 rounded-full border text-sm font-semibold transition-all duration-150 active:scale-[0.98] border-slate-300 text-slate-700 hover:border-[#1E3A8A] hover:text-[#1E3A8A]"
        >
            Talk to Sales
        </button>
        {/* TASK 54: no-arg invocation — never leak the click event into the
            product override. One honest primary CTA — the same Vega-scoped
            signup the hero carries (2026-11-25). */}
        <button
            onClick={() => onSignup()}
            className="flex-[1.5] py-3 rounded-full text-sm font-semibold transition-all duration-150 active:scale-[0.98] bg-[#1E3A8A] text-white hover:bg-[#1E40AF]"
        >
            Get Started
        </button>
    </div>
);

