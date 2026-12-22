/**
 * AdminApp — the shell for the PracticePro Founder APK.
 *
 * SELF-CONTAINED: Does NOT use the consumer app's AuthProvider,
 * UIProvider, or AppProvider. Those providers require firmId,
 * react-router navigation, sidebar state, and other consumer-app
 * concepts that crash for Founder users (who have no firm).
 *
 * Instead, this app has its own lightweight auth + toast system
 * that works independently.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useQuery, useMutation, useConvex } from 'convex/react';
import { Capacitor } from '@capacitor/core';
import { api } from '../../convex/_generated/api';
import { FounderAuthContext, ToastContext, useFounderAuth } from './FounderContexts';
import type { FounderUser, Toast } from './FounderContexts';
import { useFounderTheme } from './useFounderTheme';
import { FounderDashboard } from '../components/FounderDashboard';
import { OrganizationsHub } from './views/OrganizationsHub';
import { AnalyticsView } from './views/AnalyticsView';
import { AuditLogs } from './views/AuditLogs';
import { FounderSignals } from './views/FounderSignals';
import { FeedbackInbox } from './views/FeedbackInbox';
import { BroadcastConsole } from './views/BroadcastConsole';
// CRO AUDIT Track A — Founder-facing subscription request approval queue.
import { SubscriptionRequestsCenter } from './views/SubscriptionRequestsCenter';
// P3 — founder refund approval queue (30-day money-back guarantee backend).
import { RefundRequestsCenter } from './views/RefundRequestsCenter';
import { AdminLogin } from './AdminLogin';
import { useFounderSignals } from './useFounderSignals';
import FounderSplashScreen from './FounderSplashScreen';
import { isSessionQueryPending, SESSION_WATCHDOG_MS } from './founderBoot';
import { FounderBottomNav } from './FounderBottomNav';
import ApkUpdateBanner from '../components/ApkUpdateBanner';
import { Settings } from './views/Settings';
import { SystemStatus } from './views/SystemStatus';
import { ExportCenter } from './views/ExportCenter';
import SecurityCenter from './views/SecurityCenter';
import FounderNotificationsCenter from './views/FounderNotificationsCenter';
import AloaUsageCenter from './views/AloaUsageCenter';
import { FinancialSettings } from './views/FinancialSettings';
import { SalesPipeline } from './views/SalesPipeline';
// 2026-11-19: the Legal KB ingestion engine's control room (owner spec —
// "the ingestion engine is supposed to be in the founder's app").
import { IngestionEngine } from './views/IngestionEngine';
// ALOA X (2026-11-19): the platform watchdog — in charge of all the other
// apps, sweeps every surface every 15 min and pushes the founder's phone
// when something turns unhealthy. Also the home of the founder login
// push alerts ("founder login detected").
import { AloaX } from './views/AloaX';
// GOVERNED LOCATION DIRECTORY (owner brief): the Founder-only review queue
// for firm-submitted Nigerian locations (estates, LCDAs, neighbourhoods).
import { LocationDirectoryReview } from './views/LocationDirectoryReview';
import { usePushNotifications } from '../hooks/usePushNotifications';

import { Z_CLASS } from '../overlays/constants';
// ─── Early-init: apply persisted screen capture preference ──────────
// The Java default for FLAG_SECURE is now OFF (screenshots allowed).
// If a user previously toggled screen capture OFF in Settings, we must
// re-apply FLAG_SECURE ON at app startup — otherwise their saved
// preference is violated until they navigate to Settings.
function applyPersistedScreenCapturePref() {
    let allowCapture = true; // default: allowed (matches Java default)
    try {
        const v = localStorage.getItem('founder_screen_capture');
        if (v !== null) allowCapture = v !== '0';
    } catch { /* ignore */ }

    if (allowCapture) return; // Java default already OFF, nothing to do

    // User wants screen capture BLOCKED — apply FLAG_SECURE ON now
    if (Capacitor.isNativePlatform()) {
        try {
            (Capacitor as any).Plugins?.ContentProtectionPlugin?.setFlagSecure?.(true);
        } catch { /* ignore — Settings page will retry on open */ }
    } else {
        try { document.body.classList.add('screen-capture-protected'); } catch {}
    }
}

