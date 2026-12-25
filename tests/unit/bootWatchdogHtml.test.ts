/**
 * bootWatchdogHtml.test.ts — pins the INLINE half of the bootGuard contract.
 *
 * The index.html watchdog is the last line of defence against the Android
 * white-screen defect class: it runs as plain JS even when the module bundle
 * cannot execute. These assertions read the shipped HTML file directly (no
 * DOM needed) so a future refactor cannot silently break the recovery card.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');

describe('index.html boot watchdog contract (white-screen P0)', () => {
    it('boots with __PP_BOOTED=false before any module runs', () => {
        expect(html).toContain('window.__PP_BOOTED = false');
    });

    it('arms a 20s watchdog that checks the booted flag before recovering', () => {
        expect(html).toContain('}, 20000);');
        expect(html).toMatch(/if \(!window\.__PP_BOOTED\) window\.__ppBootRecovery/);
    });

    it('renders the branded recovery card with a working Try again button', () => {
        expect(html).toContain('Still starting…');
        expect(html).toContain('Try again');
        expect(html).toContain('pp-recovery-retry');
        expect(html).toContain("window.location.reload()");
    });

    it('paints the recovery card on a black surface, never white', () => {
        expect(html).toContain("el.style.background = '#000'");
    });

    it('explains the watchdog path to the user', () => {
        expect(html).toContain('slow or interrupted connection');
    });

    it('exposes __ppBootRecovery as the DOM half for src/boot/bootGuard.ts', () => {
        expect(html).toContain('window.__ppBootRecovery = function');
    });

    it('recreates the overlay when the splash gate already removed it', () => {
        // Logged-out landing visitors have no #pp-boot-overlay at watchdog
        // time — a dead bundle must still get the recovery card.
        expect(html).toContain("document.createElement('div')");
        expect(html).toContain("el.id = 'pp-boot-overlay'");
    });

    it('keeps the green boot loader for the pre-app phase', () => {
        expect(html).toContain('id="pp-boot-overlay"');
        expect(html).toContain('pp-boot-spinner');
    });
});
