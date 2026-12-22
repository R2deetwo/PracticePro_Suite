#!/usr/bin/env node
/**
 * shortletHoldConcurrency.mjs — GATE G4 HARNESS (brief §30).
 *
 * Representative concurrency test: 1,000 concurrent hold attempts across 20
 * accommodation units. Zero double bookings is the pass condition; conflicting
 * attempts MUST fail with NIGHT_UNAVAILABLE (never both succeed, never a false
 * success, never a phantom hold row).
 *
 * ⚠️ STATUS: THIS HARNESS HAS NOT BEEN EXECUTED. Gate G4 stays PENDING until it
 * has been run against a REPRESENTATIVE Convex environment (staging or a
 * dedicated dev deployment with the Shortlet public functions deployed and the
 * shortletBookingPublic flag enabled for the test firm). Do not record a G4
 * pass without the raw output of this script.
 *
 * Usage:
 *   CONVEX_URL=https://<deployment>.convex node scripts/load-tests/shortletHoldConcurrency.mjs \
 *     [--listings=20] [--attempts=1000] [--seed=<listingId>]
 *
 * Prerequisites on the target deployment:
 *   • Stage 2 public functions deployed (shortletPublicBooking.*),
 *   • a test firm with product='shortlet', feature flag shortletBookingPublic=true,
 *   • N test listings published (the harness creates/uses listings via staff
 *     functions — supply a staff SESSION_TOKEN, or pre-seed listings manually).
 *
 * The harness:
 *   1. resolves N published listings (staff path, SESSION_TOKEN) or --seed,
 *   2. fires `attempts` concurrent publicHold mutations spread over the
 *      listings, all targeting THE SAME date window (maximum contention),
 *   3. asserts: for every (listing, night) at most ONE hold holds the night,
 *      winners === listings count (one hold per listing), losers all received
 *      NIGHT_UNAVAILABLE,
 *   4. prints a machine-readable summary and exits non-zero on any violation.
 */

import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.CONVEX_URL || process.env.VITE_CONVEX_URL;
const SESSION_TOKEN = process.env.SESSION_TOKEN;
const LISTINGS = Math.max(1, parseInt(process.argv.find((a) => a.startsWith('--listings='))?.split('=')[1] ?? '20', 10));
const ATTEMPTS = Math.max(1, parseInt(process.argv.find((a) => a.startsWith('--attempts='))?.split('=')[1] ?? '1000', 10));
const SEED_LISTING = process.argv.find((a) => a.startsWith('--seed='))?.split('=')[1];

if (!CONVEX_URL) {
  console.error('CONVEX_URL is required (target deployment).');
  process.exit(2);
}

const client = new ConvexHttpClient(CONVEX_URL);

const CHECK_IN = '2031-01-10';
const CHECK_OUT = '2031-01-13'; // 3 contested nights — maximum contention

async function resolveListings() {
  if (SEED_LISTING) return [SEED_LISTING];
  if (!SESSION_TOKEN) {
    console.error('Provide --seed=<listingId> or SESSION_TOKEN so the harness can read the firm listings.');
    process.exit(2);
  }
  const listings = await client.query('shortletListings:getListings', { sessionToken: SESSION_TOKEN });
  const published = listings.filter((l) => l.status === 'published').slice(0, LISTINGS);
  if (published.length === 0) throw new Error('No published listings on the target deployment.');
  return published.map((l) => l._id);
}

async function main() {
  const listingIds = await resolveListings();
  // Run-unique idempotency keys: a rerun must never collide with dead holds
  // from a previous round (G4 round 2026-12-22: fixed keys made reruns count
  // replayed RELEASED holds as winners — that product defect is now fixed in
  // the backend too, but the harness keys stay run-unique by design).
  const RUN_STAMP = Date.now();
  const keyFor = (i) => `g4-${RUN_STAMP}-${i}`;
  console.log(`G4 harness: ${ATTEMPTS} concurrent holds over ${listingIds.length} listings, nights ${CHECK_IN}..${CHECK_OUT}`);

  const jobs = [];
  for (let i = 0; i < ATTEMPTS; i++) {
    const listingId = listingIds[i % listingIds.length];
    jobs.push(
      client
        .mutation('shortletPublicBooking:publicHold', {
          listingId,
          checkIn: CHECK_IN,
          checkOut: CHECK_OUT,
          guests: 2,
          guestEmail: `load${i}@g4.test`,
          idempotencyKey: keyFor(i),
          clientKey: `g4-${RUN_STAMP}-${i % 64}`,
        })
        .then((r) => ({ ok: true, listingId, holdId: r.holdId, replay: r.replay === true }))
        .catch((e) => ({ ok: false, listingId, message: String(e?.message ?? e) }))
    );
  }

  const results = await Promise.all(jobs);
  const winners = results.filter((r) => r.ok);
  const newWinners = winners.filter((r) => !r.replay);
  const replayWinners = winners.filter((r) => r.replay);
  const losers = results.filter((r) => !r.ok);
  const badLosers = losers.filter((r) => !/NIGHT_UNAVAILABLE|RATE_LIMITED/.test(r.message));
  const winnersByListing = new Map();
  for (const w of newWinners) winnersByListing.set(String(w.listingId), (winnersByListing.get(String(w.listingId)) ?? 0) + 1);
  const doubleBooked = [...winnersByListing.entries()].filter(([, n]) => n > 1);

  // Night-ownership verification: every listing with a new winner must show
  // the contested nights as HELD (occupied inventory), before any release.
  const nightChecks = [];
  for (const listingId of listingIds) {
    const nights = await client.query('shortletPublicBooking:getPublicAvailability', {
      listingId, from: CHECK_IN, to: CHECK_OUT,
    });
    const states = nights.map((n) => n.state).join(',');
    const expected = Array.from({ length: nights.length }, () => 'held').join(',');
    nightChecks.push({ listingId: String(listingId), states, ok: states === expected });
  }

  const summary = {
    attempts: ATTEMPTS,
    listings: listingIds.length,
    winners: winners.length,
    newWinners: newWinners.length,
    replayWinners: replayWinners.length,
    losers: losers.length,
    losersWithUnexpectedErrors: badLosers.length,
    doubleBooked,
    listingsMissingHeldNights: nightChecks.filter((c) => !c.ok).length,
    verdict: doubleBooked.length === 0 && badLosers.length === 0 && replayWinners.length === 0 && nightChecks.filter((c) => !c.ok).length === 0 && newWinners.length === winnersByListing.size ? 'PASS' : 'FAIL',
    runAt: new Date().toISOString(),
    deployment: CONVEX_URL,
  };
  console.log(JSON.stringify(summary, null, 2));

  // Release the winning holds so the environment is reusable.
  if (SESSION_TOKEN) {
    for (const w of winners) {
      await client.mutation('shortletHolds:releaseHold', { sessionToken: SESSION_TOKEN, holdId: w.holdId }).catch(() => {});
    }
  }
  process.exit(summary.verdict === 'PASS' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
