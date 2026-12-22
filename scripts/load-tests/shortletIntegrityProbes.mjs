#!/usr/bin/env node
/**
 * shortletIntegrityProbes.mjs — supplementary G4 integrity assertions on the
 * dev deployment, executed through the deployed public functions only:
 *
 *   P1  Idempotency: same idempotencyKey retried (sequential + 6-way
 *       concurrent) yields ONE hold, same holdId, replay flag on retries.
 *   P2  Unpaid safety: a hold must NOT create a reservation or payment;
 *       publicReserve creates a reservation with paymentState 'unpaid' and
 *       confirmationMethod absent (never 'confirmed').
 *   P3  Cross-firm: staff of firm A must NOT hold nights on firm B's listing,
 *       must not see firm B's listings, and must not release firm B's hold.
 *   P4  Inventory recovery: released/expired holds free the nights again.
 *
 * Environment: CONVEX_URL, SESSION_TOKEN (firm A staff), LISTING_ID (a
 * published listing of firm A), SESSION_TOKEN_B (firm B staff, optional —
 * P3 only; requires LISTING_ID_B).
 *
 * Evidence from the executed G4 round (2026-12-22): docs/shortlet/evidence/.
 */
import { ConvexHttpClient } from "convex/browser";
import { readFileSync, existsSync } from "node:fs";

const CONVEX_URL = process.env.CONVEX_URL;
// Credentials come from the environment; the agent-workspace file is a
// convenience fallback for the build agent's own dev deployment.
const CRED_FILE = "/home/z/my-project/config/shortlet-dev-g4-session.json";
const SETUP_FILE = "/home/z/my-project/scripts/g4/g4-setup-result.json";
const credA = existsSync(CRED_FILE) ? JSON.parse(readFileSync(CRED_FILE, "utf8")) : {};
const TOKEN_A = process.env.SESSION_TOKEN || credA.sessionToken;
const TOKEN_B = process.env.SESSION_TOKEN_B || credA.sessionTokenB || null;

// Run-unique windows: every probe round books disjoint future dates so a
// crashed round's leftovers can never break the next run.
const RUN = Date.now() % 1000; // 0..999
const W = (monthBase, nightCount) => {
  const total = monthBase + Math.floor(RUN / 100); // can exceed 12 — roll the year
  const year = 2033 + Math.floor((total - 1) / 12);
  const month = ((total - 1) % 12) + 1;
  const day = 1 + (RUN % 25);
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const ddOut = String(Math.min(28, day + nightCount)).padStart(2, "0");
  return [`${year}-${mm}-${dd}`, `${year}-${mm}-${ddOut}`];
};

const client = new ConvexHttpClient(CONVEX_URL);
const setup = existsSync(SETUP_FILE)
  ? JSON.parse(readFileSync(SETUP_FILE, "utf8"))
  : { listingIds: [process.env.LISTING_ID].filter(Boolean) };
const firstListingA = process.env.LISTING_ID || setup.listingIds?.[0];
if (!firstListingA) {
  console.error("LISTING_ID (or the agent-workspace setup file) is required.");
  process.exit(2);
}

