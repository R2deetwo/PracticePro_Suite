# LEGACY CONVEX MIGRATION — the approved-import engine

**Status 2026-12-22: the migration capability is COMPLETE and execution-ready.
Nothing has been executed against any deployment. Production execution remains
disabled by default behind the §29 approval boundary.**

Related artifacts:

- Executor: `scripts/migrate-legacy-convex.ts` (dry-run + readiness report +
  the fail-closed approved-import executor, one tool, one framework).
- Server side: `convex/migrations.ts` (`legacy*` internal functions) and the
  `legacy_migration_refs` ledger table in `convex/schema.ts`.
- Tests: `tests/unit/migrateLegacyConvex.test.ts` (reconciliation + dry run +
  STOP gate) and `tests/unit/migrateLegacyConvexImport.test.ts` (the 15 owner
  scenarios + the gate battery).
- Readiness report (generated from the real recovered export, read-only):
  `docs/audits/2026-12-22-legacy-migration-readiness-report.md`.
- Ops context: `CONVEX_TEMPORARY_SWITCH.md` (the cutover record) and
  `docs/audits/2026-12-21-convex-recovery-and-stabilisation.md`.

## 1. Deployment roles (do not confuse them)

| Role | Deployment | State |
| --- | --- | --- |
| Legacy source (frozen) | `gregarious-malamute-537` | disabled; source of the recovered export ONLY |
| Continuation / production backend | `grand-starfish-982` | LIVE — the migration TARGET |
| Disabled staging | `shiny-echidna-432` | NOT a migration target |

## 2. The approval boundary (§29 — absolute)

Building the executor did not authorise executing it. The executor is
**fail-closed**: every one of the following must hold or nothing is written
(exit 3, "nothing written" is guaranteed by construction — gates run before
any adapter exists):

1. A complete **approval manifest** (`--approval-manifest`) with the
   `ownerApproval` block (approver / date / reference).
2. **Explicit cohort approval** — `cohort.includedFirmIds` + `decisionRef`.
3. The **exact approved source checksum** — the manifest's
   `source.approvedSourceChecksum` must equal the computed checksum of the
   export handed to `--export` (byte-exact).
4. **Target identity** — `target.deployment` (the adapter refuses a
   `--deployment` mismatch).
5. **Per-table approvals** — `tableApprovals` entries with status
   `safe`/`transform` and a `decisionRef` each. Tables NOT listed are
   excluded by default. No name-based auto-approval exists anywhere.
6. A **fresh dry-run** reference (`dryRun.reportChecksum` + `generatedAt`
   within 7 days, `--dry-run-max-age-days` to override).
7. An explicit **storage policy** decision (`storagePolicy.decisionRef`).
8. **Auth-sensitive tables can never be approved `safe`/`transform`**
   (`sessions`, `impersonation_tokens`, `gatehouse_sessions`, `authLogs`,
   `blockedIps` — the gate battery hard-fails).
9. On `--target-adapter convex`: the adapter pre-flight
   (`migrations:legacyImportProbe`) must pass — the migrations module must
   already be DEPLOYED to the target by an approved deploy step.

The adapter selection is itself a gate: the default is the in-memory adapter
(no deployment is contacted); `--target-adapter convex` is the explicit
production path and additionally requires `CONVEX_MIGRATION_DEPLOY_KEY` in
env (the key is never logged, never written anywhere).

## 3. The approval manifest

```jsonc
{
  "manifestVersion": 1,
  "migrationId": "batch-1",                       // ledger + rollback scope
  "cohort": { "id": "batch-1", "cutoff": "2026-06-21",
              "includedFirmIds": ["…"], "excludedFirmIds": ["…"],
              "decisionRef": "owner decision 2026-12-…" },
  "source": { "deployment": "gregarious-malamute-537",
              "approvedSourceChecksum": "<sha256 of the export>" },
  "target": { "deployment": "grand-starfish-982",
              "baselineVerifiedAt": "2026-12-…" },
  "dryRun": { "reportChecksum": "<sha256 of the fresh dry-run report>",
              "generatedAt": "<ISO timestamp>" },
  "tableApprovals": {
    "firms":   { "status": "safe",     "decisionRef": "…", "matchKeys": ["name"] },
    "users":   { "status": "transform","decisionRef": "…", "matchKeys": ["email"], "transformVersion": 1 },
    "matters": { "status": "transform","decisionRef": "…", "dropFields": ["legacyOnly"] },
    "sessions":{ "status": "exclude",  "decisionRef": "auth decision: legacy sessions are worthless on the new backend" }
  },
  "storagePolicy": { "requireBlobPresence": true, "decisionRef": "…" },
  "ownerApproval": { "approver": "…", "date": "…", "reference": "…" }
}
```

