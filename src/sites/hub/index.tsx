import React, { useEffect } from 'react';
import { SITE_OVERLAY_FOCUS } from '../../overlays/constants';
import { useNavigate } from 'react-router-dom';
import { useSiteChrome } from '../shared/useSiteChrome';
import { useSiteScroll } from '../shared/useSiteScroll';
import { useContactSales } from '../shared/useSignupOpener';
import ContactSalesDrawer from '../shared/ContactSalesDrawer';
import { HubNavBar, HubFooter } from './HubShell';
import { HubHero } from './sections/HeroSection';
import { FluidSeam, MarqueeStrip } from './sections/MarqueeSection';
import { WhatWeDoSection } from './sections/WhatWeDoSection';
import { OperationalLedgerSection } from './sections/OperationalLedgerSection';
import { OurWorkSection } from './sections/OurWorkSection';
import { HowWeWorkSection } from './sections/HowWeWorkSection';
import { AboutSection } from './sections/AboutSection';
import { HubFinalCTASection } from './sections/HubFinalCTASection';

/**
 * HubSite — the PracticePro corporate hub (/).
 *
 * 2026-12-12 — the parent-company rebuild (the owner's brief: "a flagship
 * technology company — calm, authoritative, and product-led" on light-first
 * editorial surfaces), then DECLUTTERED the same day by the owner's
 * four-chunk direction: the hero's Ecosystem Switcher box, the
 * ALL-CAPS infrastructure eyebrow and the "One company. Two products. One
 * suite." product-architecture register are all retired —
 * the composition now runs:
 *
 *   hero (ivory, the silk ribbons alone on the right) → the docked
 *   capabilities ticker (the hero's base bar, R72) → the first pour
 *   (ivory→white) → What we do (the system core) → the
 *   NIGERIAN OPERATIONAL REALITY ledger → Our work → How we work → About
 *   → the pour into the ink close (the institutional CTA + footer).
 *
 * Between the light sections the boundary is a 1px architectural hairline
 * (the brief's own device); the FluidSeam waves survive at the two
 * contrast moments — the hero's pour into the body and the body's pour
 * into the ink close.
 *
 * R40 (owner direction): the "Sound familiar?" pain-mirror page is
 * retired — "I don't think we need it any more." The hub leads with
 * what we do, not with the visitor's pain.
 *
 * Keeps: P0 site split, honest copy, brand naming, structured data,
 * routing (legal/resources pages; products open IN THIS TAB — hijack fix
 * 2026-12-15), self-hosted R20 fonts, 12px label floor.
 */
