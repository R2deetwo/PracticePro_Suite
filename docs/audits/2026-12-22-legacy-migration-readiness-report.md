# Legacy migration — readiness report (14 sections)

Generated: 2026-12-22T03:00:26.388Z

> CONFIRMED = verified fact from the artifacts in hand. PROPOSED = awaiting
> owner decision. UNRESOLVED = decision required before any import.

## 1. Source snapshot identity and checksum

- CONFIRMED: legacy source deployment **gregarious-malamute-537** (the frozen legacy backend).
- CONFIRMED: export path `/home/z/my-project/tmp/work/source` (directory), 191 tables, 17052 records.
- CONFIRMED: computed export checksum `4662bfd76abda3f2fa6d89ef8279663664fdefc39ab755b0e1b61825cf456033`.
- CONFIRMED: the pinned `source-export.zip` checksum of record is `f726d56d3ce0bae513fc2729d699574a5bc880e102aa2cc9930dcd80a0ea9a98`; an approved import requires the manifest checksum to equal the computed checksum exactly.
- UNRESOLVED: the historical dry-run report artifact with checksum `5f972524…` (recorded in `tmp/dry-run-report-checksum.txt`) is not on disk; a FRESH dry-run is generated and checksum-pinned as part of the approval flow instead of reconstructing the missing file.

## 2. Target deployment identity and baseline

- CONFIRMED: continuation/production backend **grand-starfish-982** (live; owner-designated).
- CONFIRMED: disabled staging deployment `shiny-echidna-432` is NOT a migration target.
- CONFIRMED: target baseline counts artifact in hand (183 data tables, 242 records; seeded template/config rows present).
- PROPOSED: any approved import writes only through `convex/migrations.ts` internal functions (deploy-key CLI), with the `legacy_migration_refs` ledger table deployed first.

## 3. Source and target table inventories

- CONFIRMED: legacy export tables: 191; current schema tables: 184.
- CONFIRMED: tables in the current schema with no legacy counterpart: 2 (they stay untouched).

## 4. Records per table (legacy export)

| Legacy table | Records | Current-schema counterpart? |
|---|---:|---|
| system_audit_logs | 6134 | yes |
| proactive_insights | 1389 | yes |
| aloaMessages | 1219 | yes |
| whatsapp_templates | 1050 | yes |
| whatsapp_template_mappings | 875 | yes |
| aloaConversations | 790 | yes |
| rateLimits | 710 | yes |
| analytics_events | 545 | yes |
| documentCategories | 507 | yes |
| contactCategories | 460 | yes |
| user_feedback | 337 | yes |
| error_events | 305 | yes |
| usage_snapshots | 243 | yes |
| eventTypes | 215 | yes |
| _tables | 190 | NO — decision required |
| legal_scrape_queue | 190 | yes |
| notifications | 164 | yes |
| sessions | 141 | yes |
| portal_messages | 113 | yes |
| checklistTemplates | 98 | yes |
| termsAcceptance | 97 | yes |
| securityEvents | 92 | yes |
| ledger_entries | 88 | yes |
| chatMessages | 75 | yes |
| properties | 72 | yes |
| automation_logs | 71 | yes |
| ai_output_logs | 51 | yes |
| documentTemplates | 51 | yes |
| presence | 50 | yes |
| scheduled_messages | 50 | yes |
| …(161 more tables) | | |

## 5. Classification (safe / transform / manual / exclude)

- PROPOSED: every legacy table is status **manual** in this report — name matches are hints, never approvals. The owner's approval manifest decides per table.
- CONFIRMED (structural, under the PROPOSED mappings): safe=9741, transform=734, manual=6577, exclude=0.
  - system_audit_logs: 6134 record(s) structurally manual (missing required / type mismatch / bad reference).
  - _tables: 190 record(s) structurally manual (missing required / type mismatch / bad reference).
  - legal_scrape_queue: 190 record(s) structurally manual (missing required / type mismatch / bad reference).
  - _storage: 31 record(s) structurally manual (missing required / type mismatch / bad reference).
  - consentLogs: 9 record(s) structurally manual (missing required / type mismatch / bad reference).
  - legal_instruments: 8 record(s) structurally manual (missing required / type mismatch / bad reference).
  - legal_seed_sources: 6 record(s) structurally manual (missing required / type mismatch / bad reference).
  - messageLog: 5 record(s) structurally manual (missing required / type mismatch / bad reference).
  - legal_chunks: 1 record(s) structurally manual (missing required / type mismatch / bad reference).
  - legal_engine_state: 1 record(s) structurally manual (missing required / type mismatch / bad reference).
- CONFIRMED: auth-sensitive tables (`sessions`, `impersonation_tokens`, `gatehouse_sessions`, password-bearing `users` fields) are hard-blocked from `safe`/`transform` approval by the gate battery.

