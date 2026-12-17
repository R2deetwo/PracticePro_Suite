# ESTATE OPERATIONS — COMMAND CENTRE REDESIGN · PHASE 1 AUDIT
**Feature inventory, gap analysis and IA plan. Discovery and audit only — no code, schema or backend function was modified; nothing was deployed.**

Repo: `R2deetwo/PracticePro_Suite` @ `541ef66f` (branch `documents-workspace-ux` = `origin/main`). Date: 2026-12-17.
Method: read-only source audit of every estate-operations module (cadence, maintenance, community/amenities, VMS/security, communications, tasks/contacts/notifications integration, entitlements). Every claim cites `file:line`; **CONFIRMED** = read directly, **INFERRED** = concluded from confirmed evidence.
Products: **Vega** = legal practice workspace; **Atrium** = property/estate OS; **Komplete** = unified. The command centre belongs to Atrium + Komplete only (standalone Vega must not receive it).

---

## 1. MODULE MAP

| # | Module | Frontend | Backend | Purpose | Entry point / product visibility |
|---|--------|----------|---------|---------|----------------------------------|
| 1 | **Estate Operations workspace (cadence)** | `src/components/atrium/OperationsCadenceView.tsx` (942 ln); content+clock in `src/utils/operationsCadence.ts` (455 ln) | `convex/estateOperations.ts` (601 ln) | Recurring PM/FM/CSO duty checklists (weekly/monthly/quarterly/annual), per-estate ticks, custom routines, one-tap task dispatch, PM/FM/CSO contact cards, operating-model toggle | Route key `'operations'` → `App.tsx:840-848` wrapped in `<FeatureGuard requiredProduct="property">`; sidebar item "Operations" (`Sidebar.tsx:523-527`) gated by `hasPropertyFeatures` → **Atrium + Komplete only; standalone Vega blocked** |
| 2 | **Maintenance ticket lifecycle** | Tenant submit: `src/components/tenant/TenantPortal/MaintenanceTab.tsx`; per-property triage: `src/components/details/PropertyDetailView.tsx:453-471`; conversation triage: `src/components/MessagesView.tsx:1050-1052`; **firm-wide console: `src/components/atrium/MaintenanceQueue.tsx` (370 ln) — ORPHANED, zero importers (grep-confirmed)** | `convex/portals.ts` (`createMaintenanceTicket` ~119, `getMaintenanceTicketsByTenant` ~270, `getMaintenanceTicketsByFirm` ~300, `getTicketById` ~314, `updateMaintenanceTicketStatus` ~345, `cancelMaintenanceTicket` ~516, `getMaintenanceTicketsByProperty` ~683, `assignTicketToTeamMember`) | Resident-submitted repair tickets with type, priority, assignment, threaded replies, attachments, resolution notes | Tenant Portal (Atrium/Komplete residents), Property detail view; the firm-wide queue has **no nav entry today** |
| 3 | **Estate Community (Amenities / Bulletins / Provider directory)** | Staff admin: `src/components/settings/EstateCommunitySettings.tsx` + `EstateCommunityAdminPanel.tsx`; resident: `src/components/tenant/EstateCommunityResidentView.tsx` | `convex/estateCommunity.ts` (793 ln) | Amenity CRUD + slot booking + approval queue; community bulletins; vetted vendor directory | Settings → Estate Community (plan/add-on gated, `entitlements.ts:185`); resident tab in Tenant Portal (`TenantPortal/index.tsx:239`) gated by `communityFeatures.amenityBooking` |
| 4 | **SentryPass VMS (visitors, gatehouse, staff passes, CSO)** | `src/components/SecurityAccessView.tsx` hosting `SentryReportsPanel` (:441), `GatehouseAccountsPanel` (:452), `StaffPassesPanel` (:462), `SentryCsoPanel` (:474); gate terminal `src/components/portal/GatekeeperInterface.tsx` | `convex/visitorManagement.ts` (2175 ln), `convex/gatehouseAccounts.ts`, `convex/sentryPortal.ts`, `convex/sentryPortalCore.ts`, `convex/wooshGatehouse.ts` | Visitor pass issue/verify/check-in/out, business vs personal passes, staff time-tracking passes, denied entries, daily/on-site/historical/security reports, credential rotation, gate-log retention | Sidebar/`securityAccess` route blocked on Vega (`App.tsx:849-851`); VMS itself is a **paid add-on on every plan** (`visitorManagement.ts:186-197`) |
| 5 | **Resident notices / conversations / broadcasts** | `TenantPortal/NoticesTab.tsx` (reads `api.portals.getActiveNotices`), `MessagesView`, `BroadcastBanner` | `convex/portals.ts` (notices CRUD ~7283-7464, conversations/messages), `convex/broadcasts.ts`, `convex/scheduled_messages` dispatcher via `portals.processScheduledMessages` | Firm→tenant operational notices (with priority), resident 1:1 threads, broadcast banners, scheduled WhatsApp/email | Tenant Portal + staff messaging; AutomationCenter (`atrium/AutomationCenter.tsx`) composes rent/SC/maintenance-update messages |
| 6 | **Estate-ops analytics slice** | `src/components/reports/EstateOperationsAnalytics.tsx` (267 ln) | re-reads `estateOperations.getEstateOperationsSettings` + `getEstateCadenceState` per estate | "Pulse" KPI tiles + per-estate cadence completion bars | Analytics → PropertyReports (`reports/PropertyReports.tsx:14,138`) |
| 7 | **Task dispatch bridge** | Task form modal via `openModal('newTask', …)` (`OperationsCadenceView.tsx:321-342`) | `convex/myFunctions.ts createTask:5734-5880` (accepts `cadenceDispatch` block :5756-5835) | Turns a cadence item into a real `tasks` row + dispatch row in one transaction | Tasks module (all products) |
| 8 | **Operational role-holders (staff contacts)** | `src/components/forms/ContactForm.tsx` estate-ops section (:330-347, :1120-1180) | `contacts` table fields + `estateOperations.getEstateOperationalContacts:506` | Tags a contact as PM/FM/CSO/gatehouse/maintenance for ONE estate, with duty hours + resident-directory publication | Contacts module; residents read via `portals.getResidentEstateDirectory:8314` |
| 9 | **Service request type config** | `src/components/settings/ServiceRequestTypesConfig.tsx` | `service_request_types` table + `portals.getServiceRequestTypes` | Admin-configurable resident/client request types incl. `defaultPriority` | Settings |
| 10 | **(Legacy/dead)** `MaintenanceQueue.tsx` firm-wide console | — | consumes `portals.getMaintenanceTicketsByFirm` | Built in "Round D" to close the triage loop, **currently mounted nowhere** | — |

