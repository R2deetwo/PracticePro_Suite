/*!
 * bootGuard.js — pre-module boot watchdog (2026-12-26 APK white-screen fix).
 *
 * WHY THIS IS A CLASSIC SCRIPT IN public/
 *   Module scripts are DEFERRED by definition: every chunk in the app graph
 *   (aiTransport, api, AuthContext, … several of which resolve the Convex URL
 *   at module scope) evaluates BEFORE src/main.tsx's own body — so no try/
 *   catch inside the graph can catch a module-scope throw. A classic script
 *   runs synchronously during HTML parse, guaranteeing these listeners exist
 *   before ANY module code executes.
 *
 * CONTRACT
 *   While window.__ppBootComplete is false (set by main.tsx after
 *   root.render) and #root is still empty, an uncaught error / script-load
 *   failure paints a visible dark panel (#pp-fatal-boot) naming the failure.
 *   It exists to make boot failures impossible to miss on devices where
 *   there is no console — the founder's "all I see is a white screen" report
 *   was a module-scope VITE_CONVEX_URL throw that rendered as a blank page.
 *
 *   Styling mirrors src/utils/fatalBootError.ts (sleek dark crash family).
 *   Panel markup is built with createElement + textContent ONLY.
 */
(function () {
    'use strict';
    if (window.__ppBootGuardInstalled) return;
    window.__ppBootGuardInstalled = true;
    window.__ppBootComplete = false;

    var painted = false;

    function rootIsEmpty() {
        var root = document.getElementById('root');
        return !root || root.children.length === 0;
    }

    function paint(message, detail) {
        if (painted || window.__ppBootComplete) return;
        // The richer React-adjacent panel (fatalBootError.ts) takes precedence.
        if (document.getElementById('pp-fatal-boot')) { painted = true; return; }
        // If the app has rendered anything, errors are error-boundary territory.
        if (!rootIsEmpty()) return;
        painted = true;
        try {
            var panel = document.createElement('div');
            panel.id = 'pp-fatal-boot';
            panel.setAttribute('style',
                'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;' +
                'align-items:center;justify-content:center;padding:24px;box-sizing:border-box;' +
                'background:#0a0a0a;color:#f8fafc;text-align:center;' +
                "font-family:-apple-system,'Segoe UI',Roboto,system-ui,sans-serif;");
            var card = document.createElement('div');
            card.setAttribute('style', 'max-width:480px;width:100%;');
            var h = document.createElement('h1');
            h.setAttribute('style', 'font-size:22px;font-weight:700;margin:0 0 12px;letter-spacing:-0.02em;');
            h.textContent = 'PracticePro could not start';
            var sub = document.createElement('p');
            sub.setAttribute('style', 'font-size:14px;line-height:1.6;margin:0 0 20px;color:#94a3b8;');
            sub.textContent = message || 'A startup problem stopped the app before it could load.';
            card.appendChild(h);
            card.appendChild(sub);
            if (detail) {
                var pre = document.createElement('pre');
                pre.setAttribute('style',
                    'width:100%;box-sizing:border-box;max-height:180px;overflow:auto;margin:0 0 24px;' +
                    'padding:14px 16px;border-radius:12px;background:rgba(255,255,255,0.04);' +
                    'border:1px solid rgba(255,255,255,0.08);color:#fda4af;text-align:left;' +
                    "font-family:ui-monospace,'Roboto Mono',Menlo,monospace;font-size:12px;" +
                    'line-height:1.5;white-space:pre-wrap;word-break:break-word;');
                pre.textContent = detail;
                card.appendChild(pre);
            }
            var btn = document.createElement('button');
            btn.setAttribute('style',
                'appearance:none;border:0;cursor:pointer;padding:12px 32px;border-radius:999px;' +
                'background:#f43f5e;color:#fff;font-size:14px;font-weight:600;font-family:inherit;');
            btn.textContent = 'Try again';
            btn.addEventListener('click', function () { window.location.reload(); });
            card.appendChild(btn);
            var hint = document.createElement('div');
            hint.setAttribute('style', 'margin-top:20px;font-size:11px;color:#64748b;line-height:1.5;');
            hint.textContent = 'If this screen keeps appearing, send it to the team — it names the exact problem.';
            card.appendChild(hint);
            panel.appendChild(card);
            var mount = document.getElementById('root') || document.body;
            if (mount) mount.appendChild(panel);
            // The green "Starting" overlay must not sit behind a fatal error.
            var overlay = document.getElementById('pp-boot-overlay');
            if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
        } catch (e) { /* panel is best-effort — the original error still surfaces */ }
    }

    window.addEventListener('error', function (e) {
        if (window.__ppBootComplete || painted) return;
        // 1) Uncaught JS exception during module evaluation.
        if (e && e.error) {
            paint('Startup failed before the app could load. The error below names the exact problem.',
                e.error.message || String(e.error));
            return;
        }
        // 2) A <script> chunk failed to load — the shell cannot boot without it.
        if (e && e.target && e.target.tagName === 'SCRIPT') {
            var src = (e.target.getAttribute && e.target.getAttribute('src')) || 'unknown source';
            paint('A required script failed to load, so the app cannot start.', 'Failed script: ' + src);
            return;
        }
        // 3) ErrorEvent with a message but no error object (rare engines).
        if (e && e.message) {
            paint('Startup failed before the app could load.', e.message);
        }
    }, true);

    window.addEventListener('unhandledrejection', function (e) {
        if (window.__ppBootComplete || painted) return;
        // Defer briefly: some pre-mount rejections are benign and the app may
        // still mount. Only paint if #root is STILL empty after the grace period.
        var reason = e && e.reason;
        var msg = reason && (reason.message || String(reason)) || 'Unhandled rejection';
        setTimeout(function () {
            if (window.__ppBootComplete || painted) return;
            if (rootIsEmpty()) {
                paint('Startup failed before the app could load. The error below names the exact problem.', msg);
            }
        }, 2500);
    });

    // Late watchdog — catches hang-style white screens (nothing crashed, but
    // the app never mounted). Matches index.html's 20s overlay fade rhythm.
    setTimeout(function () {
        if (window.__ppBootComplete || painted) return;
        if (rootIsEmpty()) {
            paint('The app did not finish starting. If this keeps happening, send this screen to the team.', null);
        }
    }, 20000);
})();
