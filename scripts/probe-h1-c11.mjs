// H1/C11 ground-truth probe against the STAGING deployment (read-only except
// the idempotent QA seed). Never echoes the QA key or passwords.
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const CONVEX_URL = process.env.CONVEX_URL || "https://sincere-avocet-927.convex.cloud";
const SITE = CONVEX_URL.replace(".convex.cloud", ".convex.site");
const RUN = process.env.RUN_ID || "atrium-20261224-r4";
const PW = process.env.ATRIUM_PW || "AtriumQaStaging2026!Px";

const seedRes = await fetch(`${SITE}/qa/seed`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-qa-seed-key": process.env.ATRIUM_QA_KEY || "" },
  body: JSON.stringify({ runId: RUN, testPassword: PW }),
});
if (!seedRes.ok) { console.log("seed failed:", seedRes.status, (await seedRes.text()).slice(0, 300)); process.exit(1); }
const seed = await seedRes.json();
const fx = seed.fixtures;
console.log("seed ok:", seed.ok, "| run:", RUN);

const client = new ConvexHttpClient(CONVEX_URL);
async function login(email, portalType) {
  const r = await client.action(api.myFunctions.verifyLogin, { email, passwordHash: "", rawPassword: PW, ...(portalType ? { portalType } : {}) });
  if (!r?.success) throw new Error(`login failed for ${email}: ${r?.message}`);
  return r.sessionToken;
}
const r1t = await login(fx.residents.r1.email, "tenant");
const r2t = await login(fx.residents.r2.email, "tenant");
const r3t = await login(fx.residents.r3.email, "tenant");
console.log("logins ok: r1 r2 r3");

// ── C11 ground truth: r3 tenantInfo
const ti3 = await client.query(api.portals.getTenantInfo, { firmId: fx.firmAId, userId: String(fx.residents.r3.userId), email: fx.residents.r3.email, sessionToken: r3t });
console.log("--- R3 tenantInfo ---");
console.log("tenantId:", ti3?.tenantId);
console.log("primaryPropertyName:", ti3?.primaryPropertyName);
console.log("primaryRentCollectionMode:", JSON.stringify(ti3?.primaryRentCollectionMode));
console.log("primaryPropertyVmsEnabled:", ti3?.primaryPropertyVmsEnabled);
console.log("properties:", (ti3?.properties || []).map(p => p.name));

// ── H1 ground truth: r2 tenantInfo + ticket list
const ti2 = await client.query(api.portals.getTenantInfo, { firmId: fx.firmAId, userId: String(fx.residents.r2.userId), email: fx.residents.r2.email, sessionToken: r2t });
console.log("--- R2 tenantInfo ---");
console.log("tenantId:", ti2?.tenantId);
const t2 = await client.query(api.portals.getMaintenanceTicketsByTenant, { tenantId: String(ti2?.tenantId), sessionToken: r2t });
console.log("R2 tickets via own tenantId:", (t2 || []).map(t => t.subject));

// Negative control: R2 requesting R1's tenantId directly
try {
  const leaked = await client.query(api.portals.getMaintenanceTicketsByTenant, { tenantId: String(fx.residents.r1.userId), sessionToken: r2t });
  console.log("NEGATIVE CONTROL: R2 with R1 tenantId →", (leaked || []).length, "rows (should have thrown)");
} catch (e) {
  console.log("NEGATIVE CONTROL: R2 with R1 tenantId → correctly rejected:", String(e.message).slice(0, 80));
}

// What does r1 see (the 6-ticket expectation)?
const t1 = await client.query(api.portals.getMaintenanceTicketsByTenant, { tenantId: String(ti3 ? fx.residents.r1.userId : ""), sessionToken: r1t }).catch(e => { console.log("r1 own query err", String(e.message).slice(0, 80)); return null; });
if (t1) console.log("R1 tickets via own userId:", (t1 || []).map(t => t.subject).slice(0, 8));
const ti1 = await client.query(api.portals.getTenantInfo, { firmId: fx.firmAId, userId: String(fx.residents.r1.userId), email: fx.residents.r1.email, sessionToken: r1t });
console.log("R1 tenantInfo.tenantId:", ti1?.tenantId, "| primaryPropertyName:", ti1?.primaryPropertyName);
const t1b = await client.query(api.portals.getMaintenanceTicketsByTenant, { tenantId: String(ti1?.tenantId), sessionToken: r1t });
console.log("R1 tickets via tenantInfo.tenantId:", (t1b || []).map(t => t.subject).slice(0, 8));
process.exit(0);
