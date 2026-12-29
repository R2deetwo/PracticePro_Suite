import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.daily(
  "aggregateDailyMetrics",
  { hourUTC: 0, minuteUTC: 0 },
  internal.analytics.aggregateDailyMetrics,
  // DATE FIX (intelligence round, 2026-12-23): this used to pass
  // `{ date: new Date().toISOString()... }` — evaluated once at DEPLOY
  // time, so every nightly run stamped the same deploy date into
  // usage_snapshots and the daily growth/health history collapsed onto a
  // handful of calendar days. The function now computes the current UTC
  // day inside the run when the arg is omitted.
  {}
);

// NDPA storage-limitation retention: the raw telemetry ledger
// (analytics_events) is purged after 180 days; the durable intelligence
// lives in the derived layer (usage_snapshots / firm_health_scores).
crons.daily(
  "purgeOldAnalyticsEvents",
  { hourUTC: 3, minuteUTC: 40 },
  internal.analytics.purgeOldAnalyticsEvents,
  {}
);

// email_deliveries grew unbounded (audit finding 2026-12-23); one year of
// delivery records is ample for provider troubleshooting and audit trails.
crons.daily(
  "purgeOldEmailDeliveries",
  { hourUTC: 3, minuteUTC: 50 },
  internal.communications.purgeOldEmailDeliveries,
  {}
);

crons.daily(
  "purgeOldArchiveData",
  { hourUTC: 1, minuteUTC: 0 },
  internal.myFunctions.purgeOldArchiveData,
  {}
);

// Atrium Revenue Protection: flag overdue service charges every 6 hours
crons.interval(
  "flagOverdueServiceCharges",
  { hours: 6 },
  internal.sentry.flagOverdueCharges,
  {}
);

// Resident Wallet Auto-Deduct: daily at 6:15 AM UTC (7:15 AM WAT).
// Scans due service charges and auto-deducts from resident wallets.
// Runs BEFORE the reminder cron (6:30 UTC) so auto-deducted residents
// never receive a WhatsApp reminder for a charge already paid.
crons.daily(
  "walletAutoDeduct",
  { hourUTC: 6, minuteUTC: 15 },
  internal.wallets.processAutoDeductions,
  {}
);

// Atrium Daily Automation: overdue late notices, reminders (8:00 AM WAT = 7:00 AM UTC)
// ── RETIRED 2026-09-14 (Automation Engine consolidation) ─────────────────────
// This cron and serviceChargeWhatsAppReminder below were the two scattered
// reminder writers — they overlapped (a charge 1 day overdue was selected
// by BOTH, producing two messages in one morning) and bypassed the per-firm
// toggles. BOTH are replaced by automationEngine.runAutomationEngine: the
// single daily orchestration pass that evaluates every firm's workflows
// (rent collection ladder, service-charge notices, lease milestones) and
// enqueues through scheduled_messages with hard dedup keys.
// The underlying sentry functions remain in sentry.ts (unused by crons) so
// history stays greppable; manual one-off runs are still possible.
//
// crons.daily("sentryDailyAutomation", { hourUTC: 7, minuteUTC: 0 },
//   internal.sentry.runDailyAutomation, {});

// Service Charge WhatsApp Reminders: every morning at 7:30 AM WAT (6:30 UTC)
// ── RETIRED 2026-09-14 — replaced by the Automation Engine (see above). ────
// crons.daily("serviceChargeWhatsAppReminder", { hourUTC: 6, minuteUTC: 30 },
//   internal.sentry.sendServiceChargeReminders, {});

// ─── AUTOMATION ENGINE (the single orchestration point) ────────────────────
// Daily at 6:30 UTC (7:30 AM WAT). Evaluates every firm's automation
// workflows — rent & service-charge collection ladders, lease-expiry
// milestones, rent reviews — resolves live targets, applies suppression
// gates (paid, pending payment proof, opt-outs, muted/paused), enforces
// the dispatch-ledger idempotency contract, and enqueues scheduled_messages
// for the 5-minute dispatcher. Runs AFTER walletAutoDeductions (6:15) so
// wallet-paid residents are already PAID_FULLY and never reminded, and
// BEFORE processScheduledMessages picks up the 07:00 UTC dispatch slot.
crons.daily(
  "automationEngine",
  { hourUTC: 6, minuteUTC: 30 },
  internal.automationEngine.runAutomationEngine,
  {}
);

