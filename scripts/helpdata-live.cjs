#!/usr/bin/env node
/** helpdata-live.cjs — production spot-check for the 2026-12-15 four-part
 *  brief. The deployed Vercel build's chunk hashes differ from the local
 *  dist, so: pull the entry script from the deployed index.html, extract
 *  the lazy chunk names it references, fetch the HelpView /
 *  SecurityAccessView / SettingsView chunks, and verify the shipped
 *  strings. */
const https = require('https');

const get = (url) => new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'verify' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(get(res.headers.location));
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: d }));
    }).on('error', reject);
});

(async () => {
    const results = [];
    const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${extra ? ` (${extra})` : ''}`); };

    const index = await get('https://practice-pro-vega.vercel.app/');
    check('live: main site serves 200 HTML', index.status === 200 && index.type.includes('html'));

    // The entry script: the last module script on the page.
    const scripts = [...index.body.matchAll(/(?:src|href)="(\/assets\/[A-Za-z0-9_.-]+\.js)"/g)].map((m) => m[1]);
    const entryUrl = scripts[scripts.length - 1];
    check('live: entry script referenced', !!entryUrl, entryUrl);
    const entry = await get('https://practice-pro-vega.vercel.app' + entryUrl);
    check('live: entry script serves JS', entry.type.includes('javascript'), String(entry.type));

    // Lazy chunk names are string literals inside the entry bundle.
    const chunkNames = [...entry.body.matchAll(/([A-Za-z0-9_.-]+\.js)/g)].map((m) => m[1]);
    const find = (needle) => chunkNames.find((n) => n.includes(needle));
    const helpName = find('HelpView');
    const savName = find('SecurityAccessView');
    const setName = find('SettingsView');
    check('live: HelpView chunk referenced by the entry bundle', !!helpName, helpName);
    check('live: SecurityAccessView chunk referenced', !!savName, savName);
    check('live: SettingsView chunk referenced', !!setName, setName);

    const fetchJs = async (name) => {
        if (!name) return '';
        const r = await get('https://practice-pro-vega.vercel.app/assets/' + name);
        return r.type.includes('javascript') ? r.body : '';
    };
    const help = await fetchJs(helpName);
    const sav = await fetchJs(savName);
    const settings = await fetchJs(setName);

    check('live: Help carries the security-architecture section + article', help.includes('security-architecture') && help.includes('How visitor access codes are generated'));
    check('live: Help card + Settings deep-link shipped', help.includes('Security & Access Architecture') && help.includes('security-access'));
    check('live: Help carries pillars/rollout/privacy/platform reference', help.includes('Code Generation') && help.includes('Privacy & Data Protection') && help.includes('Platform Architecture'));
    check('live: SecurityAccess keeps the four controls + the Help cross-link', sav.includes('Sentry Reports') && sav.includes('Gatehouse Stations') && sav.includes('Staff Passes') && sav.includes('Architecture in Help'));
    check('live: SecurityAccess retired the filler labels + reference tail', !sav.includes('expand on demand') && !sav.includes('tap to expand') && !sav.includes('How to Ship This Feature') && !sav.includes('Platform Architecture'));
    check('live: Settings ships the CSV/ZIP portability (chips + copy)', settings.includes('Export a single category') && settings.includes('matters.csv, contacts.csv, invoices.csv'));
    check('live: Settings ships the honest agents copy (no dead shape)', settings.includes('run automatically') && !settings.includes('enabledAgents'));

    const failed = results.filter((r) => !r).length;
    console.log(`\n${results.length - failed}/${results.length} live checks passed`);
    process.exit(failed ? 1 : 0);
})();
