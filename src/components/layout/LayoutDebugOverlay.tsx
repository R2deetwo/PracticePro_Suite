/**
 * LayoutDebugOverlay — hidden APK/web layout diagnostics (2026-11-29).
 *
 * Prints LIVE layout metrics so inset bugs can be measured on the real
 * device instead of guessed from screenshots (the giant blank band above
 * the app header was diagnosed this way — see
 * docs/ui-audit/apk-layout/FINDINGS.md).
 *
 * ACTIVATION (never visible to ordinary users — both triggers are
 * undiscoverable by accident):
 *   1. URL param:   ?layoutdebug=1   (browser / PWA / remote debugging)
 *   2. 5 rapid taps on the "v{version}" chip of the LATEST changelog
 *      entry in Settings (founder role only) — the APK has no URL bar.
 *
 * SHOWS:
 *   - window / visualViewport / documentElement sizes, devicePixelRatio
 *   - the raw native bridge values (--native-safe-top/bottom as set by
 *     MainActivity) and the RESOLVED floor (--safe-area-top/bottom,
 *     measured off real pt-safe/pb-safe probe elements)
 *   - resolved env(safe-area-inset-*) (measured off an env() probe)
 *   - getBoundingClientRect of the shell, app header, ALOA panel + top
 *     row, Court scroller + dock, bottom nav (when mounted)
 *   - Copy button → paste into a bug report.
 *
 * Renders nothing (zero DOM cost) unless activated.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Z_CLASS } from '../../overlays/constants';
import { Button } from '../ui';

const SESSION_KEY = 'pp-layout-debug';
const ACTIVATION_EVENT = 'pp-layout-debug-changed';

export function isLayoutDebugEnabled(): boolean {
    if (typeof window === 'undefined') return false;
    if (new URLSearchParams(window.location.search).get('layoutdebug') === '1') return true;
    try {
        return sessionStorage.getItem(SESSION_KEY) === '1';
    } catch {
        return false;
    }
}

export function setLayoutDebugEnabled(on: boolean): void {
    try {
        if (on) sessionStorage.setItem(SESSION_KEY, '1');
        else sessionStorage.removeItem(SESSION_KEY);
    } catch {
        /* storage unavailable — URL param still works */
    }
    window.dispatchEvent(new CustomEvent(ACTIVATION_EVENT, { detail: on }));
}

interface RectSnapshot {
    x: number;
    y: number;
    w: number;
    h: number;
    bottom: number;
}

const PROBES: Array<[string, string]> = [
    ['shell', '[data-layoutdbg="shell"]'],
    ['app-header', '[data-layoutdbg="app-header"]'],
    ['main-content', '#main-content'],
    ['bottom-nav', '#bottom-nav'],
    ['aloa-panel', '[data-layoutdbg="aloa-panel"]'],
    ['aloa-top-row', '[data-layoutdbg="aloa-top-row"]'],
    ['court-scroller', '[data-layoutdbg="court-scroller"]'],
    ['court-dock', '[data-layoutdbg="court-dock"]'],
];

function rectOf(selector: string): RectSnapshot | null {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        bottom: Math.round(r.bottom),
    };
}

function collect(): string {
    const doc = document.documentElement;
    const vv = window.visualViewport;
    const inline = (prop: string) => doc.style.getPropertyValue(prop).trim() || '(unset)';

    // Resolved env() — read off a real element padded by env() directly.
    const envProbe = document.getElementById('layoutdbg-env-probe');
    const envStyle = envProbe ? getComputedStyle(envProbe) : null;
    // Resolved floor (max(env, native)) — read off real pt-safe/pb-safe.
    const safeProbe = document.getElementById('layoutdbg-safe-probe');
    const safeStyle = safeProbe ? getComputedStyle(safeProbe) : null;

    const lines: string[] = [
        `# PracticePro layout debug — ${new Date().toISOString()}`,
        `window             ${window.innerWidth} x ${window.innerHeight}`,
        `visualViewport     ${vv ? `${Math.round(vv.width)} x ${Math.round(vv.height)} offsetTop=${Math.round(vv.offsetTop)} scale=${vv.scale}` : '(unsupported)'}`,
        `docElement client  ${doc.clientWidth} x ${doc.clientHeight}`,
        `devicePixelRatio   ${window.devicePixelRatio}`,
        '',
        `--native-safe-top     ${inline('--native-safe-top')}`,
        `--native-safe-bottom  ${inline('--native-safe-bottom')}`,
        `env() resolved     top=${envStyle ? envStyle.paddingTop : '(probe absent)'} bottom=${envStyle ? envStyle.paddingBottom : ''}`,
        `safe floor (pt/pb-safe) top=${safeStyle ? safeStyle.paddingTop : '(probe absent)'} bottom=${safeStyle ? safeStyle.paddingBottom : ''}`,
        '',
        '# element rects (CSS px): x  y  w  h  bottom',
        ...PROBES.map(([name, selector]) => {
            const r = rectOf(selector);
            return r
                ? `${name.padEnd(15)} x=${r.x} y=${r.y} w=${r.w} h=${r.h} bottom=${r.bottom}`
                : `${name.padEnd(15)} (not mounted)`;
        }),
    ];
    return lines.join('\n');
}