// ─── AUTOMATION STUDIO RULE SWEEP (Task 48, 2026-09-16) ────────────────────
// Daily at 6:45 UTC (7:45 AM WAT) — a quarter-hour AFTER the Atrium engine
// (6:30) so the two engines never write in the same instant. Executes the
// TIME-BASED rule triggers firms configure in Settings → Firm Configuration
// → Automations: invoice_overdue (fires once per invoice, never daily
// spam — the dispatch ledger guarantees it), task_overdue (once per task,
// priority-matched), and client_onboarding_incomplete (matters ≥24h old
// with no tasks/documents/events). Event-driven triggers (matter_created,
// matter_stage_change, lead_created, event_created, document_uploaded) do
// NOT run here — they fire inline from createItem/updateItem.
crons.daily(
  "ruleEngineSweep",
  { hourUTC: 6, minuteUTC: 45 },
  internal.automationRules.runRuleEngineSweep,
  {}
);

// Monthly Service Charge Reset: 1st of every month at 00:30 UTC (1:30 AM WAT)
// Resets all monthly service charges back to UNPAID, clears partial payment tracking,
// and auto-creates minimum vend charges for properties that have the toggle enabled.
crons.monthly(
  "monthlyServiceChargeReset",
  { day: 1, hourUTC: 0, minuteUTC: 30 },
  internal.sentry.resetMonthlyServiceCharges,
  {}
);

// Scheduled Messages Processor: every 5 minutes
// Finds scheduled messages whose delivery time has passed and processes them.
crons.interval(
  "processScheduledMessages",
  { minutes: 5 },
  internal.portals.processScheduledMessages,
  {}
);

// ─── PHASE 2: PROACTIVE INTELLIGENCE CRONS ──────────────────────────────────

// Deadline Scanner: every 6 hours
// Scans tasks, events, and service charges for upcoming & overdue deadlines.
// Creates proactive insights and in-app notifications for urgent items.
crons.interval(
  "scanDeadlines",
  { hours: 6 },
  internal.proactive.scanDeadlines,
  {}
);

// Anomaly Detector: daily at 6:00 AM UTC (7:00 AM WAT)
// Detects stalled matters, high defaulter ratios, unassigned matters,
// and unread messages. Runs before the morning briefing so anomalies
// are included in the daily briefing.
crons.daily(
  "detectAnomalies",
  { hourUTC: 6, minuteUTC: 0 },
  internal.proactive.detectAnomalies,
  {}
);

// ROUND G (§4) — Property Portfolio Scan: daily at 6:05 AM UTC (7:05 AM WAT)
// Watches what the legal-first scanners never covered: leases about to
// expire (60/30-day escalation) and money waiting in the Round F
// reconciliation queues (unmatched settled payments + credits carried
// forward, weekly dedup). Runs between detectAnomalies and the morning
// briefing so property insights land in the same day's briefing.
crons.daily(
  "scanPropertyPortfolio",
  { hourUTC: 6, minuteUTC: 5 },
  internal.proactive.scanPropertyPortfolio,
  {}
);

// AI Morning Briefing: daily at 6:15 AM UTC (7:15 AM WAT)
// Generates an AI-powered morning briefing for each firm summarizing
// deadlines, anomalies, revenue at risk, and suggested priorities.
// Stored as both a proactive insight and an ARIA chat conversation.
crons.daily(
  "generateMorningBriefing",
  { hourUTC: 6, minuteUTC: 15 },
  internal.proactive.generateMorningBriefing,
  {}
);

// Conversation Memory: Nightly Summarization at 11:00 PM UTC (midnight WAT)
// Compresses conversations older than 24h into structured summaries
// stored in conversation_summaries. These are injected into new ARIA
// sessions to provide cross-session continuity.
crons.daily(
  "batchSummarizeConversations",
  { hourUTC: 23, minuteUTC: 0 },
  internal.conversationMemory.batchSummarize,
  {}
);

// ─── PART 2: AUTOMATED RETAINER BILLING CRONS ──────────────────────────────
// Premium feature for Vega Growth+/Pro and Komplete firms. Scans all
// retainer-billed matters with retainerAutoBillingEnabled=true and stages
// draft invoices in invoice_outbox when nextBillingDate <= now.

