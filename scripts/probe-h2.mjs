// Probe: submit a proof as r1, then read the firm queue — inspect real shapes.
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const CONVEX_URL = process.env.ATRIUM_CONVEX_URL || "https://sincere-avocet-927.convex.cloud";
const client = new ConvexHttpClient(CONVEX_URL);
const runId = process.env.RUN_ID || "atrium-20261224-r2";

// login admin + r1
const login = async (email, pw, portalType) => {
  const r = await client.action(api.myFunctions.verifyLogin, { email, passwordHash: "", rawPassword: pw, ...(portalType ? { portalType } : {}) });
  if (!r?.success) throw new Error("login failed " + email + ": " + (r?.message || ""));
  return r.sessionToken;
};
const PW = process.env.ATRIUM_PW || "AtriumQaStaging2026!Px";
const adminToken = await login(`qa.admin.a.${runId}@atrium-e2e.test`, PW);
const r1Token = await login(`qa.r1.a.${runId}@atrium-e2e.test`, PW, "tenant");

// read the fixtures for firmA/estate ids from a fresh seed call (idempotent)
const seedRes = await fetch(CONVEX_URL.replace(".convex.cloud", ".convex.site") + "/qa/seed", {
  method: "POST", headers: { "content-type": "application/json", "x-qa-seed-key": process.env.ATRIUM_QA_KEY || "" },
  body: JSON.stringify({ runId, testPassword: PW }),
});
const seed = await seedRes.json();
const fx = seed.fixtures;

// probe: queue rows for firm A
const queue = await client.query(api.portals.getPaymentProofsByFirm, { firmId: fx.firmAId, sessionToken: adminToken });
console.log("queue length:", queue.length);
const sample = queue[0] || {};
console.log("row keys:", Object.keys(sample).join(","));
console.log("row id-ish:", JSON.stringify({ id: sample.id, _id: sample._id, status: sample.status }));

// find the H2 proof from the r2 run
const h2 = queue.filter(p => String(p.period || "").includes(runId) || String(p.description || "").includes("H2"));
console.log("H2-ish rows:", h2.length);
for (const p of h2.slice(0, 3)) console.log("  ", JSON.stringify({ id: p.id, _id: p._id, status: p.status, period: p.period }));
process.exit(0);