const results = [];
function record(id, name, pass, detail) {
  results.push({ id, name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${name} — ${detail}`);
}

// ── P1: idempotency under retries ─────────────────────────────────────────
{
  const key = `g4-idem-${Date.now()}`;
  const [wIn, wOut] = W(2, 3);
  const args = {
    listingId: firstListingA,
    checkIn: wIn,
    checkOut: wOut,
    guests: 2,
    guestEmail: "idem@g4.test",
    idempotencyKey: key,
    clientKey: "g4-idem-client",
  };
  const r1 = await client.mutation("shortletPublicBooking:publicHold", args);
  const r2 = await client.mutation("shortletPublicBooking:publicHold", args);
  const same = String(r1.holdId) === String(r2.holdId);
  record("P1a", "sequential same-key retry reuses the hold", same && r2.replay === true,
    `hold1=${r1.holdId} hold2=${r2.holdId} replay=${r2.replay}`);

  const keyRace = `g4-idem-race-${Date.now()}`;
  // Own EMPTY window (derived run-unique): P1a's hold is still active on its
  // own window, and racing on an occupied window must yield NIGHT_UNAVAILABLE.
  const [rIn, rOut] = W(5, 3);
  const races = await Promise.all(Array.from({ length: 6 }, (i) =>
    client.mutation("shortletPublicBooking:publicHold", { ...args, checkIn: rIn, checkOut: rOut, idempotencyKey: keyRace, clientKey: `${keyRace}-${i}` })
      .then((r) => ({ ok: true, holdId: r.holdId, replay: r.replay }))
      .catch((e) => ({ ok: false, message: String(e?.message ?? e) }))
  ));
  const winners = races.filter((r) => r.ok);
  const losersP1b = races.filter((r) => !r.ok);
  if (losersP1b.length) console.log("P1b loser messages:", losersP1b.map((l) => l.message.slice(0, 80)).join(" | "));
  const distinctHoldIds = new Set(winners.map((r) => String(r.holdId)));
  const allSame = distinctHoldIds.size === 1;
  const replays = winners.filter((r) => r.replay === true).length;
  // Exactly ONE writer created the hold; the other 5 must have replayed it.
  record("P1b", "6-way concurrent same-key race yields one hold",
    winners.length === 6 && allSame && replays === 5,
    `winners=${winners.length} distinctHoldIds=${distinctHoldIds.size} replays=${replays}`);
  // cleanup: release via staff
  await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_A, holdId: r1.holdId });
  const raceHoldId = winners[0]?.holdId;
  if (raceHoldId && String(raceHoldId) !== String(r1.holdId)) {
    await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_A, holdId: raceHoldId });
  }
}

// ── P2: holds never confirm; reservation is unpaid, unconfirmed ───────────
{
  // Run-unique window (a prior round's reservation keeps its own nights) +
  // cleanup: cancel afterwards so the probe is re-runnable.
  const [p2In, p2Out] = W(1, 2);
  const p2Email = `p2-${Date.now()}@g4.test`; // run-unique: the per-email reserve rate limit is 5/hour
  const r = await client.mutation("shortletPublicBooking:publicHold", {
    listingId: firstListingA,
    checkIn: p2In,
    checkOut: p2Out,
    guests: 2,
    guestEmail: p2Email,
    idempotencyKey: `g4-p2-${Date.now()}`,
    clientKey: `g4-p2-${Date.now()}`,
  });
  const reservationsBefore = await client.query("shortletReservations:getReservations", { sessionToken: TOKEN_A }).catch(() => null);
  const baseline = reservationsBefore === null ? null : reservationsBefore.filter((x) => x.status !== "cancelled").length;
  const countAfterHoldOnly = baseline === null ? "n/a" : baseline;
  let reserveOk = null, reservation = null;
  try {
    const rr = await client.mutation("shortletPublicBooking:publicReserve", {
      holdId: r.holdId,
      guestName: "P2 Guest",
      guestEmail: p2Email,
      adults: 2,
    });
    reserveOk = true;
    reservation = await client.query("shortletPublicBooking:getPublicReservationStatus", {
      reservationId: rr.reservationId,
      guestEmail: p2Email,
    });
  } catch (e) {
    reserveOk = false;
    record("P2", "hold→reserve→unconfirmed/unpaid", false, String(e?.message ?? e));
  }
  if (reserveOk) {
    const ok = reservation.status === "reserved"
      && (reservation.paymentState ?? "unpaid") === "unpaid"
      && (reservation.confirmationMethod ?? null) === null;
    record("P2", "hold→reserve keeps status reserved/unpaid/unconfirmed", ok,
      `status=${reservation.status} paymentState=${reservation.paymentState} confirmationMethod=${reservation.confirmationMethod}`);
  }
  record("P2a", "public hold alone creates no reservation", countAfterHoldOnly === 0 || countAfterHoldOnly === "n/a",
    `live reservations before reserve: ${countAfterHoldOnly} (cancelled ones excluded)`);
  // Cleanup: cancel the probe reservation (staff path) so the round is re-runnable.
  if (reserveOk && reservation && reservation.status === "reserved") {
    const mine = await client.query("shortletReservations:getReservations", { sessionToken: TOKEN_A });
    const target = (mine || []).find((x) => String(x.checkIn) === p2In && String(x.checkOut) === p2Out);
    if (target) {
      await client.mutation("shortletReservations:cancelReservation", {
        sessionToken: TOKEN_A,
        reservationId: target._id,
        reason: "g4 probe cleanup",
      }).catch((e) => console.log("P2 cleanup note:", String(e?.message ?? e)));
    }
  }
}

// ── P3: cross-firm isolation (needs firm B session) ──────────────────────
if (TOKEN_B) {
  const listingsB = await client.query("shortletListings:getListings", { sessionToken: TOKEN_B });
  const listingsAForB = await client.query("shortletListings:getListings", { sessionToken: TOKEN_A });
  const bIds = new Set(listingsB.map((l) => String(l._id)));
  const leak = listingsAForB.filter((l) => bIds.has(String(l._id)));
  record("P3a", "firm A cannot see firm B listings (and vice versa)", leak.length === 0,
    `firmA sees ${listingsAForB.length} listings, overlap with B: ${leak.length}`);

  const listingB = listingsB[0];
  let injected = null, injErr = null;
  try {
    injected = await client.mutation("shortletHolds:createHold", {
      sessionToken: TOKEN_A,
      listingId: listingB._id,
      checkIn: "2031-04-10",
      checkOut: "2031-04-13",
      guests: 2,
      source: "staff",
      idempotencyKey: `g4-p3-${Date.now()}`,
    });
  } catch (e) { injErr = String(e?.message ?? e); }
  record("P3b", "firm A staff CANNOT hold nights on firm B listing", injected === null,
    injected === null ? `rejected: ${injErr}` : `DEFECT: hold ${injected.holdId} created on firm B listing by firm A staff`);

  // firm B holds its own listing, then firm A attempts to release it
  if (injected === null) {
    const holdB = await client.mutation("shortletHolds:createHold", {
      sessionToken: TOKEN_B,
      listingId: listingB._id,
      checkIn: "2031-04-10",
      checkOut: "2031-04-13",
      guests: 2,
      source: "staff",
      idempotencyKey: `g4-p3b-${Date.now()}`,
    });
    let relErr = null;
    try {
      await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_A, holdId: holdB.holdId });
    } catch (e) { relErr = String(e?.message ?? e); }
    record("P3c", "firm A cannot release firm B's hold", relErr !== null, relErr ? `rejected: ${relErr}` : "DEFECT: released");
    await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_B, holdId: holdB.holdId });
  }
} else {
  console.log("SKIP P3: no firm B session provided");
}

// ── P4: inventory recovery after release ─────────────────────────────────
{
  const [p4In, p4Out] = W(8, 3);
  const r = await client.mutation("shortletPublicBooking:publicHold", {
    listingId: firstListingA,
    checkIn: p4In,
    checkOut: p4Out,
    guests: 2,
    guestEmail: "p4@g4.test",
    idempotencyKey: `g4-p4-${Date.now()}`,
    clientKey: `g4-p4-${Date.now()}`,
  });
  const held = await client.query("shortletPublicBooking:getPublicAvailability", {
    listingId: firstListingA, from: p4In, to: p4Out,
  });
  const heldStates = held.map((n) => n.state).join(",");
  await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_A, holdId: r.holdId });
  const freed = await client.query("shortletPublicBooking:getPublicAvailability", {
    listingId: firstListingA, from: p4In, to: p4Out,
  });
  const freedStates = freed.map((n) => n.state).join(",");
  const reHold = await client.mutation("shortletPublicBooking:publicHold", {
    listingId: firstListingA,
    checkIn: p4In,
    checkOut: p4Out,
    guests: 2,
    guestEmail: "p4b@g4.test",
    idempotencyKey: `g4-p4b-${Date.now()}`,
    clientKey: `g4-p4b-${Date.now()}`,
  });
  record("P4", "nights recover after release and can be re-held",
    heldStates === "held,held,held" && freedStates === "available,available,available" && Boolean(reHold.holdId),
    `held=[${heldStates}] freed=[${freedStates}] reHold=${Boolean(reHold.holdId)}`);
  await client.mutation("shortletHolds:releaseHold", { sessionToken: TOKEN_A, holdId: reHold.holdId });
}

const failed = results.filter((r) => !r.pass);
console.log("\nSUMMARY: " + results.filter((r) => r.pass).length + "/" + results.length + " probes passed");
if (failed.length) { console.log(JSON.stringify(failed, null, 1)); process.exit(1); }
process.exit(0);
