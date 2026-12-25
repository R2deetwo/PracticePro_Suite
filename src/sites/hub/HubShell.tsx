import React from 'react';
import { Logo } from '../../constants';
import { VegaMark, AtriumMark } from '../../components/marketing/brand/ProductMarks';
import { GateIcon } from '../../constants';
// CENTRAL EMAIL REGISTRY (2026-12-22): footer contact from the registry.
import { supportAddress } from '../../config/functionalContacts';

import { Z_CLASS } from '../../overlays/constants';
import { useOverlayFocusTrap } from '../../hooks/useOverlayFocusTrap';
/**
 * HubShell — the W18-era hub chrome, restored (P1's systems-studio chrome
 * retired with the P1 redesign).
 *
 * Nav: light glass bar, the W8 fluid pill morphing between the corporate
 *      sections, the Products dropdown (opens each product's own page IN
 *      THIS TAB — hijack fix 2026-12-15, supersedes R21) and a quiet
 *      "Talk to us" on the right.
 * Footer: the dark slate-950 colophon, hub columns.
 * FAB: NONE. Owner review (2026-11-16): the website assistant is a
 *      product thing — /vega (ALOA) and /atrium (ARIA) mount it; the
 *      corporate hub does not.
 *
 * No MobileStickyCTA on the hub (as in the era — the hero CTAs carry
 * mobile conversion). Auth lives with the products, not the company page.
 */

const NAV_SECTIONS: { label: string; id: string }[] = [
    { label: 'What We Do', id: 'whatWeDo' },
    { label: 'Our Work', id: 'ourWork' },
    { label: 'How We Work', id: 'howWeWork' },
    { label: 'About', id: 'about' },
];

