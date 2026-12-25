/**
 * fatalBootError.ts — the LAST line of defence against a silent white screen.
 *
 * WHY THIS EXISTS (2026-12-26, "APK white screen" incident)
 *   A module-scope throw in src/main.tsx happens BEFORE React mounts and
 *   BEFORE any error boundary exists. In a browser dev server you get Vite's
 *   overlay; in a production bundle (and especially inside the Android
 *   WebView, where there is no console to open) the result is a completely
 *   BLANK page — the exact "all I see is a white screen" report from the
 *   founder, caused by a boot-time VITE_CONVEX_URL throw that had been
 *   invisible on device for every APK build since 2026-12-21.
 *
 * CONTRACT
 *   renderFatalBootError(error, context) paints a self-contained, dark,
 *   dependency-free full-screen panel into #root (or <body> if #root is
 *   itself missing). It uses NO React, NO imports from the app graph and NO
 *   configuration — it must succeed under exactly the conditions in which
 *   the app cannot boot. The thrown error is still re-thrown by the caller
 *   so dev tooling, window.onerror and adb logcat keep their loud signal;
 *   this module only guarantees the failure is VISIBLE on the device.
 *
 *   Styling mirrors GlobalErrorBoundary's sleek dark crash screen (#0a0a0a,
 *   rose accent) so the boot failure and render failures read as one family.
 */

const BOOT_ERROR_STYLE_ID = 'pp-fatal-boot-error-style';

const STYLE_CSS = `
  html, body { margin: 0; padding: 0; background: #0a0a0a; }
  #pp-fatal-boot {
    position: fixed; inset: 0; z-index: 2147483647;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 24px; box-sizing: border-box;
    background: #0a0a0a; color: #f8fafc;
    font-family: -apple-system, 'Segoe UI', Roboto, system-ui, sans-serif;
    text-align: center;
  }
  #pp-fatal-boot .pp-fb-glow {
    position: absolute; inset: 0; pointer-events: none;
    background: radial-gradient(circle at 50% 40%, rgba(244, 63, 94, 0.06) 0%, transparent 50%);
  }
  #pp-fatal-boot .pp-fb-card {
    position: relative; max-width: 480px; width: 100%;
    display: flex; flex-direction: column; align-items: center;
  }
  #pp-fatal-boot .pp-fb-icon {
    width: 64px; height: 64px; border-radius: 16px; margin-bottom: 28px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1);
  }
  #pp-fatal-boot .pp-fb-icon svg { width: 28px; height: 28px; stroke: #fb7185; }
  #pp-fatal-boot h1 {
    font-size: 22px; font-weight: 700; margin: 0 0 12px; letter-spacing: -0.02em;
  }
  #pp-fatal-boot p.pp-fb-sub {
    font-size: 14px; line-height: 1.6; margin: 0 0 20px; color: #94a3b8;
  }
  #pp-fatal-boot pre.pp-fb-detail {
    width: 100%; box-sizing: border-box; max-height: 180px; overflow: auto;
    margin: 0 0 24px; padding: 14px 16px; border-radius: 12px;
    background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
    color: #fda4af; font-family: ui-monospace, 'Roboto Mono', Menlo, monospace;
    font-size: 12px; line-height: 1.5; text-align: left; white-space: pre-wrap;
    word-break: break-word;
  }
  #pp-fatal-boot button.pp-fb-reload {
    appearance: none; border: 0; cursor: pointer;
    padding: 12px 32px; border-radius: 999px;
    background: #f43f5e; color: #ffffff;
    font-size: 14px; font-weight: 600; font-family: inherit;
  }
  #pp-fatal-boot button.pp-fb-reload:active { opacity: 0.85; }
  #pp-fatal-boot .pp-fb-hint {
    margin-top: 20px; font-size: 11px; color: #64748b; line-height: 1.5;
  }
`;

/** Render any thrown value as a readable multi-line string. Never throws. */
export function describeError(error: unknown): string {
    if (!error) return 'Unknown boot error';
    if (error instanceof Error) {
        return error.stack ? `${error.message}\n\n${error.stack}` : error.message;
    }
    if (typeof error === 'string') return error;
    try {
        return JSON.stringify(error, null, 2);
    } catch {
        return String(error);
    }
}

/**
 * Paint the fatal boot panel. Safe to call multiple times (idempotent),
 * safe when #root does not exist (falls back to <body>), safe when
 * document.body itself is not ready (defers via DOMContentLoaded), and a
 * safe NO-OP in non-DOM contexts (node/unit tests) — it must never mask
 * the original boot error by throwing on its own.
 */
export function renderFatalBootError(error: unknown, context: string): void {
    if (typeof document === 'undefined') return;
    const paint = () => {
        try {
            // Idempotent: replace any previous panel rather than stacking.
            const existing = document.getElementById('pp-fatal-boot');
            if (existing) existing.remove();

            // The style element must be (re)added if a previous head was wiped.
            if (!document.getElementById(BOOT_ERROR_STYLE_ID)) {
                const styleEl = document.createElement('style');
                styleEl.id = BOOT_ERROR_STYLE_ID;
                styleEl.textContent = STYLE_CSS;
                document.head.appendChild(styleEl);
            }

            const panel = document.createElement('div');
            panel.id = 'pp-fatal-boot';

            // Icons/text are built with DOM APIs + textContent ONLY — no
            // innerHTML for dynamic content, so even an exotic error string
            // cannot inject markup.
            const glow = document.createElement('div');
            glow.className = 'pp-fb-glow';

            const card = document.createElement('div');
            card.className = 'pp-fb-card';

            const icon = document.createElement('div');
            icon.className = 'pp-fb-icon';
            const NS = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(NS, 'svg');
            svg.setAttribute('fill', 'none');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('stroke', 'currentColor');
            svg.setAttribute('stroke-width', '1.5');
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('stroke-linecap', 'round');
            path.setAttribute('stroke-linejoin', 'round');
            path.setAttribute('d', 'M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z');
            svg.appendChild(path);
            icon.appendChild(svg);

            const heading = document.createElement('h1');
            heading.textContent = 'PracticePro could not start';

            const sub = document.createElement('p');
            sub.className = 'pp-fb-sub';
            sub.textContent = `A startup configuration problem stopped the app before it could load (${context}). This screen replaces what would otherwise be a silent blank page.`;

            const detail = document.createElement('pre');
            detail.className = 'pp-fb-detail';
            detail.textContent = describeError(error);

            const reload = document.createElement('button');
            reload.className = 'pp-fb-reload';
            reload.textContent = 'Try again';
            reload.addEventListener('click', () => {
                try { window.location.reload(); } catch { /* nothing left to do */ }
            });

            const hint = document.createElement('div');
            hint.className = 'pp-fb-hint';
            hint.textContent = 'If this screen keeps appearing, send it to the team — it names the exact configuration that is missing.';

            card.append(icon, heading, sub, detail, reload, hint);
            panel.append(glow, card);

            const mount = document.getElementById('root') || document.body;
            if (!mount) return; // Nothing we can paint into — the throw still surfaces.
            mount.appendChild(panel);
        } catch {
            // The panel is a best-effort visibility guarantee. If even it
            // cannot paint (catastrophic DOM state), rethrowing the ORIGINAL
            // boot error (done by the caller) is all that remains.
        }
    };

    if (document.body) {
        paint();
    } else {
        // Module-scope failures can run before <body> exists.
        const onReady = () => paint();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', onReady, { once: true });
        } else {
            paint();
        }
    }
}

export default renderFatalBootError;
