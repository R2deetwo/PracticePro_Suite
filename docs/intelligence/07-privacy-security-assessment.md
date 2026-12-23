# PracticePro Intelligence — 07. Privacy & Security Assessment

**Round:** 2026-12-23. Governing law: Nigeria Data Protection Act 2023 (NDPA) and NDPC guidance. Principle: the intelligence foundation is a counter-telemetry system with a hard content boundary, not a secondary copy of business data.

## 1. Lawful basis & purpose limitation

| Processing | Purpose | Basis | Boundary |
|---|---|---|---|
| Staff module-open counters | Product adoption/usage intelligence | Legitimate interest (service improvement), first-party only | Module/tab NAMES only; allow-listed; no ids, no content |
| Anonymous landing `page_view` | Marketing funnel effectiveness | Legitimate interest (pre-existing, unchanged) | Strict name allow-list, public markers |
| Client error reports | Reliability | Legitimate interest | Error name/message/stack (code paths), route pathname; session-verified |
| Nightly activity counters | Founder intelligence | Legitimate interest | Plain counts from existing records |
| Billing/audit trails | Contract + legal obligations | Contract/legal obligation | Unchanged this round |

No special-category data, no third-party processors introduced, no advertising or profiling use.

## 2. Data minimisation (enforced in code, both sides)

1. **Catalog name gate** — only frozen legacy names, the ADMIN ACTION prefix rule, and strict snake_case pass; anything else is rejected server-side (`isValidTelemetryEventName`).
2. **Properties envelope** — plain objects, ≤1KB serialized, any string value ≤128 chars, one nesting level, serializability check (`areTelemetryPropertiesValid`). Content (documents, matter substance, communications, visitor/resident data) structurally cannot ride the adoption stream.
3. **Error envelope** — hard truncation client-side (message 600, stack 1500, context 800, name 120) and again server-side; query strings/hashes stripped from routes; no tokens, no user text.
4. **Counters only in aggregation** — the nightly job writes plain numbers into `usage_snapshots.telemetry`; no ids, no content, no free text.

## 3. Tenant isolation & attribution integrity

- Every telemetry write resolves the caller from the verified session (`requireStaffCaller` / `resolveCaller(sessionToken)`); client-supplied identity strings are never trusted (Round-8 posture preserved).
- `firmId` on events is the verified caller's own firm; product attribution is derived server-side from the firms record (`normalizeProduct`) — spoof-proof.
- Client error rows carry session-derived `firmId`/`userId` (the caller's own), so reliability triage sees WHICH workspace without any content exposure.
- Anonymous writes remain restricted to the `page_view` allow-list (unchanged).

## 4. Role-based access

- Telemetry read paths: founder-gated (`requireFounder` / `requireFounderCaller` — role exactly 'Founder', session-token-resolved; spoofable email-only forms were burned in earlier rounds).
- The founder digest is test-pinned to read only `usage_snapshots` — **Founder Intelligence cannot become unrestricted customer-record access by construction** (doc 05 §3).
- Staff users can never read the ledger back: no staff-facing reader exists on `analytics_events`.

## 5. Retention, deletion & correction (NDPA storage limitation + rights)

| Data | Retention | Mechanism |
|---|---|---|
| `analytics_events` | **180 days (NEW)** | `purgeOldAnalyticsEvents` daily 03:40 UTC, telescoping delete (20×300) |
| `error_events` (incl. client rows) | 30 days (pre-existing) | `purgeOldErrorEvents` daily |
| `email_deliveries` | **365 days (NEW)** | `purgeOldEmailDeliveries` daily 03:50 UTC |
| Derived aggregates | Durable (small, aggregated) | By design — intelligence survives raw-event purge |
| Gate logs / sessions / vox / archives | Pre-existing product policies (30–180d etc.) | Unchanged |

Deletion & correction rights: erasure/portability flows pre-date this round (`sentryPrivacy.ts`, `portability.ts`, NDPA `subjectErasedAt` on visitor tokens) and are untouched. Telemetry rows are pseudonymous (user ids, no direct identifiers in properties) and expire on the schedule above; the durable derived layer contains counts only.

## 6. Security review of the new surface

- **Injection/poisoning:** batch endpoint validates every event independently; malformed events are skipped-and-counted, never fatal; batch capped at 25; oversized payloads rejected by the 1KB gate.
- **Replay/double-count:** `clientEventId` idempotency (7-day window) server-side + client queue caps.
- **Spam/flooding:** client error reports are session-gated, session-capped (20), fingerprint-throttled (30s client, 5-min server window via bounded `by_scope` scan), 30-day purge. Anonymous callers are rejected outright.
- **Leakage via error context:** only error metadata + route pathname; component stack truncated to 400 chars in the boundary report.
- **Purge jobs** are internal mutations (no public surface), capped per run.

## 7. Residual risks / governance follow-ups (doc 09)

- Audit-evidence tables (`paystackEvents.raw`, `securityEvents`, `audit_logs`, billing tables) still lack TTLs — a governance decision, deliberately not assumed.
- In-app onboarding funnel events not yet instrumented (landing funnel only).
- If a third-party analytics vendor is ever activated (PostHog/Sentry.io keys exist as inert seams), an NDPA processor agreement + consent review is required first — the consent-gated wiring already enforces this posture.
