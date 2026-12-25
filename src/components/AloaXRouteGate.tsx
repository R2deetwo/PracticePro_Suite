import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useFeatures } from '../hooks/useFeatures';
import { useUI } from '../contexts/UIContext';
import { aloaXAccessMessage, canOpenAloaX } from '../utils/productAccess';

/** The device opt-in key the Settings → Legal Intelligence toggle writes. */
export const ALOAX_OPT_IN_KEY = 'aloax_sidebar_enabled';

/**
 * AloaXRouteGate — the ROUTE half of the ALOA-X double gate (S2 confirmed-
 * defect round, doc 04 §3.1).
 *
 * The Sidebar already hid /indexer unless the trial-aware plan is Enterprise
 * or Komplete AND the device opted in; the route itself had no guard, so a
 * deep link rendered the indexer for any signed-in staff member. This applies
 * the nav's exact rule at the route. A blocked session is auto-redirected
 * home with ONE explanatory toast — never a dead-end "not available" wall
 * (the R13 FeatureGuard convention). It follows the Settings toggle live,
 * so opting in and re-opening the link works without a reload.
 */
export const AloaXRouteGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { currentPlan } = useFeatures();
    const { addToast } = useUI();
    const navigate = useNavigate();
    const [optIn, setOptIn] = React.useState<boolean>(() =>
        typeof window !== 'undefined' && window.localStorage.getItem(ALOAX_OPT_IN_KEY) === 'true');

    React.useEffect(() => {
        const sync = () => setOptIn(window.localStorage.getItem(ALOAX_OPT_IN_KEY) === 'true');
        window.addEventListener('aloa_x_toggled', sync);
        return () => window.removeEventListener('aloa_x_toggled', sync);
    }, []);

    const allowed = canOpenAloaX({ currentPlan, optInEnabled: optIn });

    React.useEffect(() => {
        if (allowed) return;
        addToast(aloaXAccessMessage({ currentPlan, optInEnabled: optIn }), { type: 'info', duration: 7000 });
        navigate('/', { replace: true });
        // Intentionally narrow deps: fire once per block transition.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allowed]);

    if (allowed) {
        return <>{children}</>;
    }

    // Momentary placeholder while the redirect settles — never a dead end.
    return (
        <div className="flex flex-col items-center justify-center h-full w-full bg-slate-50 p-8">
            <div className="w-10 h-10 border-[3px] border-slate-200 border-t-primary-500 rounded-full animate-spin" role="status" aria-label="Redirecting to dashboard" />
        </div>
    );
};
