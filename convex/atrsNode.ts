"use node";

/**
 * convex/atrsNode.ts — FIRS ATRS 2026 network engine (Master Blueprint
 * CHUNK 5, "use node" action layer).
 *
 * Runs ONLY on the server (node runtime): holds the OAuth2 flow, the MD5
 * SID signing and the POST /v1/bills/report call. The browser and the
 * client_secret never meet.
 *
 * Blueprint contract:
 *   - Production base: https://atrs-api.firs.gov.ng | Sandbox: https://api-dev.i-fis.com
 *   - POST /oauth2/token (grant_type=password) → Bearer token, cached in
 *     the isolate and refreshed ahead of expiry / on 401.
 *   - SID = MD5(client_secret + vat_number + business_place + business_device)
 *     — pinned by tests in tests/unit/atrsProtocol.test.ts.
 *   - POST /v1/bills/report → response carries the IRN + QR payload that
 *     the PDF renderer embeds on fee notes, demand notices and receipts.
 *   - Offline queue: bills park as 'queued'; each drain attempt increments
 *     attempts; after 3 failures the bill parks as 'failed' (statutory
 *     penalty notice surfaces in the UI via atrs.queueHealth).
 */

import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { createHash } from "node:crypto";
import { internal } from "./_generated/api";
import {
  ATRS_ENDPOINTS,
  ATRS_QUEUE_RETRY_LIMIT,
  ATRS_QUEUE_RETRY_DELAY_MS,
  buildBillsReportRequest,
  parseAtrsResponse,
  buildSidPrehashString,
  type AtrsEnvironment,
} from "../src/legal/atrsProtocol";
import { logError } from "./observability";

// ─── OAuth2 token cache (isolate-scoped; refreshed ahead of expiry) ───────
type CachedToken = { token: string; expiresAt: number };
let cachedToken: CachedToken | null = null;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`ATRS misconfiguration: ${name} is not set in the Convex environment.`);
  return value;
}