// ─── View Error Boundary ────────────────────────────────────────────
class ViewErrorBoundary extends React.Component<
    { children: React.ReactNode; viewName: string },
    { hasError: boolean }
> {
    state = { hasError: false };
    static getDerivedStateFromError() { return { hasError: true }; }
    componentDidCatch(error: any) { console.error(`[ViewErrorBoundary:${this.props.viewName}]`, error); }
    render() {
        if (this.state.hasError) {
            return (
                <div className="h-full flex flex-col items-center justify-center bg-slate-50 dark:bg-zinc-900 p-8 text-center">
                    <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mb-4">
                        <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0-10.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285zM12 15.75h.007v.008H12v-.008z" />
                        </svg>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">View Error</h2>
                    <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-xs mb-4">
                        {this.props.viewName} encountered an error. Try navigating away and back.
                    </p>
                    <button onClick={() => this.setState({ hasError: false })} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-xs font-bold hover:bg-primary-700">Retry</button>
                </div>
            );
        }
        return this.props.children;
    }
}

export type AdminView = 'dashboard' | 'signals' | 'organizations' | 'feedback' | 'broadcast' | 'audit' | 'settings' | 'system' | 'export' | 'analytics' | 'subscriptions' | 'security' | 'notifications' | 'aloaUsage' | 'financials' | 'sales' | 'refunds' | 'ingestion' | 'aloax' | 'locations';