// Every 30 minutes — scan matters for due retainer cycles
crons.interval(
  "scanMattersForRetainerCycle",
  { minutes: 30 },
  internal.retainerBilling.scanMattersForRetainerCycle,
  {}
);

// Every 15 minutes — advance Staged entries to Queued and trigger send
crons.interval(
  "advanceStagedRetainerOutbox",
  { minutes: 15 },
  internal.retainerBilling.advanceStagedOutbox,
  {}
);

// ─── WHATSAPP TEMPLATE AUTO-SYNC ──────────────────────────────────────────
// Daily at 05:45 UTC (6:45 AM WAT) — before the morning reminder crons so a
// template approved yesterday is already synced AND auto-mapped when today's
// reminders go out. Answers the user's ask: "can we not have the templates
// synced already??" — the registry and mappings stay fresh with zero manual
// button presses. See convex/whatsappTemplates.ts:syncAllFirms.
crons.daily(
  "syncAllFirmsWhatsAppTemplates",
  { hourUTC: 5, minuteUTC: 45 },
  internal.whatsappTemplates.syncAllFirms,
  {}
);

// ─── NIGHTLY BACKUP ───────────────────────────────────────────────────────
// Full database export to GitHub/Telegram at 2:00 AM UTC (3:00 AM WAT).
// Exports all 135 tables (full schema inventory, audited 2026-11-22),
// gzip-compresses, uploads to each configured target, and cleans up
// backups older than 30 days. If no target env vars are set, the run
// records a `none` row in backup_log and the ALOA X watchdog shows an
// honest "NOT CONFIGURED" info state (no false alarms). See
// convex/backups.ts + RUNBOOK.md for setup.
crons.daily(
  "nightlyR2Backup",
  { hourUTC: 2, minuteUTC: 0 },
  internal.backups.runBackup,
  {}
);

// ─── VISITOR TOKEN EXPIRY CLEANUP ────────────────────────────────────────
// Every 15 minutes, scan active visitor tokens and mark any past their
// grace period as "expired". This keeps the gatekeeper verification
// accurate and cleans up stale tokens.
crons.interval(
  "cleanupExpiredVisitorTokens",
  { minutes: 15 },
  internal.visitorManagement.cleanupExpiredTokens,
  {}
);

// ─── ROUND SENTRY 2: STALE ARRIVAL REQUEST EXPIRY ────────────────────────
// Every 15 minutes (same cadence as the token cleanup), expire pending
// arrival requests that have gone unanswered for 12 hours. A request can
// only ever be decided while pending, so this is purely a hygiene sweep.
crons.interval(
  "expireStaleArrivalRequests",
  { minutes: 15 },
  internal.sentryRequests.expireStaleArrivalRequests,
  {}
);

// ─── EXPIRED BROADCAST CLEANUP ──────────────────────────────────────────
// Every 15 minutes, mark broadcast notifications with expiresAt in the
// past as isRead=true. This auto-removes expired maintenance notices
// and scheduled-outage banners from user dashboards without manual action.
crons.interval(
  "cleanupExpiredBroadcasts",
  { minutes: 15 },
  internal.broadcasts.cleanupExpiredBroadcasts,
  {}
);

// ─── COURT DATE REMINDERS ────────────────────────────────────────────────────
// Daily at 6:00 UTC (7:00 AM WAT). Scans matters with nextAdjournedDate
// set. For each hearing 7, 3, or 1 day(s) away, inserts a scheduled_messages
// row. The processScheduledMessages cron (every 5 min) delivers it via WhatsApp.
crons.daily(
  "courtDateReminders",
  { hourUTC: 6, minuteUTC: 0 },
  internal.proactive.sendCourtReminders,
  {}
);

// ─── ROUND 53: SCHEDULED-EVENT REMINDERS ──────────────────────────────────────
// Daily at 6:10 UTC (7:10 AM WAT), right after the court scan. Covers every
// non-hearing calendar event with assigned users — filing deadlines,
// depositions, client meetings — at the same 7/3/1-day milestones. In-app
// notification + WhatsApp (the dispatcher resolves the assigned lawyer's
// whatsappNumber and honours notificationPreferences.whatsapp at delivery
// time, exactly like the court rows).
crons.daily(
  "eventDateReminders",
  { hourUTC: 6, minuteUTC: 10 },
  internal.proactive.sendEventReminders,
  {}
);

