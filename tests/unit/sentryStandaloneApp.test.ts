/**
 * sentryStandaloneApp.test.ts — THE SENTRY STANDALONE PRODUCT CONTRACT
 * (owner brief: "SENTRY must be independently deployable, independently
 * accessible and independently usable... Do not mistake a separate React
 * route for an independently deployable product")
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Pins the standalone application architecture end to end:
 *
 *   1. THE INDEPENDENT ENTRY — sentry.html boots src/sentry/main.tsx (the
 *      dedicated entry), never src/main.tsx, and carries the product's own
 *      brand head (gatehouse dark, Sentry manifest, OG card).
 *   2. THE MODULE-GRAPH LANDMARK — nothing under src/sentry/ imports
 *      App.tsx or any workspace shell module: the standalone bundle cannot
 *      contain the VEGA/ATRIUM workspace, even accidentally.
 *   3. THE DEDICATED BUILD — vite.sentry.config.ts maps sentry.html to the
 *      'index' input key (dist/index.html IS the Sentry application) and
 *      bakes VITE_SENTRY_STANDALONE=1; npm run build:sentry wires it;
 *      vite.config.ts carries the sentryApp entry for the shared build.
 *   4. THE SHARED-DEPLOYMENT SURFACE — vercel.json serves /sentry/app from
 *      the standalone shell ahead of the SPA catch-all.
 *   5. THE IA HONESTY — every navigation item maps to a real implemented
 *      view; deliberately-absent capabilities are documented in the
 *      registry, not faked.
 *   6. THE PRODUCT BOUNDARY — the portal's signed-out destination is the
 *      product's own admin console, never /atrium.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf8');

const sentryHtml = read('sentry.html');
const sentryMain = read('src/sentry/main.tsx');
const sentryAppTsx = read('src/sentry/SentryApp.tsx');
const sentryViteConfig = read('vite.sentry.config.ts');
const viteConfig = read('vite.config.ts');
const packageJson = JSON.parse(read('package.json'));
const vercelJson = JSON.parse(read('vercel.json'));

describe('the independent application entry point', () => {
  it('sentry.html boots the DEDICATED entry (src/sentry/main.tsx), never the workspace boot', () => {
    expect(existsSync(resolvePath(repoRoot, 'sentry.html'))).toBe(true);
    expect(sentryHtml).toContain('/src/sentry/main.tsx');
    expect(sentryHtml).not.toContain('/src/main.tsx');
  });

  it('sentry.html carries the SENTRY product identity (gatehouse dark, own manifest and OG card)', () => {
    expect(sentryHtml).toContain('#0B1220'); // the gatehouse-dark register
    expect(sentryHtml).toContain('/brand/sentry/manifest.webmanifest');
    expect(sentryHtml).toContain('/brand/sentry/favicon.svg');
    expect(sentryHtml).toContain('og-sentry.png');
    expect(sentryHtml).toMatch(/<title>Sentry — Security Operations \| PracticePro<\/title>/);
    // the strict CSP contract rides along (same connect-src as the hub)
    expect(sentryHtml).toContain('Content-Security-Policy');
    expect(sentryHtml).toContain('https://*.convex.cloud');
  });

  it('the standalone boot wires Convex + the shared provider stack + the product root — and NOT the workspace app', () => {
    expect(sentryMain).toContain('ConvexProvider');
    expect(sentryMain).toContain('AppProvider');
    expect(sentryMain).toContain('SentryStandaloneApp');
    // the workspace App is never imported (SentryApp itself is the product
    // root — the regex anchors on a path segment before App)
    expect(sentryMain).not.toMatch(/from ['"][^'"]*\/App(\.tsx)?['"]/);
    expect(sentryMain).toContain('convexUrlFromEnv'); // no hardcoded backend, ever
    // the workspace boot's SW/native registrations are deliberately absent
    expect(sentryMain).not.toContain('registerServiceWorker');
  });

  it('LANDMARK: the src/sentry module graph never imports App.tsx or any workspace shell module', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(tsx?|ts)$/.test(name)) files.push(full);
      }
    };
    walk(resolvePath(repoRoot, 'src/sentry'));
    expect(files.length).toBeGreaterThanOrEqual(10); // the product tree really exists
    const banned = [
      /from ['"].*components\/App(\.tsx)?['"]/,
      /from ['"].*workspace\/ModernWorkspaceShell['"]/,
      /from ['"].*workspace\/appRegistry['"]/,
      /from ['"].*workspace\/tabMapping['"]/,
      /from ['"].*LandingPage['"]/,
    ];
    const violations: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      if (banned.some((re) => re.test(src))) violations.push(f.replace(repoRoot + '/', ''));
    }
    expect(violations).toEqual([]);
  });
});

describe('the standalone feedback surface (D3 island integration)', () => {
  const sentryMainSrc = read('src/sentry/main.tsx');
  const appSrc = read('src/components/App.tsx');

  it('the entry boot supplies the Router context UIProvider requires', () => {
    // UIProvider consumes useNavigate/useLocation; without a Router the
    // standalone boot throws on first render. The workspace and admin
    // boots already wrap AppProvider in BrowserRouter — Sentry now does too.
    expect(sentryMainSrc).toContain('<BrowserRouter>');
    expect(sentryMainSrc.indexOf('<BrowserRouter>')).toBeLessThan(sentryMainSrc.indexOf('<AppProvider>'));
  });

  it('the Activity Island is mounted exactly once, in the ENTRY file only', () => {
    const mounts = sentryMainSrc.match(/<ActivityIsland \/>/g) || [];
    expect(mounts.length).toBe(1);
    // The product tree never renders its own island — App.tsx (the embedded
    // shape) carries the workspace's island, so embedding cannot duplicate.
    const sentryTree: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) sentryTree.push(full);
      }
    };
    walk(resolvePath(repoRoot, 'src/sentry'));
    const offenders = sentryTree.filter((f) => f !== resolvePath(repoRoot, 'src/sentry/main.tsx') && /ActivityIsland/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    // The island rides an ErrorBoundary (a feedback-surface crash must not
    // take the product down) — mirroring the workspace mount.
    expect(sentryMainSrc).toMatch(/<ErrorBoundary fallback=\{null\}>\s*<ActivityIsland \/>/);
  });

  it('the island consumes the shared UIContext stores — no second toast store', () => {
    const island = read('src/components/ActivityIsland.tsx');
    expect(island).toContain('useUI()');
    expect(sentryMainSrc).toContain("import ActivityIsland from '../components/ActivityIsland';");
    expect(sentryMainSrc).not.toMatch(/ToastContainer|ToastStore|toast-store/i);
  });
});

describe('the dedicated Sentry build', () => {
  it('vite.sentry.config.ts builds the product shell as the deployment root (dist/index.html)', () => {
    expect(sentryViteConfig).toContain("index: path.resolve(__dirname, 'sentry.html')");
    // the HTML emit carries the source name (sentry.html) — the config MUST
    // copy it to dist/index.html, and must fail the build if the shell
    // never emitted
    expect(sentryViteConfig).toContain("emitIndexCopy");
    expect(sentryViteConfig).toContain("dist/index.html emitted");
    expect(sentryViteConfig).toContain("did not emit");
    // The rollup input block carries ONLY the sentry.html → index mapping
    // (no workspace entries in the standalone output — the font-preload
    // list legitimately names index.html, so the check targets the input)
    const inputBlock = sentryViteConfig.match(/input: \{[\s\S]*?\},\n      \},/)?.[0] ?? '';
    expect(inputBlock).toContain("index: path.resolve(__dirname, 'sentry.html')");
    expect(inputBlock).not.toContain('index.html\'' );
    expect(inputBlock).not.toContain('vega.html');
    expect(inputBlock).not.toContain('atrium.html');
    expect(inputBlock).not.toContain('visitormanagement.html');
    expect(sentryViteConfig).not.toContain('vega.html');
    expect(sentryViteConfig).not.toContain('atrium.html');
    expect(sentryViteConfig).not.toContain('visitormanagement.html');
    // the build-mode marker is BAKED, not ambient
    expect(sentryViteConfig).toMatch(/VITE_SENTRY_STANDALONE['"]\s*:\s*JSON\.stringify\('1'\)/);
  });

  it('npm run build:sentry wires the dedicated build; the shared build gains the sentryApp entry', () => {
    expect(packageJson.scripts['build:sentry']).toBe('npx vite build --config vite.sentry.config.ts');
    expect(viteConfig).toContain("sentryApp: path.resolve(__dirname, 'sentry.html')");
    // the shared build still builds every existing entry
    for (const entry of ['index.html', 'vega.html', 'atrium.html', 'visitormanagement.html']) {
      expect(viteConfig).toContain(entry);
    }
  });

  it('both builds share ONE plugin source (the version manifest + font preload contracts cannot drift)', () => {
    expect(viteConfig).toContain("from './vite.plugins'");
    expect(sentryViteConfig).toContain("from './vite.plugins'");
    expect(existsSync(resolvePath(repoRoot, 'vite.plugins.ts'))).toBe(true);
  });

  it('vercel.json serves the standalone shell at /sentry/app ahead of the SPA catch-all', () => {
    const rewrite = vercelJson.rewrites.find((r: any) => r.source === '/sentry/app');
    expect(rewrite).toBeDefined();
    expect(rewrite.destination).toBe('/sentry.html');
    // the catch-all still closes the list (SPA fallback unchanged)
    expect(vercelJson.rewrites[vercelJson.rewrites.length - 1].destination).toBe('/index.html');
  });
});

describe('the navigation IA is honest (implemented functionality only)', () => {
  it('every nav item maps to a real imported view and a registry path', () => {
    const nav = read('src/sentry/navigation.tsx');
    // the implemented panels the IA reuses
    for (const imp of [
      'SentryVisitorAuthorisationPanel',
      'SentryIncidentsPanel',
      'SentryHostDirectoryPanel',
      'SentryReportsPanel',
      'SentryCsoPanel',
      'GatehouseAccountsPanel',
      'StaffPassesPanel',
      'SentryPrivacyPanel',
    ]) {
      expect(nav).toContain(imp);
    }
    // the purpose-built views (the product's own lenses)
    for (const imp of [
      'LiveOperationsHome',
      'VisitorActivityView',
      'OnSiteRegisterView',
      'AccessHistoryView',
      'VisitorAnalyticsView',
      'SecurityPersonnelView',
      'IntegrationsView',
      'OrganisationView',
    ]) {
      expect(nav).toContain(imp);
    }
    // NO fabricated page lives in the registry
    expect(nav).not.toContain('Coming soon');
    expect(nav).not.toContain('Placeholder');
  });

  it('the deliberate omissions are documented, not hidden (the honesty ledger is in the registry header)', () => {
    const nav = read('src/sentry/navigation.tsx');
    expect(nav).toContain('deliberately not a separate');
    expect(nav).toContain('NOT supported'); // occupancy/footfall
    expect(nav).toContain('HIDING IS NOT ENFORCEMENT'); // server-side enforcement note
  });

  it('the home screen is Live Operations and unknown paths fall back to it (never a 404)', () => {
    const app = sentryAppTsx;
    expect(app).toContain('SENTRY_HOME_PATH');
    expect(app).toContain('sentryNavItemForPath(subPath)');
    expect(app).toContain('?? SENTRY_NAV.find');
  });
});

describe('deployment shapes and the product boundary', () => {
  it('the standalone router mounts under every deployment base (dedicated / preview / admin)', async () => {
    const { sentryBasePath } = await import('../../src/sentry/SentryApp');
    expect(sentryBasePath('/')).toBe('');
    expect(sentryBasePath('/operations/live')).toBe('');
    expect(sentryBasePath('/sentry/app')).toBe('/sentry/app');
    expect(sentryBasePath('/sentry/app/operations/incidents')).toBe('/sentry/app');
    expect(sentryBasePath('/sentry/admin')).toBe('/sentry/admin');
    expect(sentryBasePath('/sentry/admin/people/hosts')).toBe('/sentry/admin');
    // look-alikes are NOT Sentry bases
    expect(sentryBasePath('/sentry-portal')).toBe('');
    expect(sentryBasePath('/sentryx')).toBe('');
  });

  it('legacy #sentry-admin-<id> anchors resolve onto the new IA', async () => {
    const { sentryNavItemForLegacyAnchor } = await import('../../src/sentry/navigation');
    expect(sentryNavItemForLegacyAnchor('liveops')?.path).toBe('/operations/live');
    expect(sentryNavItemForLegacyAnchor('authorisation')?.path).toBe('/operations/queue');
    expect(sentryNavItemForLegacyAnchor('gatehouse')?.path).toBe('/operations/stations');
    expect(sentryNavItemForLegacyAnchor('incidents')?.path).toBe('/operations/incidents');
    expect(sentryNavItemForLegacyAnchor('directory')?.path).toBe('/people/hosts');
    expect(sentryNavItemForLegacyAnchor('reports')?.path).toBe('/intelligence/reports');
    expect(sentryNavItemForLegacyAnchor('facilities')?.path).toBe('/administration/estates');
    expect(sentryNavItemForLegacyAnchor('plan')?.path).toBe('/administration/plans');
    expect(sentryNavItemForLegacyAnchor('privacy')?.path).toBe('/administration/privacy');
    expect(sentryNavItemForLegacyAnchor('nonexistent')).toBeUndefined();
  });

  it('the portal links the product admin console — never /atrium (no shared-shell artifact)', () => {
    const portal = read('src/components/sentry/SentryPortal.tsx');
    expect(portal).toContain('href="/sentry/admin"');
    expect(portal).not.toContain('href="/atrium"');
  });

  it('the shell hides Administration from non-admin staff AND says so — server enforcement is the real boundary', () => {
    const shell = read('src/sentry/SentryShell.tsx');
    expect(shell).toContain('roleIsAdmin');
    expect(shell).toContain('server still enforces');
    const nav = read('src/sentry/navigation.tsx');
    expect(nav).toContain('adminOnly: true');
  });
});