const FounderApp: React.FC = () => {
    const [activeView, setActiveView] = useState<AdminView>('dashboard');
    const [splashDone, setSplashDone] = useState(false);
    // Black-screen fix (2026-11-18, founder-reported): if the session query
    // is still pending SESSION_WATCHDOG_MS after the cinematic completed,
    // drop the splash and render the login screen. Covers a never-resolving
    // getUser (backend unreachable / deploy mismatch) — the app previously
    // parked on the splash's final near-black frame forever ("splash, then
    // black screen, never loads").
    const [forcePastSplash, setForcePastSplash] = useState(false);
    const { currentUser, isAuthenticated, isLoadingSession, bearerToken } = useFounderAuth();

    useEffect(() => {
        if (!splashDone || !isLoadingSession) return;
        const t = setTimeout(() => setForcePastSplash(true), SESSION_WATCHDOG_MS);
        return () => clearTimeout(t);
    }, [splashDone, isLoadingSession]);

    const isFounder = currentUser?.role === 'Founder';
    useFounderSignals({ enabled: isFounder });

    // ─── PUSH NOTIFICATION REGISTRATION ──────────────────────────────
    // CRITICAL: The admin app MUST register for push notifications so the
    // founder receives FCM pushes for: new feedback, sales leads, add-on
    // requests, and app updates. Without this, the founder has NO registered
    // device tokens and all sendFcmPush calls return { sent: 0 }.
    // NOTE (Sept 2026): this only works once 'com.practicepro.admin' is a
    // registered Android app in the Firebase project — a cloned client entry
    // in google-services.json is rejected by Firebase at token registration.
    usePushNotifications(currentUser?.id, currentUser?.firmId, bearerToken);

    // ─── Push tap deep-linking ──────────────────────────────────────
    // 'pp:navigate' is broadcast by usePushNotifications when a messaging
    // push is tapped. The founder app has no 'messaging' view (its
    // founder↔user conversations live under 'feedback'), so chat/portal
    // push taps route there.
    //
    // ROUND 2 (2026-09-14): the founder's push surface grew — new
    // registrations ('new_signup'/'new_org' → organizations), sales leads
    // ('sales' view), subscription/add-on requests ('subscriptions'), and
    // issue reports ('feedback'). Map every view the server can emit onto
    // the founder app's actual views so tapping a push ALWAYS lands
    // somewhere useful instead of silently doing nothing.
    React.useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail || {};
            const view = String(detail.view || '');
            const VIEW_MAP: Record<string, AdminView> = {
                messaging: 'feedback',
                feedback: 'feedback',
                organizations: 'organizations',
                subscriptions: 'subscriptions',
                refunds: 'refunds',
                sales: 'sales',
                signals: 'signals',
                notifications: 'notifications',
                dashboard: 'dashboard',
                ingestion: 'ingestion',
                aloax: 'aloax',
                // 2026-11-22: Aloa X's backend-error alerts deep-link to
                // System Status (the unified error_events log) — tapping
                // the push now lands on the exact error details.
                system: 'system',
            };
            const target = VIEW_MAP[view];
            if (target) {
                setActiveView(target);
            }
        };
        window.addEventListener('pp:navigate', handler);
        return () => window.removeEventListener('pp:navigate', handler);
    }, []);

    const showSplash = (!splashDone || isLoadingSession) && !forcePastSplash;

    if (showSplash) {
        return <FounderSplashScreen isVisible={true} onComplete={() => setSplashDone(true)} />;
    }

    if (!isAuthenticated || !currentUser) {
        return <AdminLogin />;
    }

    if (currentUser.role !== 'Founder') {
        return (
            <div className="h-[100dvh] flex flex-col items-center justify-center bg-black text-white p-8 text-center">
                <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mb-4">
                    <svg className="w-8 h-8 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0-10.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285zM12 15.75h.007v.008H12v-.008z" />
                    </svg>
                </div>
                <h1 className="text-xl font-bold mb-2">Access Denied</h1>
                <p className="text-sm text-zinc-400 max-w-sm mb-1">
                    Your account (<span className="text-white font-bold">{currentUser.email}</span>) is registered as
                    a <span className="text-amber-400 font-bold">{currentUser.role}</span> account, not a Founder account.
                </p>
                <p className="text-sm text-zinc-500 max-w-sm mt-2">
                    Firm administrators should use the consumer PracticePro app.
                </p>
                <button
                    onClick={() => {
                        try { localStorage.removeItem('practicepro_user_session'); } catch {}
                        try { sessionStorage.removeItem('practicepro_user_session'); } catch {}
                        window.location.reload();
                    }}
                    className="mt-6 px-4 py-2 bg-white text-black rounded-lg text-sm font-bold hover:bg-zinc-200 transition-colors"
                >Log Out</button>
            </div>
        );
    }

    const renderView = () => {
        switch (activeView) {
            case 'dashboard': return <ViewErrorBoundary viewName="Dashboard"><FounderDashboard onNavigateToSignals={() => setActiveView('signals')} onNavigateToSubscriptions={() => setActiveView('subscriptions')} /></ViewErrorBoundary>;
            case 'signals': return <ViewErrorBoundary viewName="Signals"><FounderSignals /></ViewErrorBoundary>;
            case 'organizations': return <ViewErrorBoundary viewName="Organizations"><OrganizationsHub /></ViewErrorBoundary>;
            case 'feedback': return <ViewErrorBoundary viewName="Feedback"><FeedbackInbox /></ViewErrorBoundary>;
            case 'broadcast': return <ViewErrorBoundary viewName="Broadcast"><BroadcastConsole /></ViewErrorBoundary>;
            case 'audit': return <ViewErrorBoundary viewName="Audit"><AuditLogs /></ViewErrorBoundary>;
            case 'settings': return <ViewErrorBoundary viewName="Settings"><Settings /></ViewErrorBoundary>;
            case 'system': return <ViewErrorBoundary viewName="System"><SystemStatus /></ViewErrorBoundary>;
            case 'export': return <ViewErrorBoundary viewName="Export"><ExportCenter /></ViewErrorBoundary>;
            case 'analytics': return <ViewErrorBoundary viewName="Analytics"><AnalyticsView /></ViewErrorBoundary>;
            case 'subscriptions': return <ViewErrorBoundary viewName="Subscriptions"><SubscriptionRequestsCenter /></ViewErrorBoundary>;
            case 'refunds': return <ViewErrorBoundary viewName="Refunds"><RefundRequestsCenter /></ViewErrorBoundary>;
            case 'security': return <ViewErrorBoundary viewName="Security"><SecurityCenter /></ViewErrorBoundary>;
            case 'notifications': return <ViewErrorBoundary viewName="Notifications"><FounderNotificationsCenter /></ViewErrorBoundary>;
            case 'aloaUsage': return <ViewErrorBoundary viewName="AI Usage"><AloaUsageCenter /></ViewErrorBoundary>;
            case 'financials': return <ViewErrorBoundary viewName="Financials"><FinancialSettings /></ViewErrorBoundary>;
            case 'sales': return <ViewErrorBoundary viewName="Sales"><SalesPipeline /></ViewErrorBoundary>;
            case 'ingestion': return <ViewErrorBoundary viewName="Ingestion"><IngestionEngine /></ViewErrorBoundary>;
            case 'aloax': return <ViewErrorBoundary viewName="AloaX"><AloaX onNavigate={(v) => setActiveView(v)} /></ViewErrorBoundary>;
            case 'locations': return <ViewErrorBoundary viewName="Location Review"><LocationDirectoryReview /></ViewErrorBoundary>;
            default: return null;
        }
    };

    return (
        <div className="h-[100dvh] flex flex-col bg-slate-50 dark:bg-zinc-900 overflow-hidden">
            <main className="flex-1 overflow-hidden" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
                {renderView()}
            </main>
            <FounderBottomNav activeView={activeView} setActiveView={setActiveView} />
        </div>
    );
};

