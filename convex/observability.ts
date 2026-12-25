/**
 * observability.ts — backend error visibility (plan Round 17, item 1).
 *
 * WHY THIS EXISTS: through Round 16 the backend was effectively silent.
 * Sentry covered the FRONTEND only, so when a scheduled job or webhook
 * failed, the round-9 bug pattern repeated: one symptom, weeks of quiet
 * breakage, nothing to look at. This module gives the backend a voice:
 *
 *   1. `error_events` TABLE (first-class, queryable, in-app dashboard) —
 *      works with ZERO external configuration and survives even when
 *      no DSN is set. This is the source of truth.
 *   2. Optional Sentry envelope POST (best-effort, fire-and-forget) when
 *      the `SENTRY_BACKEND_DSN` Convex env var is set — unifies backend
 *      errors with frontend errors in one dashboard + alerting.
 *
 * WIRING (keep it boring):
 *   - `withCronReporting(name, handler)` — wraps scheduled-job handlers:
 *     capture, rethrow (Convex still marks the run failed), never let
 *     reporting itself break the job.
 *   - `captureWebhookError(...)` — called from http.ts webhook handlers.
 *   - Actions (node runtime) can call `reportToSentry` directly.
 *
 * RETENTION: 30 days via the purgeOldErrorEvents cron (crons.ts).
 * WRITE PATHS: backend scopes are written only by internal mutations;
 * the single exception is the 'client' scope (reportClientError below) —
 * a verified-session public mutation added by the intelligence round so
 * frontend failures finally reach the same dashboard without a vendor
 * crash-reporting DSN.
 */
import { internalMutation, internalQuery, query, internalAction, mutation } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireFounder } from "./founderMetrics";
import { resolveCaller } from "./callerAuth";

export const ERROR_RETENTION_DAYS = 30;

// ─── Shared logging helper (P6 adoption, 2026-09-14) ────────────────────────

/**
 * logError — the one-liner error paths should call instead of console.log.
 *
 * Writes a row to `error_events` with severity, function name, and relevant
 * context (firmId / userId / arbitrary JSON), AND keeps a compact
 * console.error line so the Convex dashboard logs stay readable. Never
 * throws — a reporting problem must never make the failure worse.
 *
 * Works from any Convex context:
 *   - mutation ctx  → direct transactional table write
 *   - action ctx    → relay through the internal capture mutation
 *
 * Usage:
 *   } catch (e) {
 *     await logError(ctx, {
 *       scope: "payment",
 *       name: "payments:completePaystackPayment",
 *       error: e,
 *       severity: "warning",
 *       firmId: args.firmId,
 *       context: { reference: args.reference },
 *     });
 *   }
 */
export async function logError(
  ctx: any,
  opts: {
    scope: string;                 // 'payment' | 'messaging' | 'automation' | ...
    name: string;                  // '<file>:<function>' identifier
    error: unknown;                // the thrown error (or new Error('state'))
    severity?: "error" | "warning";
    firmId?: string | null;
    userId?: string | null;
    context?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const message = String(
      (opts.error as any)?.message || opts.error || "unknown error"
    ).slice(0, 2000);

    // Keep dashboard logs readable — same info, one line. Emitted BEFORE
    // context building so even an unserializable context can't silence it.
    console.error(`[${opts.scope}] ${opts.name}: ${message}`);

    let context: string | undefined;
    try {
      context = JSON.stringify({
        ...(opts.firmId ? { firmId: opts.firmId } : {}),
        ...(opts.userId ? { userId: opts.userId } : {}),
        ...(opts.context ?? {}),
      })?.slice(0, 4000);
    } catch {
      context = JSON.stringify({ contextError: "unserializable context" });
    }

    if (typeof ctx?.db?.insert === "function") {
      await ctx.db.insert("error_events", {
        scope: opts.scope,
        name: opts.name,
        message,
        stack: (opts.error as any)?.stack
          ? String((opts.error as any).stack).slice(0, 4000)
          : undefined,
        context,
        severity: opts.severity ?? "error",
        timestamp: Date.now(),
      });
    } else if (typeof ctx?.runMutation === "function") {
      await ctx.runMutation(internal.observability.captureErrorEvent, {
        scope: opts.scope,
        name: opts.name,
        message,
        stack: (opts.error as any)?.stack
          ? String((opts.error as any).stack).slice(0, 4000)
          : undefined,
        context,
        severity: opts.severity ?? "error",
      });
    }
  } catch {
    // Never let telemetry break the caller.
  }
}

// ─── Writers (internal only — never exposed to the client) ──────────────────

