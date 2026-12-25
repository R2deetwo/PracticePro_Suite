/**
 * Product-API harness for the Atrium E2E suite: logs personas in through
 * the REAL login action (api.myFunctions.verifyLogin — the same call the
 * frontend makes) and exposes a ConvexHttpClient so cross-role and
 * negative tests can exercise the actual backend guards (brief §4.H/§4.I:
 * isolation must be denied at the backend, not merely hidden in the UI).
 */
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../../../convex/_generated/api";
import type { AtriumE2eEnv } from "./guards";
import type { QaFixtureMap } from "./qaClient";

export type PortalType = "tenant" | "client";

export interface PersonaTokens {
  adminA: string;
  adminB: string;
  pmA: string;
  fmA: string;
  csoA: string;
  r1: string;
  r2: string;
  r3: string;
  r4: string;
}

export interface AtriumApi {
  env: AtriumE2eEnv;
  fx: QaFixtureMap;
  client: ConvexHttpClient;
  tokens: PersonaTokens;
  password: string;
}

export async function loginViaApi(
  client: ConvexHttpClient,
  email: string,
  password: string,
  portalType?: PortalType,
): Promise<string> {
  // verifyLogin is an ACTION (it hashes/verifies PBKDF2 server-side), not a
  // mutation — ConvexHttpClient.action is the correct caller.
  const result: any = await client.action(api.myFunctions.verifyLogin, {
    email,
    passwordHash: "", // no longer used client-side; rawPassword is verified server-side
    rawPassword: password,
    ...(portalType ? { portalType } : {}),
  });
  if (!result?.success || !result?.sessionToken) {
    throw new Error(
      `staging login failed for ${email}: ${result?.message || result?.error || "no session token returned"}`,
    );
  }
  return String(result.sessionToken);
}

/** Build the full persona API context (seed must have run first). */
export async function buildAtriumApi(env: AtriumE2eEnv, fx: QaFixtureMap): Promise<AtriumApi> {
  const client = new ConvexHttpClient(env.convexUrl);
  const login = (email: string, portalType?: PortalType) =>
    loginViaApi(client, email, env.testPassword, portalType);
  const tokens: PersonaTokens = {
    adminA: await login(fx.staff.adminA.email),
    adminB: await login(fx.staff.adminB.email),
    pmA: await login(fx.staff.pmA.email),
    fmA: await login(fx.staff.fmA.email),
    csoA: await login(fx.staff.csoA.email),
    r1: await login(fx.residents.r1.email, "tenant"),
    r2: await login(fx.residents.r2.email, "tenant"),
    r3: await login(fx.residents.r3.email, "tenant"),
    r4: await login(fx.residents.r4.email, "tenant"),
  };
  return { env, fx, client, tokens, password: env.testPassword };
}
