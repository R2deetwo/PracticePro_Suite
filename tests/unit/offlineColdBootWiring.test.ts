/**
 * Offline-First Transformation, Stage 1 (2026-12-30) — wiring pins for the
 * cold-boot fixes that have no cheap runtime harness of their own.
 *
 * The real proof is behavioural: tests/e2e/offline-cold-boot.spec.ts (a
 * production build served by vite preview, a brand-new browser process with
 * the network dead before the first navigation, the document served by the
 * service worker, the seeded workspace rendered from IndexedDB) and
 * tests/unit/localDatabaseMigrations.test.ts / offlineShellPriming.test.ts.
 * These pins keep the exact contracts those tests depend on from drifting.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const ACCESS = read('src/hooks/useProductSurfaceAccess.ts');
const STATUS = read('src/components/auth/ConnectionStatus.tsx');
const SW_REG = read('src/utils/serviceWorkerRegistration.ts');
const CAPACITOR = read('capacitor.config.ts');

describe('product surface gate — the cached workspace is not locked out on a dead network', () => {
    it('derives "offline cache served" from the auth layer and applies the offline rules when it is', () => {
        expect(ACCESS).toContain("const offlineCacheServed = !!(currentUser as any)?.isOfflineCache;");
        expect(ACCESS).toContain('const { bearerToken, currentUser } = useAuth();');
        expect(ACCESS).toContain('const offline = !online || offlineCacheServed;');
    });

    it('the online pending → unavailable escalation never arms while the offline cache is served', () => {
        expect(ACCESS).toContain("const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || offlineCacheServed;");
        expect(ACCESS).toContain("if (offline) return; // offline pending is legitimate — the offline rules own it");
        expect(ACCESS).toContain('}, [access, shouldResolve, bearerToken, offlineCacheServed]);');
    });

    it('the existing security rules are intact: the cached role is demoted and a live verdict still wins once Convex answers', () => {
        const BOOT = read('src/utils/offlineBoot.ts');
        expect(BOOT).toContain("if (cachedUser.role === 'Admin' || cachedUser.role === 'Founder') {\n        cachedUser.role = 'Lawyer';");
        expect(BOOT).toContain('cachedUser.isOfflineCache = true;');
        // online (no cached user being served) the live query path is unchanged
        expect(ACCESS).toContain("const access = useQuery(\n        api.sessions.resolveProductSurfaceAccess,");
        expect(ACCESS).toContain('if (pendingTooLong) return { state: \'unavailable\' };');
    });
});

describe('header connection indicator (I1) — one subtle, reduced-motion-aware offline pulse, no new status surface', () => {
    it('the offline dot pulses only under motion-safe; the pill is the same component', () => {
        expect(STATUS).toContain('data-testid="connection-offline-dot" className="w-2 h-2 bg-slate-400 rounded-full motion-safe:animate-pulse"');
        expect((STATUS.match(/animate-pulse/g) || []).length).toBe(1);
        expect((STATUS.match(/animate-ping/g) || []).length).toBe(0);
    });

    it('no banner, modal or alert role was added to the pill', () => {
        const pill = STATUS.slice(STATUS.indexOf('const renderSyncBadge'), STATUS.indexOf('const renderStatusPopover'));
        expect(pill).not.toMatch(/role="(alert|dialog|status)"/);
        expect(pill).not.toMatch(/fixed inset-0|backdrop/);
    });
});

describe('PWA worker registration and the Android packaged shell (B1/B2)', () => {
    it('the worker registers in production builds only, never on native, never with a forced reload', () => {
        expect(SW_REG).toContain('if (!import.meta.env.PROD) return;');
        expect(SW_REG).toContain('if (isNativePlatform()) return;');
        expect(SW_REG).toContain(".register('/sw.js', { scope: '/' })");
        expect(SW_REG).not.toContain('skipWaiting()');
        expect(SW_REG).not.toContain('location.reload()');
    });

    it('the APK loads its PACKAGED shell (webDir dist) — no remote server URL is a boot prerequisite', () => {
        expect(CAPACITOR).toContain("webDir: 'dist'");
        expect(CAPACITOR).not.toMatch(/server\s*:\s*\{[^}]*url\s*:/);
    });
});