## 4. How the executor works (two-pass + ledger)

**Planning (pure, no writes):** `planApprovedImport` scopes every record to
the cohort (firms table membership; `firmId` membership for firm-scoped
tables; orphans counted separately), validates each record structurally
against the current schema (missing required / type mismatch / bad reference
→ reject AT PLAN), detects source-internal match-key duplicates (first wins —
never merged), and orders tables by dependency tier (cycles collapse; pass 2
handles them).

**Pass 1 — insert:** in dependency order. Match-key collision with an
EXISTING target record → the legacy row is skipped and booked as rejected
(never merged, never overwritten). Each accepted record is transformed
(renames, `dropFields`, unknown-field stripping, `_id`/`_creationTime`
provenance moved into the ledger) and inserted through the adapter; the
adapter writes the record AND its `legacy_migration_refs` row in ONE
transaction (`migrations:legacyInsertRecord`).

**Pass 2 — remap + validate:** every reference is rewritten through the
explicit legacy→target ID map (this run's inserts + the ledger for
cross-batch references). Dangling REQUIRED reference → reject + compensate
(delete the already-inserted row). Dangling OPTIONAL reference → nulled +
reported. Cross-tenant reference (firms compared in one ID space through the
firm remap) → reject + compensate. **Firms are never merged; a legacy
Convex `_id` is never assumed valid.**

**Ledger (`legacy_migration_refs`):** one row per touched legacy record —
source deployment/table/id, per-record checksum, target table/id, cohort,
status (`imported` → `refs_resolved`; or `rejected` / `rolled_back`),
transform version, timestamps, outcome. This is what makes a rerun
IDEMPOTENT (already-migrated ids skip; rejected ids stay rejected) and what
makes the batch REVERSIBLE.

**Journal:** `--journal <file.jsonl>` records every decision (inserts, skips,
rejections, remaps, compensations, verification counts).

**Failure semantics:** an infrastructure error mid-batch ABORTS the batch —
every prior insert is ledgered, so the state is fully accounted; a rerun
resumes idempotently. `--rollback` compensates exactly what the ledger says
this batch created, in reverse order, and never touches pre-existing or
seeded records.

## 5. Operating the tool

```bash
# Read-only dry run (unchanged behaviour)
node scripts/migrate-legacy-convex.ts --export <dir|zip> --report <md>

# 14-section readiness report (read-only)
node scripts/migrate-legacy-convex.ts --export <dir> --report-mode readiness \
  --cohort-dry-run <cohort-dry-run.json> --cohort-volume <cohort-volume.json> \
  --target-counts <target-counts.json> --report <md>

# Checksum verification
node scripts/migrate-legacy-convex.ts --export <zip> --verify-checksum <sha256>

# APPROVED import (gates → plan → execute; memory adapter by default)
node scripts/migrate-legacy-convex.ts --export <dir> --import \
  --approval-manifest <manifest.json> --journal <journal.jsonl>

# The same, against the live target (explicit, gated, pre-flight probe)
node scripts/migrate-legacy-convex.ts --export <dir> --import \
  --approval-manifest <manifest.json> --target-adapter convex \
  --deployment grand-starfish-982 --journal <journal.jsonl>

# Compensation
node scripts/migrate-legacy-convex.ts --export <dir> --import \
  --approval-manifest <manifest.json> --rollback
```

Exit codes: `0` ok · `2` usage/IO · `3` approval boundary / gate failure ·
`5` batch aborted (accounted + resumable).