// ─── ROUND 1 — C3: ORDER-DEADLINE REMINDERS ──────────────────────────────
// Daily at 6:15 UTC (7:15 AM WAT), right after the event scan. The third
// sibling scan: active court orders with a computed compliance deadline
// fire 7 / 2 / 0 days BEFORE the deadline plus an OVERDUE pass AFTER it
// lapses unmet (docs/audit/court-orders.md — deliberately distinct from the
// hearings' 7/3/1: a missed compliance deadline is the louder alarm).
// In-app notification + WhatsApp to the matter's assigned lawyers, same
// dispatcher + opt-out discipline as the court/event rows.
crons.daily(
  "orderDeadlineReminders",
  { hourUTC: 6, minuteUTC: 15 },
  internal.proactive.sendOrderDeadlineReminders,
  {}
);

// ─── UI POLISH ROUND: FILE-REVIEW REMINDER NOTIFICATIONS ────────────────────
// Daily at 6:20 UTC (7:20 AM WAT), right after the order scan. The fourth
// sibling scan: matters.reviewReminder reaches the notification centre —
// 3/2/1-day pre-due, due-day and every overdue-day passes, in-app only
// (no WhatsApp leg, no tier gate — the notifications table is free).
crons.daily(
  "reviewReminders",
  { hourUTC: 6, minuteUTC: 20 },
  internal.proactive.sendReviewReminders,
  {}
);

// ─── MONTHLY WHATSAPP QUOTA RESET ──────────────────────────────────────────────
// 1st of each month at 0:15 UTC. Resets whatsappMessagesSent to 0 for all firms.
// Fixes the bug where "per month" tier limits (100/500) were effectively lifetime
// caps because the counter was never reset.
crons.monthly(
  "monthlyWhatsAppQuotaReset",
  { day: 1, hourUTC: 0, minuteUTC: 15 },
  internal.myFunctions.resetWhatsAppQuotaMonthly,
  {}
);

// ─── TASK HALFWAY REMINDERS ──────────────────────────────────────────────────
// Every 30 minutes. Scans tasks with due dates, calculates the midpoint between
// creation and due date, and sends a reminder at the midpoint if the task isn't
// done. Also handles overdue notifications and short-task final reminders.
crons.interval(
  "scanTaskHalfwayReminders",
  { minutes: 30 },
  internal.myFunctions.scanTaskHalfwayReminders,
  {}
);

// ─── CRO AUDIT TRACK B: TRIAL EXPIRY CRON ────────────────────────────────────
// Daily at 0:05 UTC (1:05 AM WAT). Scans for firms whose trialEndsAt has
// passed and reverts them to Core. Also sends "trial ending in 4 days" and
// "trial ends tomorrow" notifications. See convex/myFunctions.ts:expireTrials.
crons.daily(
  "expireTrials",
  { hourUTC: 0, minuteUTC: 5 },
  internal.myFunctions.expireTrials,
  {}
);

// ─── LEASE EXPIRY ALERTS (ATRIUM) ────────────────────────────────────────────
// Daily at 7:00 AM UTC (8:00 AM WAT). Scans all properties for leases expiring
// within 30, 60, or 90 days. Creates a notification for the firm admin so they
// can initiate renewal proceedings before the lease lapses.
crons.daily(
  "leaseExpiryAlerts",
  { hourUTC: 7, minuteUTC: 0 },
  internal.myFunctions.scanLeaseExpiries,
  {}
);

// ─── CRO AUDIT TRACK A: PENDING SUBSCRIPTION REQUEST AUTO-REVERT ────────────
// Daily at 0:10 UTC (1:10 AM WAT). Auto-reverts any subscription request
// still in 'pending_review' status after 72 hours. Prevents stale pending
// requests from accumulating in the founder dashboard.
crons.daily(
  "expirePendingSubscriptionRequests",
  { hourUTC: 0, minuteUTC: 10 },
  internal.myFunctions.expirePendingSubscriptionRequests,
  {}
);

