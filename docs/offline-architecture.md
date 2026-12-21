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
| `src/services/offline/localDatabase.ts` | General-purpose IndexedDB layer: snapshots, durable mutation queue, conflict records, offline documents, meta. Schema versioned (`LOCAL_DB_VERSION`); firm-scoped keys; sign-out purge. |
| `src/services/offline/syncPolicy.ts` | Pure decision core: op states, error classification (network / unauthenticated / permanent), exponential backoff + dead-letter, credential sanitization, conflict rule, offline-access staleness. All unit-tested without a browser. |
| `src/hooks/useOfflineQueue.ts` | The durable queue. Same registry + single-flight replay lock as before; now IndexedDB-backed with a localStorage mirror, op states, backoff, dead-letter review, requiresAuth parking, conflict gating, cross-tab Web Lock. |
| `src/utils/offlineBoot.ts` | Boot grace + cached user (unchanged) + the DURABLE appState snapshot (`writeAppStateCacheDurable` / `readCachedAppStateDurable`): IDB authoritative, localStorage legacy mirror, fresher-wins at hydration. |
| `src/contexts/DataProvider.tsx` | Offline write path (Task 62, extended): queues with `baseUpdatedAt` + `localBefore`, registers the conflict resolver, writes the durable snapshot online AND offline. |
| `public/sw.js` + `src/utils/serviceWorkerRegistration.ts` | PWA offline shell. Cache-first static assets, network-first navigations with cached-shell fallback, `version.json` network-first. **Never touches cross-origin traffic** — no authenticated API response is ever cached. |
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

## Service worker update model

A newly downloaded worker WAITS. No `skipWaiting` on our side, no forced
reload — the running page keeps its assets and the worker takes over on the
next natural reload. Pending offline work lives in IndexedDB, which cache
updates never touch. (`SKIP_WAITING` is honoured for future explicit flows.)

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