const LayoutDebugOverlay: React.FC = () => {
    const [enabled, setEnabled] = useState(isLayoutDebugEnabled);
    const [text, setText] = useState('');
    const [copied, setCopied] = useState(false);
    const textRef = useRef('');

    useEffect(() => {
        const onActivation = () => setEnabled(isLayoutDebugEnabled());
        window.addEventListener(ACTIVATION_EVENT, onActivation as EventListener);
        return () => window.removeEventListener(ACTIVATION_EVENT, onActivation as EventListener);
    }, []);

    useEffect(() => {
        if (!enabled) return;
        const refresh = () => {
            textRef.current = collect();
            setText(textRef.current);
        };
        refresh();
        const interval = window.setInterval(refresh, 500);
        window.addEventListener('resize', refresh);
        window.visualViewport?.addEventListener('resize', refresh);
        window.visualViewport?.addEventListener('scroll', refresh);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener('resize', refresh);
            window.visualViewport?.removeEventListener('resize', refresh);
            window.visualViewport?.removeEventListener('scroll', refresh);
        };
    }, [enabled]);

    const copy = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(textRef.current);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
        } catch {
            /* clipboard blocked — the text is still visible for a screenshot */
        }
    }, []);

    if (!enabled) return null;

    return (
        <div
            className={`fixed bottom-16 left-1 ${Z_CLASS.diagnostics} max-h-[45vh] w-[92vw] max-w-sm overflow-y-auto rounded-lg bg-black/90 p-2 font-mono text-2xs leading-relaxed text-emerald-300 shadow-2xl`}
            role="status"
            aria-label="Layout diagnostics overlay (developer tool)"
        >
            {/* env() probe: resolves env(safe-area-inset-*) like real padding does */}
            <div
                id="layoutdbg-env-probe"
                style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    width: 0,
                    height: 0,
                    visibility: 'hidden',
                    pointerEvents: 'none',
                    paddingTop: 'env(safe-area-inset-top, 0px)',
                    paddingBottom: 'env(safe-area-inset-bottom, 0px)',
                }}
            />
            {/* safe-floor probe: resolves the max(env(), var(--native-safe-*)) floor */}
            <div
                id="layoutdbg-safe-probe"
                className="pt-safe pb-safe"
                style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    width: 0,
                    height: 0,
                    visibility: 'hidden',
                    pointerEvents: 'none',
                }}
            />
            <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-200">layout debug</span>
                <span className="flex gap-1">
                    <Button
                        variant="bare"
                        onClick={copy}
                        className="rounded bg-emerald-700/60 px-2 py-0.5 text-2xs font-bold text-white hover:bg-emerald-600/70"
                    >
                        {copied ? 'Copied' : 'Copy'}
                    </Button>
                    <Button
                        variant="bare"
                        onClick={() => setLayoutDebugEnabled(false)}
                        className="rounded bg-zinc-700/60 px-2 py-0.5 text-2xs font-bold text-white hover:bg-zinc-600/70"
                        aria-label="Close layout diagnostics"
                    >
                        Close
                    </Button>
                </span>
            </div>
            <pre className="whitespace-pre-wrap break-all">{text}</pre>
        </div>
    );
};

export default LayoutDebugOverlay;