// ─── R12: SUBSCRIPTION DUNNING + GRACE + SOFT DOWNGRADE ─────────────────────
// Daily at 0:20 UTC (1:20 AM WAT). Drives the paid-subscription lifecycle
// from nextBillingDate: 7d/1d pre-renewal reminders, 14-day past-due grace
// (adminStatus 'past_due') with day-7 + day-13 warnings, then a SOFT
// downgrade to Core — data is never deleted, and a confirmed payment
// (activateFirmSubscription) restores the plan and resets the lifecycle.
// Decision logic: convex/dunning.ts (pure, tested in
// tests/unit/dunning.test.ts); mutations/emails: convex/myFunctions.ts.
crons.daily(
  "runSubscriptionDunning",
  { hourUTC: 0, minuteUTC: 20 },
  internal.myFunctions.runSubscriptionDunning,
  {}
);

// ─── SETUP WIZARD: COMMUNICATION SETUP REMINDER ────────────────────────────
// Daily at 8:00 AM UTC (9:00 AM WAT). Scans firms whose
// settings.communicationSetupReminderAt has passed (set 7 days after onboarding
// if the user opted into WhatsApp or Email during the Setup Wizard but hasn't
// connected credentials yet). Sends one in-app notification per missing channel,
// then clears the timestamp so we don't nag again. See
// convex/myFunctions.ts:sendCommunicationSetupReminders.
crons.daily(
  "sendCommunicationSetupReminders",
  { hourUTC: 8, minuteUTC: 0 },
  internal.myFunctions.sendCommunicationSetupReminders,
  {}
);

// ─── R13: SESSION CLEANUP ────────────────────────────────────────────────
// Daily at 3:00 UTC (4:00 AM WAT). Deletes session rows that expired more
// than 7 days ago (a 7-day graveyard preserves forensic visibility for
// incident response — "was this session revoked or expired?" — before the
// row is purged). Active sessions are never touched.
crons.daily(
  "cleanupExpiredSessions",
  { hourUTC: 3, minuteUTC: 0 },
  internal.sessions.cleanupExpiredSessions,
  {}
);

// ─── R17: ERROR EVENT RETENTION ──────────────────────────────────────────
// Daily at 3:10 UTC. error_events (backend observability table) keeps 30
// days of captured cron/webhook/action failures; older rows are purged.
// See convex/observability.ts.
crons.daily(
  "purgeOldErrorEvents",
  { hourUTC: 3, minuteUTC: 10 },
  internal.observability.purgeOldErrorEvents,
  {}
);

// ─── MESSAGING RELIABILITY: NOTIFICATION PRUNING ─────────────────────────
// Daily at 3:20 UTC. notifyFirmAdmins inserts a notifications row for every
// admin on every portal message/ticket/service request — the table grows
// unboundedly and the badge/bell queries degrade over months ("the app
// stops working after a while"). Purge READ notifications older than 30
// days; 500 rows per run drains any backlog gradually. Unread rows are
// kept (they may still matter to the user).
crons.daily(
  "pruneReadNotifications",
  { hourUTC: 3, minuteUTC: 20 },
  internal.myFunctions.pruneReadNotifications,
  {}
);

// ─── ITEM 4: QUERY DEMAND OBSERVABILITY ──────────────────────────────────
// Weekly (Sundays 03:20 UTC). Records per-table row counts into
// table_size_records so the growth of every bounded table is visible
// BEFORE it approaches its .take(n) cap. See convex/queryMetrics.ts.
crons.weekly(
  "recordTableSizes",
  { dayOfWeek: "sunday", hourUTC: 3, minuteUTC: 20 },
  internal.queryMetrics.recordTableSizes,
  {}
);

// ─── DENORMALISED UNREAD COUNTER DRIFT SWEEP (Delivery 3) ────────────────
// Every 6 hours, bounded to 500 counters per run. Compares each maintained
// unread count to the actual unread app_notifications rows and corrects any
// drift in the same transaction. The sweep is restartable via
// app_notification_counter_state.reconcileCursor; a full pass updates
// lastDriftCount. The header only trusts the counter after a complete
// backfill + a zero-drift pass (see notificationCounters.activateUnreadCounters).
crons.interval(
  "reconcileUnreadNotificationCounters",
  { hours: 6 },
  internal.notificationCounters.reconcileUnreadCounters,
  { limit: 500 }
);