**No standalone "Estate Overview" landing view exists anywhere** (grep for `operations` view keys and estate summary endpoints — CONFIRMED absent).

---

## 2. DATA MODEL

All definitions in `convex/schema.ts`. "Status vocab" = exact literal values.

### Maintenance — `maintenance_tickets` (`schema.ts:2541-2570`)
`firmId, propertyId, unitId, tenantId, tenantName, subject, description, category(plumbing|electrical|structural|other), requestTypeKey, requestTypeLabel, status, priority, assignedTo, resolution, cancellationNote, cancelledAt, conversationId, images[storageIds], createdAt, updatedAt`.
- **Status:** `open | in_progress | resolved | closed | cancelled` (:2554). **Priority:** optional `low | medium | high | urgent` (:2555). **No dueDate / SLA field.**
- Indexes: `by_firm, by_property, by_tenant, by_status, by_firm_status, by_conversation` (:2565-2570).
- Vega twin: `client_service_requests` (:2513-2539) — same status/priority vocab, matter-scoped.

### Cadence (Dec 16 2026) — **MUST-PRESERVE set**
- `estate_operations_settings` (:3487-3509): `firmId, propertyId (unique per estate), operatingModel('shared'|'merged'), cadenceProgress[{key=\`${cycle}::${itemKey}\`, cycle, itemKey, doneAt, doneBy}], createdAt, updatedAt`. Indexes `by_firm, by_property`.
- `estate_cadence_templates` (:3517-3533): `title, detail, domain('pm'|'fm'|'cso'|'shared'), cycle('weekly'|'monthly'|'quarterly'|'annual'), active, createdBy, createdByName, createdAt, updatedAt`.
- `estate_cadence_dispatches` (:3544-3560): `cycle, itemKey, periodStart(ms), source('builtin'|'template'), templateId, taskId, createdBy, createdAt`. Indexes `by_firm, by_property, by_occurrence(propertyId,cycle,itemKey,periodStart), by_task`.
- `users.operationalRole` (:170-174): `'pm' | 'fm' | absent` — the persisted default lens.
- `contacts` operational block (:453-471): `operationalRole('pm'|'fm'|'cso'|'gatehouse'|'maintenance'), operationalEstateId, dutyHours, showInResidentDirectory` + index `by_operational_estate(firmId, operationalEstateId)` (:498).

### Inspections / legacy per-property
- `properties.maintenanceHistory` (:1517) — free-form JSON array; type `MaintenanceRecord` in `src/types.ts:312` with statuses `reported|in_progress|escalated|fulfilled|cancelled`, priority `low|medium|high|emergency`, vendorName, cost. **INFERRED:** legacy denormalised log, distinct from tickets; PropertyTrackingView renders it (`PropertyTrackingView.tsx:67`).

### Amenities (`schema.ts:4135-4180`)
- `estate_amenities`: `firmId, name, location, slotDurationMinutes, operatingHours(any), maxConcurrentBookings, bookingWindowDays, requiresApproval, isActive, imageUrl`. **No propertyId — firm-scoped only** (CONFIRMED from field list).
- `estate_amenity_bookings`: `amenityId, residentUserId, residentName, propertyId(optional), unitId(optional), bookingDate(YYYY-MM-DD), slotStart/slotEnd(ms), status('pending'|'approved'|'rejected'|'cancelled'), residentNotes, adminNotes, reviewedBy, reviewedAt`. **No priority, no dueDate.** Indexes incl. `by_date(bookingDate)` (firm-less prefix, :4179) and `by_firm_status`.

### Communications
- `portal_notices` (:2930-2955): `title, body, priority('normal'|'important'|'urgent'), isPinned, propertyId, unitId, status('active'|'archived'), expiresAt` — the *operational* notice board.
- `estate_bulletins` (:4185-4206): `category, eventDate, eventLocation, propertyIds[], isPinned, status('active'|'archived')` — the *community* board ("NOT operational notices", :4182-4184).
- `portal_conversations` (:2751-2779) / `portal_messages` (:2785+, `linkedTicketId` :2811): resident 1:1 threads, `unreadByAdmin`, `lastMessageIsAutomation`.
- **No complaint table exists anywhere** (grep `complaint|complaints` over src+convex: zero matches — CONFIRMED).

