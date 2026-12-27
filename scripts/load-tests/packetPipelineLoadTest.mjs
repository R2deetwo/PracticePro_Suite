#!/usr/bin/env node
/**
 * packetPipelineLoadTest.mjs — PACKET ENGINE LOAD/STRESS HARNESS (2026-12-27).
 *
 * Exercises the SERVER side of the document-package engine (convex/packetJobs.ts)
 * the way a burst of real "Draft all" runs would: concurrent idempotent
 * get-or-create, a full state-machine walk, retry-only-failed, cancellation
 * with preserved outputs, stale-callback protection and bounded reads.
 *
 * PASS CONDITIONS (all must hold):
 *   A  Idempotency — N concurrent getOrCreate calls for the SAME
 *      (firmId, jobId) converge on ONE job row; exactly one reports created=true.
 *   B  State machine — concurrent per-doc transitions land the job at
 *      `completed` with completedDocs === totalDocs; every doc ends `ready`.
 *   C  Retry-only-failed — a single failed doc yields `partially_completed`;
 *      re-queueing JUST that doc and completing it returns the job to
 *      `completed`; the ready docs are never re-run (their ledger rows keep
 *      their original ready status — visible via getPacketJob).
 *   D  Cancellation preserves outputs — cancel a mixed job: status
 *      `cancelled`, completedDocs unchanged, non-terminal rows cancelled;
 *      further outcome writes on the cancelled job are REJECTED.
 *   E  Stale-callback protection — a write on an already-terminal doc with a
 *      different status is rejected (reason `already_terminal`).
 *   F  Bounded reads — listRecentPacketJobs returns at most 50 rows.
 *   G  Resource boundedness — the harness process RSS growth stays under 256 MB
 *      (the registry is metadata-only; nothing here accumulates content).
 *
 * ⚠️ Like shortletHoldConcurrency.mjs, this harness is FAIL-CLOSED: it refuses
 * to run without an explicit target and a test-session bearer. It must be run
 * against a REPRESENTATIVE deployment (staging or the demo firm on the
 * production backend) — never silently against production with real firms.
 *
 * Usage:
 *   CONVEX_URL=https://curious-warthog-757.convex.cloud \
 *   SESSION_TOKEN=<bearer of a test/demo user> \
 *   node scripts/load-tests/packetPipelineLoadTest.mjs [--docs=4] [--callers=8]
 *
 * Output: human log + a final JSON summary (machine-readable) on stdout.
 * Exit codes: 0 = all phases passed, 1 = violation, 2 = setup error.
 */

import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.CONVEX_URL || process.env.VITE_CONVEX_URL;
const SESSION_TOKEN = process.env.SESSION_TOKEN;
const DOCS = Math.max(2, Math.min(parseInt(process.argv.find((a) => a.startsWith('--docs='))?.split('=')[1] ?? '4', 10), 12));
const CALLERS = Math.max(2, Math.min(parseInt(process.argv.find((a) => a.startsWith('--callers='))?.split('=')[1] ?? '8', 10), 24));

if (!CONVEX_URL) {
  console.error('CONVEX_URL is required (target deployment).');
  process.exit(2);
}
if (!SESSION_TOKEN) {
  console.error('SESSION_TOKEN is required (a bearer of the TEST/DEMO user). Refusing to run unauthenticated.');
  process.exit(2);
}

const runTag = `loadtest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const client = new ConvexHttpClient(CONVEX_URL);
const results = [];
const rssAt = () => process.memoryUsage().rss;
const rssStart = rssAt();

function record(phase, pass, detail) {
  results.push({ phase, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${phase} — ${detail}`);
}

const doc = (i) => ({ docKey: `loadtest-doc-${i}`, name: `Load Test Document ${i + 1}` });

// ─── A. Idempotency: concurrent get-or-create converge on one row ──────────
const jobIdA = `${runTag}-a`;
const docsA = Array.from({ length: DOCS }, (_, i) => doc(i));
const created = await Promise.all(
  Array.from({ length: CALLERS }, () =>
    client.mutation('packetJobs:getOrCreatePacketJob', {
      jobId: jobIdA,
      jobTitle: `Load test packet ${runTag}`,
      documents: docsA,
      sessionToken: SESSION_TOKEN,
    }),
  ),
);
const idsA = new Set(created.map((r) => r?.job?._id));
const createdTrue = created.filter((r) => r?.created === true).length;
record('A.idempotency-single-row', idsA.size === 1, `distinct job ids=${idsA.size} (expect 1)`);
record('A.idempotency-created-once', createdTrue === 1, `created=true count=${createdTrue} (expect 1)`);
const jobA = created[0]?.job;

// ─── B. State machine: concurrent walk to completed ────────────────────────
const jobIdB = `${runTag}-b`;
const docsB = Array.from({ length: DOCS }, (_, i) => doc(i));
await client.mutation('packetJobs:getOrCreatePacketJob', {
  jobId: jobIdB, jobTitle: `Load test B ${runTag}`, documents: docsB, sessionToken: SESSION_TOKEN,
});
// Two-wide scheduler on the ledger (mirrors the client engine's 2-worker budget).
let cursor = 0;
const worker = async () => {
  while (cursor < DOCS) {
    const i = cursor++;
    await client.mutation('packetJobs:recordPacketDocOutcome', {
      jobId: jobIdB, docKey: docsB[i].docKey, status: 'processing', sessionToken: SESSION_TOKEN,
    });
    await client.mutation('packetJobs:recordPacketDocOutcome', {
      jobId: jobIdB, docKey: docsB[i].docKey, status: 'ready', sessionToken: SESSION_TOKEN,
    });
  }
};
await Promise.all(Array.from({ length: 2 }, () => worker()));
const jobB = await client.query('packetJobs:getPacketJob', { jobId: jobIdB, sessionToken: SESSION_TOKEN });
const allReadyB = (jobB?.documents ?? []).every((d) => d.status === 'ready');
record('B.state-machine-completed', jobB?.status === 'completed', `status=${jobB?.status}`);
record('B.all-docs-ready', allReadyB, `docs ready=${jobB?.documents?.filter((d) => d.status === 'ready').length}/${DOCS}`);
record('B.completedDocs-count', jobB?.completedDocs === DOCS, `completedDocs=${jobB?.completedDocs} (expect ${DOCS})`);

