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
 * PART 2 — TOUR RETIREMENT (owner brief 2026-12-23, supersedes the 2026-12-10
 *   tour-reset fix): the generic spotlight tour is retired COMPLETELY — the
 *   three tour files are DELETED, no consumer still imports or mounts them,
 *   App.tsx carries no auto-start effect/timers, and a ONE-SHOT mount effect
 *   scrubs the stale tour storage keys (the retired provider used
 *   'practicepro_tour_completed' in localStorage and
 *   'practicepro_tour_auto_dismissed' in sessionStorage — App.tsx assembles
 *   the literals from fragments so no contiguous tour-key string can match).
 *   Preserved: Getting Started checklist, Help Centre, empty-state guidance,
 *   tooltips, task-specific guided flows.
 *
 * PART 3 — PRESENCE MONIKER CIRCLE FIX (ui/PresenceAvatars.tsx):
 *   Owner report (screenshots img_17969060/17969059): the teammate presence
 *   moniker rendered as a squircle/chubby pill while the user's own header
 *   avatar stayed a perfect circle. Root cause: the Button primitive's
 *   default `md` size injected px-4 py-2 (32px padding) into a w-8 h-8 box —
 *   padding+border (36px) exceeded the box, so the browser expanded it to
 *   36x32 and rounded-full became a stadium. Pinned: the moniker Button is
 *   iconOnly + size="sm" (no padding classes) with w-8 h-8 rounded-full.
 *
 * PART 4 — ATRIUM WIZARD SIMPLIFICATION (owner brief 2026-12-23): the Atrium
 *   practice-profile step asks a role/relationship question (with a capacity
 *   follow-up), swaps the exact unit-count input for coarse portfolio-size
 *   ranges, makes coverage states OPTIONAL, and NEVER requires a primary
 *   state (no defaultStateOfPractice write for Atrium). The Vega jurisdiction
 *   path stays COMPLETELY unchanged. The persisted onboardingProfile is a
 *   stored preference — never proof of ownership, never a permission grant.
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

// ─── PART 2 — tour retirement (owner brief 2026-12-23) ──────────────────────

describe('tour retirement (owner brief 2026-12-23)', () => {
    it('the three tour files are deleted — no dormant auto-start path', () => {
        expect(existsSync(resolve(repoRoot, 'src/components/OnboardingTour.tsx'))).toBe(false);
        expect(existsSync(resolve(repoRoot, 'src/contexts/OnboardingProvider.tsx'))).toBe(false);
        expect(existsSync(resolve(repoRoot, 'src/onboardingConfig.ts'))).toBe(false);
    });

    it('App.tsx no longer mounts, imports, timers or auto-starts the tour', () => {
        const app = read('src/components/App.tsx');
        expect(app).not.toContain('OnboardingTour');
        expect(app).not.toContain('useOnboarding(');
        expect(app).not.toContain('startTour');
        expect(app).not.toContain('isTourRunning');
        expect(app).not.toContain('autoTourTimerRef');
        // No tour auto-start gating: the retired storage keys never appear
        // as a contiguous literal in App.tsx (the one-shot retirement scrub
        // assembles them from fragments — it only ever REMOVES them).
        expect(app).not.toContain('practicepro_tour');
        // The ONE-SHOT mount scrub of the stale keys survives, with the REAL
        // key names ('practicepro_tour_completed' in localStorage and
        // 'practicepro_tour_auto_dismissed' in sessionStorage).
        expect(app).toContain("localStorage.removeItem('practicepro_' + 'tour_completed')");
        expect(app).toContain("sessionStorage.removeItem('practicepro_' + 'tour_auto_dismissed')");
    });

    it('AppProvider.tsx no longer mounts the tour context provider', () => {
        const provider = read('src/contexts/AppProvider.tsx');
        expect(provider).not.toContain('OnboardingProvider');
        expect(provider).not.toContain('OnboardingTour');
        // The provider list still composes the surviving contexts.
        expect(provider).toContain('<AuthProvider />');
        expect(provider).toContain('<AloaProvider />');
    });

    it('SettingsView drops the restart-tour row and KEEPS the checklist restore', () => {
        const settings = read('src/components/settings/SettingsView.tsx');
        expect(settings).not.toContain('useOnboarding');
        expect(settings).not.toContain('OnboardingProvider');
        expect(settings).not.toContain('Restart App Tour');
        expect(settings).not.toContain('resetTour');
        // Preserved onboarding-recovery surfaces:
        expect(settings).toContain('Restore Setup Checklist');
        expect(settings).toContain('handleResetChecklist');
        expect(settings).toContain('setGettingStartedChecklistDismissed');
        expect(settings).toContain('Full Help Center');
    });
});

// ─── PART 2b — wizard-level Atrium simplification pins (source-level) ───────

describe('atrium wizard simplification (owner brief 2026-12-23)', () => {
    const wizard = read('src/components/modals/OnboardingWizard.tsx');

    it('the Atrium step asks the relationship question with the capacity follow-up', () => {
        expect(wizard).toContain('PROPERTY_RELATIONSHIP_OPTIONS');
        expect(wizard).toContain("from '../../utils/atriumOnboardingProfile'");
        expect(wizard).toContain('What best describes your relationship with the properties you manage?');
        expect(wizard).toContain('needsCapacityFollowUp(relationship)');
        expect(wizard).toContain('CAPACITY_OPTIONS');
        expect(wizard).toContain('What is your capacity?');
    });

    it('Atrium does not require a primary state; Vega keeps the jurisdiction question', () => {
        // Next gating: disabled only when NOT Atrium and no primary state.
        expect(wizard).toContain('disabled={!isAtrium && !primaryState}');
        // Atrium skips the defaultStateOfPractice write via the spread trick.
        expect(wizard).toContain('...(isAtrium ? {} : { defaultStateOfPractice: primaryState })');
        // Vega's jurisdiction question is COMPLETELY unchanged:
        expect(wizard).toContain("'Primary State of Operation'");
        expect(wizard).toContain('Also operate in…');
    });

    it('the Atrium onboarding profile is persisted as a preference inside practiceProfile', () => {
        expect(wizard).toContain('buildAtriumOnboardingProfile({');
        expect(wizard).toContain('onboardingProfile:');
        expect(wizard).toContain('coverageStates: additionalStates,');
    });

    it('the exact unit-count input is replaced by portfolio-size ranges', () => {
        expect(wizard).toContain('PORTFOLIO_SIZE_RANGES');
        expect(wizard).toContain('Used for reporting only — not property addresses.');
        expect(wizard).toContain('States covered');
        expect(wizard).not.toContain('Units under management');
        expect(wizard).not.toContain('unitsUnderManagement');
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