// ─── Auth Provider (lightweight, no firmId) ─────────────────────────
const FounderAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const convexClient = useConvex();
    const [sessionToken, setSessionToken] = useState<string | null>(() => {
        try {
            const stored = localStorage.getItem('practicepro_user_session');
            if (stored) {
                const parsed = JSON.parse(stored);
                return parsed.token || null;
            }
            return sessionStorage.getItem('practicepro_user_session')
                ? JSON.parse(sessionStorage.getItem('practicepro_user_session')!).token
                : null;
        } catch { return null; }
    });

    // R16b: the server-issued bearer from verifyLogin. Stored alongside the
    // legacy email session — every founder-gated data call now requires it
    // (requireFounder is session-verified server-side). Sessions logged in
    // before the cutover have no bearer: isAuthenticated stays false and the
    // founder is asked to log in again.
    const [bearerToken, setBearerToken] = useState<string | null>(() => {
        try {
            return localStorage.getItem('practicepro_founder_bearer')
                || sessionStorage.getItem('practicepro_founder_bearer')
                || null;
        } catch { return null; }
    });

    const userData = useQuery(api.myFunctions.getUser,
        sessionToken ? { tokenIdentifier: sessionToken } : "skip");

    const currentUser: FounderUser | null = React.useMemo(() => {
        if (!userData) return null;
        return {
            id: (userData as any)._id || (userData as any).id || '',
            _id: (userData as any)._id,
            email: (userData as any).email || sessionToken || '',
            name: (userData as any).name || 'Founder',
            role: (userData as any).role || 'Unknown',
            tokenIdentifier: sessionToken || '',
        };
    }, [userData, sessionToken]);

    const login = useCallback(async (email: string, password: string) => {
        try {
            // Use the existing Convex client from the provider
            // clientHint 'founder-apk' (ALOA X, 2026-11-19): lets the
            // founder login push alert say WHERE the login came from.
            const result: any = await convexClient.action(api.myFunctions.verifyLogin, {
                email: email.toLowerCase().trim(),
                passwordHash: "",
                rawPassword: password,
                clientHint: 'founder-apk',
            });

            if (!result || !result.success) {
                return { success: false, message: result?.message || 'Invalid email or password.' };
            }

            // R16b: persist the server-issued bearer — founder data calls
            // require it (requireFounder is session-verified).
            if (result.sessionToken) {
                try {
                    localStorage.setItem('practicepro_founder_bearer', result.sessionToken);
                    sessionStorage.setItem('practicepro_founder_bearer', result.sessionToken);
                } catch {}
                setBearerToken(result.sessionToken);
            } else {
                // No bearer = pre-cutover server or session issuance failed.
                // Block the login rather than render a broken dashboard.
                return { success: false, message: 'Login could not create a secure session. Please update your app and try again.' };
            }

            // Set session
            const token = email.toLowerCase().trim();
            const sessionData = JSON.stringify({ token });
            try { localStorage.setItem('practicepro_user_session', sessionData); } catch {}
            try { sessionStorage.setItem('practicepro_user_session', sessionData); } catch {}
            setSessionToken(token);
            return { success: true };
        } catch (e: any) {
            return { success: false, message: e?.message || 'Login failed. Please try again.' };
        }
    }, [convexClient]);

    const logout = useCallback(() => {
        try { localStorage.removeItem('practicepro_user_session'); } catch {}
        try { sessionStorage.removeItem('practicepro_user_session'); } catch {}
        try { localStorage.removeItem('practicepro_founder_bearer'); } catch {}
        try { sessionStorage.removeItem('practicepro_founder_bearer'); } catch {}
        setSessionToken(null);
        setBearerToken(null);
    }, []);

    return (
        <FounderAuthContext.Provider value={{
            currentUser,
            isAuthenticated: !!currentUser && !!bearerToken,
            // Black-screen fix (2026-11-18): PENDING ONLY. A resolved-empty
            // lookup (userData === null) is not loading — the old
            // `sessionToken && !userData` form treated it as loading forever
            // and parked the founder app on the splash (reported as a black
            // screen that never loads).
            isLoadingSession: isSessionQueryPending(sessionToken, userData),
            bearerToken,
            login,
            logout,
        }}>
            {children}
        </FounderAuthContext.Provider>
    );
};