export const HubNavBar: React.FC<{
    activeSection: string;
    scrollTo: (id: string) => void;
    onContactSales: () => void;
    onOpenProduct: (p: 'vega' | 'atrium' | 'sentry') => void;
}> = ({ activeSection, scrollTo, onContactSales, onOpenProduct }) => {
    const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
    // AUDIT REMEDIATION P2-12 (2026-12-18): shared focus trap on the
    // mobile sheet (see src/hooks/useFocusTrap.ts).
    const menuRef = React.useRef<HTMLDivElement>(null);
    useOverlayFocusTrap(menuRef, mobileMenuOpen);
    // Click-toggle dropdown (not hover) so iPad/tablet touch users can open
    // it. Outside-pointer closes, Escape closes, choosing closes — the
    // robust W14 pattern (the old onBlur+setTimeout was fragile).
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

    // The fluid pill morphs to whichever section link is active. Decorative;
    // the buttons themselves sit above it.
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
    <header className={`fixed top-0 left-0 right-0 ${Z_CLASS.shellHeader} pt-safe pointer-events-none`}>
        {/* R42: the floating glass pill — one rounded container centred at
            the top, floating OVER the hero (and every section below). */}
        <div className="container mx-auto px-3 sm:px-4 pt-3 sm:pt-4 pointer-events-auto">
        {/* R73 (the silk pass): blur-xl → blur-md — the floating glass pill
            floats over EVERY section while it scrolls, so its backdrop
            re-blurs on every frame; half the radius halves that recurring
            compositor cost while the glass read survives (55% white still
            softens whatever passes beneath). */}
        <div className="relative max-w-6xl mx-auto rounded-2xl border border-white/70 bg-white/55 backdrop-blur-md shadow-[0_10px_36px_-12px_rgba(15,23,42,0.18)] transition-colors duration-500">

        <div className="relative h-16 flex items-center justify-between px-3 sm:px-4">
            {/* Logo — on the hub it scrolls home. */}
            <div className="flex items-center gap-3">
                <button
                    onClick={() => scrollTo('home')}
                    aria-label="PracticePro Systems — home"
                    className="flex items-center gap-2 group"
                >
                    <Logo className="h-7 w-7 text-primary-500 group-hover:scale-105 active:scale-[0.98] transition-transform duration-150 drop-shadow-sm" />
                    <span className="text-lg font-bold tracking-tight text-slate-900 flex items-center">
                        Practice<span className="text-primary-500">Pro</span>
                    </span>
                </button>
            </div>

            {/* Desktop links — lg+ (iPad portrait uses the mobile menu). */}
            <nav ref={navRef} className="hidden lg:flex items-center gap-1 relative" aria-label="Main navigation">
                {/* W8: the fluid pill */}
                <div ref={pillRef} className="w8-nav-pill" aria-hidden="true" />
                {/* Products dropdown — each product opens its own page IN
                    THIS TAB (hijack fix 2026-12-15): new-tab/window.open
                    links were captured by any installed same-origin PWA. */}
                <div className="relative" ref={productsRef}>
                    <button
                        onClick={() => setProductsOpen(o => !o)}
                        aria-expanded={productsOpen}
                        aria-haspopup="true"
                        className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1 transition-all duration-150 active:scale-[0.98]"
                    >
                        Products
                        <svg aria-hidden="true" className={`w-4 h-4 ml-0.5 opacity-60 transition-transform duration-150 ${productsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    </button>
                    {productsOpen && (
                        <div className="absolute top-full left-0 pt-1.5 w-[210px] menu-in origin-top-left">
                            <div className="bg-white border border-slate-200 rounded-2xl shadow-lg shadow-slate-900/10 flex flex-col p-1">
                                <button
                                    onClick={() => { onOpenProduct('vega'); setProductsOpen(false); }}
                                    className="px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <VegaMark className="w-4 h-4 opacity-80" />
                                    Vega
                                    <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                                </button>
                                <button
                                    onClick={() => { onOpenProduct('atrium'); setProductsOpen(false); }}
                                    className="px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <AtriumMark className="w-4 h-4 opacity-80" />
                                    Atrium
                                    <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                                </button>
                                {/* AUDIT REMEDIATION (2026-12-18, D-S3): Sentry joins
                                    the public Products navigation — the third
                                    product, discoverable without an Atrium
                                    purchase. The 2026-12-15 strict-isolation rule
                                    is superseded by the owner's three-product
                                    direction (recorded in docs/audits decision
                                    register D-S3). */}
                                <button
                                    onClick={() => { onOpenProduct('sentry'); setProductsOpen(false); }}
                                    className="px-4 py-2.5 text-left text-sm font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <GateIcon className="w-4 h-4 opacity-80" />
                                    Sentry
                                    <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
                {NAV_SECTIONS.map((s) => (
                    <button
                        key={s.id}
                        onClick={() => scrollTo(s.id)}
                        data-nav-id={s.id}
                        className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 active:scale-[0.98] ${
                            activeSection === s.id
                                ? 'text-primary-700'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                    >
                        {s.label}
                    </button>
                ))}
                {/* R47: Resources retired from the company nav (owner:
                    "the resources should not be inside Practice Pro anymore.
                    They should be with their respective apps") — Vega and
                    Atrium each carry their own Resources page. */}
                <button
                    onClick={onContactSales}
                    className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-all duration-150 active:scale-[0.98]"
                >
                    Contact
                </button>
            </nav>

            {/* Right — the outline Contact Us pill (R42 brief); below lg
                the hamburger. Auth lives with the products. */}
            <div className="flex items-center gap-2">
                <button
                    onClick={onContactSales}
                    className="hidden lg:inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-semibold text-slate-700 border border-slate-300/90 bg-white/40 hover:border-emerald-500/70 hover:text-emerald-700 hover:bg-white/80 transition-all duration-150 active:scale-[0.98] min-h-[2.25rem]"
                >
                    Contact Us <span aria-hidden="true">→</span>
                </button>

                {/* Mobile hamburger — below lg so iPad portrait uses this menu. */}
                <button
                    onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                    className="lg:hidden flex items-center justify-center w-10 h-10 rounded-lg text-slate-700 hover:bg-slate-100 transition-all duration-150 active:scale-[0.98]"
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
        </div>{/* /pill */}
        </div>{/* /floating wrapper */}

        {/* Mobile overlay menu (offset clears the floating pill) */}
        {mobileMenuOpen && (
            <div ref={menuRef} tabIndex={-1} className={`lg:hidden fixed inset-0 top-[84px] ${Z_CLASS.shellMenu} bg-white/95 backdrop-blur-md overflow-y-auto menu-in-top origin-top pointer-events-auto`}>
                <nav className="container mx-auto px-4 py-6 flex flex-col gap-1" aria-label="Mobile navigation">
                    <div className="mb-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-400 px-4 py-2">Products</p>
                        <button onClick={() => handleNavClick(() => onOpenProduct('vega'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-all duration-150 active:scale-[0.98] flex items-center gap-3">
                            <VegaMark className="w-5 h-5 opacity-80" /> Vega — For Law Firms <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('atrium'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-all duration-150 active:scale-[0.98] flex items-center gap-3">
                            <AtriumMark className="w-5 h-5 opacity-80" /> Atrium — For Property Managers <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                        </button>
                        <button onClick={() => handleNavClick(() => onOpenProduct('sentry'))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-all duration-150 active:scale-[0.98] flex items-center gap-3">
                            <GateIcon className="w-5 h-5 opacity-80" /> Sentry — For Visitor Management <span aria-hidden="true" className="ml-auto text-slate-300">→</span>
                        </button>
                    </div>
                    {NAV_SECTIONS.map((s) => (
                        <button key={s.id} onClick={() => handleNavClick(() => scrollTo(s.id))} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-all duration-150 active:scale-[0.98]">
                            {s.label}
                        </button>
                    ))}
                    <button onClick={() => handleNavClick(onContactSales)} className="w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-all duration-150 active:scale-[0.98]">Contact</button>
                    <div className="h-px bg-slate-200 my-3" />
                    <button
                        onClick={() => handleNavClick(onContactSales)}
                        className="w-full py-3 rounded-lg text-sm font-semibold text-white bg-gradient-to-br from-primary-500 to-primary-700 hover:from-primary-400 hover:to-primary-600 transition-all duration-150 active:scale-[0.98]"
                    >
                        Talk to us about your system
                    </button>
                </nav>
            </div>
        )}
    </header>
    );
};

/** Hub footer — the dark colophon (brand + company columns). */
export const HubFooter: React.FC<{
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick: () => void;
    onUsageClick: () => void;
    onContactSales: () => void;
}> = ({ onPrivacyClick, onTermsClick, onCookieClick, onUsageClick, onContactSales }) => (
    <footer className="bg-[#11181C] border-t border-white/5 py-10 md:py-16 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-16">
        <div className="container mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6 md:gap-10 mb-12">
                {/* Brand */}
                <div>
                    <div className="flex items-center gap-2.5 mb-4">
                        <Logo className="h-6 w-6 text-primary-500" aria-hidden="true" />
                        <span className="text-white font-bold text-lg flex items-center">
                            Practice<span className="text-primary-500">Pro</span>
                        </span>
                    </div>
                    <p className="text-slate-500 text-sm leading-relaxed max-w-xs">We design, build and run the systems businesses manage their affairs with — Vega for law firms, Atrium for property portfolios, Sentry for the gate, and custom commissions for clients. From Lagos, for businesses anywhere.</p>
                </div>
                {/* 2026-11-23 (owner direction): the "Products & Work"
                    column that sat here is RETIRED — "get rid of the
                    products and work section. i think it is a little too
                    much". The systems are already showcased in the
                    Our-work section on the page, and the nav's Products
                    dropdown opens each product's own page, so the footer
                    column was repetition. The footer keeps the brand
                    column and the Company column. */}
                {/* Company — far right column. */}
                <div className="md:col-start-4">
                    <p className="text-slate-400 text-xs font-bold uppercase tracking-widest mb-4">Company</p>
                    <div className="flex flex-col gap-1">
                        <a href="/privacy-policy" onClick={(e) => { e.preventDefault(); onPrivacyClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Privacy Policy</a>
                        <a href="/terms-of-service" onClick={(e) => { e.preventDefault(); onTermsClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Terms of Service</a>
                        <a href="/cookie-policy" onClick={(e) => { e.preventDefault(); onCookieClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Cookie Policy</a>
                        <a href="/usage-policy" onClick={(e) => { e.preventDefault(); onUsageClick(); }} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] flex items-center">Usage Policy</a>
                        <button onClick={onContactSales} className="text-slate-500 hover:text-slate-300 text-sm transition-colors min-h-[2rem] text-left flex items-center">Contact Sales</button>
                        <a href={`mailto:${supportAddress()}`} className="text-slate-500 hover:text-slate-300 text-sm cursor-pointer transition-colors min-h-[2rem] flex items-center">Email Us</a>
                        {/* R47: the Security link retired from the company
                            footer — the security statements live with each
                            product's Resources page now (the Vega and
                            Atrium footers carry their own). */}
                    </div>
                </div>
            </div>
            <div className="border-t border-white/5 pt-8 flex flex-col md:flex-row items-center justify-between gap-4">
                <p className="text-xs text-slate-400">© {new Date().getFullYear()} PracticePro Systems Limited, Lagos, Nigeria</p>
                <p className="text-xs text-slate-500 order-last md:order-none">Vega &amp; Atrium &amp; Sentry · Built by PracticePro</p>
                {/* 2026-11-23 claims audit (owner direction): the old
                    certification claim overstated a status nobody issued
                    and the orphan asterisk is gone — infrastructure
                    encryption is stated plainly, matching the Vega trust
                    strip. */}
                <p className="text-xs text-slate-500">NDPA 2023-aligned safeguards · TLS 1.3 in transit · data encrypted at rest, enforced at the infrastructure layer</p>
            </div>
        </div>
    </footer>
);