### Visitors / security (`schema.ts:3213-3635`)
- `visitor_tokens`: `status('active'|'used'|'expired'|'revoked'), visitType('personal'|'business'), passCategory('visitor'|'staff'), visitDate(YYYY-MM-DD string), expiresAt(ms), expiryWindowHours, gracePeriodMinutes, checkedInAt/checkedOutAt, checkedInBy, admittedByShiftId/Label, tokenCode, passRef, deliveryMethod('client_share'|'portal_api'|'none'), residentClearedAt, whatsappErrorClass/whatsappError, revokedAt/Reason`. **No priority.** Rich indexes incl. `by_property_status`, `by_expires` (:3303-3315).
- `securityEvents` (:3885+): `eventType('sentry_denied_entry'|'sentry_pass_attempt_rejected'|'rate_limit_exceeded'|…), details(JSON string), timestamp` — **infrastructure security events, not estate incident reports**.
- `gatehouse_accounts` (`active|revoked`), `gatehouse_sessions`, `sentry_shifts` (`provisioning|active|rotated_out|revoked`), `sentry_portal_sessions` (`kind:'gatehouse'|'cso'`), `sentry_estate_settings` (:3436-3479: `csoName/Email/Phone, rotationSchedule('manual'|'12h'|'24h'|'weekly'), nextRotationAt, outboundWebhookUrl, logRetentionDays, csoOtp*`).
- `sentry_arrival_requests` (:3392-3428): **RETIRED 2026-11-25** — statuses `pending|approved|rejected|expired`, no surface writes new rows.

### Shared plumbing
- `tasks` (:500-528): `status` free string — runtime vocab `todo|in_progress|pending_verification|done` (`src/types.ts:9` TaskStatus enum; `'Done'` capital-D legacy rows tolerated at `operationsCadence.ts:413` and `EstateOperationsAnalytics.tsx:118`); `dueDate` nullableString YYYY-MM-DD; `priority` free string (`'Low'|'Medium'|'High'` enum, lowercase `'medium'` default at `myFunctions.ts:5799`); `assigneeType('team'|'client'|'tenant')`, `isSharedWithPortal`, `idempotencyKey`. Indexes `by_status(firmId,status)`, `by_dueDate(firmId,dueDate)`.
- `events` (:738-772): calendar; matter-centric, `date/endDate` strings, `recurrence` any. **No propertyId field** → cadence/estate items cannot become calendar events today without an additive field.
- `notifications` (:632-663): in-app bell rows; `app_notifications` (:4021+) separate push stream.
- `audit_logs` (:3115-3131): `action, resource, resourceId, actorId/Name/Role, metadata, timestamp`.
- `proactive_insights` (:3066-3092): `category('deadline'|'anomaly'|'briefing'|'property'), severity('info'|'warning'|'critical'), entityType, dedupKey, dismissed, snoozedUntil`.
- `service_request_types` (:2490-2506): `portalType('resident'|'client'), key, label, category, defaultPriority(low|medium|high|urgent), isActive`.
- `properties` (:1492-1567): status free string, `units[]` JSON, `coreServices`, `minimumVend*`. Legacy `id` (UUID) alongside Convex `_id` (:1555) — **dual-id reality**.

---

## 3. CADENCE DEEP-DIVE (Dec 16 implementation — preserved verbatim in the redesign)

### Content + clock — `src/utils/operationsCadence.ts`
- `CADENCE` map (:88-201): 4 cycles × 4 built-in items = 16 duties, each `{title, detail, domain}`; domains `pm|fm|cso|shared` (`Domain`, :28). Weekly items include generator/diesel reconciliation, common-area walk, ticket-SLA review, gate-log review (:94-115).
- `Lens = 'all'|'pm'|'fm'|'shared'` (:27); `itemVisible` (:227-233): PM lens shows pm+shared+cso; FM lens shows fm+shared+cso; Shared lens shows shared+cso only (cross-domain handoffs).
- Clock: `cycleStart` (:258-277) — Monday-start weeks, calendar month/quarter/year, **local time**; `isDoneInCycle` (:284-291) compares `doneAt >= cycleStart`; `periodWindow` (:332-383) produces `{start, end, label ("Week of 14–20 Dec"), dueDate (YYYY-MM-DD), sentence}` — the exact window that rides into dispatched tasks.
- Row state machine `cadenceRowState` (:415-439): `due | active | done`; `TASK_DONE_STATUSES = {'done','completed'}` (:413). Priority: a dispatch whose task is done → done; a manual tick valid for the period → done; a live dispatch → active; else due. A dispatch whose task was **deleted** reads as due again and the next "Create task" relinks the same row (backend :464-465, :396-405).
- `cycleProgress` (:443-454) counts done/total counting both manual ticks and task-satisfied periods.