// ─── C. Retry-only-failed ──────────────────────────────────────────────────
const jobIdC = `${runTag}-c`;
const docsC = Array.from({ length: Math.max(3, DOCS) }, (_, i) => doc(i));
await client.mutation('packetJobs:getOrCreatePacketJob', {
  jobId: jobIdC, jobTitle: `Load test C ${runTag}`, documents: docsC, sessionToken: SESSION_TOKEN,
});
for (let i = 0; i < docsC.length - 1; i++) {
  await client.mutation('packetJobs:recordPacketDocOutcome', {
    jobId: jobIdC, docKey: docsC[i].docKey, status: 'ready', sessionToken: SESSION_TOKEN,
  });
}
await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdC, docKey: docsC[docsC.length - 1].docKey, status: 'failed', error: 'load-test simulated failure', sessionToken: SESSION_TOKEN,
});
const partial = await client.query('packetJobs:getPacketJob', { jobId: jobIdC, sessionToken: SESSION_TOKEN });
record('C.partially-completed', partial?.status === 'partially_completed', `status=${partial?.status}`);
// Retry ONLY the failed doc.
await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdC, docKey: docsC[docsC.length - 1].docKey, status: 'queued', sessionToken: SESSION_TOKEN,
});
await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdC, docKey: docsC[docsC.length - 1].docKey, status: 'processing', sessionToken: SESSION_TOKEN,
});
await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdC, docKey: docsC[docsC.length - 1].docKey, status: 'ready', sessionToken: SESSION_TOKEN,
});
const recovered = await client.query('packetJobs:getPacketJob', { jobId: jobIdC, sessionToken: SESSION_TOKEN });
record('C.retry-completes-job', recovered?.status === 'completed', `status after retry=${recovered?.status}`);

// ─── D. Cancellation preserves outputs ─────────────────────────────────────
const jobIdD = `${runTag}-d`;
const docsD = Array.from({ length: 3 }, (_, i) => doc(i));
await client.mutation('packetJobs:getOrCreatePacketJob', {
  jobId: jobIdD, jobTitle: `Load test D ${runTag}`, documents: docsD, sessionToken: SESSION_TOKEN,
});
await client.mutation('packetJobs:recordPacketDocOutcome', { jobId: jobIdD, docKey: docsD[0].docKey, status: 'ready', sessionToken: SESSION_TOKEN });
const cancelled = await client.mutation('packetJobs:cancelPacketJob', { jobId: jobIdD, sessionToken: SESSION_TOKEN });
const jobD = await client.query('packetJobs:getPacketJob', { jobId: jobIdD, sessionToken: SESSION_TOKEN });
record('D.cancel-status', jobD?.status === 'cancelled' && cancelled?.status === 'cancelled', `status=${jobD?.status}`);
record('D.cancel-preserves-output', jobD?.completedDocs === 1 && jobD?.documents?.[0]?.status === 'ready', `completedDocs=${jobD?.completedDocs} (expect 1)`);
record(
  'D.cancelled-rows-marked',
  jobD?.documents?.slice(1).every((d) => d.status === 'cancelled'),
  `non-terminal rows cancelled=${jobD?.documents?.slice(1).every((d) => d.status === 'cancelled')}`,
);
const rejectedWrite = await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdD, docKey: docsD[1].docKey, status: 'processing', sessionToken: SESSION_TOKEN,
});
record('D.writes-rejected-after-cancel', rejectedWrite?.accepted === false, `accepted=${rejectedWrite?.accepted}`);

// ─── E. Stale-callback protection ──────────────────────────────────────────
const stale = await client.mutation('packetJobs:recordPacketDocOutcome', {
  jobId: jobIdB, docKey: docsB[0].docKey, status: 'processing', sessionToken: SESSION_TOKEN,
});
record('E.stale-callback-rejected', stale?.accepted === false && stale?.reason === 'already_terminal', `reason=${stale?.reason}`);

// ─── F. Bounded reads ──────────────────────────────────────────────────────
const recent = await client.query('packetJobs:listRecentPacketJobs', { limit: 50, sessionToken: SESSION_TOKEN });
record('F.bounded-list', Array.isArray(recent) && recent.length <= 50, `rows=${recent?.length} (cap 50)`);

// ─── G. Resource boundedness of the HARNESS itself ─────────────────────────
const rssEnd = rssAt();
const growthMb = (rssEnd - rssStart) / (1024 * 1024);
record('G.rss-growth-bounded', growthMb < 256, `rss growth=${growthMb.toFixed(1)} MB (cap 256)`);

const summary = {
  harness: 'packetPipelineLoadTest.mjs',
  runTag,
  target: CONVEX_URL,
  docs: DOCS,
  callers: CALLERS,
  rssStartMb: +(rssStart / 1048576).toFixed(1),
  rssEndMb: +(rssEnd / 1048576).toFixed(1),
  passed: results.filter((r) => r.pass).length,
  failed: results.filter((r) => !r.pass).length,
  results,
};
console.log('\n=== SUMMARY (machine-readable) ===');
console.log(JSON.stringify(summary, null, 2));
client.close();
process.exit(summary.failed === 0 ? 0 : 1);
