/**
 * Atrium E2E global setup: validates the fail-closed environment, seeds
 * the deterministic fixtures (idempotent per runId) and registers the QA
 * run in the ledger. Runs BEFORE any browser launches.
 */
import { parseAtriumEnv } from "./lib/env";
import { QaClient } from "./lib/qaClient";

export default async function globalSetup(): Promise<void> {
  const env = parseAtriumEnv();
  const qa = new QaClient(env);
  const fixtures = await qa.seed();
  await qa.ensureRun({
    commitSha: process.env.GITHUB_SHA,
    appVersion: process.env.ATRIUM_E2E_APP_VERSION,
  });
  // eslint-disable-next-line no-console
  console.log(
    `[atrium-e2e] run ${env.runId} seeded: firmA=${fixtures.firmAId} firmB=${fixtures.firmBId} estates=${Object.keys(fixtures.estates).length}`,
  );
}
