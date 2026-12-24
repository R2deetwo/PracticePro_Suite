import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import { UserRole } from '../types';
import { Logo } from '../constants';

/**
 * NotFoundView — the 404 experience (WP6/F-007, Master Remediation
 * Programme, 2026-12-25).
 *
 * WHAT CHANGED AND WHY: the 2026-12-24 live audit found unknown routes
 * "silently redirect" — an ANONYMOUS visitor on any unclassified path fell
 * through the App.tsx router to the marketing hub (no 404 identity at all),
 * and the in-shell 404 was brand-neutral slate. The owner's brief requires
 * a proper not-found experience that (a) identifies the product where
 * determinable, (b) preserves the correct brand identity, (c) offers useful
 * navigation back to the relevant application, and (d) never exposes
 * internal routes, organisation information or protected content.
 *
 * PRODUCT RESOLUTION: pure path-prefix matching — /sentry* and /gatehouse*
 * → the standalone Sentry product (gatehouse-dark ground), /atrium* and the
 * resident portal → Atrium (emerald on warm cream), /vega* and the client
 * portal → Vega (navy ink), everything else → the PracticePro company
 * surface. Deliberately NOT derived from any client product state: a 404
 * page must never assert an identity the server has not verified.
 *
 * HTTP STATUS NOTE (honest limitation): the deployment serves this SPA
 * through a catch-all rewrite (vercel.json), so an unknown client route is
 * delivered with HTTP 200 — the static-hosting architecture cannot emit a
 * real 404 status for SPA routes. The document identity, copy and
 * navigation here make the not-found state explicit to the user; recorded
 * as a known limitation in the remediation register.
 *
 * SECURITY (unchanged): Portal users (Client/Tenant) never see a "Go to
 * Dashboard" button that could take them into the main app — they get
 * "Return to Portal" for their own portal login only.
 */

type NotFoundBrand = 'practicepro' | 'vega' | 'atrium' | 'sentry';

export function resolveNotFoundBrand(pathname: string): NotFoundBrand {
    const p = (pathname || '/').toLowerCase();
    if (p === '/sentry' || p.startsWith('/sentry/') || p === '/gatehouse' || p.startsWith('/gatehouse/')) return 'sentry';
    if (p.startsWith('/atrium') || p.startsWith('/portal/tenant')) return 'atrium';
    if (p.startsWith('/vega') || p.startsWith('/portal/client')) return 'vega';
    return 'practicepro';
}

const BRAND_COPY: Record<NotFoundBrand, {
    title: string;
    backLabel: string;
    backHref: string;
    /** Tailwind classes for the full-screen ground + heading accent. */
    ground: string;
    card: string;
    heading: string;
    body: string;
    button: string;
    logoTone: string;
}> = {
    practicepro: {
        title: 'Page Not Found',
        backLabel: 'Go to the PracticePro homepage',
        backHref: '/',
        ground: 'bg-slate-50 dark:bg-zinc-900',
        card: 'bg-slate-100 dark:bg-zinc-800',
        heading: 'text-slate-700 dark:text-zinc-200',
        body: 'text-slate-500 dark:text-zinc-400',
        button: 'bg-primary-600 hover:bg-primary-700',
        logoTone: 'text-emerald-500',
    },
    vega: {
        title: 'Page Not Found — PracticePro Vega',
        backLabel: 'Go to PracticePro Vega',
        backHref: '/vega',
        ground: 'bg-slate-50 dark:bg-zinc-900',
        card: 'bg-blue-50 dark:bg-blue-950/40',
        heading: 'text-slate-700 dark:text-zinc-200',
        body: 'text-slate-500 dark:text-zinc-400',
        button: 'bg-[#1E3A8A] hover:bg-[#152c6e]',
        logoTone: 'text-[#1E3A8A]',
    },
    atrium: {
        title: 'Page Not Found — PracticePro Atrium',
        backLabel: 'Go to PracticePro Atrium',
        backHref: '/atrium',
        ground: 'bg-[#FAF7F2] dark:bg-zinc-900',
        card: 'bg-emerald-50 dark:bg-emerald-950/40',
        heading: 'text-slate-700 dark:text-zinc-900',
        body: 'text-slate-500 dark:text-zinc-400',
        button: 'bg-[#059669] hover:bg-[#047857]',
        logoTone: 'text-[#059669]',
    },
    sentry: {
        title: 'Page Not Found — PracticePro Sentry',
        backLabel: 'Go to PracticePro Sentry',
        backHref: '/visitormanagement',
        ground: 'bg-slate-950',
        card: 'bg-slate-900 border border-slate-800',
        heading: 'text-slate-100',
        body: 'text-slate-400',
        button: 'bg-slate-100 hover:bg-white text-slate-900',
        logoTone: 'text-slate-200',
    },
};