### Backend — `convex/estateOperations.ts`
- `assertEstateInFirm` (:61-68): loads the property row, throws unless `property.firmId === caller.firmId`. Every public function calls `requireStaffCaller` (bearer-only, portal roles rejected — `callerAuth.ts:136-148`) + this.
- `getEstateOperationsSettings` (:71-105): operating model + clamped `logRetentionDays` (from `sentry_estate_settings`, default 90, clamp 30–180 :47-56) + raw `cadenceProgress` array. Deliberately "a dumb read" — tick validity decided client-side (:98-101).
- `saveEstateOperatingModel` (:108-165): validates `'shared'|'merged'`, upserts, **writes an `audit_logs` row** (actor, timestamp, estate scope, previousModel) :148-161.
- `setOperationalRole` (:168-184): self-service only; patches the caller's own `users.operationalRole` to `'pm'|'fm'|undefined`.
- `setCadenceItemDone` (:194-247): validates cycle ∈ 4 values, itemKey ≤200 chars; replaces the entry with key `` `${cycle}::${itemKey}` `` in `cadenceProgress` (bounded array, no cron, no audit row by design :186-193).
- `saveEstateCadenceTemplate` (:281-339) / `deleteEstateCadenceTemplate` (:341-364): validated (`validateTemplateInput` :262-279: title ≤140, detail ≤600, domain/cycle whitelists), estate-scoped (firm+property asserted on edit/delete :310-311, :358-359).
- `upsertCadenceDispatch` (:372-418, **internal helper exported for `myFunctions.createTask`**, not a public surface): keyed on `by_occurrence` (property, cycle, item, periodStart); re-creating for the same period relinks instead of stacking.
- `getEstateCadenceState` (:426-498): reads **all** dispatches for the property via `by_property` then filters to current `periodStarts` in memory (:448-455); **per-dispatch `ctx.db.get(taskId)` join** (:458-463) — read-time satisfaction, "one clock, no cron" design note (:30-36). Templates filtered `active !== false`, sorted by createdAt (:480-494).
- `getEstateOperationalContacts` (:506-541): `contacts.by_operational_estate` seek, filters archived/merged, projects `name/role/phone/whatsapp/email/dutyHours/showInResidentDirectory`.
- `purgeExpiredGateLogsInternal` (:549-601): daily cron (registered `crons.ts:528-533`, 03:10 UTC) — deletes concluded (non-`active`) `visitor_tokens` older than the estate's retention window; audit row per non-empty batch; ignores `residentClearedAt` (:543-548).

### Frontend wiring — `OperationsCadenceView.tsx`
- Estate picker: derives estates from `coreState.properties` by **lowercased-address dedup**, one representative per estate (:153-162); `activeEstateId = estateId || firstEstateId` (:164-169); Select shown only when >1 estate (:433-446).
- Queries (:172-199): `getEstateOperationsSettings`, `getEstateCadenceState` (with `periodStarts` from `currentPeriodStarts()` computed once per mount), `getEstateOperationalContacts` — all with `{firmId, propertyId, userEmail, sessionToken}`.
- Ticks: optimistic `pendingTicks` overlay, mutation `setCadenceItemDone`, revert+toast on failure (:210-244).
- Lens: initialised from `currentUser.operationalRole` (:272-275); every manual change persists via `setOperationalRole` (:276-286).
- Custom-template items are merged into each cycle and filtered with the same lens rule inlined (:293-306).
- Task dispatch `createTask` (:321-342): opens the `newTask` modal with `title = "[Week of 14–20 Dec] <item>"`, description carrying the period sentence, `priority: 'Medium'`, `dueDate: period.dueDate`, assignee self + `internalOnly: true`, and the **`cadenceDispatch` block** `{propertyId, cycle, itemKey: item.title, periodStart, source: 'builtin'|'template', templateId}`.
- Row actions (:573+ region): disabled checkbox when state is `active`/done-via-task ("Task active" / "Done via task" chips), "Create task" button when `due`.
- Reference block: PM/FM/CSO duty copy, retention note, notification-routing grid, all inside collapsed `DisclosureGroup`s (:809-929).

### End-to-end task flow
1. `openModal('newTask', …)` → user confirms → `myFunctions.createTask` (`myFunctions.ts:5734`): idempotency dedup (:5751-5760), `requireFirmUser`, inserts `tasks` row with `status:'todo'` default, `dueDate`, `priority` (:5779-5801).
2. If `args.cadenceDispatch` present → `upsertCadenceDispatch` **in the same transaction**, best-effort try/catch (:5820-5837).
3. Notifications: one `notifications` row per assignee, type `task_assignment`, deep link `{view:'tasks', id}` (:5880+); product-aware email footer (:5848-5856).
4. Completion happens through **any** path (TasksView, TaskDetailModal, ALOA, automation engine); the period is satisfied at the next `getEstateCadenceState` read — no write-side hook (design note `estateOperations.ts:30-36`). CONFIRMED: no code patches dispatches on task completion (grep `estate_cadence_dispatches` writers: only `upsertCadenceDispatch`).

---

## 4. INTEGRATION POINTS

