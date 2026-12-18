import React, { useState, useEffect } from 'react';
import { openLegalDocument } from '../utils/legalLinks';
import { initPostHog } from '../utils/analytics';

import { Z_CLASS } from '../overlays/constants';
import { Button } from './ui';
const CookieConsent: React.FC = () => {
    const [isVisible, setIsVisible] = useState(false);

    useEffect(() => {
        const consent = localStorage.getItem('practicepro_cookie_consent');
        if (!consent) {
            // DELAY the cookie banner by 2.5 seconds so the app content
            // loads first. Previously the banner appeared immediately on
            // page load, making the app look broken (blank page with only
            // a cookie banner visible).
            const timer = setTimeout(() => setIsVisible(true), 2500);
            return () => clearTimeout(timer);
        }
    }, []);

    // First-visit coordination with the website assistant (2026-11-16):
    // the bar is bottom-docked at z-9999, so while it is up it covers the
    // assistant FAB on mobile and overlays the assistant panel's composer.
    // (a) `cookie-bar-visible` lets the FAB/nudge lift themselves clear of
    //     the bar via scoped CSS (no polling, no prop drilling).
    // (b) `practicepro-aloa-open` (set by AloaAssistantFab while its panel
    //     is open) temporarily hides the bar via CSS so the composer is
    //     never covered. The bar returns until actually acknowledged.
    useEffect(() => {
        document.body.classList.toggle('cookie-bar-visible', isVisible);
        return () => document.body.classList.remove('cookie-bar-visible');
    }, [isVisible]);

    const handleAccept = () => {
        localStorage.setItem('practicepro_cookie_consent', 'true');
        setIsVisible(false);
        // OPS-12 + TRS-12 (2026-12-10 audit): consent given — initialise the
        // consent-gated analytics SDK (a no-op unless VITE_POSTHOG_KEY is
        // configured; the SDK itself loads lazily).
        initPostHog();
    };

    // AUDIT REMEDIATION P2-14 (2026-12-18, owner decision D-S6): the banner
    // gains an explicit reject path — declining stores consent 'false' and
    // does NOT initialise analytics. The consent wording stays flagged for
    // the owner's legal review like the rest of the consent cluster.
    const handleReject = () => {
        localStorage.setItem('practicepro_cookie_consent', 'false');
        setIsVisible(false);
    };

    if (!isVisible) return null;

    return (
        <div className={`cookie-consent-bar fixed bottom-[4.5rem] md:bottom-0 left-0 right-0 p-3 bg-slate-900/95 backdrop-blur-md border-t border-slate-700 text-white ${Z_CLASS.systemAlert} flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xl animate-slide-up`}>
            <div className="cookie-copy flex-1 text-xs text-slate-300 max-w-5xl mx-auto pl-4">
                We use cookies to enhance your experience and analyze usage in accordance with the NDPA 2023.{' '}
                <button onClick={() => openLegalDocument('privacy')} className="cookie-link text-primary-400 hover:text-primary-300 underline font-medium">Privacy Policy</button>
            </div>
            <div className="flex gap-3 w-full sm:w-auto shrink-0 pr-4">
                <Button variant="outline" onClick={handleReject} className="flex-1 sm:flex-none">
                    Reject
                </Button>
                <Button variant="primary" onClick={handleAccept} className="cookie-ack flex-1 sm:flex-none shadow-lg">
                    Accept
                </Button>
            </div>
        </div>
    );
};

export default CookieConsent;
