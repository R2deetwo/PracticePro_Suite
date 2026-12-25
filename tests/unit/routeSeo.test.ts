// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_ROUTES, SITE_CANONICAL_ORIGIN, applyRouteSeo } from '../../src/utils/seo';

/**
 * TRS-13 (2026-12-10) — the per-route SEO contract.
 *
 * Pins the invariants the sitemap generator and the runtime head-writer both
 * depend on: one table, absolute canonical origin, unique paths, every
 * sitemap-visible route also marked indexable, honest robots directives, and
 * the DOM writes the runtime effect performs.
 */

const repoRoot = join(__dirname, '..', '..');

describe('TRS-13 SEO route table', () => {
  it('has unique public paths', () => {
    const paths = PUBLIC_ROUTES.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('gives every route a real title and description (no placeholders)', () => {
    for (const r of PUBLIC_ROUTES) {
      expect(r.title.length, r.path).toBeGreaterThan(10);
      expect(r.description.length, r.path).toBeGreaterThan(30);
      expect(r.title.toLowerCase()).not.toContain('todo');
      expect(r.title).not.toContain('XXX');
    }
  });

  it('declares the absolute deploy origin as the canonical base (R76 decision)', () => {
    expect(SITE_CANONICAL_ORIGIN).toMatch(/^https:\/\//);
    expect(SITE_CANONICAL_ORIGIN).not.toContain('practicepro.ng');
  });

  it('covers the legal documents and product surfaces that exist', () => {
    const paths = new Set(PUBLIC_ROUTES.map((r) => r.path));
    for (const p of [
      '/',
      '/vega',
      '/atrium',
      '/privacy-policy',
      '/terms-of-service',
      '/data-processing-agreement',
      '/cookie-policy',
      '/usage-policy',
      '/portal-terms-of-use',
    ]) {
      expect(paths.has(p), p).toBe(true);
    }
  });

  it('marks tokenised sign-in/setup screens non-indexable', () => {
    const portalLogin = PUBLIC_ROUTES.find((r) => r.path === '/portal/client/login');
    expect(portalLogin?.indexable).toBe(false);
    // setup-password / reset-password are tokenised one-shot URLs — they must
    // NOT be in the table as indexable.
    const setup = PUBLIC_ROUTES.find((r) => r.path === '/setup-password');
    expect(setup?.indexable ?? false).toBe(false);
  });
});

describe('TRS-13 sitemap stays in sync with the route table', () => {
  it('generated sitemap.xml lists exactly the indexable routes', () => {
    const xml = readFileSync(join(repoRoot, 'public', 'sitemap.xml'), 'utf8');
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const expected = PUBLIC_ROUTES.filter((r) => r.indexable).map(
      (r) => `${SITE_CANONICAL_ORIGIN}${r.path}`
    );
    expect(locs.sort()).toEqual(expected.sort());
  });

  it('robots.txt advertises the sitemap', () => {
    const robots = readFileSync(join(repoRoot, 'public', 'robots.txt'), 'utf8');
    expect(robots).toContain(`Sitemap: ${SITE_CANONICAL_ORIGIN}/sitemap.xml`);
  });
});

describe('TRS-13 runtime head writes', () => {
  it('public route → title, canonical, index-follow and OG overrides', () => {
    document.head.innerHTML = '';
    applyRouteSeo({ pathname: '/privacy-policy', view: 'privacyPolicy' });
    expect(document.title).toBe('Privacy Policy | PracticePro Systems');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      `${SITE_CANONICAL_ORIGIN}/privacy-policy`
    );
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('index, follow');
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      `${SITE_CANONICAL_ORIGIN}/privacy-policy`
    );
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toContain('NDPA');
  });

  it('app-internal route → noindex,nofollow, no canonical, title untouched', () => {
    document.head.innerHTML = '';
    document.title = 'DraftPro — Motion';
    applyRouteSeo({ pathname: '/matters/m1', view: 'matterDetail' });
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.title).toBe('DraftPro — Motion'); // in-app titles are left alone
    expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
  });
});
