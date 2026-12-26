/**
 * bootGuard.ts — Android white-screen remediation (P0, 2026-12-25).
 *
 * THE FAILURE WORLD THIS EXISTS FOR
 * ---------------------------------
 * build-1601 shipped an APK whose bundle threw at module scope (no usable
 * backend). React never mounted; the WebView rendered a completely white
 * screen. The pre-existing HTML boot overlay only FADED after 20s — leaving
 * the same white screen with no affordance and no diagnosis.
 *
 * THE CONTRACT
 * ------------
 * 1. index.html owns the inline watchdog (plain JS, runs even when the
 *    module bundle never executes): after 20s, if `window.__PP_BOOTED` is
 *    still false, it turns the boot overlay into a branded RECOVERY CARD
 *    ("Still starting…" + Try again), never a bare white screen.
 * 2. This module is the app-side half: it captures module/runtime failures
 *    from the earliest possible moment, arms the same 20s watchdog from JS,
 *    cancels it the moment React commits (markBooted), and renders the same
 *    recovery card on real failures.
 * 3. It never swallows errors: every failure is logged to console.error so
 *    Logcat / WebView debugging still sees the root cause.
 *
 * DOM access is lazy and guarded so the module imports cleanly in Node
 * (unit tests) and in non-DOM workers.
 */

export type BootFailureSource = 'watchdog' | 'module' | 'runtime';

const OVERLAY_ID = 'pp-boot-overlay';
const WATCHDOG_MS = 20_000;

export interface RecoveryDetail {
    source: BootFailureSource;
    message?: string;
}

interface FakeElement {
    innerHTML: string;
    style: Record<string, string>;
    setAttribute(name: string, value: string): void;
    querySelector(selector: string): { onclick: ((e?: unknown) => void) | null } | null;
    remove(): void;
}

type WindowStub = {
    __PP_BOOTED?: boolean;
    __ppBootRecovery?: (detail?: RecoveryDetail) => void;
    addEventListener?: (type: string, fn: (e?: unknown) => void) => void;
    location?: { reload: () => void };
};

function dom(): { window: WindowStub | null; document: Document | null } {
    const g = globalThis as unknown as { window?: WindowStub; document?: Document };
    return { window: g.window ?? null, document: g.document ?? null };
}

/** The single source of truth for the recovery card markup (both halves of
 *  the contract render THIS text, so the DOM and the module can never drift
 *  apart — tests pin it). */
export function recoveryCardHtml(detail?: RecoveryDetail): string {
    const reason = detail?.source === 'watchdog'
        ? 'The app has not finished loading. This is usually a slow or interrupted connection — retry, or check your network.'
        : 'The app hit a problem while starting. Your data is safe — retry to continue.';
    return [
        '<div class="pp-recovery-card" style="max-width:340px;text-align:center;">',
        '<h2 style="color:#fff;font:600 18px/1.3 system-ui,-apple-system,sans-serif;margin:0 0 10px;">Still starting…</h2>',
        `<p style="color:#cbd5e1;font:400 13px/1.5 system-ui,-apple-system,sans-serif;margin:0 0 18px;">${reason}</p>`,
        '<button class="pp-recovery-retry" type="button" style="background:#16A34A;color:#fff;border:none;border-radius:10px;padding:10px 26px;font:600 14px system-ui,-apple-system,sans-serif;">Try again</button>',
        '<p style="color:#64748b;font:400 11px/1.4 system-ui,-apple-system,sans-serif;margin:14px 0 0;">If this keeps happening, check your connection or reinstall the app.</p>',
        detail?.message ? `<p style="color:#475569;font:400 10px/1.4 ui-monospace,monospace;margin:10px 0 0;word-break:break-word;">${String(detail.message).slice(0, 200)}</p>` : '',
        '</div>',
    ].join('');
}