Known loader limitation: the pinned `source-export.zip` uses a zip64 layout
the jszip dependency cannot open ("expected 414 records in central dir");
`unzip` handles it. The extracted snapshot (`tmp/work/source`, 191 tables /
17,052 records / 587.8 MB of storage blobs) is the working source of truth;
its deterministic directory checksum is
`4662bfd76abda3f2fa6d89ef8279663664fdefc39ab755b0e1b61825cf456033`, and the
pinned ZIP's checksum of record is
`f726d56d3ce0bae513fc2729d699574a5bc880e102aa2cc9930dcd80a0ea9a98`. Either
identity may be pinned in the manifest — it must equal the computed checksum
of whatever `--export` is handed over.

## 6. Storage and special records

- `_storage` metadata ↔ blob files reconcile 31/31 in the recovered export
  (no missing blobs, no orphan blobs).
- With `storagePolicy.requireBlobPresence` (default true) a record whose
  referenced storage object lacks its blob is rejected — never silently
  imported. Blobs themselves move through the storage restore path, not the
  record import.
- Password hashes, recovery codes, session/token tables: hard-blocked from
  blind approval (gate `auth-sensitive-not-approved`). The recommended
  decision is `exclude` — fresh sessions on the new backend make legacy
  sessions worthless; users re-authenticate through the normal signup/login
  flow with their existing credentials (see the decisions register).

## 7. The decisions register (owner)

Everything below is recorded in the readiness report §14 with evidence.
None of it is invented; none of it is decided by engineering:

1. **13 Rule-B empty test firms** (Batch 3 inclusion/exclusion) — all 13 have
   zero core operational records but 1–21 ALOA conversations each; three have
   a mapped user (`E2E Test Chambers`, `Bloopers Practice`, `cc`, …).
2. **Seven unmapped users** (`firmId=null`) — 1 firm-less Founder + 6 Admins,
   mostly test/probe mail domains.
3. **Approved source checksum** — awaiting the signed manifest.
4. **Cohort definition text** — the artifact records Rule-A/Rule-B flags +
   cutoff 2026-06-21; the verbatim rule text is not on disk and must be
   restated/re-confirmed by the owner (not reconstructed).
5. **Auth-sensitive tables** — exclude vs a written per-table decision.
6. **Per-table approvals** — the manifest template above, completed + signed.

## 8. What is safe to execute next

- Everything read-only: dry runs, readiness reports, checksum verification,
  the full test suite.
- **DEPLOYED 2026-12-22 (owner directive "push to production"):** the
  `legacy_migration_refs` table + indexes and the `migrations:legacy*`
  internal functions are LIVE on `grand-starfish-982`
  (`npx convex dev --once --env-file .env.local`, the cutover pattern;
  typecheck + push 31.7 s). Verified immediately after: public
  `myFunctions:ping` → `{"ok":true}`; authenticated
  `migrations:legacyImportProbe` → `{ok:true, ledgerTable:true,
  ledgerRowsSampled:0}`. The target is therefore EXECUTION-READY — the
  convex-adapter pre-flight passes. Nothing else changed: the frontend was
  not redeployed (no src/ changes; production still serves `a0fcf2fc`), no
  existing record was touched, the ledger is empty.
- A production DATA import: ONLY with the signed manifest passing every gate.
  The tool will refuse anything less — proven against the real export
  (checksum-mismatch demo: `FAIL source-checksum → GATE FAILURE, exit 3`).
  The six owner decisions in §7 remain the gate.

## 9. Separate defect fix — `tests/e2e/staging-auth.spec.ts:77`

Root cause (verified by live probes 2026-12-22): the staging surface serves a
bundle wired to `shiny-echidna-432`, whose backend answers
`myFunctions:ping` with the free-plan disablement error — while production's
`grand-starfish-982` answers `{"ok":true}`. The signup smoke's `startSignup`
round-trip therefore never reached the verification screen: a CONFIG failure,
not a test-assumption drift (the `6-digit code` copy matches
`Signup.tsx` verbatim; the CTA selector was already adapted in 54f9faa5).

Fix: a pre-flight backend diagnostic in the signup test — it reads the
staging bundle's own `/version.json` backend marker, probes the public
`myFunctions:ping`, and SKIPS with the precise reason + owner action when the
backend is not serving. When the backend serves, every assertion runs
unchanged — nothing was weakened, authentication is not bypassed, and a real
signup regression still fails the suite. The owner-side fix (repointing the
staging `CONVEX_STAGING_*` secrets / staging backend) remains an owner action
and is documented in `CONVEX_TEMPORARY_SWITCH.md` §6.
