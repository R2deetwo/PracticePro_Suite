# Offline-First Architecture

> Audience: developers. This is the implementation record of the
> Offline-First Transformation round (owner brief, 2026-12-21) — what is
> durable, what is honest, and where the boundaries are. The user-facing
> explanations live in the sync status pill; there is no settings sprawl.

## The one-paragraph model

PracticePro keeps a **durable local copy** of the workspace (IndexedDB,
`practicepro_local`), **queues every offline change** with a per-operation
state machine, **replays them** on reconnect through the existing Convex
mutations with fresh credentials, and **never silently drops or overwrites**
anything. The PWA additionally caches the static application shell so a cold
start without network still boots the app. Android APKs package their shell
inside the WebView (Capacitor) and skip the service worker entirely.

## Components

| Module | Role |
| --- | --- |
| `src/services/offline/localDatabase.ts` | General-purpose IndexedDB layer: snapshots, durable mutation queue, conflict records, offline documents, meta. Schema versioned (`LOCAL_DB_VERSION`) through the version-keyed, ADDITIVE `LOCAL_MIGRATIONS` registry (see Schema migrations); firm-scoped keys; sign-out purge. |
| `src/services/offline/syncPolicy.ts` | Pure decision core: op states, error classification (network / unauthenticated / permanent), exponential backoff + dead-letter, credential sanitization, conflict rule, offline-access staleness. All unit-tested without a browser. |
| `src/hooks/useOfflineQueue.ts` | The durable queue. Same registry + single-flight replay lock as before; now IndexedDB-backed with a localStorage mirror, op states, backoff, dead-letter review, requiresAuth parking, conflict gating, cross-tab Web Lock. |
| `src/utils/offlineBoot.ts` | Boot grace + cached user (unchanged) + the DURABLE appState snapshot (`writeAppStateCacheDurable` / `readCachedAppStateDurable`): IDB authoritative, localStorage legacy mirror, fresher-wins at hydration. |
| `src/contexts/DataProvider.tsx` | Offline write path (Task 62, extended): queues with `baseUpdatedAt` + `localBefore`, registers the conflict resolver, writes the durable snapshot online AND offline. |
| `public/sw.js` + `src/utils/serviceWorkerRegistration.ts` + `vite.plugins.ts` (`precacheManifestPlugin`) | PWA offline shell. The build emits `dist/precachemanifest.js` (EVERY emitted asset incl. lazy chunks + public static files); the worker primes all of it at install and re-primes on every deployment (per-build marker in `sw.js`). Shell cache served first for static assets, network-first navigations with cached-shell fallback, `version.json` network-first. **Never touches cross-origin traffic** — no authenticated API response is ever cached. |
| `src/hooks/useProductSurfaceAccess.ts` + `src/components/ProductSurfaceGate.tsx` | The product surface gate. While the auth layer serves the offline-cached user (device offline OR a `connected but dead` network — Stage 1, 2026-12-30) the gate applies the offline rules (last server verdict → the cached user's product) instead of escalating to `Couldn't verify access`; a live server verdict always wins once Convex answers. |
| `src/components/auth/ConnectionStatus.tsx` | The status pill: Online / Syncing (n) / Offline (n queued) / "n need attention" + the compact review popover (conflicts: Apply mine / Keep theirs; dead-letter: Retry / Discard; sign-in-required notice). |

## Operation states (the honest vocabulary)

`pending` (saved locally, waiting) → `syncing` → `done` (purged after a
short dedup window) — or:

- `failed` — retryable (backoff 30s → 10m) or **requiresAuth** (expired
  session; resumes at next sign-in; never dead-letters, never drops).
- `dead` — permanent rejection or 8 exhausted retries. **Parked, not
  dropped** — the old code deleted validation failures with a toast.
- `conflict` — a concurrent server write was detected; both versions are
  preserved in the conflict store until a human chooses.

The user-facing labels live in `QUEUE_STATUS_LABEL` — the pill and the
popover speak only those words.

## Mutation coverage (Part D1/D3) — the matrix

`scripts/offline_audit.py` reads the queue registry live and classifies EVERY
Convex call site in `src/` against the Part-D3 classes; the matrix is
regenerated into `docs/offline-mutation-coverage.md` and the gate
(`--fail-unclassified`) runs inside `npm run lint`, so a new write path cannot
land without a reviewed decision. Current state: **591 sites in 177 files** —
QUEUED 48 (19 registered names reached through the offline write path),
REGISTERED_DIRECT 0, CONDITIONAL 141 (core domain records — queueable ONLY with
a stable idempotency key for creates or the base `updatedAt` for updates plus
conflict detection: the explicit wiring backlog), PRIVILEGED 48, CONNECTIVITY
85, ONLINE_ONLY 193 (reviewed in `scripts/offline_mutation_policy.json` with a
reason per module/name/site — operator actions, identity, telemetry,
time-windowed visitor passes, financial workflow), UNCLASSIFIED 0, ACTION_READ
84. Two former direct sites: the dashboard's task completion is now queued
through `useOfflineQueue`; the shortlet onboarding's `updateItem` is a reviewed
online-only SITE decision (a connected onboarding flow).

**First CONDITIONAL modules wired (2027-01-02):** the Vega court process —
`recordApplication` / `updateApplicationStatus`, `recordCourtOrder` /
`updateOrderStatus`, `recordFeeEntry` / `markFeeEntryPaid`. Every hook
(`useApplications`, `useCourtOrders`, `useFees`) queues when offline: the
creates generate ONE idempotency key before queueing that rides the args AND
the queue row (reused across every retry; a caller's key is reused verbatim)
and the server dedupes on it; a record whose matter is still a pending create
depends on it; the status transitions carry no key because the server's
`fromStatus` stale-state guard rules at replay; `markFeeEntryPaid` leans on the
server's already-paid refusal. The court-order deadline is composed by the SAME
verbatim engine offline and online. The toasts say "saved offline — will
sync/record on reconnect", never that the record exists. Naira → kobo offline
as online. Proven through the real hooks in
`tests/unit/offlineCourtProcessWiring.test.tsx` (9 cases).

What this does NOT say: a CONDITIONAL name is not queueable yet. Wiring one
means: a stable idempotency key (creates) or `baseUpdatedAt` + `localBefore`
(updates), the conflict resolver, a test, and registration in
`MUTATION_NAMES` — and the server must dedupe/revision-check accordingly.

## Synchronisation lifecycle (reconnect → replay)

The replay loop lives in `src/hooks/useOfflineQueue.ts` and is driven by the
browser `online` event, a 30 s tick, visibility changes and the user's **Sync
Now** (manual / low-data modes wait for it). Single-flight in-tab lock, a
cross-tab Web Lock, and a merge-back that preserves items appended mid-replay.

1. **Reachability before attempts (Part E1, 2027-01-01).** `navigator.onLine`
   and the `online` event fire before the Convex WebSocket has re-established
   — and on a "connected but dead" network they lie. Every replay first awaits
   one cheap public query (`bundleMeta:getDeployedBundle`, 6 s budget). While
   the backend is unreachable NO queued item spends an attempt: one deferred
   retry is scheduled after 15 s and the regular triggers keep applying.
2. **Dependency order (Part D2).** Items replay FIFO by creation time
   (`orderReplayable`). An item carrying `dependsOn` (a queue item id) waits —
   without burning an attempt — until its dependency is done; a dependency
   that dead-lettered or conflicted parks the dependent for attention
   (`dependencyVerdict`: go / wait / park). The durable rows carry
   `dependsOn` and `idempotencyKey` (additive fields; schema version 1).
   **The first producer:** DataProvider's offline `updateItem`/`deleteItem`
   look up the still-pending `createItem` of the same record
   (`findPendingCreateDependency`) and depend on it — an edit of a record
   the server has not yet received can never dead-letter on a missing row.
   The court-process creates depend on their matter's create the same way.
   **Staged document uploads** (Part F) flush AFTER the mutation replay of a
   pass, so a parent create lands first; a staged document whose parent is still
   a pending create waits for a later pass.
3. **Stable idempotency keys (Part D4).** `recordTrustTransaction` and
   `collectRentPayment` — the server functions that dedupe on
   `idempotencyKey` by returning the original transaction — replay with the
   caller's key or `offline:<item id>`, reused across every retry, so a
   mid-replay reload or a reconnect can never double-book. Add a name to
   `IDEMPOTENCY_SAFE_MUTATIONS` only when the server function rejects a
   repeated key by returning the original.
4. **Server-side conditional writes (Part E2).** `updateItem` always refused
   to overwrite a newer revision when the caller stated `expectedUpdatedAt`;
   the two dedicated task mutations now run the same guard
   (`convex/taskRevision.ts → assertTaskRevision`) before patching, and the
   queue passes `baseUpdatedAt` for every revision-checked name
   (`REVISION_CHECKED_MUTATIONS`); `useTasks` and the dashboard attach the
   row's revision + pre-edit row to queued task writes. A concurrent change
   is a CONFLICT error for review — never a silent last-write-wins.
   **Tenancy lifecycle (2027-01-02):** `renewTenancy`, `endTenancy` and
   `transferTenant` had ONLY status guards (`status === "active"`, "already
   ended") — a queued renew replayed after a colleague's concurrent change
   would silently overwrite their lease terms. All three now take
   `expectedUpdatedAt` and run the ONE shared guard (`convex/rowRevision.ts`,
   `assertRowRevision("tenancy", …)`) after the status check and before any
   write; `TenancyLifecyclePanel` passes the row the user actually saw
   (`tests/unit/tenancyRevisionGuard.test.ts`). OTHER consequential updates
   (ledger entries, properties…) still have no server-side guard — the
   remaining Stage-4 work.
5. **States.** pending → syncing → done (purged after a short dedup window);
   network failure → failed with exponential backoff, 8 attempts → dead-letter
   for review; expired session → parked (`requiresAuth`) until sign-in;
   a concurrent server write → conflict (both versions preserved for review).
   `applyServerVerdict` keeps the earlier attempt from overwriting the latest
   outcome.

## Documents and attachments (Part F)

A document is offline-available only when its bytes are on the device.
`src/services/offline/offlineDocuments.ts` stages a binary for upload:
`stageDocumentForUpload` persists the bytes with a SHA-256 checksum, size,
MIME type and the PARENT record it belongs to (duplicate prevention by
documentId — re-staging replaces the body); `verifyStagedDocument` reports
integrity AND presence honestly (missing body / missing record / checksum
mismatch / no checksum); `markStagedUploadStatus` persists every transition
(staged → uploading → failed | synced, with attempts and the error) so a
restart resumes the recorded truth; `removeStagedUpload` only ever removes a
SYNCED upload. Anything not yet `synced` is protected from cache eviction
(`pending_upload`). THE UPLOAD REPLAY (2027-01-02): once the device is online
(and past the backend reachability probe), each pending staged document is
uploaded by `uploadStagedDocumentOnce` — integrity first (a tampered or
missing body is FAILED for review and never uploaded), then `generateUploadUrl`
→ the bytes → `storageId`, then the record is committed through the ONE record
writer (DataProvider's generic `createItem` with `file.storageId`), then
`synced`. Idempotent: a synced row is never re-uploaded; a row another tab is
uploading is left alone; every transition is persisted, and a row left
`uploading` by a closed process is reset to `staged` on the next pass
(`resumeInterruptedUploads`). Known limit: a crash AFTER the storage POST but
BEFORE the commit can leave an orphan blob in storage on the retry (the record
is still committed once — by status). The storage URL is minted at upload time
with the current session and never persisted with the staged row. Capacitor
Filesystem for native attachment storage was not adopted (no measured need; one
store, no redundant systems). The existing `putOfflineDocument` text-document
cache (DraftPro/indexer bodies) is unchanged. **The first real producer
(2027-01-02): `LocalDocumentManager`** — copying a file to a matter while
offline now STAGES it on the device (bytes, checksum, the parent matter, the
document record to create) and says "saved on this device — it will be
uploaded to <matter> when you reconnect"; the replay uploads and commits it
once online, after the matter's own create if that is still pending. Online,
the copy path is unchanged.

## Storage management (Part H1)

`practicepro_local` is a cache, not a backup (Convex is authoritative; the
independent backup strategy is unchanged). `listDocumentUsage()` reports every
cached document with its size, last-access time and protection reason;
`evictDisposableDocuments({ maxBytes | fraction, protect })` performs
least-recently-used eviction over DISPOSABLE documents only. Never evicted:
pending mutations, conflicts, snapshots, a document with unsynchronised local
edits (`pendingEdits`), a document referenced by a still-pending queue
operation, and anything in the caller's `protect` set. `touchOfflineDocument`
is the LRU signal (advisory); `countLocalRecords()` is the honest per-store
record picture. The eviction policy is a library function today — no automatic
eviction runs yet (a product decision on cache limits is still open); the
`documents` store has no binary files staged in the current flows.

## Conflict policy

A queued `updateItem` replays only when the server row has not been written
since the local edit was made (`isConcurrentServerWrite`): server
`updatedAt` (server-owned, ISO string, normalized via `toEpochMs`) must not
exceed the queued edit's timestamp — unless the write is **our own replay**
(`ownReplayWindows`, 60s tolerance), which is what lets a user edit the same
row twice offline without self-conflicting.

On conflict: `localBefore` (pre-edit row) + `localEdit` (our payload) +
`serverAfter` (current server row) are stored together in `conflicts`, and
the review popover offers **Apply mine** (replays on top; their version
remains preserved in the record until the decision) or **Keep theirs**
(discards our edit — explicitly).

**Known limitation (documented honestly):** detection is client-side at
replay time and depends on the reactive server row having landed before the
replay fires. A concurrent external write that lands *during* the replay
window itself cannot be detected without server-side conditional writes —
that would require a backend change and is deliberately out of scope for
this round (no production database architecture changes).

## Security model (device storage)

- **No credentials at rest**: queue args pass `sanitizeQueueArgs` at queue
  time (strips `sessionToken`/`token`/`bearer*`/`api*key`/`password`/
  `access_token`/… recursively). Replay injects the CURRENT bearer.
- **Cached roles are demoted**: the offline fallback user demotes
  Admin/Founder → Lawyer (pre-existing, kept); privileged offline actions
  never trust the cached role.
- **Firm isolation**: every store is keyed/indexed by firmId; readers filter
  by the firm of the signed-in user. A mismatched snapshot is never served.
- **Sign-out purge**: `purgeAllLocalData()` clears snapshots, queue,
  conflicts, offline documents, meta AND the legacy localStorage mirrors.
  **Voice pending recordings are deliberately kept** — they belong to the
  capture pipeline's never-lose-a-recording guarantee, carry no firm
  records, and only upload under the next valid session.
- **Offline-access expiry**: a data snapshot older than 14 days
  (`OFFLINE_ACCESS_MAX_AGE_MS`) is flagged stale (`isOfflineSnapshotStale`)
  — the policy is a notice, not a lockout; identity still requires the
  cached-user record and the server re-validates on reconnect.
- **Service worker never caches authenticated traffic**: only same-origin
  static shell assets. Cross-origin (Convex, payments, AI, Sentry) is never
  intercepted. Verified by `scripts/offline_shell_probe.mjs` (zero
  cross-origin entries in any cache after a full load).

## Schema migrations (IndexedDB `practicepro_local`)

`LOCAL_DB_VERSION` is 1; the five stores are `snapshots`, `queue`, `conflicts`,
`documents`, `meta` (indexes: queue `by_status`/`by_firm`/`by_timestamp`,
conflicts `by_firm`/`by_table_record`, documents `by_firm`). Upgrades run
through `LOCAL_MIGRATIONS` — a registry keyed by the TARGET version: step N
runs when an upgrade crosses from below N (a brand-new database starts at 0
and runs every step). Rules: additive only (never `deleteObjectStore`, never
a lower version), every existing record preserved (snapshots, queue rows,
conflicts, document blobs — an upgrade is never a reset), each step idempotent
on its own objects so an interrupted and re-run upgrade cannot throw on the
second pass. The starting version is read from the version-change EVENT
(`event.oldVersion`); `onblocked` (another tab holds the old version) rejects
the open and the next call retries. Pinned with real IndexedDB semantics in
`tests/unit/localDatabaseMigrations.test.ts` (fresh open, an upgrade across a
future version with data in every store, re-run idempotency).

## Boot coordinator and the product gate

The order in practice: cached/PWA shell → session + cached user (boot grace,
14 s web / 8 s native — instant when the device reports offline) → durable
IndexedDB snapshot rendered immediately (`readCachedAppStateDurable`, merged
over `EMPTY_APP_STATE` so a partial cache can never crash the shell) → cloud
connection in the background → merge. Two gates used to defeat this on a
"connected but dead" network: the product surface gate escalated its online
pending to `unavailable` after 8 s — before the 14 s boot grace had served the
cached user — and locked the cached workspace behind "Couldn't verify access".
Since 2026-12-30 the gate applies the offline rules whenever the auth layer is
serving the offline cache; the real cold-boot test below proves the sequence
end to end. The UI vocabulary (booting → restoring → offline workspace →
connecting → syncing → synced) lives in the existing ConnectionStatus pill;
offline now adds one reduced-motion-aware pulse on its dot — no banner, no
modal, no second status component.

## Service worker update model

A newly downloaded worker WAITS. No `skipWaiting` on our side, no forced
reload — the running page keeps its assets and the worker takes over on the
next natural reload. Pending offline work lives in IndexedDB, which cache
updates never touch. (`SKIP_WAITING` is honoured for future explicit flows.)
Every deployment installs a FRESH worker: the build appends a per-build marker
to `dist/sw.js` (otherwise the worker bytes never change and no update fires),
the install primes the new build's whole shell from the manifest and activate
prunes shell entries that are not in the current manifest — but never against
an UNKNOWN manifest (an empty set means "could not read the build", not
"everything is stale": 511 freshly primed entries were evicted that way on
2026-12-30 before the guard). `importScripts()` of the manifest is called
synchronously at the top of the install/activate handlers — Chromium rejects
it after an `await`, which stalled the install with nothing primed.

## Android APK

Registration is skipped on native (`isNativePlatform()`): the APK shell is
packaged (`webDir: dist/`). APK startup depends on no remote resource at
boot (fonts are self-hosted via @fontsource — pinned by unit tests); the
offline boot-grace path (cached user + cached appState + durable queue) is
the same code path as web.

## What still requires connectivity (be honest)

- Reading records never fetched before (no snapshot for the firm).
- Everything outside the 13 queued mutations (file uploads, real-time
  messaging, portal replies — see `NON_QUEUEABLE` in
  `scripts/offline_audit.py`).
- Conflict decisions, dead-letter retries and sign-in-blocked syncs.
- Voice transcription/finalization (queued audio uploads, then finalizes).

## Verification

- `tests/unit/offlineSyncPolicy.test.ts` — the decision core.
- `tests/unit/localDatabase.test.ts` — durable stores, isolation, purge
  (fake-indexeddb).
- `tests/unit/offlineQueueDurability.test.ts` — never-silently-drop,
  requiresAuth parking, conflict preservation, credential hygiene, purge
  wiring.
- `tests/unit/offlineBootDurable.test.ts` — durable snapshot + fresher-wins
  hydration + staleness policy.
- `scripts/offline_shell_probe.mjs` — REAL network-disconnection browser
  test against the production build: SW activates, shell caches, cold
  offline reload boots, `version.json` survives, zero cross-origin cache
  entries, stable across reloads.
- `tests/unit/offlineShellPriming.test.ts` — the build-manifest contract
  (every emitted asset + public static file listed; source maps / the worker
  excluded; the manifest emitted and the per-build marker appended) and the
  worker's shell-first lookup, prune guard, conservative GET/same-origin
  policy; parses `sw.js` as JavaScript.
- `tests/unit/localDatabaseMigrations.test.ts` — the migration registry
  and runner with real IndexedDB semantics (see Schema migrations).
- `tests/unit/offlineReplayOrdering.test.ts` — dependency verdicts and FIFO
  order (pure) plus the hook's wiring pins for reachability, idempotency keys
  and the parked-dependent path.
- `tests/unit/offlineStorageEviction.test.ts` — protection reasons and LRU
  eviction with real IndexedDB semantics (fake-indexeddb).
- `tests/unit/offlineMutationAudit.test.ts` — the mutation coverage matrix
  (`scripts/offline_audit.py`, artifact `docs/offline-mutation-coverage.md`):
  fully classified, gate exits 0, every decision carries a reason.
- `tests/unit/taskRevisionGuard.test.ts` — the server-side revision guard for
  task writes and the client's base-revision wiring.
- `tests/unit/offlineDocuments.test.ts` — staged uploads: checksum
  integrity, tamper/missing-body detection, persisted transitions, eviction
  protection and the synced-only removal rule, AND the upload replay (success,
  integrity-first refusal, storage/commit failures persisted then retried,
  synced/in-flight skip, restart recovery, parent-aware deferral)
  (fake-indexeddb, Web Crypto).
- `tests/unit/offlineCourtProcessWiring.test.tsx` — the six court-process
  hooks driven offline through the REAL hooks (stable key, dependsOn,
  composed deadline, kobo, honest toasts; nothing queued online).
- `tests/unit/offlineColdBootWiring.test.ts` — the gate's offline-cache rule,
  the single reduced-motion pulse, worker registration and the packaged APK
  shell (`webDir: dist`, no remote `server.url`).
- `tests/e2e/offline-cold-boot.spec.ts` — the Stage 1 exit condition in a REAL
  browser against a PRODUCTION build served by `vite preview`
  (`OFFLINE_PROBE_BASE_URL=http://127.0.0.1:5199 npx playwright test
  offline-cold-boot`; the backend baked into the probe build is a
  non-existent deployment, so nothing can ever be answered by a server):
  (1) a provisioned profile online primes the WHOLE shell from the build
  manifest (517/517 resources) and renders the workspace from local state;
  (2) COLD BOOT — a brand-new browser process with the same profile and the
  network dead before the first navigation: the document is served by the
  service worker and the seeded workspace renders; (3) a second cold boot
  still renders; (4) an installed but never-provisioned shell, offline,
  honestly shows its signed-out state with no workspace. Honest limits: the
  provisioned workspace is SEEDED through the app's own storage contracts
  (scoped cached-user record, bearer, durable snapshot — not a live sign-in:
  no isolated backend exists), and this Chromium's network emulation leaves
  `navigator.onLine` true, so the boot-grace path is what is exercised; the
  device-offline branch (`navigator.onLine === false`) is covered by the unit
  suites, not by this run.
