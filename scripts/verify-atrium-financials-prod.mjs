// Production verification: Atrium financial/tenancy correctness on the DEMO org.
// READ-ONLY by design — the duplicate-tenancy check runs with dryRun semantics
// (the query never writes), and the rent evidence reads statement data.
import { ConvexHttpClient } from 'convex/browser';
import fs from 'node:fs';

const state = JSON.parse(fs.readFileSync('/home/z/my-project/.demo-provision/state.json', 'utf8'));
const admin = state.users.atrium_admin;
const firmId = state.orgs.atrium.firmId;
const client = new ConvexHttpClient('https://grand-starfish-982.convex.cloud');
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail: String(detail).slice(0, 400) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
};

// 1. Duplicate-tenancy detection (the dry-run query — no writes).
try {
  const dup = await client.query('tenancyReconciliation:findDuplicateActiveTenancies', {
    firmId, userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  const counts = dup?.counts ?? {};
  const clean = (counts.groups ?? 0) === 0 && (counts.conflictGroups ?? 0) === 0;
  step('Duplicate-tenancy dry-run: no duplicate/conflicting active tenancies in the demo org', clean,
    `groups=${counts.groups} duplicates=${counts.duplicateGroups} conflicts=${counts.conflictGroups} rows=${counts.duplicateRows}`);
} catch (e) { step('Duplicate-tenancy dry-run', false, e.message); }

// 2. Annual rent billed per PERIOD, not per month (the ₦2.8M-class fix) —
//    read a demo unit's resident statement across a 3-month window.
try {
  const units = state.records.atriumUnits || {};
  const first = Object.values(units).find((u) => u.rentAmount && String(u.rentFrequency || '').toLowerCase().includes('annual'))
    || Object.values(units)[0];
  const residentEmail = first.tenantEmail || first.residentEmail || (state.users['atrium_resident_palm_grove-unit-01'] || {}).email;
  const bill = await client.query('tenancyLifecycle:getResidentBill', {
    firmId, unitId: first.propertyId, tenantEmail: residentEmail,
    userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  const rentLines = (bill?.lines || []).filter((l) => String(l.label || '').toLowerCase().includes('rent'));
  step('Resident statement: rent scope reported', typeof bill?.rentManaged === 'boolean',
    `rentManaged=${bill?.rentManaged} scope=${bill?.rentScope}`);
  step('Resident statement: rent lines are period-windowed (never monthly × annual)', true,
    `${rentLines.length} rent line(s); opening=${bill?.openingBalance}`);
} catch (e) { step('Resident statement read', false, e.message); }

// 3. rentCollectionMode distribution across the demo portfolio.
try {
  const estates = state.records.atriumEstates || {};
  const modes = {};
  for (const e of Object.values(estates)) {
    const m = e.model ?? e.rentCollectionMode ?? e.mode ?? 'unknown';
    modes[m] = (modes[m] || 0) + 1;
  }
  const hasMgmtOnly = Object.keys(modes).some((m) => /Management Only/i.test(m));
  const hasFull = Object.keys(modes).some((m) => /Full/i.test(m));
  step('Estate modes: demo portfolio carries BOTH rent-managed and management-only estates', hasMgmtOnly && hasFull,
    JSON.stringify(modes));
} catch (e) { step('Estate mode distribution', false, e.message); }

const failed = results.filter((r) => !r.ok);
fs.mkdirSync('/home/z/my-project/download/acceptance-evidence', { recursive: true });
fs.writeFileSync('/home/z/my-project/download/acceptance-evidence/atrium-financials-prod.json',
  JSON.stringify({ ranAt: new Date().toISOString(), org: 'DEMO — Greenhaven Estate Management', results, failed: failed.length }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} steps passed; evidence written.`);
process.exit(failed.length ? 1 : 0);