## 6. Proposed field transformations

- PROPOSED: `renames` / `dropFields` per table come from the approval manifest only; the executor strips `_id`/`_creationTime` (provenance moves into the ledger row) and every field not present in the current schema.
  - aloaMessages: 9 unknown field(s) would be stripped (e.g. `aiConfidence`, `attachmentNames`, `attachments`, `attachmentsTransmitted`, `citations`) — or the schema is extended first (owner decision).
  - properties: 4 unknown field(s) would be stripped (e.g. `amenities`, `tenantEmail`, `tenantName`, `tenantPhone`) — or the schema is extended first (owner decision).
  - users: 4 unknown field(s) would be stripped (e.g. `consent_ai_processing`, `consent_ai_processing_at`, `portalPresenceHidden`, `professionalTitle`) — or the schema is extended first (owner decision).
  - firms: 3 unknown field(s) would be stripped (e.g. `legalEntityCustom`, `legalEntityType`, `vmsApprovedAt`) — or the schema is extended first (owner decision).
  - documents: 2 unknown field(s) would be stripped (e.g. `id`, `status`) — or the schema is extended first (owner decision).
  - financial_reconciliation_reports: 2 unknown field(s) would be stripped (e.g. `invalidEnumProperties`, `voidedDebitsWithoutReversal`) — or the schema is extended first (owner decision).
  - checklistTemplates: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).
  - contactCategories: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).
  - documentCategories: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).
  - documentTemplateCategories: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).
  - documentTemplates: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).
  - eventTypes: 1 unknown field(s) would be stripped (e.g. `id`) — or the schema is extended first (owner decision).

## 7. Reference mappings and unresolved references

- CONFIRMED: legacy `_id` values are never assumed valid in the target; pass 2 remaps every reference through the explicit legacy→target map and validates it (dangling → reject; optional dangling → null + report; cross-tenant → reject + compensate).
  - agentEvaluations → agentEvaluations: `executionId`→`agentExecutions`
  - agentExecutions → agentExecutions: `knowledgeItemIds`→`knowledgeItems`, `evaluationId`→`agentEvaluations`, `matterId`→`matters`
  - agentFolderAssignments → agentFolderAssignments: `folderId`→`knowledgeFolders`
  - automation_dispatch_log → automation_dispatch_log: `scheduledMessageId`→`scheduled_messages`
  - estate_amenity_bookings → estate_amenity_bookings: `amenityId`→`estate_amenities`
  - gatehouse_sessions → gatehouse_sessions: `accountId`→`gatehouse_accounts`
  - improvementProposals → improvementProposals: `targetItemId`→`knowledgeItems`, `supersedesProposalId`→`improvementProposals`
  - knowledgeFolders → knowledgeFolders: `parentId`→`knowledgeFolders`
  - knowledgeItems → knowledgeItems: `folderId`→`knowledgeFolders`, `supersedesItemId`→`knowledgeItems`, `conflictWithItemId`→`knowledgeItems`, `storageId`→`_storage`
  - portal_messages → portal_messages: `scheduledMessageId`→`scheduled_messages`
  - scheduled_messages → scheduled_messages: `automationLogId`→`automation_logs`
  - sentry_arrival_requests → sentry_arrival_requests: `tokenId`→`visitor_tokens`
  - sessions → sessions: `userId`→`users`
  - tax_entries → tax_entries: `ruleId`→`tax_rules`
  - user_feedback → user_feedback: `executionId`→`agentExecutions`, `evaluationId`→`agentEvaluations`

## 8. Duplicate detection

- PROPOSED: per-table `matchKeys` (e.g. `users` by `email`, `firms` by `name`) exist for COLLISION DETECTION and idempotency — a match-key collision with an existing target record SKIPS the legacy row (never merges, never overwrites).
- PROPOSED: duplicates WITHIN the approved batch (same match-key value) resolve deterministically: first record (creation order) wins, later records rejected with the reason recorded in the ledger.
- CONFIRMED: identity is never name/email-based: merging by name/email is forbidden; the only join keys are explicit legacy ids and the ledger.

## 9. Firm/workspace ownership validation

- CONFIRMED: 35 legacy firms; 28 legacy users.
- CONFIRMED: users with NO firm at all: **7** (awaiting owner review — see §14); users inside the PROPOSED cohort: 20; users in firms outside the cohort: 1.
- CONFIRMED (cohort artifact): 35 firms classified — 20 included (2 Rule-A + 5 Rule-A∧B + 13 Rule-B-only), 15 excluded, cutoff 2026-06-21.
- CONFIRMED: firm ownership is carried from the legacy `firmId` values only; an email address NEVER infers ownership; cross-firm references are rejected, never merged.

