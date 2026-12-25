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

  /**
   * HTTP actions (the /qa/* harness routes) are served on the deployment's
   * `.convex.site` host, while ConvexHttpClient (lib/atrium.ts) REQUIRES the
   * `.convex.cloud` form (it throws on `.convex.site`). ATRIUM_E2E_CONVEX_URL
   * therefore carries the canonical `.convex.cloud` URL and the QA client
   * derives the HTTP-actions host from it — one env var serves both
   * consumers (first-staging-run fix, 2026-12-24: a bare .cloud POST to
   * /qa/seed 404s because HTTP actions never existed on the api domain).
   */
  private url(path: string): string {
    const base = this.env.convexUrl.endsWith(".convex.site")
      ? this.env.convexUrl
      : this.env.convexUrl.replace(".convex.cloud", ".convex.site");
    return `${base}${path}`;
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

  /** Read the pending signup-verification code for a QA synthetic identity
   * (staging-only, key-gated, *.atrium-e2e.test scoped — B-suite staff-join
   * flow completes the REAL emailed-code verification through this). */
  async signupCode(email: string): Promise<{ isVerified: boolean; hasPendingCode: boolean; verificationCode: string; joinedFirmIds: string[]; firmId: string; role: string }> {
    const res = await fetch(this.url(`/qa/signup-code?email=${encodeURIComponent(email)}`), {
      headers: { "x-qa-seed-key": this.env.qaKey },
    });
    if (!res.ok) throw new Error(`signup-code read failed: HTTP ${res.status} ${await res.text()}`);
    return await res.json();
  }

  async finalizeRun(status: "passed" | "failed" | "aborted", totals: QaRunRecord["run"]["totals"], summary: string, reportRef?: string): Promise<void> {
    // Convex httpRouter has no :param path segments — the runId rides in the
    // body against the exact route /qa/runs/finalize.
    await postJson(this.url("/qa/runs/finalize"), this.env.qaKey, {
      runId: this.env.runId,
      status,
      totals,
      summary,
      reportRef,
    });
  }

  async getRun(): Promise<QaRunRecord> {
    const res = await fetch(this.url(`/qa/run?runId=${encodeURIComponent(this.env.runId)}`), {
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
