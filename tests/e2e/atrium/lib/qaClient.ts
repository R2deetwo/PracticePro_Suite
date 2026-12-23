/**
 * HTTP client for the QA test harness (convex/qaTestHarness.ts routes).
 * Server-to-server: no browser, no CORS. Every request carries the
 * x-qa-seed-key header; the harness refuses anything else (and refuses
 * EVERYTHING when QA_SEED_KEY is unset on the deployment).
 */
import type { AtriumE2eEnv } from "./guards";

export interface QaEvent {
  runId: string;
  testCaseId: string;
  eventId: string;
  seq: number;
  actorAlias?: string;
  actorRole?: string;
  actorLens?: string;
  portalType?: string;
  page?: string;
  control?: string;
  label?: string;
  eventType: string;
  inputSummary?: string;
  backendFunction?: string;
  correlationId?: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  expectedState?: string;
  actualState?: string;
  result: "pass" | "fail" | "blocked" | "needs_product_decision" | "not_implemented" | "info";
  errorClass?: string;
  artifacts?: string[];
  disposition?: string;
}

export interface QaFixtureMap {
  runId: string;
  firmAId: string;
  firmBId: string;
  staff: Record<string, { userId: string; email: string; lens?: string }>;
  residents: Record<string, { userId: string; email: string; tenancyId?: string; unitKey: string }>;
  estates: Record<string, { propertyId: string; name: string; sentry: string }>;
  charges: Record<string, string>;
  tickets: Record<string, string>;
  notices: Record<string, string>;
  amenities: Record<string, string>;
  providers: Record<string, string>;
  vendorContactId: string;
  contacts: Record<string, string>;
  portalSettingsAId: string;
  portalSettingsBId: string;
  notes: string;
}

export interface QaRunRecord {
  run: {
    runId: string;
    product: string;
    environment: string;
    status: string;
    startedAt: number;
    finishedAt?: number;
    totals?: { total?: number; passed?: number; failed?: number; skipped?: number; blocked?: number };
    summary?: string;
    reportRef?: string;
  };
  events: Array<QaEvent & { _id: string }>;
}

async function postJson(url: string, key: string, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qa-seed-key": key },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { error: text.slice(0, 400) };
  }
  if (!res.ok) {
    throw new Error(`QA harness ${url} → ${res.status}: ${parsed?.error || "unspecified error"}`);
  }
  return parsed;
}

export class QaClient {
  constructor(private env: AtriumE2eEnv) {}

  private url(path: string): string {
    return `${this.env.convexUrl}${path}`;
  }

  /** Seed (or idempotently re-acquire) every fixture for the run. */
  async seed(): Promise<QaFixtureMap> {
    const out = await postJson(this.url("/qa/seed"), this.env.qaKey, {
      runId: this.env.runId,
      testPassword: this.env.testPassword,
    });
    return out.fixtures as QaFixtureMap;
  }

  async ensureRun(meta: { commitSha?: string; appVersion?: string; reportRef?: string }): Promise<void> {
    await postJson(this.url("/qa/runs"), this.env.qaKey, {
      runId: this.env.runId,
      product: "atrium",
      environment: "staging",
      personas: this.env.personas,
      ...meta,
    });
  }

  async appendEvents(events: QaEvent[]): Promise<void> {
    if (!events.length) return;
    await postJson(this.url("/qa/events"), this.env.qaKey, { events });
  }

  async finalizeRun(status: "passed" | "failed" | "aborted", totals: QaRunRecord["run"]["totals"], summary: string, reportRef?: string): Promise<void> {
    await postJson(this.url(`/qa/runs/${encodeURIComponent(this.env.runId)}/finalize`), this.env.qaKey, {
      status,
      totals,
      summary,
      reportRef,
    });
  }

  async getRun(): Promise<QaRunRecord> {
    const res = await fetch(this.url(`/qa/run/${encodeURIComponent(this.env.runId)}`), {
      headers: { "x-qa-seed-key": this.env.qaKey },
    });
    if (!res.ok) throw new Error(`QA harness getRun → ${res.status}`);
    return (await res.json()) as QaRunRecord;
  }

  /** Quarantine (void, never delete) this run's financial rows. */
  async reset(): Promise<void> {
    await postJson(this.url("/qa/reset"), this.env.qaKey, { runId: this.env.runId });
  }
}