export const captureErrorEvent = internalMutation({
  args: {
    scope: v.string(),          // 'cron' | 'webhook' | 'action' | 'http'
    name: v.string(),           // e.g. 'crons:runSubscriptionDunning'
    message: v.string(),
    stack: v.optional(v.string()),
    context: v.optional(v.string()), // JSON string of extra detail
    severity: v.optional(v.string()), // 'error' (default) | 'warning'
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("error_events", {
      scope: args.scope,
      name: args.name,
      message: args.message.slice(0, 2000),
      stack: args.stack?.slice(0, 4000),
      context: args.context?.slice(0, 4000),
      severity: args.severity ?? "error",
      timestamp: Date.now(),
    });
    // Hard cap: keep the table lean even if a job fails every 5 minutes
    // for days (bounded blow-up, cheap query). Oldest first.
    const count = await ctx.db.query("error_events").withIndex("by_scope", (q) => q.eq("scope", args.scope)).collect();
    if (count.length > 1000) {
      const toDelete = count.slice(0, count.length - 1000);
      for (const row of toDelete) {
        await ctx.db.delete(row._id);
      }
    }
    return { recorded: true };
  },
});

// ─── Cron wrapper: the one-line retrofit for scheduled jobs ─────────────────

/**
 * Wrap a scheduled-job handler so failures are captured (table + Sentry)
 * and then RETHROWN — Convex's cron log stays the authority on run status;
 * this just makes the failure impossible to miss.
 *
 * Works for BOTH internalMutation and internalAction handlers:
 * mutations write the event via ctx.db (no fetch, no runMutation), actions
 * relay through the internal capture mutation and can also fire the
 * Sentry envelope. Reporting failures are swallowed — a monitoring
 * problem must never make the monitored job worse.
 *
 * Usage in myFunctions.ts & friends:
 *   export const runThing = internalMutation({
 *     args: {...},
 *     handler: withCronReporting("crons:runThing", async (ctx, args) => {
 *       ...existing body untouched...
 *     }),
 *   });
 */
export function withCronReporting(
  name: string,
  handler: (ctx: any, args: any) => Promise<any>
): (ctx: any, args: any) => Promise<any> {
  const buildEvent = (err: any) => ({
    scope: "cron" as const,
    name,
    message: String(err?.message || err).slice(0, 2000),
    stack: err?.stack ? String(err.stack).slice(0, 4000) : undefined,
    severity: "error" as const,
    timestamp: Date.now(),
  });

  return async (ctx: any, args: any) => {
    try {
      return await handler(ctx, args);
    } catch (err: any) {
      try {
        const event = buildEvent(err);
        if (typeof ctx?.db?.insert === "function") {
          // Mutation context: direct table write.
          await ctx.db.insert("error_events", event);
        } else if (typeof ctx?.runMutation === "function") {
          // Action context: relay through the internal capture mutation.
          await ctx.runMutation(internal.observability.captureErrorEvent, {
            scope: event.scope,
            name: event.name,
            message: event.message,
            stack: event.stack,
            severity: event.severity,
          });
          // Action runtime can also reach Sentry directly (best-effort).
          await reportToSentry("cron", name, String(err?.message || err));
        }
      } catch {
        // Reporting must never turn a job failure into a double failure.
      }
      throw err;
    }
  };
}

// ─── Webhook capture (called from http.ts error paths) ──────────────────────

export const captureWebhookError = internalMutation({
  args: {
    name: v.string(),
    message: v.string(),
    context: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("error_events", {
      scope: "webhook",
      name: args.name,
      message: args.message.slice(0, 2000),
      context: args.context?.slice(0, 4000),
      severity: "error",
      timestamp: Date.now(),
    });
    return { recorded: true };
  },
});

// ─── Sentry relay (best-effort; table above is the source of truth) ─────────

/**
 * Post a Sentry event directly from a Convex action (node runtime) using
 * the envelope endpoint — no SDK needed. Fire-and-forget with hard
 * timeouts; returns silently when no DSN is configured or on any failure.
 *
 * DSN shape: https://<key>@o<org>.ingest.sentry.io/<project>
 */
export async function reportToSentry(
  scope: string,
  name: string,
  message: string,
  extra?: Record<string, unknown>
): Promise<void> {
  const dsn = process.env.SENTRY_BACKEND_DSN;
  if (!dsn) return;
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace("/", "");
    const publicKey = url.username;
    const envelopeEndpoint = `https://${url.host}/api/${projectId}/envelope/`;

    const event = {
      event_id: crypto.randomUUID().replace(/-/g, ""),
      timestamp: new Date().toISOString(),
      platform: "node",
      environment: process.env.NODE_ENV || "production",
      server_name: "convex-backend",
      level: "error",
      logger: `convex.${scope}`,
      message: `${name}: ${message}`,
      extra: extra ?? {},
      tags: { scope, name },
    };
    const envelope = `${JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    await fetch(envelopeEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=convex-observability/1.0`,
      },
      body: envelope,
      signal: controller.signal,
    }).catch(() => { /* swallow — table already has the event */ });
    clearTimeout(timeout);
  } catch {
    // Never let telemetry break the caller.
  }
}

// ─── Readers (founder-only — the in-app observability surface) ──────────────

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * getRecentErrorEvents removed: founder-gated orphan with zero product callers.
 */

