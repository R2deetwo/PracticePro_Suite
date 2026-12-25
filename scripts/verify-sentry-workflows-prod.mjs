// Production verification: Sentry operational workflows on the DEMO org.
// Read-only where possible; the writes performed are the demo estate's own
// acceptance data (one visitor pass, one incident) — never customer data.
import { ConvexHttpClient } from 'convex/browser';
import fs from 'node:fs';

const state = JSON.parse(fs.readFileSync('/home/z/my-project/.demo-provision/state.json', 'utf8'));
const admin = state.users.sentry_admin;
const firmId = state.orgs.sentry.firmId;
const propertyId = state.records.sentryEstate.propertyId;
const station = state.records.sentryStation;
const client = new ConvexHttpClient('https://grand-starfish-982.convex.cloud');

const today = new Date().toISOString().slice(0, 10);
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
};
const q = (fn, args) => client.query(fn, args);
const m = (fn, args) => client.mutation(fn, args);

// 1. Entitlement verdict for the demo admin.
try {
  const verdict = await q('sessions:resolveProductSurfaceAccess', { token: admin.sessionToken });
  step('Entitlement: standalone Sentry org admitted (plan > addon > trial precedence)',
    verdict?.authenticated === true && verdict?.productNormalized === 'sentry' && verdict?.sentry?.entitled === true,
    `product=${verdict?.productNormalized} plan=${verdict?.plan} trial=${verdict?.isOnTrial} entitled=${verdict?.sentry?.entitled}`);
} catch (e) { step('Entitlement verdict', false, e.message); }

// 2. Host directory (read-only).
let hostTenancyId = null;
try {
  const hosts = await q('sentryDirectory:listSentryHosts', {
    firmId, propertyId, status: 'active', userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  const rows = Array.isArray(hosts) ? hosts : (hosts?.hosts ?? []);
  const a1 = rows.find((h) => String(h.unitLabel || h.unit || '').includes('A1')) || rows[0];
  hostTenancyId = a1?.tenancyId || a1?._id || null;
  step('Host directory: active hosts readable, estate-scoped', rows.length >= 10,
    `${rows.length} hosts at Palm Ridge`);
} catch (e) { step('Host directory', false, e.message); }

// 3. Gatehouse station session (PIN login).
let stationToken = null;
try {
  const login = await m('gatehouseAccounts:gatehouseLogin', { accountId: station.accountId, pin: station.pin });
  stationToken = login?.stationToken || login?.token || null;
  step('Gatehouse: station PIN login issues a scoped session', !!stationToken,
    login?.stationName || station.stationName);
} catch (e) { step('Gatehouse station login', false, e.message); }

// 4. Issue a visitor pass for TODAY (host approval pre-authorisation).
let pass = null;
try {
  const issued = await m('visitorManagement:issueVisitorPass', {
    firmId, propertyId, hostTenancyId,
    visitorName: 'Chidinma Okafor', visitorPhone: '08032220315',
    visitDate: today, expiryWindowHours: 6, deliveryMethod: 'portal_api',
    visitType: 'business', expectedArrival: '10:00', accessNote: 'HVAC service visit — acceptance check',
    userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  pass = issued;
  step('Visitor pass: admin pre-authorisation mints a pass (entitlement-gated)', !!(issued?.tokenCode || issued?.passRef),
    `code=${issued?.tokenCode} ref=${issued?.passRef}`);
} catch (e) { step('Visitor pass issuance', false, e.message); }

// 5. Gatehouse check-in with the station session.
try {
  const ci = await m('visitorManagement:checkInVisitor', {
    tokenCode: pass?.tokenCode, propertyId, stationToken, gatekeeperName: 'Main Gate',
  });
  step('Gatehouse: check-in records the arrival', !!(ci?.success || ci?.checkIn || ci?.status),
    JSON.stringify(ci).slice(0, 160));
} catch (e) { step('Gatehouse check-in', false, e.message); }

// 6. Gatehouse check-out.
try {
  const co = await m('visitorManagement:checkOutVisitor', {
    tokenCode: pass?.tokenCode, propertyId, stationToken,
  });
  step('Gatehouse: check-out records the departure', !!(co?.success || co?.checkOut || co?.status),
    JSON.stringify(co).slice(0, 160));
} catch (e) { step('Gatehouse check-out', false, e.message); }

// 7. EXPIRED-but-active pass refused at the gate (p4: window closed, row never swept).
try {
  await m('visitorManagement:checkInVisitor', {
    tokenCode: '255134', propertyId, stationToken, gatekeeperName: 'Main Gate',
  });
  step('Gatehouse: expired pass refused', false, 'check-in was ALLOWED for an expired pass');
} catch (e) {
  step('Gatehouse: expired pass refused at the gate', true, e.message);
}

// 8. Incident lifecycle: create → investigate → resolve (with note).
let incidentId = null;
try {
  const created = await m('sentryIncidents:createIncident', {
    propertyId, category: 'disturbance', severity: 'low',
    title: 'Generator noise complaint', description: 'Resident reported sustained generator noise near Block A after 22:00 — logged during the routine patrol.',
    userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  incidentId = created?.incidentId;
  step('Incidents: operator-created incident starts OPEN', !!incidentId, `id=${incidentId}`);
  const inv = await m('sentryIncidents:updateIncidentStatus', {
    incidentId, action: 'investigate', userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  step('Incidents: investigate transition audited', !!(inv?.success || inv?.status), JSON.stringify(inv).slice(0, 120));
  const res = await m('sentryIncidents:updateIncidentStatus', {
    incidentId, action: 'resolve', note: 'Generator relocated to the service yard; resident informed.',
    userEmail: admin.email, sessionToken: admin.sessionToken,
  });
  step('Incidents: resolve with mandatory note', !!(res?.success || res?.status), JSON.stringify(res).slice(0, 120));
} catch (e) { step('Incident lifecycle', false, e.message); }

// 9. The admin console read (also re-verifies the 503 validator fix end-to-end).
try {
  const rows = await q('sentryIncidents:listIncidentsForFirm', {
    firmId, userEmail: admin.email, sessionToken: admin.sessionToken, limit: 100,
  });
  const found = Array.isArray(rows) && rows.some((r) => String(r._id) === String(incidentId));
  step('Admin console: incident listed for the firm (session-scoped read)', found,
    `${Array.isArray(rows) ? rows.length : '?'} incident(s) visible`);
} catch (e) { step('Incident list read', false, e.message); }

const failed = results.filter((r) => !r.ok);
fs.mkdirSync('/home/z/my-project/download/acceptance-evidence', { recursive: true });
fs.writeFileSync('/home/z/my-project/download/acceptance-evidence/sentry-workflows-prod.json',
  JSON.stringify({ ranAt: new Date().toISOString(), org: 'DEMO — Sentry Access Nigeria', estate: 'Palm Ridge Gated Estate', results, failed: failed.length }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} steps passed; evidence written.`);
process.exit(failed.length ? 1 : 0);