async function getAccessToken(environment: AtrsEnvironment): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) {
    return cachedToken.token;
  }
  const base = ATRS_ENDPOINTS[environment];
  const body = new URLSearchParams({
    client_id: requireEnv("ATRS_CLIENT_ID"),
    client_secret: requireEnv("ATRS_CLIENT_SECRET"),
    grant_type: "password",
    username: requireEnv("ATRS_USERNAME"),
    password: requireEnv("ATRS_PASSWORD"),
  });
  const res = await fetch(`${base}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`ATRS OAuth token request failed (${res.status}) — credentials, environment or ATRS outage. Retrying stays queued.`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("ATRS OAuth response carried no access_token.");
  const expiresInMs = Math.min(typeof json.expires_in === "number" ? json.expires_in * 1000 : 3600_000, 3600_000);
  cachedToken = { token: json.access_token, expiresAt: Date.now() + expiresInMs };
  return cachedToken.token;
}

/** The server-side SID: MD5(client_secret + vat_number + business_place + business_device). */
function computeSid(inputs: { clientSecret: string; vatNumber: string; businessPlace: string; businessDevice: string }): string {
  // buildSidPrehashString validates + pins the exact concatenation order.
  return createHash("md5").update(buildSidPrehashString(inputs)).digest("hex");
}

/**
 * Drain the ATRS queue: pick up queued bills, sign, submit and record the
 * IRN/QR payload. Failures increment attempts and re-queue up to the
 * retry limit (3), honouring the 1000 ms minimum delay between attempts.
 */
export const atrsDrainQueue = internalAction({
  args: { firmId: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // RESOURCE FIX (2026-12-21): the dormancy check runs BEFORE the queue
    // query. This cron fires every 2 minutes — when ATRS is not configured
    // the old order paid a database read on every dormant tick (720 reads a
    // day) before discovering there was nothing to do. Offline tolerance is
    // unchanged: the queue is preserved untouched either way.
    const active = process.env.ATRS_ENABLED === "true" && !!process.env.ATRS_CLIENT_ID && !!process.env.ATRS_CLIENT_SECRET;
    if (!active) {
      // Dormant: queue is preserved untouched (offline tolerance).
      return { drained: 0, fiscalized: 0, failed: 0, dormant: true };
    }

    const bills = (await ctx.runQuery(internal.atrs.listQueuedBills, {
      firmId: args.firmId,
      limit: args.limit ?? 10,
    })) as any[];

    const settingsByFirm = new Map<string, any>();
    let fiscalized = 0;
    let failed = 0;

    for (const bill of bills) {
      try {
        let settings = settingsByFirm.get(bill.firmId);
        if (!settings) {
          settings = await ctx.runQuery(internal.atrs.getSettingsInternal, { firmId: bill.firmId });
          settingsByFirm.set(bill.firmId, settings);
        }
        if (!settings) {
          await ctx.runMutation(internal.atrs.markFailed, {
            billId: bill.billId,
            error: "No ATRS settings saved for this firm — save vat_number/business_place/business_device in Settings.",
          });
          failed += 1;
          continue;
        }
        const environment: AtrsEnvironment = settings.environment === "production" ? "production" : "sandbox";
        const nowMs = Date.now();
        const sinceLastUpdate = nowMs - (bill.updatedAtMs ?? 0);
        if (bill.attempts > 0 && sinceLastUpdate < ATRS_QUEUE_RETRY_DELAY_MS) {
          continue; // honour the 1000 ms retry delay
        }

        await ctx.runMutation(internal.atrs.markSubmitting, { billId: bill.billId });

        const token = await getAccessToken(environment);
        const base = ATRS_ENDPOINTS[environment];
        const request = buildBillsReportRequest(
          {
            appContext: bill.appContext,
            sourceId: bill.sourceId,
            sourceNumber: bill.sourceNumber,
            buyerName: bill.buyerName,
            buyerTin: bill.buyerTin ?? undefined,
            lines: bill.lines,
            totalSubtotalKobo: bill.totalSubtotalKobo,
            totalVatKobo: bill.totalVatKobo,
            issuedAt: bill.issuedAt,
          },
          {
            clientSecret: requireEnv("ATRS_CLIENT_SECRET"),
            vatNumber: settings.vatNumber,
            businessPlace: settings.businessPlace,
            businessDevice: settings.businessDevice,
          },
        );
        // The pure builder pins a placeholder — the real SID is computed here.
        request.sid = computeSid({
          clientSecret: process.env.ATRS_CLIENT_SECRET as string,
          vatNumber: settings.vatNumber,
          businessPlace: settings.businessPlace,
          businessDevice: settings.businessDevice,
        });

        const res = await fetch(`${base}/v1/bills/report`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(request),
        });
        const bodyText = await res.text();
        if (!res.ok) {
          await ctx.runMutation(internal.atrs.markFailed, {
            billId: bill.billId,
            error: `ATRS /v1/bills/report failed (${res.status}): ${bodyText.slice(0, 400)}`,
          });
          failed += 1;
          continue;
        }
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(bodyText);
        } catch {
          parsedBody = { raw: bodyText };
        }
        const parsed = parseAtrsResponse(parsedBody);
        if (!parsed.irn) {
          await ctx.runMutation(internal.atrs.markFailed, {
            billId: bill.billId,
            error: "ATRS response carried no IRN/QR payload — bill re-queued for review.",
          });
          failed += 1;
          continue;
        }
        await ctx.runMutation(internal.atrs.markFiscalized, {
          billId: bill.billId,
          irn: parsed.irn,
          qrPayload: parsed.qrPayload || parsed.irn,
          responseJson: bodyText.slice(0, 4000),
        });
        fiscalized += 1;
      } catch (error: any) {
        try {
          await ctx.runMutation(internal.atrs.markFailed, {
            billId: bill.billId,
            error: String(error?.message || error).slice(0, 400),
          });
        } catch (logErr: any) {
          await logError(ctx, {
            scope: "atrs",
            name: "atrsNode.atrsDrainQueue",
            error: logErr,
            severity: "warning",
            firmId: bill.firmId,
          });
        }
        failed += 1;
      }
    }
    return { drained: bills.length, fiscalized, failed, dormant: false, retryLimit: ATRS_QUEUE_RETRY_LIMIT };
  },
});