function renderRecovery(detail?: RecoveryDetail): void {
    const { window: win, document: doc } = dom();
    if (win && typeof win.__ppBootRecovery === 'function') {
        win.__ppBootRecovery(detail); // delegate to the inline half (keeps one DOM implementation)
        return;
    }
    if (!doc) return;
    let overlay = doc.getElementById(OVERLAY_ID) as unknown as (FakeElement & HTMLElement) | null;
    if (!overlay) {
        // The splash-discipline gate may already have removed the overlay for
        // logged-out landing visitors — recreate the surface so a dead module
        // still gets the recovery card (mirrors the inline half).
        overlay = doc.createElement('div') as unknown as (FakeElement & HTMLElement);
        overlay.setAttribute('id', OVERLAY_ID);
        overlay.style.cssText = 'position:fixed;inset:0;background:#000;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:18px;z-index:2147483647;';
        doc.body.appendChild(overlay);
    }
    overlay.setAttribute('aria-hidden', 'false');
    overlay.style.background = '#000';
    overlay.innerHTML = recoveryCardHtml(detail);
    const button = overlay.querySelector('.pp-recovery-retry');
    if (button) {
        button.onclick = () => {
            const w = dom().window;
            if (w?.location) w.location.reload();
        };
    }
}

class BootGuard {
    private booted = false;
    private watchdog: ReturnType<typeof setTimeout> | null = null;
    private installed = false;

    /** Precedence guard: the diagnostic fatal panel (src/utils/fatalBootError.ts
     *  or public/bootGuard.js) already owns the screen — the recovery card must
     *  not fight it for pixels. Guarded DOM access keeps Node stubs safe. */
    private fatalPanelPainted(): boolean {
        const { document: doc } = dom();
        const d = doc as unknown as { getElementById?: (id: string) => unknown } | null;
        try {
            return Boolean(d && typeof d.getElementById === 'function' && d.getElementById('pp-fatal-boot'));
        } catch {
            return false;
        }
    }

    /** Install the earliest-possible failure capture. Idempotent. */
    install(): void {
        const { window: win } = dom();
        if (this.installed || !win || typeof win.addEventListener !== 'function') return;
        this.installed = true;
        const onFailure = (event?: unknown): void => {
            if (this.booted) return; // post-boot failures belong to the app's own boundaries
            if (this.fatalPanelPainted()) return; // the diagnostic fatal panel owns the screen
            const message = (() => {
                if (typeof event === 'string') return event;
                const e = event as { reason?: unknown; message?: unknown; error?: { message?: unknown } } | undefined;
                return String(e?.reason ?? e?.message ?? e?.error?.message ?? 'unknown startup failure');
            })();
            console.error('[bootGuard] startup failure:', message);
            this.showStartupFailure({ source: 'runtime', message });
        };
        win.addEventListener('error', onFailure);
        win.addEventListener('unhandledrejection', onFailure);
    }

    /** Arm the 20s watchdog: if React has not committed by then, show the
     *  recovery card instead of a white screen. */
    armWatchdog(timeoutMs: number = WATCHDOG_MS): void {
        if (this.booted) return;
        if (this.watchdog) clearTimeout(this.watchdog);
        this.watchdog = setTimeout(() => {
            if (!this.booted && !this.fatalPanelPainted()) this.showStartupFailure({ source: 'watchdog' });
        }, timeoutMs);
    }

    /** React committed — the app is alive. Cancel the watchdog and clear the
     *  overlay (a no-op when index.html already removed it for visitors). */
    markBooted(): void {
        this.booted = true;
        if (this.watchdog) {
            clearTimeout(this.watchdog);
            this.watchdog = null;
        }
        const { window: win, document: doc } = dom();
        if (win) win.__PP_BOOTED = true;
        if (doc) doc.getElementById(OVERLAY_ID)?.remove();
    }

    /** A real startup failure: branded recovery card, never a white screen. */
    showStartupFailure(detail: RecoveryDetail): void {
        if (this.booted) return;
        this.renderFailure(detail);
    }

    private renderFailure(detail: RecoveryDetail): void {
        if (this.watchdog) {
            clearTimeout(this.watchdog);
            this.watchdog = null;
        }
        const { window: win } = dom();
        if (win) win.__PP_BOOTED = false;
        renderRecovery(detail);
    }

    /** Test seam: reset the singleton between unit tests. */
    _resetForTest(): void {
        this.booted = false;
        if (this.watchdog) clearTimeout(this.watchdog);
        this.watchdog = null;
        this.installed = false;
    }
}

export const bootGuard = new BootGuard();
