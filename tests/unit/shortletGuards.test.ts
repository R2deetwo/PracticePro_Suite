/**
 * shortletGuards.test.ts — source-contract tests (Style C, mirrors
 * vmsEntitlement.test.ts): the security properties of the Shortlet backend are
 * pinned by scanning the source, because the Convex runtime cannot run in
 * vitest. These are CONTRACTS, not behaviour (behaviour lives in
 * shortletReservationFlow.test.ts).
 *
 * Pinned contracts (brief §14, §34, ADR-0008):
 *  1. Every staff mutation/query authenticates through requireShortletStaff
 *     and every staff write is firm-scoped (`staff.firmId`).
 *  2. Public booking functions NEVER accept a client-supplied firmId as
 *     authority — the firm is derived from the listing or the embed token.
 *  3. Unpublished listings are invisible to public reads.
 *  4. The guest portal is flag-gated (shortletGuestPortal) and token-hashed.
 *  5. Provider/manual verification methods are never conflated.
 *  6. Feature flags default OFF (shortletPayments / shortletBookingPublic).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts'))
  ? resolvePath(here, '../..')
  : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

const STAFF_MODULES = [
  'convex/shortletHolds.ts',
  'convex/shortletListings.ts',
  'convex/shortletAvailability.ts',
  'convex/shortletReservations.ts',
  'convex/shortletGuests.ts',
  'convex/shortletPortal.ts',
  'convex/shortletPayments.ts',
  'convex/shortletServices.ts',
  'convex/shortletOps.ts',
  'convex/shortletStatements.ts',
  'convex/shortletReports.ts',
];

const PUBLIC_MODULE = 'convex/shortletPublicBooking.ts';

describe('Shortlet authorisation source contracts', () => {
  it('every staff module authenticates through requireShortletStaff', () => {
    for (const p of STAFF_MODULES) {
      const src = read(p);
      expect(src, `${p} must import requireShortletStaff`).toContain('requireShortletStaff');
    }
  });

  it('staff writes never accept a caller-supplied firmId as authority', () => {
    for (const p of STAFF_MODULES) {
      const src = read(p);
      // No staff mutation reads args.firmId / args.firm — the staff firm comes
      // from the session via requireShortletStaff.
      expect(src, `${p} must not read args.firmId`).not.toMatch(/args\.firmId/);
      expect(src, `${p} must not read args.firm\b`).not.toMatch(/args\.firm\b/);
    }
  });

  it('public booking derives the firm server-side and validates publication', () => {
    const src = read(PUBLIC_MODULE);
    expect(src).toContain('listing.status !== "published"');
    expect(src).toContain('sha256Hex(String(args.embedToken)');
    expect(src).toContain('flagEnabled(ctx, listing.firmId');
    // No public function may read args.firmId.
    expect(src).not.toMatch(/args\.firmId/);
  });

  it('public availability and quote cannot be reached for unpublished listings', () => {
    const src = read(PUBLIC_MODULE);
    const availIdx = src.indexOf('export const getPublicAvailability');
    const quoteIdx = src.indexOf('export const publicQuote');
    const guard = 'listing.status !== "published"';
    expect(src.slice(availIdx, availIdx + 1200)).toContain(guard);
    expect(src.slice(quoteIdx, quoteIdx + 1200)).toContain(guard);
  });

  it('the guest portal is flag-gated and stores only hashed tokens', () => {
    const src = read('convex/shortletPortal.ts');
    expect(src).toContain('shortletGuestPortal');
    expect(src).toContain('sha256Hex(token)');
    expect(src).toContain('PORTAL_REVOKED');
    expect(src).toContain('PORTAL_EXPIRED');
    // The raw token is returned only at issue time.
    expect(src).toContain('Raw token is returned exactly once');
  });

  it('payment verification methods are never conflated', () => {
    const pay = read('convex/shortletPayments.ts');
    expect(pay).toContain('operator_manual');
    expect(pay).toContain('PAYMENT_GATE_NOT_SATISFIED');
    const res = read('convex/shortletReservations.ts');
    expect(res).toContain('PROVIDER_PAYMENT_REQUIRED');
    expect(res).toContain('confirmationMethod: args.method');
  });

  it('feature-flag defaults: payment and public booking are OFF unless a firm row enables them', () => {
    const src = read(PUBLIC_MODULE);
    // flagEnabled() returns true ONLY when a feature_flags row exists with
    // enabled === true — absent row = OFF (default OFF per brief §36).
    expect(src).toContain('Boolean(row && (row as any).enabled)');
    const pay = read('convex/shortletPayments.ts');
    // The manual provider is the ONLY provider until gate G3; there is no
    // live Paystack call in the Shortlet payment module at all.
    expect(pay).not.toContain('api.paystack.co');
  });

  it('the reservation state machine lives in dedicated server functions (no UI patch path)', () => {
    const src = read('convex/shortletReservations.ts');
    for (const fn of ['reserveFromHold', 'confirmReservation', 'cancelReservation', 'checkIn', 'checkOut', 'closeReservation']) {
      expect(src).toContain(`export const ${fn}`);
    }
    // UI files must not patch shortlet_reservations directly.
    const workspace = read('src/components/shortlet/ShortletWorkspace.tsx');
    expect(workspace).not.toContain('shortlet_reservations');
  });

  it('night inventory anchor exists for every listing creation', () => {
    const listings = read('convex/shortletListings.ts');
    expect(listings).toContain('shortlet_inventory_anchors');
    expect(listings).toContain('The inventory anchor is created WITH the listing');
    const holds = read('convex/shortletHolds.ts');
    expect(holds).toContain('Convex has NO unique indexes');
  });

  it('the hold expiry cron is registered', () => {
    const crons = read('convex/crons.ts');
    expect(crons).toContain('shortletExpireHolds');
    expect(crons).toContain('internal.shortletHolds.expireHolds');
  });
});
