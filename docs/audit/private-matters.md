# Private-Matter Read Audit — Round 1, Workstream A (A0)

- **Date:** 2026-12-09
- **Base commit:** `c814b955` (post round 58, v1.0.978)
- **Scanner:** `scripts/auditPrivateMatters.mjs` (deterministic call-graph extraction, re-runnable: `node scripts/auditPrivateMatters.mjs --md`)
- **Scope:** every Convex callable (query / mutation / action / internalQuery / internalMutation / internalAction / httpAction route / cron job) that transitively reads `matters` or any matter-linked table.
- **Deferred per spec (explicitly NOT audited for action):** admin break-glass, ethical-wall screening between named users, reporting aggregates over private matters, applications-as-sub-matters, per-party counsel of record, correspondent/agent lawyers, rule-pack expansion, matter next-action strip, billing from the diary, schema tightening of nullable fields, Quick Note views in AloaChat, backfilling history from free text.

## Matter-linked tables (29)

Tables carrying `matterId`, `matterIds`, `associatedMatterId`, a `matter` snapshot object, or `parentMatterId` (from `convex/schema.ts`):

`automation_logs, chatConversations, clientMessages, client_service_requests, conflict_checks, contacts, documentGenerationMetadata, documents, events, expenses, externalCounselInvites, firmActivity, invoice_outbox, invoices, matterStageHistory, matters, noteNotebooks, notePages, portal_conversations, portal_messages, properties, property_relationships, researchNotebooks, tasks, timeEntries, trust_transactions, voiceCaptures, voxChunks, voxSessions`

Rows in tables with a **null/absent** `matterId` are unlinked rows; per spec they stay untouched by A2 filtering.

## Method

The scanner extracts every function definition (surface + helper) across `convex/**` (1,234 defs), builds the call graph (intra-file helper edges, `import {…} from "./mod"` edges, `internal.<mod>.<fn>` / `api.<mod>.<fn>` run-call edges), and computes the transitive table-read closure per callable. It detects:

1. direct `ctx.db.query("table")` reads, including multi-line `ctx.db` → `.query("table")` chains,
2. `ctx.db.get/patch/update/delete` on matter-ish variables,
3. `ctx.db.insert` writes (suffixed `(write)`),
4. dynamic dispatch — quoted `"matters"` strings passed to helpers (e.g. `fetchByFirm("matters")` in `getFirmData`) and table arrays (`backups.ts` `ALL_TABLES`), suffixed `(dynamic)`.

Comment stripping is length-preserving so structural block boundaries map 1:1 to raw offsets; content regexes run on raw text. FILTERS-PRIVATE is heuristic (shape of `isPrivate` handling) and every key row below is hand-verified against the source.

## Headline findings

1. **Exactly one function enforces matter privacy today:** `getMatterDetails` (`convex/myFunctions.ts:978`) — `isPrivate` + `assignedUsers` matched against the session caller's id-alias set. This is the reference rule A1 generalises.
2. **One flag writer:** `setMatterPrivacy` (`convex/myFunctions.ts:8311`) — toggles `isPrivate`; N/A for read filtering.
3. **Every list / search / detail-linked / export / reminder / automation surface reads `matters` or matter-linked rows with NO private filtering.** The firm-wide surfaces (`getFirmMetadata`, `getFirmData`, `searchAll`, `screenForConflicts`, `getGettingStartedChecklist`, portal staff reads, crons, backups, founder exports) all return or process private-matter rows for any firm staff caller.
4. **Leak channels by class:**
   - list/detail payloads: private matter fields `title, referenceNumber, suitNumber, court, presidingJudge, nextAdjournedDate, stage, clientId, assignedUsers` (note `getFirmMetadata` even returns the `isPrivate` flag itself at line 732 — any staff caller can enumerate which matters are private);
   - search: `searchAll` matches private matters by title/suit prefix for any staff caller;
   - conflict screening: `screenForConflicts` returns match detail (matter titles/ids) for private matters — spec requires restricted-response redaction;
   - matter-linked rows: documents/tasks/events/notes/expenses/invoices of private matters flow through generic firm-scoped reads (`by_firm` index, no matter filter);
   - reminders/notifications: crons (`sendCourtReminders`, `sendEventReminders`, retainer scans, automation sweeps) read all firm matters and message recipients not restricted to `assignedUsers`;
   - exports/backups: `backups.runBackup` exports `matters` + linked tables wholesale; `founderMetrics.getExportData` includes matters.
5. **HTTP surface:** of 10 routes, `/api/push-reply` (`handlePushReply`) and the agent-inspect route reach matter-linked tables (chat conversations / matters directory); landing chat, paystack, unsubscribe, observability drill do not.
6. **Cron surface:** 21 cron jobs reach matter-linked callables (see table rows marked `cron "…"`).

## Coverage

- 240 callable rows across 40 modules (below), 38 cron definitions (21 reach matter-linked data), 10 HTTP routes (2 reach matter-linked data).
- Files named in the spec with **no direct matter/matter-linked table reads** (verified by grep + closure): `alox.ts`, `voiceTools.ts`, `legalCourtReminderLogic.ts`, `pushNotifications.ts`, `pushNotificationsNode.ts` — their matter data arrives as arguments from callers, so the enforcement point for them is upstream (the callers are audited below). `voiceCapture`/`voxSessions` read matters via `voiceCaptureInternal`/`voxSessionsInternal` helpers (rows below).

## Reference rule (A1 must reproduce this exactly)

`getMatterDetails` (`convex/myFunctions.ts`):
- caller = `requireStaffCaller(...)` (session-derived; `requestUserId` must alias-match the session caller);
- `callerIds = { _id, id, email }` of the caller (all three, stringified, empty dropped);
- `matter.isPrivate` falsy → visible to all firm staff;
- `matter.isPrivate` truthy → visible only if some `assignedUsers` entry (stringified) is in `callerIds`;
- firm match checked before the privacy check (cross-firm → null regardless).

## Full enumeration

FILTERS-PRIVATE: `yes @ line` = enforced at that line; `no` = reads `matters`/linked rows with no private handling; `N/A (flag writer)` = writes the `isPrivate` flag; `N/A — audit/log write only` = only writes audit/log rows (no read exposure); "write channel" rows carry private-matter references into notifications/messages/logs (recipient enforcement belongs to A2).

<!-- generated by: node scripts/auditPrivateMatters.mjs --md (scanner output inserted verbatim below) -->