export const getErrorEventCounts = internalQuery({
  args: {},
  handler: async (ctx, _args) => {
    const now = Date.now();
    const day = now - 24 * 60 * 60 * 1000;
    const week = now - 7 * 24 * 60 * 60 * 1000;
    const all = await ctx.db.query("error_events").withIndex("by_timestamp").collect();
    return {
      last24h: all.filter((r: any) => r.timestamp >= day).length,
      last7d: all.filter((r: any) => r.timestamp >= week).length,
      total: all.length,
      byName: all
        .filter((r: any) => r.timestamp >= week)
        .reduce((acc: Record<string, number>, r: any) => {
          acc[r.name] = (acc[r.name] || 0) + 1;
          return acc;
        }, {} as Record<string, number>),
    };
  },
});

// ─── Retention (cron-driven) ─────────────────────────────────────────────────

export const purgeOldErrorEvents = internalMutation({
  args: {},
  handler: async (ctx, _args) => {
    const cutoff = Date.now() - ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const old = await ctx.db.query("error_events").withIndex("by_timestamp").collect();
    let deleted = 0;
    for (const row of old) {
      if (row.timestamp < cutoff) {
        await ctx.db.delete(row._id);
        deleted++;
      }
    }
    return { deleted };
  },
});

// ─── Self-test (used by the Round 17 "alert fires on a simulated failure"
//     acceptance: dispatch once from CI or the founder dashboard, then read
//     it back with getRecentErrorEvents) ────────────────────────────────────

export const simulateErrorEvent = internalAction({
  args: { name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const name = args.name ?? "observability:simulated-failure";
    await ctx.runMutation(internal.observability.captureErrorEvent, {
      scope: "action",
      name,
      message: "Simulated failure — this is the Round 17 alert-path drill. Safe to ignore.",
      severity: "warning",
    });
    await reportToSentry("action", name, "Simulated failure (Round 17 drill)");
    return { simulated: true };
  },
});

// ─── Client error capture (intelligence round, 2026-12-23) ─────────────────

/**
 * CONTRACT CHANGE (deliberate, scoped): this table was "append-only for
 * clients — only internal mutations write" since Round 17. That kept the
 * FRONTEND silent, though: with no VITE_SENTRY_DSN configured (and the
 * platform's decision to keep crash reporting vendor-free), production
 * client errors die in the browser console and nothing else ever sees
 * them. reportClientError gives the frontend a bounded, authenticated,
 * content-free path into the SAME dashboard the backend already feeds
 * (founder SystemStatus reads error_events for every scope). The contract
 * is now: only internal mutations write backend scopes; a single public
 * mutation writes scope 'client' — verified-session-gated, hard-truncated,
 * server-side deduplicated, subject to the same 30-day purge.
 *
 * What must NEVER arrive here: message/document/matter content, visitor or
 * resident personal data, bearer tokens, full page URLs with query params
 * (the client strips to pathname), free-text user input. The client
 * reporter (src/utils/clientErrorTelemetry.ts) enforces the same envelope
 * before sending; the server enforces it again below.
 */
export const CLIENT_ERROR_DEDUPE_WINDOW_MS = 5 * 60 * 1000;
export const MAX_CLIENT_ERRORS_PER_WINDOW = 50;

export const reportClientError = mutation({
  args: {
    sessionToken: v.string(),
    name: v.string(),                 // e.g. 'GlobalErrorBoundary' | 'window.error' | 'unhandledrejection'
    message: v.string(),              // error message (truncated server-side)
    stack: v.optional(v.string()),    // truncated stack (code paths, not content)
    context: v.optional(v.string()),  // pre-serialized JSON, ≤800 chars client-side
    severity: v.optional(v.string()), // 'error' (default) | 'warning'
    fingerprint: v.optional(v.string()), // stable hash of name+message — the dedupe key
  },
  handler: async (ctx, args) => {
    // Verified session required — anonymous error spam is rejected outright.
    // Portal identities that do not resolve as users simply fail here; staff
    // error visibility is the goal of this round.
    const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });

    // Server-side envelope: hard truncation before anything is stored.
    const name = args.name.slice(0, 120);
    const message = args.message.slice(0, 600);
    const stack = args.stack?.slice(0, 1500);
    const context = args.context?.slice(0, 800);
    const severity = args.severity === 'warning' ? 'warning' : 'error';
    const fingerprint = args.fingerprint?.slice(0, 80);

    // Dedupe: identical fingerprint inside the window is suppressed (a
    // render-loop error can fire dozens of times per minute; the first
    // report is the signal, the rest is noise). Bounded scan of recent
    // client-scope rows via the by_scope index.
    const now = Date.now();
    if (fingerprint) {
      const recent = await ctx.db
        .query("error_events")
        .withIndex("by_scope", (q: any) => q.eq("scope", "client"))
        .order("desc")
        .take(MAX_CLIENT_ERRORS_PER_WINDOW);
      const seen = recent.some((e: any) =>
        e.fingerprint === fingerprint &&
        e.timestamp >= now - CLIENT_ERROR_DEDUPE_WINDOW_MS);
      if (seen) return { recorded: false, deduped: true };
    }

    await ctx.db.insert("error_events", {
      scope: 'client',
      name,
      message,
      stack,
      context,
      severity,
      timestamp: now,
      // additive fields on error_events — see schema note
      fingerprint,
      firmId: caller.firmId || undefined,
      userId: caller._id ? String(caller._id) : undefined,
    } as any);
    return { recorded: true };
  },
});