const NotFoundView: React.FC = () => {
    const { navigateTo } = useUI();
    const { currentUser } = useAuth();
    const navigate = useNavigate();

    const brand = BRAND_COPY[resolveNotFoundBrand(window.location.pathname)];

    const isPortalUser = currentUser?.role === UserRole.Client || currentUser?.role === UserRole.Tenant;

    // SECURITY: If the current user is a portal user, they must NEVER be
    // directed to the main app's dashboard. Redirect them to their portal
    // login page instead — this is a hard boundary that prevents cross-access.
    if (isPortalUser) {
        const portalType = currentUser?.role === UserRole.Client ? 'client' : 'tenant';
        const loginPath = `/portal/${portalType}/login`;

        return (
            <div className={`flex flex-col items-center justify-center h-full min-h-[60vh] text-center p-8 ${brand.ground}`}>
                <div className={`p-6 rounded-2xl mb-6 ${brand.card}`}>
                    <svg className="w-16 h-16 text-slate-400 dark:text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                </div>
                <h2 className={`text-2xl font-bold mb-2 ${brand.heading}`}>{brand.title}</h2>
                <p className={`text-sm mb-8 max-w-sm ${brand.body}`}>
                    The page you're looking for doesn't exist or may have been moved.
                </p>
                <button
                    onClick={() => navigate(loginPath, { replace: true })}
                    className={`px-6 py-2.5 text-white rounded-lg text-sm font-bold transition-colors shadow-sm ${brand.button}`}
                >
                    Return to Portal
                </button>
            </div>
        );
    }

    // Main app users and anonymous visitors get product-aware navigation.
    // Anonymous visitors land on the product's public page (never an
    // authenticated destination); signed-in staff keep the in-app dashboard
    // affordance via navigateTo.
    const isAnonymous = !currentUser;
    return (
        <div className={`flex flex-col items-center justify-center min-h-[100dvh] text-center p-8 ${brand.ground}`}>
            <Logo className={`w-12 h-12 mb-6 ${brand.logoTone}`} />
            <div className={`p-6 rounded-2xl mb-6 ${brand.card}`}>
                <svg className="w-16 h-16 text-slate-400 dark:text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
            </div>
            <h2 className={`text-2xl font-bold mb-2 ${brand.heading}`}>{brand.title}</h2>
            <p className={`text-sm mb-8 max-w-sm ${brand.body}`}>
                The page you're looking for doesn't exist or may have been moved.
            </p>
            {isAnonymous ? (
                <a
                    href={brand.backHref}
                    className={`px-6 py-2.5 text-white rounded-lg text-sm font-bold transition-colors shadow-sm ${brand.button}`}
                >
                    {brand.backLabel}
                </a>
            ) : (
                <button
                    onClick={() => navigateTo('dashboard')}
                    className={`px-6 py-2.5 text-white rounded-lg text-sm font-bold transition-colors shadow-sm ${brand.button}`}
                >
                    Go to Dashboard
                </button>
            )}
        </div>
    );
};

export default NotFoundView;