// ─── ROUND B (Wave S2): FINANCIAL RECONCILIATION ─────────────────────────
// Daily at 7:15 UTC (8:15 AM WAT) — after the wallet auto-deduct (6:15),
// the automation engine (6:30) and the rule sweep (6:45) have all settled,
// so the checker sees the finished books for the day. Proves every
// post-Round-B money movement is booked exactly once: wallet auto-deduct
// debits ↔ ledger rows (H2), approved/verified payment proofs ↔ ledger
// entries (H1), amount validity + idempotency + receipt-number uniqueness
// (M5/M8), and wallet balance drift. Writes a financial_reconciliation_reports
// row (ok/red + counts); pre-Round-B rows are bucketed as legacy so
// historical data never reds a healthy deployment. Founder can also run it
// on demand: financialIntegrity.runFinancialReconciliationNow.
crons.daily(
  "financialReconciliation",
  { hourUTC: 7, minuteUTC: 15 },
  internal.financialIntegrity.runFinancialReconciliation,
  {}
);

// ─── ATRIUM FINANCIALS (2026-12-26): GL CATCH-UP POSTING ──────────────────
// Daily at 7:25 UTC (8:25 WAT) — right after the financial reconciliation
// checker. The GL bridges post journals inline on the hot paths (invoice
// creation, audited payment recording); this catch-up re-posts anything a
// legacy flow, a cron writer or a swallowed error missed. IDEMPOTENT per
// subledger row (by_source dedup), so running daily is safe by design.
crons.daily(
  "glSubledgerCatchUp",
  { hourUTC: 7, minuteUTC: 25 },
  internal.glPosting.reconcileGlSubledgers,
  {}
);

// ─── ATRIUM §3 (2026-12-26): CONSOLIDATED SERVICE-CHARGE DEMANDS ──────────
// Daily at 0:40 UTC (1:40 WAT), just after the legacy monthly reset window
// opens. For every ACTIVE Monthly plan configured demandMode:'consolidated'
// this issues ONE demand per unit per billing period into service_charges,
// keyed by demandKey ("sc:{firm}:{unitKey}:{period}") — IDEMPOTENT: a
// demand already issued for the period is never rewritten, so a retried
// run can never double-bill. The legacy reset skips consolidated-plan
// units (sentry.ts), so the two writers can never both bill a unit.
crons.daily(
  "consolidatedServiceChargeDemands",
  { hourUTC: 0, minuteUTC: 40 },
  internal.serviceChargeDemand.generateConsolidatedDemands,
  {}
);

// ─── LEGAL KNOWLEDGE BASE: WEEKLY FRESHNESS SWEEP (owner spec §5) ─────────
// Mondays 06:10 UTC (07:10 WAT). Requeues every enabled legal_seed_sources
// index page at FRESHNESS_RECHECK priority; the Python worker then uses
// conditional GETs (etag / last-modified) so unchanged documents cost a
// 304, and hash diffs on the index pages surface new rulings/amendments
// for autonomous ingestion. See convex/legal/queue.ts + LEGAL_KB.md.
crons.weekly(
  "legalKbFreshnessSweep",
  { dayOfWeek: "monday", hourUTC: 6, minuteUTC: 10 },
  internal.legal.queue.requeueSeedsForSweep,
  {}
);

// ─── LEGAL KNOWLEDGE BASE: THE AUTONOMOUS IN-CONVEX WORKER (2026-11-19) ───
// Every 15 minutes. THE INGESTION ENGINE INSIDE THE APP: the founder
// toggles it from the Founder APK (legal/engine.ts) and it crawls, parses,
// chunks and ingests Nigerian legal sources by itself — no laptop, no
// `python -m legal_ingester worker`. Each tick processes up to
// maxTasksPerRun queue rows (one per domain — the politeness contract),
// claims → robots.txt → conditional GET → SHA-256 → dedup → extract →
// classify → chunk → metadata → ingest → complete/fail. Disabled state =
// immediate no-op. PDFs are deferred to the Python tool (honest boundary);
// embeddings stay optional. See convex/legal/worker.ts + LEGAL_KB.md.
crons.interval(
  "legalKbIngestionWorker",
  { minutes: 15 },
  internal.legal.worker.runIngestionWorker,
  {}
);

// ─── ALOA X — THE PLATFORM WATCHDOG (2026-11-19) ────────────────────────────
// Every 15 minutes. "Aloa X is in charge of all the other apps and ensures
// there are no problems" (owner spec): sweeps backend errors, the Legal KB
// ingestion engine, financial reconciliation, backups, DB capacity,
// founder-account security, messaging backlog and push reachability. A
// surface turning unhealthy OPENS an alert and pushes the founder's phone;
// turning healthy again resolves it with a closing push. Re-notify cadence:
// critical every 6h, warning every 24h. See convex/alox.ts.
crons.interval(
  "aloxWatchdog",
  { minutes: 15 },
  internal.alox.runAloxWatchdog,
  {}
);

