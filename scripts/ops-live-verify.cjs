#!/usr/bin/env node
/**
 * ops-live-verify.cjs — production verification for the
 * operations-cadence-six-chunk release (2026-12-15).
 *
 * House pattern (from helpdata-live.cjs): Vercel hashes differ from the
 * local dist, and a direct asset 404 falls back to index.html — so checks
 * go through ENTRY-BUNDLE CHUNK DISCOVERY: fetch the entry JS, extract the
 * lazy-chunk filenames it references, fetch those chunks, and grep for the
 * release markers. A marker found in a chunk that the entry actually
 * references is proof the feature is live.
 */
const PROD = 'https://practice-pro-vega.vercel.app';

const fetchText = async (url) => {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
};

(async () => {
  const results = [];
  const check = (name, ok, note = '') => {
    results.push({ name, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? ` — ${note}` : ''}`);
  };

  // ── 1. version.json: healthy + the deploy sha ──
  try {
    const v = JSON.parse(await fetchText(`${PROD}/version.json`));
    check('version.json healthy', v.status === 'healthy', `sha ${String(v.sha).slice(0, 8)} · apk ${v.apkVersion || '-'}`);
  } catch (e) { check('version.json healthy', false, e.message); }

  // ── 2. Manifest identity: distinct workspace ids + stable hrefs ──
  for (const [path, expectId] of [
    ['/manifest.webmanifest', '/'],
    ['/brand/atrium/manifest.webmanifest', '/atrium'],
    ['/brand/vega/manifest.webmanifest', '/vega'],
    ['/brand/komplete/manifest.webmanifest', '/komplete'],
    ['/brand/atrium/manifest-resident.webmanifest', '/portal/tenant/'],
    ['/brand/vega/manifest-client.webmanifest', '/portal/client/'],
  ]) {
    try {
      const m = JSON.parse(await fetchText(`${PROD}${path}`));
      check(`manifest ${path} id`, m.id === expectId, `id ${m.id}`);
    } catch (e) { check(`manifest ${path} id`, false, e.message); }
  }

  // ── 3. Entry-bundle chunk discovery ──
  const entryChunks = [];
  let pool = [];
  let entryOk = false;
  try {
    const html = await fetchText(`${PROD}/`);
    const scripts = [...html.matchAll(/src="\/(assets\/[^"]+\.js)"/g)].map(m => m[1]);
    // The production entry family: main-*.js is the app entry (index-*.js
    // only appears in local dev builds). Scan EVERY script the document
    // loads — the lazy-chunk import map lives in the entry, but vendors can
    // carry references too; all of them together are still <10 fetches.
    pool = scripts;
    for (const s of pool) {
      const js = await fetchText(`${PROD}/${s}`);
      entryOk = true;
      // discover lazy chunks referenced from this script (import("./X-hash.js"))
      for (const m of js.matchAll(/import\("\.\/([A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js)"/g)) {
        entryChunks.push(m[1]);
      }
    }
    // 2026-12-16: Vite also splits SHARED modules into their own chunks that
    // lazy views pull in via STATIC imports (e.g. operationsCadence-*.js,
    // the cadence duty book, reached from OperationsCadenceView-*.js via
    // `from"./operationsCadence-*.js"`). Follow static imports one level
    // deep from every entry script AND every discovered lazy chunk, or the
    // grep pool silently misses whole feature areas.
    const staticRefs = new Set();
    const harvest = async (name) => {
      try {
        const js = await fetchText(`${PROD}/assets/${name}`);
        for (const m of js.matchAll(/from"\.\/([A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js)"/g)) {
          staticRefs.add(m[1]);
        }
      } catch { /* skip */ }
    };
    for (const s of pool) await harvest(s.split('/').pop());
    for (const c of entryChunks) await harvest(c);
    entryChunks.push(...staticRefs);
    check('entry bundle discovered', entryOk, `${entryChunks.length} lazy chunks referenced`);
  } catch (e) { check('entry bundle discovered', false, e.message); }

  // ── 4. Lazy-chunk markers: fetch each discovered chunk, grep markers ──
  const chunkCache = new Map();
  const getChunk = async (name) => {
    if (chunkCache.has(name)) return chunkCache.get(name);
    try {
      const js = await fetchText(`${PROD}/assets/${name}`);
      chunkCache.set(name, js);
      return js;
    } catch { return ''; }
  };
  // 2026-12-16: discovery is now TRANSITIVE. Vite extracts shared modules
  // (e.g. src/utils/operationsCadence.ts — the cadence content now lives in
  // its own shared chunk because two surfaces import it) into chunks the
  // ENTRY never references directly; only lazy chunks import them. Walk the
  // import graph until it stops growing (bounded rounds) so a marker inside
  // a shared chunk is still proof the feature is live.
  const seen = new Set(entryChunks);
  let frontier = [...entryChunks];
  for (let round = 0; round < 4 && frontier.length > 0; round++) {
    const bodies = await Promise.all(frontier.map(getChunk));
    const next = [];
    // Three reference forms, because Vite emits all three:
    //   1. DYNAMIC import("./X.js") — the entry's lazy map;
    //   2. STATIC import"./X.js" / from"./X.js" — shared chunks pulled in by
    //      lazy chunks (how operationsCadence-*.js is reached);
    //   3. the __vite__mapD chunk-map ARRAY — "assets/X.js" strings fed to a
    //      COMPUTED import("./"+map[i]), invisible to both literal forms.
    const REF_RE = /(?:import|from)\(?\("?(?:\.\/)?([A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js)"?\)?/g;
    const MAP_RE = /"assets\/([A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js)"/g;
    for (const js of bodies) {
      for (const m of js.matchAll(REF_RE)) {
        if (!seen.has(m[1])) { seen.add(m[1]); next.push(m[1]); }
      }
      for (const m of js.matchAll(MAP_RE)) {
        if (!seen.has(m[1])) { seen.add(m[1]); next.push(m[1]); }
      }
    }
    frontier = next;
  }
  const allDiscovered = [...seen].map(getChunk);
  // The grep pool: every discovered lazy chunk PLUS the document's own
  // script bodies (entry/vendored code like the Sidebar is not a lazy
  // chunk — it ships inside main-*.js / module-shared).
  const poolJs = [];
  for (const s of pool) { try { poolJs.push(await getChunk(s.split('/').pop())); } catch { /* skip */ } }
  const discoveredJs = [...(await Promise.all(allDiscovered)), ...poolJs].join('\n');
  // also include the entry candidates themselves in the grep pool
  const grep = (marker) => discoveredJs.includes(marker);

  const MARKERS = [
    // 2026-12-16 (owner direction): the Estate Operations page was rebuilt —
    // the work (checklists) now comes first, the explanation moved below it
    // collapsed and rewritten in plain words. Markers follow the new copy.
    ['OperationsCadenceView: lens pills', 'Show duties for'],
    ['OperationsCadenceView: CSO reporting line', 'Security reporting line (CSO)'],
    ['OperationsCadenceView: cadence content', 'Generator runtime & diesel/power reconciliation'],
    ['OperationsCadenceView: working checklist (period ticks)', 'ticks clear when the next period starts'],
    ['OperationsCadenceView: two-leads model copy', 'The property manager and the facilities manager each own their area'],
    ['OperationsCadenceView: one-operator model copy', 'One person or team covers both roles'],
    ['OperationsCadenceView: audit note', 'timestamp and estate scope'],
    ['OperationsCadenceView: reference collapsed', 'Who does what on this estate'],
    // 2026-12-16 (owner brief §1 + §2): the working-checklist extensions.
    ['OperationsCadenceView: due-queue state', 'Task active'],
    ['OperationsCadenceView: satisfied-by-task state', 'Done via task'],
    ['OperationsCadenceView: custom templates panel', 'Custom checklist templates'],
    ['OperationsCadenceView: internal staff contact strip', 'Your people on this estate'],
    ['Contacts: estate role tagging', 'Estate operations role'],
    ['TenantPortal: estate directory tab', 'Estate Directory'],
    // 2026-12-16 (owner brief Part 4): the estate-operations analytics slice.
    ['EstateOperationsAnalytics: pulse card', 'Estate operations pulse'],
    ['EstateOperationsAnalytics: running-via-tasks KPI', 'Running via tasks'],
    ['EstateOperationsAnalytics: cadence completion', 'Cadence completion'],
    // NOTE ON MARKERS: minified bundles rename identifiers (withSaveTimeout,
    // topLevelPagesFor) — checks use surviving STRING LITERALS from the same
    // feature area; the logic itself is pinned by the unit suites.
    // SIMPLIFY S3 (D4.1, 2026-12-18): the legacy NotesView chunk is retired
    // from the runtime — /notes redirects to Practice Notes (Research tab).
    // Its markers are replaced by the Practice Notes workspace markers.
    ['PracticeNotes: workspace marker', 'Practice Notes'],
    ['SaveToNoteForm: Save wording (drawer subtitle)', 'Save to your firm library'],
    ['UnitsToolbar: overflow filters', 'Expired leases'],
    ['UnitsConsole: more-below cue', 'more expired below'],
    ['UnitsConsole: inline no-match', 'the console stays put'],
    ['UnitsConsole: expired deep-link filter', 'deepLinkFilter'],
    ['PropertyManagerView: interactive EXPIRED pill', 'onJumpToExpired'],
    ['PropertyManagerView: hover-reveal delete', 'prop-expired-chip--interactive'],
    ['HelpView: operations topic', 'no separate PM and FM pages'],
    ['HelpView: retention topic', '90 days by default'],
    ['HelpView: product scope', 'flat per-estate rate'],
    ['PrivacyPolicy: retention clauses', 'gatehouse log retention'],
    ['TermsOfService: per-estate licensing', 'no cross-estate stretching'],
    ['WhatsNew: v1.23.0 entry', 'v1.23.0'],
    ['SentryCsoPanel: retention control', 'Gate log retention (days)'],
    ['VisitorPortal: clear history', 'clearMyVisitorPassHistory'],
    ['Sidebar: Operations item', 'view:"operations"'],
  ];
  for (const [name, marker] of MARKERS) {
    check(name, grep(marker), marker.slice(0, 40));
  }

  // ── 5. Summary ──
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.log('FAILED:', failed.map(f => f.name).join(' | ')); process.exit(1); }
})().catch(e => { console.error('verify crashed:', e); process.exit(1); });
