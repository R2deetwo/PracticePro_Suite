/**
 * vegaTitleIsolation.test.ts — PracticePro Vega title isolation (§8)
 * ===========================================================================
 * Owner directive: legal and matters sessions display "PracticePro Vega" —
 * NEVER "PracticePro Komplete". The correction is scoped to the VEGA product
 * identity: the Komplete shell (start /?shell=komplete) keeps its own
 * Komplete identity; internal module names, collections and historical ids
 * are untouched.
 *
 *   §A static shells      vega.html carries the Vega identity; no Komplete
 *                         leak in the shipped VEGA/Atrium shells or the root
 *                         manifest.
 *   §B in-app identity    resolveInAppBrand / resolveInAppProductName are
 *                         SURFACE-AWARE: a unified firm inside the Vega
 *                         shell is in a legal & matters session → Vega.
 *   §C install variants   resolveInstallVariant never swaps to Komplete on
 *                         the Vega surface.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    resolveInAppBrand,
    resolveInAppProductName,
} from '../../src/components/marketing/brand/useProductBranding';
import { resolveInstallVariant } from '../../src/utils/pwaInstall';

const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');

describe('§A the static shells are clean', () => {
    it('vega.html carries the Vega title and marks', () => {
        const vega = read('vega.html');
        expect(vega).toContain('<title>Vega — Legal Practice OS for Nigerian Law Firms | PracticePro</title>');
        expect(vega).toContain('apple-mobile-web-app-title" content="Vega"');
        // The shell ships the base manifest; the runtime swaps to the Vega
        // brand manifest (pwaInstall.setManifestLink) and the Vega PWA
        // manifest pins start /vega?shell=vega (pinned in §A below).
        expect(vega).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    });

    it('no Komplete title leakage in the VEGA / Atrium shells or the root manifest', () => {
        for (const f of ['vega.html', 'atrium.html', 'index.html', 'public/manifest.webmanifest']) {
            expect(read(f)).not.toContain('PracticePro Komplete');
        }
    });

    it('the Komplete manifest exists for the Komplete shell (identity preserved, not renamed)', () => {
        const manifest = JSON.parse(read('public/brand/komplete/manifest.webmanifest'));
        expect(manifest.name).toBe('PracticePro Komplete');
        expect(manifest.short_name).toBe('Komplete');
    });

    it('the Vega PWA manifest is the Vega identity', () => {
        const manifest = JSON.parse(read('public/brand/vega/manifest.webmanifest'));
        expect(manifest.name).toBe('PracticePro Vega');
        expect(manifest.short_name).toBe('Vega');
        expect(manifest.start_url).toBe('/vega?shell=vega');
    });
});

describe('§B the in-app identity is surface-aware', () => {
    it('a Vega product session is Vega — everywhere', () => {
        expect(resolveInAppProductName('vega', 'practicepro')).toBe('Vega');
        expect(resolveInAppProductName('vega', 'vega')).toBe('Vega');
        expect(resolveInAppProductName('legal', null)).toBe('Vega'); // alias
    });

    it('a unified firm INSIDE the Vega shell displays Vega — the core isolation rule', () => {
        expect(resolveInAppProductName('unified', 'vega')).toBe('Vega');
        const brand = resolveInAppBrand('unified', 'vega');
        expect(brand.title).toBe('Vega — Legal Practice OS for Nigerian Law Firms | PracticePro');
        expect(brand.appleTitle).toBe('Vega');
        expect(brand.faviconSvg).toBe('/brand/vega/favicon.svg');
    });

    it('a unified firm in the Komplete shell keeps Komplete (scoped correction)', () => {
        expect(resolveInAppProductName('unified', 'komplete')).toBe('Komplete');
        expect(resolveInAppProductName('unified', 'practicepro')).toBe('Komplete');
        expect(resolveInAppProductName('unified', null)).toBe('Komplete');
        expect(resolveInAppBrand('unified', 'komplete').appleTitle).toBe('Komplete');
    });

    it('Atrium and Sentry are untouched', () => {
        expect(resolveInAppProductName('atrium', 'atrium')).toBe('Atrium');
        expect(resolveInAppProductName('property', null)).toBe('Atrium');
        expect(resolveInAppProductName('sentry', 'practicepro')).toBe('Sentry');
        expect(resolveInAppBrand('atrium', 'atrium').faviconSvg).toBe('/brand/atrium/favicon.svg');
    });

    it('a shortlet session on the Vega surface is Vega, never Komplete', () => {
        expect(resolveInAppProductName('shortlet', 'vega')).toBe('Vega');
        expect(resolveInAppBrand('shortlet', 'vega').appleTitle).toBe('Vega');
    });
});

describe('§C install variants never swap to Komplete on the Vega surface', () => {
    it('a unified firm on the Vega surface installs the Vega identity', () => {
        expect(resolveInstallVariant('Admin', 'unified', true, 'vega')).toBe('vega');
    });

    it('a unified firm elsewhere keeps the Komplete card', () => {
        expect(resolveInstallVariant('Admin', 'unified', true)).toBe('komplete');
        expect(resolveInstallVariant('Admin', 'unified', true, 'komplete')).toBe('komplete');
        expect(resolveInstallVariant('Admin', 'unified', true, 'practicepro')).toBe('komplete');
    });

    it('explicit products are unaffected by the surface refinement', () => {
        expect(resolveInstallVariant('Admin', 'atrium', true, 'vega')).toBe('atrium');
        expect(resolveInstallVariant('Lawyer', 'vega', true, 'vega')).toBe('vega');
    });

    it('portal roles win before any surface logic (unchanged)', () => {
        expect(resolveInstallVariant('Tenant', 'unified', true, 'vega')).toBe('resident-portal');
        expect(resolveInstallVariant('Client', 'vega', true, 'komplete')).toBe('client-portal');
    });
});