| Surface | Linked today | Disconnected |
|---|---|---|
| **Tasks** | Cadence → tasks via `cadenceDispatch` (`myFunctions.ts:5820-5835`); back-propagation read-time (`estateOperations.ts:453-478`); task assignee notifications; task-overdue reminder cron `scanTaskHalfwayReminders` (`crons.ts:318-323`) | No task links *back* to a ticket or booking; tickets have no taskId field |
| **Calendar** | — | **None.** Cadence dispatches create tasks only; `events` table has no propertyId/estate linkage (`schema.ts:738-772`) — cadence due dates never appear on the Calendar |
| **Contacts** | Operational role-holders (contacts block `schema.ts:453-471`, index :498); call/WhatsApp deep links via shared `whatsappShareUrl` builder (`OperationsCadenceView.tsx:126-139`); resident directory `portals.getResidentEstateDirectory:8314` (residency-checked, `showInResidentDirectory` filtered) | Cadence items don't reference their domain's contact; vendors (`estate_service_providers`) not linked to tickets or cadence items |
| **Notifications** | Ticket creation → `notifyFirmAdmins` (`portals.ts` ~230-256); task assignment rows; VMS WhatsApp dispatches; event/court reminder crons | No notification on amenity booking review (explicit TODO `estateCommunity.ts:304-305`); no notification when a cadence period rolls over unfulfilled (by design — no cron) |
| **Files/attachments** | Tickets: `images[]` storageIds (`schema.ts:2561`, upload path `MaintenanceTab.tsx:174-190`); documents table has `propertyId` (`schema.ts:534`) | Cadence templates/tasks have no attachment field; incidents (none exist) would need one |
| **Audit/activity** | Operating-model change audited (`estateOperations.ts:148-161`); gate-log purge audited (:580-596); sentry reports audited via `reportAudit` (`visitorManagement.ts` 5a-5d); amenity booking → `firmActivity.logActivity` (`estateCommunity.ts:265-275`) | Cadence ticks deliberately unaudited (:186-193); ticket status changes — no `audit_logs` row (only `updatedAt` + portal message); booking review unaudited |
| **WhatsApp/email transport** | Shared `communications.ts` core (sendWhatsAppCore :513, sendEmailCore :241); scheduled messages dispatcher (`crons.ts:104-109`); templates registry | Cadence has no messaging surface beyond the contact card links |

---

## 5. ESTATE & ROLE CONTEXT

**Active estate selection** — there is **no estates table and no global "active estate" state**. Each view derives estates client-side from `coreState.properties` (loaded via `CoreContext.tsx:201` from `appState.properties`) with identical address-keyed dedup logic: `OperationsCadenceView.tsx:153-162` and `EstateOperationsAnalytics.tsx:51-59`. Estate identity = the property row's Convex `_id` (`String(e._id ?? e.id)`). Settings tables (`estate_operations_settings`, `estate_cadence_*`, `sentry_estate_settings`) are keyed by that `_id` (`assertEstateInFirm` does `ctx.db.get(propertyId)` — `estateOperations.ts:61-63`).

**Dual-id hazard (CONFIRMED):** `properties` rows carry both legacy `id` (UUID, `schema.ts:1555`) and `_id`. Ticket `propertyId` comes from `tenantInfo.primaryPropertyId` = `primaryUnit.propertyId` = `String(prop._id)` (`portals.ts:4209`, unit mapping ~:4106) — new tickets use `_id`, but `getMaintenanceTicketsByProperty` still implements the two-form lookup (`ctx.db.get` then `properties by custom id filter`, `portals.ts:683-695`) because older rows may carry legacy ids. Any new aggregation must handle both forms or filter through the property row first.

**Server-side auth (strict bearer-only since R16):** `resolveCaller` rejects caller-supplied emails entirely (`callerAuth.ts:81-118`); `requireStaffCaller` blocks Tenant/Client and asserts firm match (:136-148); `assertSameFirm` honours `joinedFirmIds` (:121-129). Estate ops adds `assertEstateInFirm`. **There is no per-role (PM vs FM vs Security vs Estate Administrator) server authorisation anywhere in estateOperations.ts** — any staff caller can tick, template, dispatch, or flip the operating model. Role-based server gates exist only where domain modules enforce them: Estate Community admin CRUD requires `Admin|Founder` (`requireEstateAdmin`, `estateCommunity.ts:92-99`); VMS surfaces run the three-layer gate `assertVmsEntitlementCore` (product scope → `firms.vmsEnabled` capability → `subscriptionAddons.vms` add-on, `visitorManagement.ts:119-210`).

**Client-side permissions:** `usePermissions.ts` is role×solo×plan based (Admin/Lawyer/Paralegal/Founder; portal roles get `allFalse` :41-43). `Sidebar.tsx` gates Operations nav on `hasPropertyFeatures` (from ProductContext). Lens personalisation is the *only* per-user estate-ops preference (`users.operationalRole`).

**Product gating:** `FeatureGuard requiredProduct="property"` (App.tsx:843) → `isFeatureAllowed` (`productAccess.ts:34-50`): `unified` passes everything; aliases `vega≡legal`, `atrium≡property`. Product resolution + aliases: `entitlements.ts:49-74` (`'property'|'sentry' → atrium`, `'komplete' → unified`). ProductContext exposes `hasPropertyFeatures` (Atrium OR Komplete).

**Plan entitlements (frontend authority `entitlements.ts`, backend mirrors):**
- `canUseEstateCommunity = isPropertyFirm && (isProOrAbove || estateCommunity add-on active/trial)` (:179-185); server twin `hasEstateCommunityAccess` also re-checks product capability server-side (`estateCommunity.ts:39-70`).
- `canUseTenantPortal = isGrowthOrAbove && isPropertyFirm` (:213).
- VMS: deliberately **NOT plan-gated** — separate paid add-on for every plan including Komplete/Enterprise (`visitorManagement.ts:186-197`, owner rule 2026-11-22); capability flag `firms.vmsEnabled` granted only by founder approval.
- Atrium property surfaces are plan-independent (surface not perk) — `canUsePropertyManager` rule :164-172.

---

## 6. GAP ANALYSIS vs the five work areas + Operational Overview