// ─── Toast Provider ─────────────────────────────────────────────────
const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [toasts, setToasts] = useState<Toast[]>([]);

    const addToast = useCallback((message: string, opts?: { type?: Toast['type']; duration?: number }) => {
        const id = Date.now() + Math.random();
        const type = opts?.type || 'info';
        setToasts(prev => [...prev, { id, message, type }]);
        setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), opts?.duration ?? 5000);
    }, []);

    return (
        <ToastContext.Provider value={{ addToast }}>
            {children}
            {/* ─── Unified Glassmorphic Toast Container ───────────────────
                Matches the user app's toast system: glassmorphic dark container,
                large rounded-square icon, contextual colors, max 3 visible. */}
            <div className={`fixed bottom-0 right-0 ${Z_CLASS.toast} flex flex-col-reverse items-end gap-2.5 px-4 pointer-events-none sm:px-6 pb-[calc(env(safe-area-inset-bottom,0px)+5rem)] sm:pb-6`}>
                {toasts.slice().reverse().map(t => {
                    const config = {
                        success: { icon: '✓', iconBg: 'bg-gradient-to-br from-emerald-500 to-green-600' },
                        error: { icon: '!', iconBg: 'bg-gradient-to-br from-rose-500 to-red-600' },
                        info: { icon: 'i', iconBg: 'bg-gradient-to-br from-blue-500 to-violet-600' },
                        warning: { icon: '⚠', iconBg: 'bg-gradient-to-br from-amber-500 to-yellow-600' },
                    };
                    const style = config[t.type] || config.info;
                    return (
                        <div key={t.id} className="w-full max-w-sm pointer-events-auto animate-slide-in-up">
                            <div className="relative rounded-2xl border border-white/10 shadow-2xl overflow-hidden">
                                <div className="absolute inset-0 bg-gradient-to-br from-slate-900/95 to-slate-800/95 backdrop-blur-xl" />
                                <div className="relative p-4 flex items-center gap-3">
                                    <div className={`flex-shrink-0 w-10 h-10 rounded-md ${style.iconBg} flex items-center justify-center shadow-lg`}>
                                        <span className="text-white font-bold text-lg">{style.icon}</span>
                                    </div>
                                    <p className="flex-1 text-sm font-medium text-white leading-snug">{t.message}</p>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
            {/* APK Update Banner — shows on native founder APK when a new
                build is available. Polls /version.json for apkVersionCode. */}
            <ApkUpdateBanner />
        </ToastContext.Provider>
    );
};

// ─── Main Export ────────────────────────────────────────────────────
export const AdminApp: React.FC = () => {
    // Apply persisted screen capture preference once on app startup.
    // This ensures FLAG_SECURE is re-applied if the user previously
    // toggled it OFF in Settings, before the Settings page ever mounts.
    useEffect(() => {
        applyPersistedScreenCapturePref();
    }, []);

    // Apply the founder's saved theme globally. This runs at the top
    // level so the theme is applied even before authentication completes
    // (on the login screen and splash screen).
    useFounderTheme();

    return (
        <FounderAuthProvider>
            <ToastProvider>
                <FounderApp />
            </ToastProvider>
        </FounderAuthProvider>
    );
};
