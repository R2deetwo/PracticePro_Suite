/**
 * telemetryIngestionPins.test.ts — source pins for the unified telemetry
 * ingestion, the cron date fix, the daily counters and the retention
 * jobs (intelligence round, 2026-12-23).
 *
 * These pins follow the house battery style (source-scanned contracts):
 * they make the wiring facts load-bearing, so the bugs this round fixed
 * cannot silently reappear.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    utcDayFor,
    utcDayStartMs,
    ANALYTICS_RETENTION_DAYS,
} from '../../convex/analytics';
import { EMAIL_DELIVERY_RETENTION_DAYS } from '../../convex/communications';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src')) ? resolve(here, '../..') : process.cwd();
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

describe('date helpers: the single UTC day definition', () => {
    it('formats an epoch-ms moment as its UTC calendar day', () => {
        expect(utcDayFor(Date.parse('2026-12-23T05:14:00.000Z'))).toBe('2026-12-23');
        expect(utcDayFor(Date.parse('2026-12-23T23:59:59.999Z'))).toBe('2026-12-23');
        expect(utcDayFor(Date.parse('2026-12-24T00:00:00.000Z'))).toBe('2026-12-24');
    });

    it('round-trips: day start maps back to the same day', () => {
        const day = '2026-12-23';
        expect(utcDayFor(utcDayStartMs(day))).toBe(day);
    });

    it('day start is exactly midnight UTC', () => {
        expect(utcDayStartMs('2026-12-23')).toBe(Date.parse('2026-12-23T00:00:00.000Z'));
    });
});

describe('THE CRON DATE FIX: the nightly job can no longer stamp the deploy date', () => {
    it('crons.ts passes NO date argument to aggregateDailyMetrics', () => {
        const crons = read('convex/crons.ts');
        // Extract the aggregateDailyMetrics registration block.
        const start = crons.indexOf('"aggregateDailyMetrics"');
        expect(start).toBeGreaterThan(0);
        const block = crons.slice(start, crons.indexOf(');', start));
        // Strip comment lines — the DATE FIX documentation intentionally
        // quotes the old buggy shape; only executable code is pinned.
        const codeOnly = block.split('\n')
            .filter((line) => !line.trim().startsWith('//'))
            .join('\n');
        // The deploy-time bug shape must be gone from the code…
        expect(codeOnly).not.toContain('new Date().toISOString()');
        // …and the registration must pass an empty args object.
        expect(codeOnly).toMatch(/\{\}\s*$/);
    });

    it('the fix is documented at the registration site', () => {
        const crons = read('convex/crons.ts');
        expect(crons).toContain('DATE FIX (intelligence round, 2026-12-23)');
    });

    it('aggregateDailyMetrics computes the day INSIDE the run when omitted', () => {
        const analytics = read('convex/analytics.ts');
        expect(analytics).toContain('args.date ?? utcDayFor(Date.now())');
        expect(analytics).toContain("args: { date: v.optional(v.string()) }");
    });

    it('the snapshot write carries the derived telemetry counters', () => {
        const analytics = read('convex/analytics.ts');
        expect(analytics).toContain('telemetry: { moduleOpens, workflow, sentry }');
        // The workflow counters come from the by_firm_created compound index.
        expect(analytics).toContain('"by_firm_created"');
        // Sentry gate activity reads the visitor_tokens by_firm index with a cap.
        expect(analytics).toContain('"visitor_tokens"');
        expect(analytics).toContain('gateCheckIns');
        expect(analytics).toContain('deniedEntries');
        expect(analytics).toContain('rejectedPasses');
        // moduleOpens counts ride the new by_firm_event index.
        expect(analytics).toContain('"by_firm_event"');
    });
});

describe('the batch ingestion endpoint: analytics:trackEvents', () => {
    const analytics = read('convex/analytics.ts');

    it('exists as a public mutation with a bounded batch contract', () => {
        expect(analytics).toContain('export const trackEvents = mutation({');
        expect(analytics).toMatch(/events: v\.array\(v\.object\(\{/);
    });

    it('resolves the staff caller exactly once for the whole batch', () => {
        const fnStart = analytics.indexOf('export const trackEvents');
        const fnBody = analytics.slice(fnStart, analytics.indexOf('export const aggregateDailyMetrics'));
        expect((fnBody.match(/requireStaffCaller/g) || []).length).toBe(1);
    });

    it('derives product from the firm record server-side (never from client args)', () => {
        const fnStart = analytics.indexOf('export const trackEvents');
        const fnBody = analytics.slice(fnStart, analytics.indexOf('export const aggregateDailyMetrics'));
        expect(fnBody).toContain('normalizeProduct(firm?.product)');
        expect(fnBody).toContain('ctx.db.get(args.firmId');
    });

    it('checks clientEventId against the by_client_event index before insert', () => {
        const fnStart = analytics.indexOf('export const trackEvents');
        const fnBody = analytics.slice(fnStart, analytics.indexOf('export const aggregateDailyMetrics'));
        expect(fnBody).toContain('"by_client_event"');
        expect(fnBody).toContain('skipped++');
    });

    it('invalid events are SKIPPED, never written, never fatal to the batch', () => {
        const fnStart = analytics.indexOf('export const trackEvents');
        const fnBody = analytics.slice(fnStart, analytics.indexOf('export const aggregateDailyMetrics'));
        expect(fnBody).toContain('isValidTelemetryEventName(item.event)');
        expect(fnBody).toContain('areTelemetryPropertiesValid(item.properties)');
        expect(fnBody).toContain('continue;');
    });

    it('returns the honest accepted/skipped accounting', () => {
        const fnStart = analytics.indexOf('export const trackEvents');
        const fnBody = analytics.slice(fnStart, analytics.indexOf('export const aggregateDailyMetrics'));
        expect(fnBody).toContain('return { accepted, skipped }');
    });
});

describe('the legacy single-event writer keeps its exact contract', () => {
    it('trackEvent still exists with the anonymous page_view funnel', () => {
        const analytics = read('convex/analytics.ts');
        expect(analytics).toContain("const ANONYMOUS_SAFE_EVENTS = new Set(['page_view'])");
        expect(analytics).toContain('export const trackEvent = mutation({');
    });
});

describe('retention: NDPA storage limitation is now enforced by jobs', () => {
    it('analytics_events purge exists with the 180-day window', () => {
        expect(ANALYTICS_RETENTION_DAYS).toBe(180);
        const analytics = read('convex/analytics.ts');
        expect(analytics).toContain('export const purgeOldAnalyticsEvents = internalMutation({');
        // Telescoping delete: 20 batches × 300 rows — the purge itself can
        // never become a load event.
        expect(analytics).toMatch(/for \(let i = 0; i < 20; i\+\+\)/);
        expect(analytics).toMatch(/\.take\(300\)/);
    });

    it('the analytics purge cron is registered daily', () => {
        const crons = read('convex/crons.ts');
        expect(crons).toContain('"purgeOldAnalyticsEvents"');
        expect(crons).toContain('internal.analytics.purgeOldAnalyticsEvents');
    });

    it('email_deliveries purge exists with the 365-day window', () => {
        expect(EMAIL_DELIVERY_RETENTION_DAYS).toBe(365);
        const communications = read('convex/communications.ts');
        expect(communications).toContain('export const purgeOldEmailDeliveries = internalMutation({');
        expect(communications).toContain('"by_created"');
    });

    it('the email purge cron is registered daily', () => {
        const crons = read('convex/crons.ts');
        expect(crons).toContain('"purgeOldEmailDeliveries"');
        expect(crons).toContain('internal.communications.purgeOldEmailDeliveries');
    });
});

describe('schema: additive telemetry fields and indexes', () => {
    it('analytics_events gained product/source/clientEventId and the two indexes', () => {
        const schema = read('convex/schema.ts');
        const start = schema.indexOf('analytics_events: defineTable({');
        const block = schema.slice(start, schema.indexOf('usage_snapshots: defineTable({'));
        expect(block).toContain('product: v.optional(v.string())');
        expect(block).toContain('source: v.optional(v.string())');
        expect(block).toContain('clientEventId: v.optional(v.string())');
        expect(block).toContain('.index("by_client_event", ["clientEventId"])');
        expect(block).toContain('.index("by_firm_event", ["firmId", "event"])');
    });

    it('usage_snapshots gained the additive telemetry counter bag', () => {
        const schema = read('convex/schema.ts');
        const start = schema.indexOf('usage_snapshots: defineTable({');
        const block = schema.slice(start, schema.indexOf('firm_health_scores: defineTable({'));
        expect(block).toContain('telemetry: v.optional(v.any())');
    });

    it('error_events gained the additive client-attribution fields', () => {
        const schema = read('convex/schema.ts');
        const start = schema.indexOf('error_events: defineTable({');
        const block = schema.slice(start, schema.indexOf('blockedIps: defineTable({'));
        expect(block).toContain('fingerprint: v.optional(v.string())');
        expect(block).toContain('firmId: v.optional(v.string())');
        expect(block).toContain("scope: v.string(),         // 'cron' | 'webhook' | 'action' | 'http' | 'client'");
    });
});

describe('cost: shortletReports bounding policy is honest about financial truth', () => {
    it('listings reads are capped; reservation/payment/nights reads stay exact', () => {
        const reports = read('convex/shortletReports.ts');
        expect(reports).toContain('BOUNDING POLICY (intelligence round, 2026-12-23)');
        expect(reports).toContain('.take(500)');
        // The financial-truth reads must remain uncapped — a silent cap
        // would corrupt sums the product reports to owners.
        const overviewStart = reports.indexOf('export const getShortletOverview');
        const periodStart = reports.indexOf('export const getPeriodReport');
        const overview = reports.slice(overviewStart, periodStart);
        expect(overview).toContain('shortlet_reservations")');
        expect(overview).toMatch(/shortlet_reservations[\s\S]{0,200}\.collect\(\)/);
    });
});

describe('founder surfacing: orphans are connected to real consumers', () => {
    it('getModuleUsageSummary finally has a product surface (AnalyticsView)', () => {
        const view = read('src/admin/views/AnalyticsView.tsx');
        expect(view).toContain('api.founderMetrics.getModuleUsageSummary');
    });

    it('getTableSizeHistory is reinstated and surfaced (SystemStatus)', () => {
        const queryMetrics = read('convex/queryMetrics.ts');
        expect(queryMetrics).toContain('export const getTableSizeHistory = query({');
        expect(queryMetrics).toContain('REINSTATED (intelligence round, 2026-12-23)');
        const status = read('src/admin/views/SystemStatus.tsx');
        expect(status).toContain('api.queryMetrics.getTableSizeHistory');
    });

    it('getProductActivityDigest exists founder-gated and is surfaced', () => {
        const founderMetrics = read('convex/founderMetrics.ts');
        expect(founderMetrics).toContain('export const getProductActivityDigest = query({');
        expect(founderMetrics).toContain('await requireFounder(ctx, args.tokenIdentifier, args.sessionToken)');
        const view = read('src/admin/views/AnalyticsView.tsx');
        expect(view).toContain('api.founderMetrics.getProductActivityDigest');
    });

    it('the digest reads ONLY the derived layer (usage_snapshots), never customer records', () => {
        const founderMetrics = read('convex/founderMetrics.ts');
        const start = founderMetrics.indexOf('export const getProductActivityDigest');
        const body = founderMetrics.slice(start);
        expect(body).toContain('"usage_snapshots"');
        expect(body).not.toMatch(/\.query\("(matters|documents|invoices|ledger_entries|tenancies|visitor_tokens)"/);
    });
});