### Cross-cutting answers
- **Live aggregated summary endpoint: DOES NOT EXIST.** The only aggregation is client-side and per-estate: `EstateOperationsAnalytics.tsx:82-98` runs 2 queries per estate (settings + cadence state) and sums upward via `onStats` callbacks (:126-128), **capped at 8 estates** (:244). `proactive.scanDeadlines` (`proactive.ts:193+`) aggregates tasks/events/service-charges only — no maintenance tickets, bookings, or cadence items (CONFIRMED from scan body).
- **Overdue/upcoming computation today:** tasks — client filter on `dueDate` + `by_dueDate(firmId,status)` index + `scanDeadlines` (48h warning / past critical) + `scanTaskHalfwayReminders` cron; service charges — `isDefaulter` flag + `flagOverdueServiceCharges` cron every 6h (`crons.ts:21-26`) + automationEngine; maintenance tickets — **no dueDate → no overdue concept**; the only staleness signal is `isStale` (>24h in same status) computed server-side in `getMaintenanceTicketsByProperty` (`portals.ts:706-711`); cadence — "due" = no tick and no live dispatch for the current period (read-time, `operationsCadence.ts:415-439`).
- **Priority/severity fields per domain:** maintenance_tickets ✅ `low|medium|high|urgent` (optional; defaults `'medium'` on create); tasks ✅ free string; portal_notices ✅ `normal|important|urgent`; amenity bookings ❌; visitor passes ❌; cadence items ❌; proactive_insights ✅ `info|warning|critical`.
- **Maintenance lifecycle: EXISTS — exact statuses `open → in_progress → resolved → closed`, plus `cancelled`** (schema.ts:2554; transitions at `portals.updateMaintenanceTicketStatus` :345+, cancel path `cancelMaintenanceTicket` :516+; e2e coverage in `tests/unit/roundQAEstateOps.test.ts`).
- **Amenity booking system: EXISTS and is functional** — admin CRUD, conflict-checked slot booking (`estateCommunity.ts:226-245`), approval queue, resident self-booking/cancel; but **firm-scoped, not estate-scoped** (no `propertyId` on amenities; `createBooking` writes `propertyId: undefined` :253).
- **Visitor/security incident records:** passes are rich (`visitor_tokens`), denied entries land in `securityEvents` (`visitorManagement.ts:1610-1628`); **there is no estate incident-report record** (no incident table; the weekly "Security / gatehouse incident log review" cadence item is a prose checklist, not a link into a log view).
- **Complaint vs announcement:** announcements = `portal_notices` (operational) + `estate_bulletins` (community) — clearly split by design (`schema.ts:4182-4184`). **Complaints do not exist as a type**; they masquerade as maintenance tickets or free-form portal messages.

