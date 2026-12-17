/**
 * JOIN-ONBOARDING ROUND (owner brief 2026-12-10) — regression guards.
 *
 * PART 1 — JOIN-REQUEST NOTIFICATION LADDER (convex/myFunctions.ts):
 *   Owner report: "I did not get a notification that someone had used the
 *   invite code… let the APK land first and if there is no response from the
 *   admin, let them also get an email." joinFirm used to write ONLY the
 *   in-app bell row — no push, no email, ever. The ladder is now:
 *     1. bell row (typed team_join_request, deep-links to Firm → Team)
 *     2. REAL FCM push to every admin device (dispatchPushToUsers)
 *     3. a ONE-TIME email fallback 24h later, only if the request is STILL
 *        pending (checkJoinRequestStillPending re-checks; "responded" means
 *        the user's role left Pending or they left the firm).
 *   Also pinned: the Header watcher must NOT post a local tray row for
 *   team_join_request (the FCM push owns the tray row — double-notify guard).
 *
 * PART 2 — TOUR RESET FIX (App.tsx + OnboardingProvider.tsx):
 *   Owner report: "when the onboarding guide starts, it keeps resetting…
 *   it never allows me to get to the end." Root cause: the auto-start effect
 *   re-ran on every currentUser/view/panel change and each re-run armed a
 *   fresh setTimeout(startTour) — startTour() sets stepIndex(0), so the tour
 *   YANKED itself back to step 1 mid-run. Pinned: single-schedule guard,
 *   fire-time re-verification against live refs, never-schedule-while-running,
 *   and explicit dismissal (X / backdrop) suppression for the session.
 *
 * PART 3 — PRESENCE MONIKER CIRCLE FIX (ui/PresenceAvatars.tsx):
 *   Owner report (screenshots img_17969060/17969059): the teammate presence
 *   moniker rendered as a squircle/chubby pill while the user's own header
 *   avatar stayed a perfect circle. Root cause: the Button primitive's
 *   default `md` size injected px-4 py-2 (32px padding) into a w-8 h-8 box —
 *   padding+border (36px) exceeded the box, so the browser expanded it to
 *   36x32 and rounded-full became a stadium. Pinned: the moniker Button is
 *   iconOnly + size="sm" (no padding classes) with w-8 h-8 rounded-full.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../convex/myFunctions.ts'))
    ? resolve(here, '../..')
    : process.cwd();

const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

/** Extract a block by anchor (from `anchor` to the closing `});` at column 0). */
function fnBlock(src: string, anchor: string): string {
    const start = src.indexOf(anchor);
    expect(start, `anchor not found: ${anchor}`).toBeGreaterThan(-1);
    const end = src.indexOf('\n});', start);
    return src.slice(start, end);
}

// ─── PART 1 — join-request notification ladder ──────────────────────────────

describe('join-request notification ladder (owner brief 2026-12-10)', () => {
    const myFunctions = read('convex/myFunctions.ts');
    const joinFirm = fnBlock(myFunctions, 'export const joinFirm = mutation({');

    it('joinFirm dispatches a REAL FCM push to the firm admins', () => {
        expect(joinFirm).toContain('internal.pushNotifications.dispatchPushToUsers');
        expect(joinFirm).toContain('userIds: admins.map((a: any) => String(a._id))');
        expect(joinFirm).toContain('type: "team_join_request"');
    });

    it('joinFirm schedules the 24h email fallback (fire-and-forget)', () => {
        expect(joinFirm).toContain('ctx.scheduler.runAfter(');
        expect(joinFirm).toContain('internal.myFunctions.sendJoinRequestEmailFallback');
        expect(myFunctions).toContain('JOIN_REQUEST_EMAIL_FALLBACK_MS = 24 * 60 * 60 * 1000');
    });

    it('the bell row is upgraded: title + typed team_join_request + Team deep-link', () => {
        expect(joinFirm).toContain('type: "team_join_request"');
        expect(joinFirm).toContain("context: { settingsTargetId: \"user-management\" }");
    });

    it('the email fallback re-checks pending state (actions have no ctx.db)', () => {
        const fallback = fnBlock(myFunctions, 'export const sendJoinRequestEmailFallback = internalAction({');
        const check = fnBlock(myFunctions, 'export const checkJoinRequestStillPending = internalQuery({');
        expect(fallback).toContain('ctx.runQuery(internal.myFunctions.checkJoinRequestStillPending');
        // "Responded" = role left Pending or the user left the firm.
        expect(check).toContain('user.role === "Pending" && user.firmId === args.firmId');
        // Only admins with an email are targeted.
        expect(check).toContain('u.role === "Admin" && u.email');
        // The fallback routes through the real Brevo sender, per-admin.
        expect(fallback).toContain('internal.communications.sendEmailCore');
    });

    it('the Header watcher does NOT double-notify (FCM owns the tray row)', () => {
        const header = read('src/components/Header.tsx');
        const fcmTypes = fnBlock(header, 'const FCM_PUSHED_TYPES = new Set([');
        expect(fcmTypes).toContain("'team_join_request'");
    });
});