### convex/analytics.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `aggregateDailyMetrics` (internalMutation) | convex/analytics.ts:77 | invoices, matters | internal; cron "aggregateDailyMetrics" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (invoices) |

### convex/automationEngine.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `getUpcomingAutomation` (query) | convex/automationEngine.ts:1448 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `listUnitAutomationStatus` (query) | convex/automationEngine.ts:1345 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `previewWorkflowTargets` (query) | convex/automationEngine.ts:1230 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `runAutomationEngine` (internalMutation) | convex/automationEngine.ts:699 | automation_logs (write), properties | internal; cron "automationEngine" | no | matter-linked rows of private matters (properties) |

### convex/automationRules.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `runRuleEngineSweep` (internalMutation) | convex/automationRules.ts:613 | automation_logs (write), documents, events, invoices, matters, tasks, tasks (write) | internal; cron "ruleEngineSweep" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (documents, events, invoices, tasks) |

### convex/backfillDocumentFilesInternal.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `listLegacyDocumentFiles` (internalQuery) | convex/backfillDocumentFilesInternal.ts:52 | documents | internal | no | matter-linked rows of private matters (documents) |

### convex/backups.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `runBackup` (internalAction) | convex/backups.ts:313 | matters (dynamic) | internal; cron "nightlyR2Backup" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |

### convex/brainIngestion.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `getSourcesForIndexing` (query) | convex/brainIngestion.ts:35 | documents, notePages | session | no | matter-linked rows of private matters (documents, notePages) |

### convex/communications.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `listFailedWhatsAppLogs` (internalQuery) | convex/communications.ts:1387 | automation_logs | internal | no | matter-linked rows of private matters (automation_logs) |
| `logWhatsAppEmailFallback` (internalMutation) | convex/communications.ts:451 | automation_logs (write) | internal | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `logWhatsAppSkip` (internalMutation) | convex/communications.ts:422 | automation_logs (write) | internal | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `retryFailedWhatsApp` (action) | convex/communications.ts:1442 | automation_logs, automation_logs (write), contacts | firmUser+session | no | matter-linked rows of private matters (automation_logs, contacts) |
| `sendTestWhatsApp` (action) | convex/communications.ts:189 | automation_logs (write), contacts | sessionCaller+session | no | matter-linked rows of private matters (contacts) |
| `sendWhatsApp` (action) | convex/communications.ts:125 | automation_logs (write), contacts | sessionCaller+firmMatch+session | no | matter-linked rows of private matters (contacts) |
| `sendWhatsAppCore` (internalAction) | convex/communications.ts:485 | automation_logs (write), contacts | internal | no | matter-linked rows of private matters (contacts) |
| `sendWhatsAppInternal` (internalAction) | convex/communications.ts:29 | automation_logs (write), contacts | internal | no | matter-linked rows of private matters (contacts) |

### convex/conflictCheck.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `getConflictChecks` (query) | convex/conflictCheck.ts:343 | conflict_checks | firmUser+session | no | matter-linked rows of private matters (conflict_checks) |
| `recordConflictCheck` (mutation) | convex/conflictCheck.ts:264 | conflict_checks (write) | firmUser+session | no | write channel only: conflict_checks (write) |
| `screenForConflicts` (query) | convex/conflictCheck.ts:108 | contacts, matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |

### convex/contactIntegrity.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `checkContactDuplicate` (query) | convex/contactIntegrity.ts:89 | contacts | firmUser+session | no | matter-linked rows of private matters (contacts) |
| `mergeContacts` (mutation) | convex/contactIntegrity.ts:161 | contacts, matters, properties, property_relationships | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, properties, property_relationships) |

### convex/emailE2ETest.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `resolveE2EFirm` (internalQuery) | convex/emailE2ETest.ts:35 | matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `sendLiveTestEmail` (internalAction) | convex/emailE2ETest.ts:137 | matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |

### convex/estateCommunity.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `createBooking` (mutation) | convex/estateCommunity.ts:202 | firmActivity (write) | firmUser+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `createBookingAsResident` (mutation) | convex/estateCommunity.ts:663 | firmActivity (write) | portal+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |

### convex/financialIntegrity.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `recordInvoicePayment` (mutation) | convex/financialIntegrity.ts:525 | invoices | session | no | matter-linked rows of private matters (invoices) |
| `reinstateInvoice` (mutation) | convex/financialIntegrity.ts:451 | invoices | session | no | matter-linked rows of private matters (invoices) |
| `revertInvoicePayment` (mutation) | convex/financialIntegrity.ts:640 | invoices | session | no | matter-linked rows of private matters (invoices) |
| `voidInvoice` (mutation) | convex/financialIntegrity.ts:408 | invoices | session | no | matter-linked rows of private matters (invoices) |

### convex/financialReporting.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `getFinancialReports` (query) | convex/financialReporting.ts:206 | properties | staff+session | no | matter-linked rows of private matters (properties) |

### convex/founderMetrics.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `getAllFirmsForAdmin` (query) | convex/founderMetrics.ts:350 | matters (dynamic) | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getExportData` (query) | convex/founderMetrics.ts:1257 | matters | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getFirmHealthDetails` (query) | convex/founderMetrics.ts:997 | matters, properties | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (properties) |
| `getFounderAlerts` (query) | convex/founderMetrics.ts:536 | matters | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getFounderMetrics` (query) | convex/founderMetrics.ts:163 | matters | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |

### convex/http.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `handleAgentInspect` (httpAction) | convex/http.ts:313 | chatConversations, matters (dynamic) | httpAction | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (chatConversations) |
| `handlePushReply` (httpAction) | convex/http.ts:512 | chatConversations | httpAction | no | matter-linked rows of private matters (chatConversations) |

### convex/matterLifecycle.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `archiveMatter` (mutation) | convex/matterLifecycle.ts:358 | firmActivity (write), matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `assignUsersToMatters` (mutation) | convex/matterLifecycle.ts:541 | firmActivity (write), matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `closeMatter` (mutation) | convex/matterLifecycle.ts:243 | firmActivity (write), matters, notePages (write) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getFirmActivityFeed` (query) | convex/matterLifecycle.ts:749 | firmActivity | firmUser+session | no | matter-linked rows of private matters (firmActivity) |
| `getMatterActivity` (query) | convex/matterLifecycle.ts:835 | firmActivity, matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (firmActivity) |
| `getMatterClosePreview` (query) | convex/matterLifecycle.ts:678 | expenses, invoices, matters, tasks, timeEntries | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (expenses, invoices, tasks, timeEntries) |
| `getMatterStageHistory` (query) | convex/matterLifecycle.ts:801 | matterStageHistory, matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (matterStageHistory) |
| `reopenMatter` (mutation) | convex/matterLifecycle.ts:301 | firmActivity (write), matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `restoreMatter` (mutation) | convex/matterLifecycle.ts:439 | firmActivity (write), matters, matters (write) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `setMatterAssociatedContacts` (mutation) | convex/matterLifecycle.ts:612 | contacts, firmActivity (write), matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |

### convex/migrations.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `backfillDocumentMatterIds` (internalMutation) | convex/migrations.ts:243 | documents, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (documents) |
| `backfillEventCreators` (internalMutation) | convex/migrations.ts:472 | events, voiceCaptures | internal | no | matter-linked rows of private matters (events, voiceCaptures) |
| `backfillInvoiceMatterIds` (internalMutation) | convex/migrations.ts:301 | invoices, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (invoices) |

### convex/myFunctions.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `addUnitToProperty` (mutation) | convex/myFunctions.ts:8247 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `createItem` (mutation) | convex/myFunctions.ts:4146 | contacts, matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `createTask` (mutation) | convex/myFunctions.ts:4950 | automation_logs (write), contacts, tasks, tasks (write) | firmUser+session | no | matter-linked rows of private matters (contacts, tasks) |
| `deleteAccount` (mutation) | convex/myFunctions.ts:3932 | matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `deleteFirm` (mutation) | convex/myFunctions.ts:4036 | matters (dynamic) | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `deleteItem` (mutation) | convex/myFunctions.ts:6471 | invoices, matters, matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (invoices) |
| `deleteMatterCascade` (mutation) | convex/myFunctions.ts:7875 | expenses, invoices, matters, properties, timeEntries, trust_transactions | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (expenses, invoices, properties, timeEntries, trust_transactions) |
| `deletePropertyCascade` (mutation) | convex/myFunctions.ts:8065 | matters, properties | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (properties) |
| `deleteTask` (mutation) | convex/myFunctions.ts:6247 | tasks | firmUser+session | no | matter-linked rows of private matters (tasks) |
| `forceDeleteItem` (mutation) | convex/myFunctions.ts:7098 | matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getArchivedContacts` (query) | convex/myFunctions.ts:6769 | contacts | firmUser+session | no | matter-linked rows of private matters (contacts) |
| `getChatMessages` (query) | convex/myFunctions.ts:1134 | chatConversations | staff+firmMatch+session | no | matter-linked rows of private matters (chatConversations) |
| `getFirmData` (query) | convex/myFunctions.ts:382 | matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `getFirmMetadata` (query) | convex/myFunctions.ts:710 | contacts, events, invoices, matters, properties, tasks | staff+session | yes @ 732 | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, events, invoices, properties, tasks) |
| `getGettingStartedChecklist` (query) | convex/myFunctions.ts:11362 | automation_logs, contacts, events, matters, properties | query | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (automation_logs, contacts, events, properties) |
| `getMatterDetails` (query) | convex/myFunctions.ts:930 | documents, events, expenses, matters, notePages, tasks, timeEntries | staff+session | yes @ 978 | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (documents, events, expenses, notePages, tasks, timeEntries) |
| `getPropertyDetails` (query) | convex/myFunctions.ts:1042 | documentGenerationMetadata, notePages, properties | staff+session | no | matter-linked rows of private matters (documentGenerationMetadata, notePages, properties) |
| `getReminderRecipientCandidates` (internalQuery) | convex/myFunctions.ts:1449 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `getResearchAnalysisResults` (query) | convex/myFunctions.ts:1294 | researchNotebooks | staff+firmMatch+session | no | matter-linked rows of private matters (researchNotebooks) |
| `getResearchMessages` (query) | convex/myFunctions.ts:1258 | researchNotebooks | staff+firmMatch+session | no | matter-linked rows of private matters (researchNotebooks) |
| `getSecureFileLink` (mutation) | convex/myFunctions.ts:6973 | documents | sessionCaller+session | no | matter-linked rows of private matters (documents) |
| `logActivity` (internalMutation) | convex/myFunctions.ts:5277 | firmActivity (write) | internal+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `notifyMatterEndorsement` (mutation) | convex/myFunctions.ts:5184 | matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `purgeFirmData` (mutation) | convex/myFunctions.ts:7052 | matters (dynamic) | session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `purgeOldArchiveData` (internalMutation) | convex/myFunctions.ts:7681 | matters (dynamic) | internal; cron "purgeOldArchiveData" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `reassignMattersFromContact` (mutation) | convex/myFunctions.ts:6837 | contacts, matters, properties | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, properties) |
| `regenerateInviteCode` (mutation) | convex/myFunctions.ts:3498 | automation_logs, automation_logs (write), chatConversations, chatConversations (write), contacts, documents, events, expenses, firmActivity (write), invoices, matters, matters (dynamic), properties, tasks, tasks (write), timeEntries, trust_transactions | staff+portal+founder+firmUser+sessionCaller+firmMatch+session | N/A (flag writer) | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (automation_logs, chatConversations, contacts, documents, events, expenses, invoices, properties, tasks, timeEntries, trust_transactions) |
| `removeUnitFromProperty` (mutation) | convex/myFunctions.ts:8279 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `restoreContact` (mutation) | convex/myFunctions.ts:6793 | contacts | firmUser+session | no | matter-linked rows of private matters (contacts) |
| `scanLeaseExpiries` (internalMutation) | convex/myFunctions.ts:8835 | properties | internal; cron "leaseExpiryAlerts" | no | matter-linked rows of private matters (properties) |
| `scanTaskHalfwayReminders` (internalMutation) | convex/myFunctions.ts:8369 | automation_logs (write), contacts, tasks | internal; cron "scanTaskHalfwayReminders" | no | matter-linked rows of private matters (contacts, tasks) |
| `sendChatMessage` (mutation) | convex/myFunctions.ts:4503 | chatConversations, chatConversations (write) | firmUser+sessionCaller+session | no | matter-linked rows of private matters (chatConversations) |
| `sendPushReplyMessage` (internalMutation) | convex/myFunctions.ts:4785 | chatConversations | internal | no | matter-linked rows of private matters (chatConversations) |
| `setMatterPrivacy` (mutation) | convex/myFunctions.ts:8311 | matters | staff+session | N/A (flag writer) | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `softDeleteContact` (mutation) | convex/myFunctions.ts:6725 | contacts | firmUser+session | no | matter-linked rows of private matters (contacts) |
| `updateItem` (mutation) | convex/myFunctions.ts:5450 | matters (dynamic) | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `updateTask` (mutation) | convex/myFunctions.ts:6170 | tasks | firmUser+session | no | matter-linked rows of private matters (tasks) |
| `updateTaskStatus` (mutation) | convex/myFunctions.ts:6099 | tasks | firmUser+session | no | matter-linked rows of private matters (tasks) |
| `verifyLogin` (action) | convex/myFunctions.ts:1855 | properties | session | no | matter-linked rows of private matters (properties) |

### convex/payments.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `completePaystackPayment` (internalMutation) | convex/payments.ts:145 | invoices | internal | no | matter-linked rows of private matters (invoices) |
| `getPaymentProviderStatus` (internalAction) | convex/payments.ts:97 | invoices | internal | no | matter-linked rows of private matters (invoices) |

### convex/paystack.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `handlePaystackWebhook` (httpAction) | convex/paystack.ts:429 | invoices | httpAction | no | matter-linked rows of private matters (invoices) |

### convex/portals.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `adminDeletePortalMessage` (mutation) | convex/portals.ts:5801 | portal_messages | staff+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `archiveNotice` (mutation) | convex/portals.ts:6935 | firmActivity (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `assignTicketToTeamMember` (mutation) | convex/portals.ts:663 | portal_messages (write), tasks (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `cancelClientServiceRequest` (mutation) | convex/portals.ts:585 | portal_messages (write) | portal+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `cancelMaintenanceTicket` (mutation) | convex/portals.ts:503 | portal_messages (write) | portal+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `createClientServiceRequest` (mutation) | convex/portals.ts:1052 | client_service_requests (write), portal_conversations, portal_conversations (write), portal_messages (write) | portal+firmMatch+session | no | matter-linked rows of private matters (portal_conversations) |
| `createConversationFromScheduled` (internalMutation) | convex/portals.ts:3827 | portal_conversations, portal_conversations (write), portal_messages (write) | internal | no | matter-linked rows of private matters (portal_conversations) |
| `createMaintenanceTicket` (mutation) | convex/portals.ts:106 | portal_conversations, portal_conversations (write), portal_messages (write) | portal+firmMatch+session | no | matter-linked rows of private matters (portal_conversations) |
| `createNotice` (mutation) | convex/portals.ts:6835 | firmActivity (write) | staff+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `createPortalInvite` (action) | convex/portals.ts:1405 | automation_logs (write), contacts, contacts (write), matters, properties | staff+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, properties) |
| `ensureContactForClientInvite` (internalMutation) | convex/portals.ts:1814 | contacts, contacts (write), matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `findPropertyByCustomId` (internalQuery) | convex/portals.ts:2551 | properties | internal | no | matter-linked rows of private matters (properties) |
| `getClientActivity` (query) | convex/portals.ts:4601 | firmActivity, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (firmActivity) |
| `getClientContactByUserId` (query) | convex/portals.ts:4853 | contacts | portal+firmMatch+session | no | matter-linked rows of private matters (contacts) |
| `getClientDocuments` (query) | convex/portals.ts:4455 | documents, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (documents) |
| `getClientFinancialSummary` (query) | convex/portals.ts:4789 | invoices, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (invoices) |
| `getClientInvoices` (query) | convex/portals.ts:4651 | invoices, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (invoices) |
| `getClientMattersByUserId` (query) | convex/portals.ts:4914 | contacts, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `getClientMessages` (query) | convex/portals.ts:4534 | clientMessages, matters | portal+firmMatch+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (clientMessages) |
| `getClientServiceRequestsByClient` (query) | convex/portals.ts:1191 | client_service_requests | portal+session | no | matter-linked rows of private matters (client_service_requests) |
| `getConversationMessages` (query) | convex/portals.ts:5534 | portal_messages | sessionCaller+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `getMaintenanceTicketsByProperty` (query) | convex/portals.ts:1318 | properties | staff+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `getPortalConversationsByFirm` (query) | convex/portals.ts:5464 | portal_conversations | staff+firmMatch+session | no | matter-linked rows of private matters (portal_conversations) |
| `getPortalConversationsByParticipant` (query) | convex/portals.ts:5514 | portal_conversations | portal+session | no | matter-linked rows of private matters (portal_conversations) |
| `getPortalMessagesByFirm` (query) | convex/portals.ts:5896 | portal_messages | staff+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `getTenantDocuments` (query) | convex/portals.ts:6445 | documents, properties | portal+firmMatch+session | no | matter-linked rows of private matters (documents, properties) |
| `getTenantInfo` (query) | convex/portals.ts:3932 | properties | portal+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `getTenantLeaseDetails` (query) | convex/portals.ts:6569 | properties | portal+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `getTenantLedger` (query) | convex/portals.ts:4286 | properties | portal+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `getTenantServiceCharges` (query) | convex/portals.ts:4367 | properties | portal+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `linkPortalUserToContact` (internalMutation) | convex/portals.ts:1943 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `markConversationReadByAdmin` (mutation) | convex/portals.ts:5601 | portal_messages | staff+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `markConversationReadByParticipant` (mutation) | convex/portals.ts:5632 | portal_messages | portal+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `processScheduledMessages` (internalAction) | convex/portals.ts:3418 | automation_logs (write), contacts, portal_conversations, portal_conversations (write), portal_messages (write) | internal; cron "processScheduledMessages" | no | matter-linked rows of private matters (contacts, portal_conversations) |
| `relinkPortalUserToProperty` (mutation) | convex/portals.ts:3147 | properties | portal+firmMatch+session | no | matter-linked rows of private matters (properties) |
| `repairPortalUserFirmId` (mutation) | convex/portals.ts:2975 | properties | sessionCaller+session | no | matter-linked rows of private matters (properties) |
| `replyToPortalMessage` (mutation) | convex/portals.ts:5920 | portal_messages (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `resolveFirmFromInvite` (query) | convex/portals.ts:4193 | properties | sessionCaller+session | no | matter-linked rows of private matters (properties) |
| `restoreNotice` (mutation) | convex/portals.ts:6961 | firmActivity (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `selfHealClientContactLink` (mutation) | convex/portals.ts:2890 | contacts | portal+firmMatch+session | no | matter-linked rows of private matters (contacts) |
| `sendAdminReply` (mutation) | convex/portals.ts:5323 | documents (write), portal_messages, portal_messages (write) | staff+firmMatch+session | no | matter-linked rows of private matters (portal_messages) |
| `sendPortalMessage` (mutation) | convex/portals.ts:5069 | documents (write), portal_conversations, portal_conversations (write), portal_messages (write), properties | staff+portal+firmMatch+session | no | matter-linked rows of private matters (portal_conversations, properties) |
| `setupPortalPassword` (action) | convex/portals.ts:2591 | contacts, properties | action | no | matter-linked rows of private matters (contacts, properties) |
| `softDeletePortalMessage` (mutation) | convex/portals.ts:5727 | portal_messages | sessionCaller+session | no | matter-linked rows of private matters (portal_messages) |
| `updateClientServiceRequestStatus` (mutation) | convex/portals.ts:1212 | portal_messages (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `updateMaintenanceTicketStatus` (mutation) | convex/portals.ts:346 | portal_messages (write) | staff+firmMatch+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |

### convex/proactive.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `detectAnomalies` (internalMutation) | convex/proactive.ts:329 | documents, matters, notePages | internal; cron "detectAnomalies" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (documents, notePages) |
| `generateMorningBriefing` (internalAction) | convex/proactive.ts:552 | events, matters, properties, tasks | internal; cron "generateMorningBriefing" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (events, properties, tasks) |
| `getBriefingData` (internalQuery) | convex/proactive.ts:654 | events, matters, properties, tasks | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (events, properties, tasks) |
| `scanDeadlines` (internalMutation) | convex/proactive.ts:136 | events, tasks | internal; cron "scanDeadlines" | no | matter-linked rows of private matters (events, tasks) |
| `scanPropertyPortfolio` (internalMutation) | convex/proactive.ts:1334 | properties | internal; cron "scanPropertyPortfolio" | no | matter-linked rows of private matters (properties) |
| `sendCourtReminders` (internalMutation) | convex/proactive.ts:889 | automation_logs (write), contacts, events, matters | internal; cron "courtDateReminders" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, events) |
| `sendEventReminders` (internalMutation) | convex/proactive.ts:1116 | automation_logs (write), events | internal; cron "eventDateReminders" | no | matter-linked rows of private matters (events) |

### convex/propertyRelationships.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `createRelationship` (mutation) | convex/propertyRelationships.ts:444 | properties, property_relationships (write) | staff+session | no | matter-linked rows of private matters (properties) |
| `getRelationships` (query) | convex/propertyRelationships.ts:619 | properties, property_relationships | staff+session | no | matter-linked rows of private matters (properties, property_relationships) |
| `importTenanciesAsRelationships` (mutation) | convex/propertyRelationships.ts:714 | properties, property_relationships, property_relationships (write) | staff+session | no | matter-linked rows of private matters (properties, property_relationships) |

### convex/queryMetrics.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `recordTableSizes` (internalMutation) | convex/queryMetrics.ts:43 | matters (dynamic) | internal; cron "recordTableSizes" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |

### convex/retainerBilling.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `advanceStagedOutbox` (internalMutation) | convex/retainerBilling.ts:692 | invoice_outbox, invoices (write) | internal; cron "advanceStagedRetainerOutbox" | no | matter-linked rows of private matters (invoice_outbox) |
| `approveAndSendNow` (mutation) | convex/retainerBilling.ts:316 | invoices (write) | firmUser+session | no | write channel only: invoices (write) |
| `createInvoiceFromOutbox` (internalMutation) | convex/retainerBilling.ts:939 | invoices (write) | internal | no | write channel only: invoices (write) |
| `getOutboxForFirm` (query) | convex/retainerBilling.ts:244 | invoice_outbox | firmUser+session | no | matter-linked rows of private matters (invoice_outbox) |
| `getOutboxStats` (query) | convex/retainerBilling.ts:277 | invoice_outbox | firmUser+session | no | matter-linked rows of private matters (invoice_outbox) |
| `processOutboxEntry` (internalAction) | convex/retainerBilling.ts:745 | invoices (write) | internal | no | write channel only: invoices (write) |
| `retryFailed` (mutation) | convex/retainerBilling.ts:501 | invoices (write) | firmUser+session | no | write channel only: invoices (write) |
| `scanMattersForRetainerCycle` (internalMutation) | convex/retainerBilling.ts:542 | contacts, invoice_outbox (write), matters | internal; cron "scanMattersForRetainerCycle" | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `skipCycle` (mutation) | convex/retainerBilling.ts:453 | matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `upsertMatterRetainerSchedule` (mutation) | convex/retainerBilling.ts:168 | matters | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |

### convex/round54LiveTest.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `dumpRecentAutomationLogs` (internalQuery) | convex/round54LiveTest.ts:148 | automation_logs | internal | no | matter-linked rows of private matters (automation_logs) |
| `femiOwolabiAudit` (internalQuery) | convex/round54LiveTest.ts:177 | automation_logs, contacts, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (automation_logs, contacts) |
| `linkOwolabiClient` (internalMutation) | convex/round54LiveTest.ts:118 | contacts, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `resolveFemiOwolabiTarget` (internalQuery) | convex/round54LiveTest.ts:111 | contacts, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |

### convex/search.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `searchAll` (query) | convex/search.ts:58 | contacts, documents, matters, properties, tasks | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, documents, properties, tasks) |

### convex/seedVmsPersonas.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `seed` (mutation) | convex/seedVmsPersonas.ts:63 | properties, properties (write) | founder+session | no | matter-linked rows of private matters (properties) |

### convex/sentry.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `archiveAutomationLogsByRecipient` (mutation) | convex/sentry.ts:1080 | automation_logs | sentry+session | no | matter-linked rows of private matters (automation_logs) |
| `collectRentPayment` (mutation) | convex/sentry.ts:261 | properties | sentry+session | no | matter-linked rows of private matters (properties) |
| `deleteAutomationLogsByRecipient` (mutation) | convex/sentry.ts:1107 | automation_logs | sentry+session | no | matter-linked rows of private matters (automation_logs) |
| `getAutomationLogs` (query) | convex/sentry.ts:1012 | automation_logs | sentry+session | no | matter-linked rows of private matters (automation_logs) |
| `logAutomation` (mutation) | convex/sentry.ts:947 | automation_logs (write) | sentry+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `markChargeAsPaid` (mutation) | convex/sentry.ts:575 | automation_logs (write) | sentry+session | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `processInboundMessage` (internalMutation) | convex/sentry.ts:1183 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `resetMonthlyServiceCharges` (internalMutation) | convex/sentry.ts:1651 | properties | internal+session; cron "monthlyServiceChargeReset" | no | matter-linked rows of private matters (properties) |
| `runDailyAutomation` (internalMutation) | convex/sentry.ts:1517 | automation_logs (write) | internal+session; cron "sentryDailyAutomation" | no | write channel: rows referencing private matters (notifications/messages/audit log) reachable by non-assigned recipients |
| `sendServiceChargeReminders` (internalMutation) | convex/sentry.ts:1253 | automation_logs, automation_logs (write), properties | internal; cron "serviceChargeWhatsAppReminder" | no | matter-linked rows of private matters (automation_logs, properties) |
| `submitPublicLead` (mutation) | convex/sentry.ts:868 | properties | mutation | no | matter-linked rows of private matters (properties) |

### convex/sentryWebhook.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `handleChakraWebhook` (httpAction) | convex/sentryWebhook.ts:90 | contacts | httpAction | no | matter-linked rows of private matters (contacts) |

### convex/tenancyLifecycle.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `bulkUpdateProperties` (mutation) | convex/tenancyLifecycle.ts:2391 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `getPropertyFinancialSummary` (query) | convex/tenancyLifecycle.ts:2041 | properties | staff+session | no | matter-linked rows of private matters (properties) |
| `getResidentProfile` (query) | convex/tenancyLifecycle.ts:1402 | documents, portal_conversations | staff+session | no | matter-linked rows of private matters (documents, portal_conversations) |

### convex/trustAccount.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `deleteTrustTransaction` (mutation) | convex/trustAccount.ts:455 | trust_transactions | session | no | matter-linked rows of private matters (trust_transactions) |
| `getTrustBalance` (query) | convex/trustAccount.ts:320 | trust_transactions | firmUser+session | no | matter-linked rows of private matters (trust_transactions) |
| `getTrustTransactions` (query) | convex/trustAccount.ts:292 | trust_transactions | firmUser+session | no | matter-linked rows of private matters (trust_transactions) |
| `recordTrustTransaction` (mutation) | convex/trustAccount.ts:143 | trust_transactions, trust_transactions (write) | firmUser+session | no | matter-linked rows of private matters (trust_transactions) |
| `reverseTrustTransaction` (mutation) | convex/trustAccount.ts:353 | trust_transactions, trust_transactions (write) | firmUser+session | no | matter-linked rows of private matters (trust_transactions) |

### convex/visitorManagement.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `checkInVisitor` (mutation) | convex/visitorManagement.ts:757 | automation_logs (write), contacts | mutation | no | matter-linked rows of private matters (contacts) |
| `generateVisitorToken` (mutation) | convex/visitorManagement.ts:289 | automation_logs (write), contacts | sessionCaller+session | no | matter-linked rows of private matters (contacts) |
| `getGatekeeperProperties` (mutation) | convex/visitorManagement.ts:1164 | properties | mutation | no | matter-linked rows of private matters (properties) |
| `sendResidentArrivalWhatsApp` (internalAction) | convex/visitorManagement.ts:905 | automation_logs (write), contacts | internal | no | matter-linked rows of private matters (contacts) |
| `sendVisitorWhatsApp` (internalAction) | convex/visitorManagement.ts:496 | automation_logs (write), contacts | internal | no | matter-linked rows of private matters (contacts) |

### convex/voiceCapture.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `deleteCapture` (mutation) | convex/voiceCapture.ts:2555 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `finalizeCapture` (action) | convex/voiceCapture.ts:1929 | contacts, events, matters, properties, tasks, voiceCaptures | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts, events, properties, tasks, voiceCaptures) |
| `getCaptureByLocalId` (query) | convex/voiceCapture.ts:2434 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `getSegmentUrl` (query) | convex/voiceCapture.ts:2528 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `linkCapture` (mutation) | convex/voiceCapture.ts:2413 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `listRecentCaptures` (query) | convex/voiceCapture.ts:2448 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `repolish` (action) | convex/voiceCapture.ts:2601 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `saveShorthand` (mutation) | convex/voiceCapture.ts:2392 | voiceCaptures | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |
| `uploadSegment` (action) | convex/voiceCapture.ts:1748 | voiceCaptures, voiceCaptures (write) | firmUser+session | no | matter-linked rows of private matters (voiceCaptures) |

### convex/voiceCaptureInternal.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `createCaseNoteInternal` (internalMutation) | convex/voiceCaptureInternal.ts:490 | notePages (write) | internal | no | write channel only: notePages (write) |
| `createDiaryEventInternal` (internalMutation) | convex/voiceCaptureInternal.ts:449 | events (write), matters (dynamic) | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `deleteCaptureInternal` (internalMutation) | convex/voiceCaptureInternal.ts:178 | voiceCaptures | internal | no | matter-linked rows of private matters (voiceCaptures) |
| `getCaptureInternal` (internalQuery) | convex/voiceCaptureInternal.ts:123 | voiceCaptures | internal | no | matter-linked rows of private matters (voiceCaptures) |
| `listFirmContactsInternal` (internalQuery) | convex/voiceCaptureInternal.ts:263 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `listFirmEventsInternal` (internalQuery) | convex/voiceCaptureInternal.ts:294 | events | internal | no | matter-linked rows of private matters (events) |
| `listFirmMattersInternal` (internalQuery) | convex/voiceCaptureInternal.ts:206 | contacts, matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (contacts) |
| `listFirmNotePagesInternal` (internalQuery) | convex/voiceCaptureInternal.ts:278 | notePages | internal | no | matter-linked rows of private matters (notePages) |
| `listFirmOpenTasksInternal` (internalQuery) | convex/voiceCaptureInternal.ts:349 | events, tasks | internal | no | matter-linked rows of private matters (events, tasks) |
| `listFirmPropertiesInternal` (internalQuery) | convex/voiceCaptureInternal.ts:318 | properties | internal | no | matter-linked rows of private matters (properties) |
| `patchCaptureInternal` (internalMutation) | convex/voiceCaptureInternal.ts:160 | voiceCaptures | internal | no | matter-linked rows of private matters (voiceCaptures) |
| `upsertCaptureRow` (internalMutation) | convex/voiceCaptureInternal.ts:23 | voiceCaptures, voiceCaptures (write) | internal | no | matter-linked rows of private matters (voiceCaptures) |

### convex/voxSessions.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `askVox` (action) | convex/voxSessions.ts:1022 | voxChunks | firmUser+session | no | matter-linked rows of private matters (voxChunks) |
| `deleteSession` (mutation) | convex/voxSessions.ts:1297 | voxChunks, voxSessions | firmUser+session | no | matter-linked rows of private matters (voxChunks, voxSessions) |
| `finalizeSession` (action) | convex/voxSessions.ts:699 | matters, voxChunks, voxChunks (write), voxSessions | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (voxChunks, voxSessions) |
| `generateFollowUpDraft` (action) | convex/voxSessions.ts:945 | matters, voxSessions | firmUser+session | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) + matter-linked rows of private matters (voxSessions) |
| `getSegmentAudioUrl` (query) | convex/voxSessions.ts:1146 | voxSessions | firmUser+session | no | matter-linked rows of private matters (voxSessions) |
| `getSession` (query) | convex/voxSessions.ts:1108 | voxSessions | firmUser+session | no | matter-linked rows of private matters (voxSessions) |
| `listSessions` (query) | convex/voxSessions.ts:1076 | voxSessions | firmUser+session | no | matter-linked rows of private matters (voxSessions) |
| `purgeExpiredVoxAudioInternal` (internalMutation) | convex/voxSessions.ts:1359 | voxSessions | internal; cron "purgeVoxAudioPastRetention" | no | matter-linked rows of private matters (voxSessions) |
| `renameSpeaker` (mutation) | convex/voxSessions.ts:1219 | voxSessions | firmUser+session | no | matter-linked rows of private matters (voxSessions) |
| `toggleActionItem` (mutation) | convex/voxSessions.ts:1263 | voxSessions | firmUser+session | no | matter-linked rows of private matters (voxSessions) |
| `updateSessionMeta` (mutation) | convex/voxSessions.ts:1174 | voxChunks, voxSessions | firmUser+session | no | matter-linked rows of private matters (voxChunks, voxSessions) |
| `uploadSegment` (action) | convex/voxSessions.ts:538 | voxSessions, voxSessions (write) | firmUser+session | no | matter-linked rows of private matters (voxSessions) |

### convex/voxSessionsInternal.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `appendCustomDraft` (internalMutation) | convex/voxSessionsInternal.ts:356 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `appendSessionSegment` (internalMutation) | convex/voxSessionsInternal.ts:76 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `closeSessionRow` (internalMutation) | convex/voxSessionsInternal.ts:141 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `getSessionRowInternal` (internalQuery) | convex/voxSessionsInternal.ts:168 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `listFirmMattersForVoxInternal` (internalQuery) | convex/voxSessionsInternal.ts:410 | matters | internal | no | private matter rows themselves (title, referenceNumber, suitNumber, court, nextAdjournedDate, stage, clientId, assignedUsers…) |
| `listSessionTurnsInternal` (internalQuery) | convex/voxSessionsInternal.ts:426 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `patchSessionInternal` (internalMutation) | convex/voxSessionsInternal.ts:389 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `searchVoxChunksInternal` (internalQuery) | convex/voxSessionsInternal.ts:457 | voxChunks | internal | no | matter-linked rows of private matters (voxChunks) |
| `upsertSessionRow` (internalMutation) | convex/voxSessionsInternal.ts:22 | voxSessions, voxSessions (write) | internal | no | matter-linked rows of private matters (voxSessions) |
| `writeSessionChunks` (internalMutation) | convex/voxSessionsInternal.ts:309 | voxChunks, voxChunks (write), voxSessions | internal | no | matter-linked rows of private matters (voxChunks, voxSessions) |
| `writeSessionOutputs` (internalMutation) | convex/voxSessionsInternal.ts:245 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |
| `writeTranscriptSegments` (internalMutation) | convex/voxSessionsInternal.ts:188 | voxSessions | internal | no | matter-linked rows of private matters (voxSessions) |

### convex/whatsappOptIn.ts

| function | file:line | tables read | caller type | FILTERS-PRIVATE | leaks |
| --- | --- | --- | --- | --- | --- |
| `recordWhatsAppInbound` (internalMutation) | convex/whatsappOptIn.ts:198 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `resolveWhatsAppWindowState` (internalQuery) | convex/whatsappOptIn.ts:144 | contacts | internal | no | matter-linked rows of private matters (contacts) |
| `sendWhatsAppOptInHandshake` (action) | convex/whatsappOptIn.ts:416 | automation_logs (write), contacts | firmUser+session | no | matter-linked rows of private matters (contacts) |
| `setWhatsAppOptStatusByPhone` (internalMutation) | convex/whatsappOptIn.ts:216 | contacts | internal | no | matter-linked rows of private matters (contacts) |

## Hand-verified key rows (source-checked)

- `getMatterDetails` (myFunctions.ts:930): privacy enforced at :978 (`assignedUsers` vs session caller id-aliases; firm match at :972; `requestUserId` alias check at :940). The ONLY enforced site in the codebase.
- `setMatterPrivacy` (myFunctions.ts:8311): staff mutation writing the `isPrivate` flag — flag writer, not a read filter.
- `getFirmMetadata` (myFunctions.ts:710): reads `matters` `.take(500)` at :726 and returns `isPrivate: m.isPrivate` (line 732) plus title/referenceNumber/court/nextAdjournedDate/stage for EVERY matter to any firm staff caller. Also the site A3 changes (silent truncation → overflow probing, cap 500 → 2000).
- `getFirmData` (myFunctions.ts:382): full-state fetch via dynamic `fetchByFirm("matters")` (and every other table) — private matters included, no filter. (Dynamic dispatch is why naive grep audits miss it.)
- `searchAll` (search.ts:58): `search_title`/`search_suit` search indexes over matters (:82–:87) filtered by firmId only — private titles/suit numbers match and return.
- `screenForConflicts` (conflictCheck.ts:108): reads all firm matters (:139) and contacts; returns match detail for private matters. A2 keeps it evaluating private matters but must return ONLY `{ restricted: true, message: "Possible conflict on a restricted matter. Speak to the responsible lawyer." }` for non-assigned callers.
- `sendCourtReminders` (proactive.ts:889): reads firm matters; recipients not restricted to `assignedUsers` — the A2 reminder-recipient rule applies here (and to `sendEventReminders`, `scanMattersForRetainerCycle`, `runRuleEngineSweep`-class sweeps, `notifyMatterEndorsement`).
- `backups.runBackup` (backups.ts:313): exports every table in `ALL_TABLES` (matters included, :61) via dynamic `ctx.db.query(args.tableName)` (:540).
- `handleAgentInspect`/`handlePushReply` (http.ts routes): reach `matters`/chat matter-linked rows through their handlers.

## A1/A2/A3 enforcement plan (from this audit)

1. **A1 `convex/matterVisibility.ts`:** `VisibilityScope` (`callerIds`, `canSee(matter)`, `hiddenMatterIds`), `loadVisibility(ctx, caller, firmId)`, `filterByMatter(rows, scope, matterIdOf)`; index-based lookup — add `by_firm_private ["firmId","isPrivate"]` index on `matters`; never a full scan.
2. **A2 enforce at:** `getFirmMetadata`, `getFirmData`, `searchAll` (server search must filter), ALOA/Vox/voice context builders (voiceCaptureInternal/voxSessionsInternal rows), reminders/notifications/emails (recipient restriction to `assignedUsers`), exports (`getExportData`, `backups.runBackup`), `getGettingStartedChecklist`, portal staff paths, conflict-check restricted response.
3. **A3:** `getFirmMetadata` `.take(n+1)` overflow probing (matching `getFirmData`), matter cap 2000 (most recently updated), client non-dismissible notice on Matters/Documents/Tasks when overflow includes that table.
4. **A4:** tests per spec (`tests/unit/privateMatterVisibility.test.ts`, conflict restricted response, overflow 501, static guard via `convex/matterVisibility.allowlist.json`).

## Scanner limits (honesty notes)

- Edges are name-matched on sanitized (comment-free) bodies — a rare same-name collision across scopes could over-attribute reads; over-inclusion is the safe direction for a security audit and all key rows above are source-verified.
- The quoted-`"matters"` dynamic rule can in principle match a display string; none found on hand-check (all current hits are real table dispatches: `getFirmData`, `backups`, `handleAgentInspect`).
- `FILTERS-PRIVATE` "no" rows that only write audit/log tables carry no read exposure; their classification is in the leaks column.

---

## A2 enforcement decisions (Round 1, 2026-12-09 — what shipped and why)

Enforced (server-side, caller-relative where a caller exists):

- `getFirmMetadata`: caller = requireStaffCaller → scope filter on matters projection; tasks/events/properties by `matterId`; invoices by canonical `matterId` OR legacy `matter` snapshot id; contacts by the all-links-hidden rule (`filterByMatterRefs` over `matterIds` + legacy `matterId`).
- `getFirmData`: caller = requireFirmUser → same scope; matters + every matter-linked table fetched there (tasks, documents (either convention), events, invoices, timeEntries, expenses, noteNotebooks, notePages, researchNotebooks, chatConversations, clientMessages, properties, externalCounselInvites, contacts).
- `searchAll`: title/suit matches filtered by `scope.canSee` before merge; linked rows filtered per table.
- `screenForConflicts`: private matters still EVALUATE; matches for hidden matters collapse to the restricted stub `{ kind: "matter", restricted: true, name: "Restricted matter", detail: "Possible conflict on a restricted matter. Speak to the responsible lawyer." }` — no title, no id, no matched name. Contact matches stay (firm directory data, not matter content).
- `getGettingStartedChecklist`: NO caller identity exists on this query (firmId-only) — fail-closed deterministic rule: private matters never satisfy onboarding checks; court events linked to private matters don't tick "add a court date".
- Voice/Vox context builders (`voiceCaptureInternal.listFirmMattersInternal`, `listFirmContactsInternal`, `listFirmNotePagesInternal`, `listFirmEventsInternal`, `listFirmPropertiesInternal`, `listFirmOpenTasksInternal`, `voxSessionsInternal.listFirmMattersForVoxInternal`): new optional `callerAliases` arg carries the session caller's id/email aliases through `ctx.runQuery`; FAIL-CLOSED when absent (all private matters hidden). All in-flight callers (voiceCapture.ts, voxSessions.ts) pass `[...callerIdAliases(auth.user)]`.
- `voiceCapture.listRecentCaptures` / `getCaptureByLocalId`: captures linked to hidden matters drop / read as not-found.
- `proactive.sendEventReminders`: events linked to a private matter notify only the intersection of event assignees and matter `assignedUsers`; empty intersection skips the event. (`sendCourtReminders` team leg already notifies only matter `assignedUsers`; its client leg goes to the matter's represented CLIENT — an external party, not a firm-staff leak; `notifyMatterEndorsement` recipients are already matter `assignedUsers` minus the actor.)
- `founderMetrics` (getFounderMetrics, getFounderAlerts, getFirmHealthDetails, getExportData): private matters excluded from every founder aggregate — the founder is never an assignee.

Deliberately NOT row-filtered (documented decisions):

- `backups.runBackup`: a data-durability artifact with no caller and no client read path (R2/GitHub/Telegram targets, restore-only consumer). Filtering would drop private matters from restores — data loss. Artifact confidentiality is access control (private repo/founder channel), same trust level as the DB itself.
- Portal client reads (`getClientActivity`, `getClientInvoices`): the portal caller is the matter's OWN client (scoped by clientId filter) — a party, not firm staff.
- Write channels (automation_logs/audit rows) and entity mutations (delete/link/patch by id): read-surface enforcement is this phase's contract; write-path enforcement is its own future round.
- `http.ts` agent-inspect: admin break-glass — explicitly deferred per the A0 scope note.

## A4 closure (2026-12-09)

The static guard shipped: `convex/matterVisibility.allowlist.json` + `scripts/checkMatterVisibilityAllowlist.mjs` (now part of `npm run lint`). Every module that DIRECTLY reads `matters` is registered with a disposition — 7 module-consuming enforced, 2 enforced-inline (deterministic no-caller rules), 10 documented deferrals (durability/integrity/write-path/test-harness classes above). A NEW matters reader fails CI until it consumes the visibility module or writes down a deferral. The master battery `tests/unit/privateMatterVisibility.test.ts` proves the workstream end-to-end: conflict restricted response (real handler), overflow 501, guard green, and the A1→A3 chain cohering in one source.