### Area A — Maintenance & Repairs
- **Reuse:** full ticket lifecycle + assignment + threaded replies (`InlineTicketReply`) + resident cancellation + attachments; per-property triage panel; service_request_types with `defaultPriority`; stale flag.
- **Missing:** a *mounted* firm-wide triage console (the built one is orphaned — §1 #10); SLA/due-date field on tickets (SLA is only a weekly cadence checklist item); vendor linkage (`estate_service_providers` ↔ tickets); cost/spend field; staff-initiated work orders (creation is portal-only); per-estate slicing UI (only `by_property` single-estate read exists).
- **Duplication risk:** building a new "work orders" table would fork the Round QA-tested lifecycle; do not.

### Area B — Inspections & Facilities
- **Reuse:** the entire cadence system (§3) is exactly the "recurring operational cadence checklists" requirement — preserve verbatim; `EstateOperationsAnalytics` pattern for per-estate progress; `MaintenanceRecord` legacy JSON log + `PropertyTrackingView` timeline.
- **Missing:** standalone inspection *records* (findings, photos, pass/fail) — cadence ticks are booleans with no evidence; a facility asset/plant registry (generators, lifts) — none exists; linking a cadence item to an inspection form.
- **Duplication risk:** a new "inspections" module must not re-implement period clocks — reuse `cycleStart`/`periodWindow`.

### Area C — Amenities & Shared Spaces
- **Reuse:** booking engine + approval queue + resident view + provider directory (all live); `by_firm_status` index ready for a "pending approvals" counter.
- **Missing:** estate scoping (`estate_amenities.propertyId` additive field; enforce on bookings); staff-facing booking calendar; amenity fault→ticket link; push notification on approval (TODO :304).
- **Duplication risk:** none if the Settings panel is relocated/embedded rather than rebuilt.

### Area D — Security & Visitors
- **Reuse:** full VMS lifecycle, gatehouse stations, sentry portal sessions, staff passes + attendance (`getStaffAttendance` :2084), daily/on-site/historical/security reports, retention purge; `SentryReportsPanel`/`SentryGateLog` UI ready to embed.
- **Missing:** incident report entity; a "today at the gate" summary callable from a landing page (reports are `mutation`s that write audit rows on every read — `visitorManagement.ts:1779-1787` `reportAudit` — **not pollable from an overview**).
- **Duplication risk:** high — never re-implement pass logic; only surface it.

### Area E — Resident Communications
- **Reuse:** notices (priority vocab + property/unit scoping + expiry), bulletins, portal threads, broadcast banner, scheduled messages + automation engine (single orchestration point, `crons.ts:59-73`).
- **Missing:** complaint/intake record; a unified "resident comms log" per estate; announcement→cadence tie-in (the monthly "Resident notices & feedback summary" item has no data source behind it beyond thread counts).
- **Duplication risk:** moderate — two announcement surfaces already exist (notices vs bulletins); a third must not appear.

### Operational Overview (landing)
- **Nothing exists.** Needs: one firm-or-estate-scoped aggregation query returning the five indicator buckets (Needs Attention / In Progress / Overdue / Upcoming / Completed) across tickets, cadence, bookings, visitors, notices, threads; plus a Priority Actions list. Candidate seeds for each bucket are enumerated in §7.

---

## 7. RECOMMENDED IA FIT (minimal duplication)

1. **Shell:** keep route `'operations'` + `FeatureGuard requiredProduct="property"` + the existing estate picker (lift the `estates` dedup memo into a shared hook — it is duplicated in two files already).
2. **Work-area panes map to existing modules:**
   - (A) Maintenance → **revive `MaintenanceQueue.tsx`** as the pane (it already wires `getMaintenanceTicketsByFirm` + status transitions + assignment + inline reply; it was built for exactly this and merely lost its mount point). Add per-estate filter using the existing `by_property` read.
   - (B) Inspections & Facilities → **`OperationsCadenceView` content becomes the pane** (preserve ticks, templates, dispatch, contacts, model toggle verbatim); optionally add inspection records later as a new table *referencing* `estate_cadence_dispatches.taskId`.
   - (C) Amenities → **extract `EstateCommunityAdminPanel` bookings + amenities sections** into the pane; add `propertyId` (additive optional) to `estate_amenities` and start writing it on bookings for estate slicing.
   - (D) Security & Visitors → embed/link `SentryReportsPanel`, `StaffPassesPanel`, `SentryGateLog` (all already componentized); overview counts come from cheap `visitor_tokens` `by_property_status` queries (status `active` = on-site), **not** from the report mutations.
   - (E) Communications → notices composer (`portals.ts:7283`) + bulletins + an inbox filter by `portal_conversations.propertyId`.
3. **New aggregation (the one genuinely new query):** e.g. `estateOperations.getEstateOpsOverview(firmId, propertyId?, periodStarts)` returning counters: tickets by status (+isStale), cadence due/active/done (reusing the dispatch join), pending amenity bookings (`by_firm_status` prefix seek), visitors on-site (`by_property_status` seek), active urgent notices (`by_firm_pinned`/status), unread resident threads (`unreadByAdmin`). All needed indexes already exist **except** an amenity `by_firm_date` compound (§8).
4. **New fields — additive only:** `maintenance_tickets.slaDueAt` (optional number) if SLA must be machine-computed; `estate_amenities.propertyId` / enforce `estate_amenity_bookings.propertyId`; optional `estate_amenity_bookings.priority` if amenities join Priority Actions; extend `users.operationalRole` union with `'cso' | 'estate_admin'` (currently `pm|fm` only, `estateOperations.ts:179`) to land the four role defaults.
5. **Patterns to reuse:** `FilterChipBar` with counts (lens/bucket chips, `FilterChipBar.tsx:11-14`), `Badge` semantic tones (`Badge.tsx:6-46`), `EmptyState`, KPI tiles (copy `EstateOperationsAnalytics.kpiTile` :206-212 or MaintenanceQueue chips :195-212), `DisclosureGroup` for collapsed reference, `CARD_ELEVATED/BORDER_STANDARD` tokens, progress bars with `role="progressbar"` (cadence :648-661), optimistic-tick pattern for any toggle.
6. **Role-aware defaults:** reuse the lens mechanism; map PM→'pm', FM→'fm', Security→ new 'cso', Estate Administrator→'all'; gate *views* client-side but keep server checks role-agnostic (current posture) unless requirements change.

---

## 8. RISKS & WATCHLIST

1. **N+1 patterns (CONFIRMED):** `getEstateCadenceState` does one `ctx.db.get` per dispatch (:458-463) — bounded by checklist size but grows with custom templates; a landing page that repeats the Analytics pattern (2 queries × estate) multiplies subscriptions — build the single aggregation query instead. `getSentryOnSite`/`getSentryHistorical` collect **all** firm tokens then filter in memory (`visitorManagement.ts:1817-1830, 1868-1885`) — mitigated by the retention purge but still O(firm tokens).
2. **Missing indexes:** `estate_amenity_bookings` has no `by_firm_date` compound (`by_date` is bare `bookingDate`, schema.ts:4179) — a "today's bookings across firm" seek is impossible without a filter scan; amenity conflict checks run `by_amenity` + in-memory overlap filter over the amenity's **entire booking history** (`estateCommunity.ts:226-240`); `maintenance_tickets` lacks `by_property_status` (status filter within an estate falls to post-filter); `securityEvents` global `by_type` sweeps in `getSentrySecurityReport` touch cross-firm rows and grow unboundedly (`visitorManagement.ts:1915-1938`).
3. **Reports are mutations:** `getGatehouseLogs`, `getSentry*Report`, `searchExpectedVisitors` are rate-limit-writing mutations (ROUND 20 notes) — an overview polling them would (a) spam rate-limit/audit rows, (b) be flagged by `rate_limit_exceeded`. Overview must read tables directly.
4. **Firm/estate isolation nuances:** `estate_operations_settings.by_property` lookups assert firm *after* the row read (no data leak, just error surface); amenity bookings are firm-scoped with **no estate binding** — cross-estate aggregation can't slice without the additive field; `securityEvents.denied_entry` rows are deliberately firm-agnostic (propertyId only inside the JSON `details` string, `visitorManagement.ts:1610-1628`) — estate slicing requires JSON parsing.
5. **String-keyed cadence items:** `itemKey` = the item *title* (`estateOperations.ts:219`, dispatch key :468). Rewording any built-in item title orphans historical dispatches/ticks and re-queues the item — **treat the 16 titles as frozen API**.
6. **Dual-id space:** legacy `properties.id` vs `_id` (§5) — aggregations joining tickets→estates must use the two-form resolution `getMaintenanceTicketsByProperty` already implements.
7. **Clock client-trust:** `periodStarts` are computed client-side (local time) and passed to the query (`OperationsCadenceView.tsx:183-188`) — a device with a wrong timezone/date shifts period windows and can mislead "overdue" cadence math per user; single-clock design accepted deliberately (`estateOperations.ts:30-36`).
8. **TODO / dead code inventory:** `estateCommunity.ts:304` push-on-booking TODO; `MaintenanceQueue.tsx` orphaned (370 ln); `sentry_arrival_requests` retired table retained; `docs/audit-dedicated-rounds-roadmap.md:192` flags that portal conversations and `maintenance_tickets` "never reconcile" historically (conversationId linkage now exists — verify legacy rows have it); `AutomationCenter` message types include `maintenance_update`/`general_announcement` vocabulary that could collide with new comms taxonomies.
9. **Role model is cosmetic server-side:** PM/FM/CSO/Estate-Admin distinctions exist only as contact labels + lens prefs; any role-gated Command Centre actions (e.g. only FM can dispatch maintenance) need **new** server checks — none exist to reuse.

---

## 9. IMPLEMENTER'S ANCHOR TABLE

| # | Anchor | What it is |
|---|--------|-----------|
| 1 | `src/components/App.tsx:840-848` | `'operations'` route mount + `FeatureGuard requiredProduct="property"` |
| 2 | `src/components/Sidebar.tsx:506-527` | "Operations" nav item + `hasPropertyFeatures` gate |
| 3 | `src/utils/operationsCadence.ts:88-201` | The 16 built-in cadence duties (frozen titles = keys) |
| 4 | `src/utils/operationsCadence.ts:258-291` | `cycleStart` / `isDoneInCycle` period clock |
| 5 | `src/utils/operationsCadence.ts:332-383` | `periodWindow` — label/dueDate generator for dispatches |
| 6 | `src/utils/operationsCadence.ts:415-439` | `cadenceRowState` due/active/done state machine |
| 7 | `src/components/atrium/OperationsCadenceView.tsx:153-169` | Estate picker (address-keyed dedup) |
| 8 | `src/components/atrium/OperationsCadenceView.tsx:321-342` | `createTask` with `cadenceDispatch` payload |
| 9 | `src/components/atrium/OperationsCadenceView.tsx:272-286` | Lens init from `users.operationalRole` + persistence |
| 10 | `convex/estateOperations.ts:61-68` | `assertEstateInFirm` (estate↔firm binding) |
| 11 | `convex/estateOperations.ts:194-247` | `setCadenceItemDone` (tick storage) |
| 12 | `convex/estateOperations.ts:372-418` | `upsertCadenceDispatch` (task↔item↔period link) |
| 13 | `convex/estateOperations.ts:426-498` | `getEstateCadenceState` (read-time task join; the N+1) |
| 14 | `convex/estateOperations.ts:506-541` | `getEstateOperationalContacts` |
| 15 | `convex/myFunctions.ts:5734-5837` | `createTask` + in-transaction dispatch + notifications |
| 16 | `convex/schema.ts:2541-2570` | `maintenance_tickets` fields/status/priority/indexes |
| 17 | `convex/schema.ts:3487-3560` | `estate_operations_settings` + templates + dispatches tables |
| 18 | `convex/schema.ts:3213-3315` | `visitor_tokens` full pass model + indexes |
| 19 | `convex/schema.ts:4135-4180` | `estate_amenities` + `estate_amenity_bookings` |
| 20 | `convex/portals.ts:119-265` | `createMaintenanceTicket` (auth, defaults, conversation wiring) |
| 21 | `convex/portals.ts:683-712` | `getMaintenanceTicketsByProperty` (dual-id lookup + `isStale`) |
| 22 | `convex/estateCommunity.ts:39-99` | Estate Community entitlement gate + `requireEstateAdmin` |
| 23 | `convex/visitorManagement.ts:119-210` | `assertVmsEntitlementCore` (product→capability→addon) |
| 24 | `src/utils/entitlements.ts:164-213` | Plan/product entitlement computation (`canUseEstateCommunity` :185) |
| 25 | `src/components/reports/EstateOperationsAnalytics.tsx:73-128` | Per-estate pulse aggregation pattern (N+1, cap 8) |
| 26 | `src/components/atrium/MaintenanceQueue.tsx:74-93` | Orphaned firm-wide console (revival candidate) |
| 27 | `convex/crons.ts:522-533` | Gate-log retention cron registration |

---

## 10. BOTTOM LINE FOR PHASE 2

The Dec 16 cadence implementation is intact, well-guarded, and self-contained in exactly three files + four tables + one internal helper — it can be lifted wholesale into work-area **B (Inspections & Facilities)**. The maintenance lifecycle is complete but headless (its console is unmounted — revive `MaintenanceQueue.tsx` for work-area **A**). Amenities, VMS and communications are real systems with hard entitlement gates; none are estate-scoped except via `propertyId` on notices/tickets/passes. The single biggest build item is the **Operational Overview aggregation** — one new query (`getEstateOpsOverview`), additive fields only (`maintenance_tickets.slaDueAt`, amenity `propertyId`, extended `operationalRole` literals) — and the two biggest traps are polling the mutation-based VMS report endpoints from a live overview, and re-implementing the period clock anywhere new.