export const HubSite: React.FC = () => {
    const navigate = useNavigate();
    useSiteChrome(null);
    useEffect(() => {
        document.body.classList.add('site-hub');
        return () => document.body.classList.remove('site-hub');
    }, []);
    const { scrollRef, activeSection, scrollTo } = useSiteScroll(
        ['home', 'whatWeDo', 'operations', 'ourWork', 'howWeWork', 'about']
    );
    const {
        isContactDrawerOpen,
        contactDrawerSource,
        contactDrawerPrefill,
        contactDrawerVariant,
        openContactSales,
        closeContactSales,
    } = useContactSales();
    // 2026-11-23: the footer's Products & Work column — the hub's only
    // Komplete signup entry — is retired by owner direction ("a little
    // too much"); the openSignup('komplete') wiring went with it.

    // HIJACK FIX (2026-12-15, supersedes the R21 new-tab rule): product
    // links STAY IN THIS BROWSER TAB. window.open('/vega', '_blank') was a
    // NEW-BROWSING-CONTEXT navigation to a URL inside every installed PWA's
    // scope ('/'), so Android Chrome handed it to the installed WebAPK —
    // the visitor tapped "Products → Vega" on the website and landed in the
    // PWA's login screen instead. A router navigation is a same-tab
    // pushState: no capture is possible, and the target page renders in
    // the tab the user is already browsing.
    const openProductPage = (p: 'vega' | 'atrium' | 'sentry') => {
        navigate(p === 'vega' ? '/vega' : p === 'atrium' ? '/atrium' : '/visitormanagement');
    };

    return (
        <div
            ref={scrollRef}
            className="h-[100dvh] w-full overflow-y-auto font-sans scroll-smooth md:[scrollbar-gutter:stable]"
            style={{ background: 'var(--color-paper)', color: 'var(--color-ink)', colorScheme: 'light' }}
            data-public-page
        >
            <HubNavBar
                activeSection={activeSection}
                scrollTo={scrollTo}
               
                onContactSales={() => openContactSales('Nav')}
                onOpenProduct={openProductPage}
            />

            {/* Skip to content link for accessibility. */}
            <a
                href="#main-content"
                className={`sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:${SITE_OVERLAY_FOCUS} focus:px-4 focus:py-2 focus:bg-primary-600 focus:text-white focus:rounded-lg focus:text-sm focus:font-semibold`}
            >
                Skip to content
            </a>

            <main id="main-content" className="animate-swap-in">
                <HubHero
                    onContactSales={() => openContactSales('Hub Hero')}
                    scrollTo={scrollTo}
                />
                {/* R72: the capabilities ticker is the hero's own base bar —
                    docked to the bottom of the first page on the same navy
                    ground, behind a single hairline. NO seam between the hero
                    and its strip (the old phase-0 seam left a light wave gap
                    that read as a separate floating band — owner: "why does
                    it sit separately on that strip… attach it to the bottom
                    of the first page"). */}
                <MarqueeStrip />
                {/* R40: the pain-mirror ("Sound familiar?") retired by
                    owner direction — the hub leads with the work. */}
                {/* The first pour: the hero's ivory ground into the white
                    body, straight off the docked strip. */}
                <FluidSeam from="#F7F8F6" to="#FFFFFF" phase={1} />
                {/* 2026-12-12 (the declutter brief): the PRODUCT
                    ARCHITECTURE register ("One company. Two products. One
                    suite.") is retired by owner direction. What we do — the
                    system core — is the first body section; its boundary
                    above is the architectural hairline (inside the
                    section). */}
                <WhatWeDoSection scrollTo={scrollTo} />
                {/* The Nigerian operational reality ledger — the proof
                    band. */}
                <OperationalLedgerSection />
                {/* The pour into the portfolio gallery — white into the
                    dark exhibit band, and back out after it. */}
                <FluidSeam from="#FFFFFF" to="#0A101C" phase={1} />
                <OurWorkSection onContactSales={() => openContactSales('Our Work')} />
                <FluidSeam from="#0A101C" to="#FFFFFF" phase={2} />
                <HowWeWorkSection />
                <AboutSection onContactSales={() => openContactSales('About')} />
                {/* The pour into the close — the body's ivory into the ink
                    institutional band. */}
                <FluidSeam from="#F7F8F6" to="#11181C" phase={3} />
                <HubFinalCTASection
                    onContactSales={() => openContactSales('Hub Final CTA')}
                    scrollTo={scrollTo}
                    onOpenProduct={openProductPage}
                />
            </main>

            {/* Owner review (2026-11-16): NO website assistant FAB on the
                hub — "Ask ALOA should not be on the PracticePro page. It's a
                Vega thing." The assistant lives on the product pages
                (/vega → ALOA, /atrium → ARIA) via their own index.tsx. */}

            <ContactSalesDrawer
                isOpen={isContactDrawerOpen}
                onClose={closeContactSales}
                source={contactDrawerSource}
                initialMessage={contactDrawerPrefill}
                variant={contactDrawerVariant}
                product="vega"
            />
            <HubFooter
                onPrivacyClick={() => navigate('/privacy-policy')}
                onTermsClick={() => navigate('/terms-of-service')}
                onCookieClick={() => navigate('/cookie-policy')}
                onUsageClick={() => navigate('/usage-policy')}

                onContactSales={() => openContactSales('Footer')}
            />
        </div>
    );
};
