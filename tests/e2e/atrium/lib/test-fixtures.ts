/**
 * Shared Playwright test fixture for the Atrium suite (worker-scoped):
 * the first worker to start seeds the deterministic staging fixtures once
 * (idempotent per runId) and logs every persona in through the real login
 * action. specs import { test, expect } from here.
 */
import { test as base, expect } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { parseAtriumEnv } from "./env";
import { QaClient, type QaFixtureMap } from "./qaClient";
import { buildAtriumApi, type AtriumApi } from "./atrium";

export interface AtriumWorld {
  api: AtriumApi;
  fx: QaFixtureMap;
  qa: QaClient;
  /** Flat conveniences so specs can destructure { client, tokens, fx } directly. */
  client: AtriumApi["client"];
  tokens: AtriumApi["tokens"];
  password: string;
  env: AtriumApi["env"];
}

let cached: Promise<AtriumWorld> | null = null;

export async function getAtriumWorld(): Promise<AtriumWorld> {
  if (!cached) {
    cached = (async () => {
      const env = parseAtriumEnv();
      const qa = new QaClient(env);
      const fx = await qa.seed();
      const api = await buildAtriumApi(env, fx);
      return { api, fx, qa, client: api.client, tokens: api.tokens, password: api.password, env };
    })();
  }
  return cached;
}

export const test = base.extend<{ }, { atrium: AtriumWorld }>({
  atrium: [
    async ({}, use) => {
      use(await getAtriumWorld());
    },
    { scope: "worker" },
  ],
});

export { expect };
export { parseAtriumEnv } from "./env";
export type { QaFixtureMap } from "./qaClient";