## 10. Storage-object reconciliation

- CONFIRMED: 31 storage metadata rows; 31 blob files beside them.
- CONFIRMED verdicts: metadata+file = 31, metadata-only (FILE MISSING) = 0, file-only (orphan blob) = 0.
- PROPOSED: with `storagePolicy.requireBlobPresence` (default true), a record whose referenced storage object lacks its blob is rejected — never silently imported. Blobs themselves are restored through the storage restore path, not the record import.

## 11. Expected import counts

- CONFIRMED (cohort volume artifact): included ≈ **3284** records, excluded ≈ 1241, orphan-firm ≈ 943 across 73 tables.
  - aloaMessages: included=542, excluded=475, orphanFirm=202
  - documentCategories: included=423, excluded=78, orphanFirm=6
  - contactCategories: included=388, excluded=72, orphanFirm=0
  - analytics_events: included=336, excluded=61, orphanFirm=148
  - aloaConversations: included=320, excluded=421, orphanFirm=49
  - user_feedback: included=272, excluded=65, orphanFirm=0
  - eventTypes: included=215, excluded=0, orphanFirm=0
  - portal_messages: included=111, excluded=0, orphanFirm=2
  - checklistTemplates: included=98, excluded=0, orphanFirm=0
  - ledger_entries: included=79, excluded=1, orphanFirm=8
- PROPOSED: the executed import reports per-table inserted / already-migrated / rejected / skipped counts and a post-import `legacyTableCount` verification per table.

## 12. Idempotency guarantees

- CONFIRMED (by construction): every insert writes its `legacy_migration_refs` row in the SAME transaction; a rerun looks the ledger up first — already-migrated source ids are skipped, rejected ids stay rejected, so rerunning an approved batch cannot create duplicate records.
- CONFIRMED: match-key collisions with existing target records skip (never merge); deterministic record order (creation time, then id) makes reruns plan identically.
- CONFIRMED: the executor refuses a doc carrying system fields; the in-transaction ledger backstop in `migrations:legacyInsertRecord` refuses a second insert for the same source id.

## 13. Recovery and rollback procedure

- CONFIRMED (by construction): an infrastructure failure mid-batch ABORTS with every prior insert ledgered (`status=imported`) — a fully accounted, resumable state; a rerun completes the remainder idempotently.
- CONFIRMED: `--rollback` walks the ledger/plan in reverse insertion order, deletes exactly what the batch created (ledger status `rolled_back`), and never touches pre-existing or seeded records.
- CONFIRMED: every step journals to a JSONL file (`--journal`) — pass-1 inserts, pass-2 remaps, rejections, compensations, verification counts.

## 14. Outstanding founder decisions

1. **13 Rule-B empty test firms (Batch 3 inclusion/exclusion)** — PROPOSED treatment on evidence: all 13 carry ZERO core operational records (matters/contacts/properties/documents/tasks/events/tenancies/invoices) but each carries 1–21 ALOA conversations and 3 of the 13 have a mapped user. They are test/demo workspaces (`E2E Test Chambers`, `Bloopers Practice`, `cc`, plus pattern-matched domains). DECISION REQUIRED: include (ALOA history preserved) or exclude (workspaces retired). Do NOT assume an empty test firm is disposable — the owner decides.
2. **Seven unmapped users** — CONFIRMED count: exactly 7 legacy users carry `firmId=null`; they are (by role): 1 firm-less Founder account + 6 Admin accounts, most on disposable/test mail domains and 2 named as probe/smoke accounts. DECISION REQUIRED: attach to a firm, import as firm-less, or exclude — never auto-attached by email.
3. **Approved source checksum** — the approval manifest must pin the export checksum exactly; the checksum of record for the pinned ZIP is `f726d56d…`. CONFIRMED requirement, awaiting the signed manifest.
4. **Cohort definition text** — the cohort artifact records Rule-A/Rule-B flags + cutoff 2026-06-21 + include/exclude per firm; the VERBATIM rule text of the original instruction is not on disk and must be restated (or re-confirmed) by the owner at the approval gate — not reconstructed by engineering.
5. **Auth-sensitive tables** (`sessions`, tokens, password-bearing fields) — DECISION REQUIRED: exclude (recommended: fresh sessions on the new backend make legacy sessions worthless) or a written authentication-implications decision per table.
6. **Per-table approvals + manifest signature** — the manifest template ships with this tool; the owner completes `tableApprovals`, `ownerApproval`, cohort and checksums, then the gate battery runs.

---

WHAT IS SAFE TO EXECUTE NEXT: nothing has been executed against any deployment by this report. The import executor is implemented and tested against deterministic fixtures and the recovered export (read-only). Execution requires the signed approval manifest passing every gate — the tool fails closed on any missing condition.