// ─── PART 2 — tour auto-start reset fix ─────────────────────────────────────

describe('tour auto-start reset fix (owner brief 2026-12-10)', () => {
    const app = read('src/components/App.tsx');
    const provider = read('src/contexts/OnboardingProvider.tsx');
    const autoStart = fnBlock(app, 'TOUR AUTO-START — RESET BUG FIX');

    it('the auto-start schedules at most ONCE (no re-arm on dependency churn)', () => {
        expect(autoStart).toContain('if (autoTourTimerRef.current !== null) return;');
        // The old bug, verbatim — must never come back:
        expect(autoStart).not.toContain('const timer = setTimeout(() => startTour(), 5000);');
        expect(autoStart).toContain('autoTourTimerRef.current = window.setTimeout(');
    });

    it('guards are re-verified at FIRE time against live values', () => {
        expect(autoStart).toContain('tourGuardRef.current = { view, isAloaPanelOpen, currentUser };');
        expect(autoStart).toContain('if (isTourRunningRef.current) return;');
        expect(autoStart).toContain("if (localStorage.getItem('practicepro_tour_completed') === 'true') return;");
        expect(autoStart).toContain('if (u.onboardingCompleted === true) return;');
    });

    it('an explicit dismissal suppresses auto-restarts for the session', () => {
        expect(autoStart).toContain("sessionStorage.getItem('practicepro_tour_auto_dismissed')");
        // stopTour(false) writes the flag; startTour clears it (manual starts
        // from Help/Settings re-engage the tour).
        expect(provider).toContain("sessionStorage.setItem('practicepro_tour_auto_dismissed', '1')");
        expect(provider).toContain("sessionStorage.removeItem('practicepro_tour_auto_dismissed')");
    });

    it('the pending timer is cleared only on login-session change / unmount', () => {
        expect(app).toContain('}, [currentUser?.id]);');
        const sessionClear = app.indexOf('if (autoTourTimerRef.current !== null) {\n                clearTimeout(autoTourTimerRef.current);');
        expect(sessionClear).toBeGreaterThan(-1);
    });
});

// ─── PART 3 — presence moniker circle fix ───────────────────────────────────

describe('presence moniker circle fix (owner brief 2026-12-10)', () => {
    const presence = read('src/components/ui/PresenceAvatars.tsx');

    /** The primary-moniker render region (between the strip comment and the +N chip). */
    function primaryRegion(src: string): string {
        const start = src.indexOf('THE ONE moniker');
        expect(start, 'primary moniker region not found').toBeGreaterThan(-1);
        const end = src.indexOf('"+N" — additional', start);
        expect(end, '+N region not found').toBeGreaterThan(-1);
        return src.slice(start, end);
    }

    it('the primary moniker Button carries no default padding (iconOnly + sm)', () => {
        // iconOnly+sm swaps PAD_SIZES (px-4 py-2) for ICON_ONLY_SIZES (w-7 h-7),
        // which the caller's w-8 h-8 lexicographically overrides → a true
        // 32x32 box under rounded-full (measured: 32x32, radius 9999px).
        const primary = primaryRegion(presence);
        expect(primary).toContain('size="sm"');
        expect(primary).toContain('iconOnly');
    });

    it('the moniker stays w-8 h-8 rounded-full with the presence dot', () => {
        const primary = primaryRegion(presence);
        expect(primary).toContain('w-8 h-8 rounded-full');
        expect(primary).toContain('bg-green-500');
    });

    it('the Button primitive keeps iconOnly padding-free (shape contract)', () => {
        const button = read('src/components/ui/Button.tsx');
        expect(button).toContain("iconOnly ? ICON_ONLY_SIZES[size] : `${PAD_SIZES[size]} ${TEXT_SIZES[size]}`");
    });
});