// ─── VOX SESSION AUDIO RETENTION (owner spec 2026-11-22) ─────────────────────
// Daily: purge archived AUDIO for sessions past their configured retention
// window (retentionDays). The transcript, outputs and Ask Vox search chunks
// REMAIN — only the audio ages out. Sessions without a window keep their
// audio. See convex/voxSessions.ts purgeExpiredVoxAudioInternal.
crons.daily(
  "purgeVoxAudioPastRetention",
  { hourUTC: 2, minuteUTC: 40 },
  internal.voxSessions.purgeExpiredVoxAudioInternal,
  {}
);

// ─── SENTRY PORTAL (CSO brief, 2026-12-15): the hourly credential-rotation
// sweep. Every estate on a 12h / 24h / weekly schedule whose
// nextRotationAt has passed gets a rotation scheduled; the action re-arms
// nextRotationAt on success (a failed run leaves it due, so the next sweep
// retries — self-healing).
crons.interval(
  "sentryRotationSweep",
  { minutes: 60 },
  internal.sentryPortal.sweepDueRotations,
  {}
);

// ─── GATE LOG RETENTION PURGE (PM/FM cadence brief, 2026-12-15) ─────────
// Daily at 03:10 UTC: per estate, delete CONCLUDED visitor-pass records
// older than the estate's retention window (default 90 days, clamped
// 30–180). Every non-empty batch writes an audit_logs row. Residents'
// residentClearedAt view flags never affect this clock. See
// convex/estateOperations.ts purgeExpiredGateLogsInternal.
crons.daily(
  "purgeExpiredGateLogsPastRetention",
  { hourUTC: 3, minuteUTC: 10 },
  internal.estateOperations.purgeExpiredGateLogsInternal,
  {}
);

// ─── FIRS ATRS FISCALIZATION QUEUE DRAIN (2026-12-17, Blueprint CHUNK 5) ─
// Every 2 minutes: pick up queued ATRS bills (fee notes, rent demands,
// service-charge receipts) and submit them through the OAuth2 + MD5-SID
// signed /v1/bills/report call. Offline tolerance is statutory: while
// ATRS_ENABLED is false or the endpoint is down, bills stay queued (3
// attempts, 1000 ms between tries, then parked 'failed' for review —
// the ₦200k penalty guard surfaces in the Tax console).
crons.interval(
  "atrsDrainQueue",
  { minutes: 2 },
  internal.atrsNode.atrsDrainQueue,
  {}
);

// ─── ATRIUM SHORTLET: HOLD EXPIRY (Stage 1, ADR-0008 D3) ───────────────────
// Every minute: release nights held by expired holds. Never touches nights
// that belong to a reservation (state reserved/confirmed/blocked + reservationId).
crons.interval(
  "shortletExpireHolds",
  { minutes: 1 },
  internal.shortletHolds.expireHolds,
  {}
);

// ─── PACKET JOB RELIABILITY SWEEPER (2026-12-27) ───────────────────────────
// The packet drafting engine runs client-side; a crashed tab leaves ledger
// rows stuck at queued/processing forever. Every 15 minutes: reap
// non-terminal rows of jobs whose updatedAt has been quiet for 30+ minutes.
crons.interval(
  "sweepStuckPacketJobs",
  { minutes: 15 },
  internal.packetJobs.sweepStuckPacketJobs,
  {}
);

// ─── LAGOS CIVIL PROCEDURE SOURCE MONITORING (ALOA X) ──────────────────────
// Weekly source watch (every Monday at 02:15 UTC) & monthly legal currency
// reconciliation (1st of each month at 02:30 UTC). Idempotent per runKey.
crons.weekly(
  "weeklyLagosSourceWatch",
  { dayOfWeek: "monday", hourUTC: 2, minuteUTC: 15 },
  internal.legal.lagosSources.internalRunWeeklyLagosSourceWatch,
  {}
);

crons.monthly(
  "monthlyLagosLegalReconciliation",
  { day: 1, hourUTC: 2, minuteUTC: 30 },
  internal.legal.lagosSources.internalRunMonthlyLagosLegalReconciliation,
  {}
);

export default crons;
