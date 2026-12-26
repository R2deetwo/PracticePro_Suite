/**
 * dark-harness.tsx — renders the probes + the real document components and
 * measures WCAG contrast from computed styles. See index.html for the URL
 * contract and probes.ts for the pinned class strings.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import '../../src/styles/foreground-overrides.css';
import '../../src/styles/dark-text-foreground.css';
import { InvoiceSheet } from '../../src/components/documents/InvoiceSheet';
import HtmlPagePreview from '../../src/components/documents/HtmlPagePreview';
import Accordion, { AccordionItem } from '../../src/components/Accordion';
import { PROBES, type Probe } from './probes';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('scenario') ?? 'probes';
const theme = params.get('theme') ?? 'dark';
const skin = params.get('skin') ?? 'vega';

document.documentElement.classList.remove('dark', 'theme-oled', 'theme-midnight');
if (theme === 'dark') document.documentElement.classList.add('dark');
if (theme === 'oled') document.documentElement.classList.add('dark', 'theme-oled');
if (theme === 'midnight') document.documentElement.classList.add('dark', 'theme-midnight');
const skinClass = skin === 'none' ? '' : `app-skin-${skin}`;

// ?layer=off — the BEFORE state: the same build with the dark text layer's
// stylesheet disabled (so before/after come from one artefact).
if (params.get('layer') === 'off') {
  const disable = () => {
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const rules = (sheet as CSSStyleSheet).cssRules;
        for (let i = 0; i < rules.length; i += 4) {
          if (rules[i].cssText.includes('--dark-fg-strong') || rules[i].cssText.includes('.paper-surface')) { sheet.disabled = true; break; }
        }
      } catch { /* cross-origin: never here */ }
    }
  };
  disable();
  window.addEventListener('load', disable);
}

// ── Measurement (exposed for Playwright via window.__measure) ───────────────
type RGBA = [number, number, number, number];
const parse = (c: string): RGBA => {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return [0, 0, 0, 0];
  const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
};
const lum = (r: number, g: number, b: number) => {
  const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: RGBA, b: RGBA) => {
  const la = lum(a[0], a[1], a[2]), lb = lum(b[0], b[1], b[2]);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const over = (top: RGBA, under: RGBA): RGBA => {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
};
const baseBackground = (): RGBA => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--bg-main').trim();
  if (!v) return [255, 255, 255, 1];
  const p = v.split(/[\s,]+/).map(Number);
  return [p[0], p[1], p[2], 1];
};
const effectiveBackground = (el: Element): RGBA => {
  const chain: Element[] = [];
  for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
  let bg = baseBackground();
  for (const n of chain) {
    const c = parse(getComputedStyle(n).backgroundColor);
    if (c[3] > 0) bg = over(c, bg);
  }
  return bg;
};

interface Result { id: string; label: string; fg: string; bg: string; ratio: number; ok: boolean; decorative: boolean }
const hex = (c: RGBA) => '#' + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

const measure = (): Result[] => {
  const out: Result[] = [];
  document.querySelectorAll<HTMLElement>('[data-m]').forEach((el) => {
    const id = el.dataset.m!;
    const probe: Probe | undefined = PROBES.find((p) => p.id === id);
    const decorative = el.dataset.decorative === 'true' || !!probe?.decorative;
    let fg: RGBA;
    if (probe?.kind === 'input' && !probe.text) fg = parse(getComputedStyle(el, '::placeholder').color);
    else fg = parse(getComputedStyle(el).color);
    const bg = effectiveBackground(el);
    const r = ratio(fg, bg);
    out.push({ id, label: el.dataset.label ?? probe?.label ?? id, fg: hex(fg), bg: hex(bg), ratio: Math.round(r * 100) / 100, ok: r >= (decorative ? 3 : 4.5), decorative });
  });
  return out;
};
(window as any).__measure = measure;
(window as any).__meta = { scenario, theme, skin };

// ── Scenario components ─────────────────────────────────────────────────────
const ProbeRow: React.FC<{ p: Probe }> = ({ p }) => (
  <div className={`rounded-md ${p.surface || 'bg-transparent'} border border-slate-200 dark:border-zinc-700 p-3`} data-surface={p.surface}>
    <div className="text-2xs font-mono uppercase tracking-wider text-slate-400 dark:text-zinc-400 mb-1.5">{p.id} — {p.label}</div>
    {p.kind === 'input' ? (
      <input aria-label={p.ariaLabel} className={`${p.classes} ${p.extra || ''}`} placeholder={p.text ? undefined : 'Search by invoice #, client, or property…'} defaultValue={p.text || undefined} data-m={p.id} data-decorative={p.decorative ? 'true' : undefined} data-label={p.label} />
    ) : p.kind === 'select' ? (
      <select aria-label={p.ariaLabel} className={`${p.classes} ${p.extra || ''}`} data-m={p.id} data-label={p.label} defaultValue={p.text}>
        <option>{p.text}</option>
      </select>
    ) : (
      <div className={`${p.classes} ${p.extra || ''}`} data-m={p.id} data-decorative={p.decorative ? 'true' : undefined} data-label={p.label}>{p.text}</div>
    )}
  </div>
);

const INVOICE = {
  id: 'inv-2', invoiceNumber: 'INV-DGEMNE-0002', status: 'Partially Paid',
  issueDate: '2026-10-01', dueDate: '2026-12-31',
  lineItems: [{ id: 'l1', description: 'Security service charge 2026 — Palm Grove Court, Block A, 3-Bed Duplex 3', hours: 0, rate: 0, total: 300000 }],
  subTotal: 300000, taxAmount: 22500, taxRate: 7.5, amountPaid: 100000,
  paymentDetails: { bankName: 'Zenith Bank', accountNumber: '0011223344', accountName: 'Greenhaven Estate Management' },
};
const FIRM = { name: 'DEMO — Greenhaven Estate Management', address: '8 Admiralty Way, Lekki Phase 1, Lagos', headerTextColor: '#1E3A8A' } as any;
const CLIENT = { id: 'c1', name: 'Obinna Afolayan', address: '7 Wole Ariyo Street, Lekki Phase 1, Lagos' } as any;

const InvoiceScenario: React.FC = () => (
  <div className="p-6 bg-slate-200/50 dark:bg-zinc-900 min-h-screen flex justify-center">
    <InvoiceSheet invoice={INVOICE} client={CLIENT} firmDetails={FIRM} zoom={0.7} />
  </div>
);

const HtmlPageScenario: React.FC = () => (
  <div className="p-4 bg-slate-100 dark:bg-zinc-950">
    <HtmlPagePreview
      title="Demand for service charge 2026"
      bare
      html={'<h2 style="font-size:14pt;font-weight:bold;margin:0 0 12pt">DEMAND NOTICE — Block A, 3-Bed Duplex 3</h2><p>Dear Obinna Afolayan, the service charge for 2026 is now due. <b>Amount:</b> #300,000.00.</p><p style="color:#94a3b8">Tier: standard</p>'}
    />
  </div>
);

const AccordionScenario: React.FC = () => (
  <div className="max-w-2xl mx-auto p-6 bg-white dark:bg-zinc-800">
    <Accordion>
      <AccordionItem id="a1" title="Getting started with Accounts" defaultOpen>
        <p className="text-slate-600 dark:text-body" data-m="help-body" data-label="Accordion body text">Open Accounts, pick Invoices &amp; Demands, then New. Amounts reconcile to the ledger.</p>
      </AccordionItem>
      <AccordionItem id="a2" title="Recording a partial payment">Body</AccordionItem>
    </Accordion>
  </div>
);

const ProbesScenario: React.FC = () => (
  <div className="p-6 grid gap-4 sm:grid-cols-2">
    {PROBES.map((p) => <ProbeRow key={p.id} p={p} />)}
  </div>
);

const Harness: React.FC = () => {
  const resultsRef = React.useRef<Result[]>([]);
  const [results, setResults] = React.useState<Result[]>([]);
  React.useEffect(() => {
    const t = window.setTimeout(() => { const r = measure(); resultsRef.current = r; setResults(r); }, 250);
    return () => window.clearTimeout(t);
  }, []);
  const sheet = scenario === 'invoice';
  const html = scenario === 'htmlpage';
  // Mark the real components' key text nodes for measurement.
  React.useEffect(() => {
    if (sheet) {
      const mark: Array<[string, string, string]> = [
        ['h2', 'inv-firm', 'Firm name (brand ink on paper)'],
        ['h1', 'inv-title', 'INVOICE title'],
        ['h4', 'inv-pay-head', 'Payment Details heading'],
      ];
      mark.forEach(([sel, id, label]) => document.querySelectorAll(sel).forEach((el) => { if (el.closest('.paper-surface')) { el.dataset.m = id; el.dataset.label = label; } }));
      document.querySelectorAll('.paper-surface p, .paper-surface span, .paper-surface td, .paper-surface th').forEach((el) => {
        const t = el.textContent || '';
        if (el.dataset.m) return;
        if (t.startsWith('Billed To')) { el.dataset.m = 'inv-billedto'; el.dataset.label = 'Billed To label'; }
        else if (t === 'Obinna Afolayan') { el.dataset.m = 'inv-client'; el.dataset.label = 'Client name'; }
        else if (t.startsWith('Security service')) { el.dataset.m = 'inv-item'; el.dataset.label = 'Line item'; }
        else if (t === 'Description') { el.dataset.m = 'inv-th'; el.dataset.label = 'Table header on the green band'; }
        else if (t === 'Total') { el.dataset.m = 'inv-total'; el.dataset.label = 'Total label'; }
        else if (t === 'Bank Name') { el.dataset.m = 'inv-banklabel'; el.dataset.label = 'Bank Name label'; }
        else if (t.startsWith('Thank you')) { el.dataset.m = 'inv-footer'; el.dataset.label = 'Footer nicety'; el.dataset.decorative = 'true'; }
      });
      const addr = document.querySelector('.paper-surface header p');
      if (addr) { addr.dataset.m = 'inv-address'; addr.dataset.label = 'Firm address'; }
    }
    if (html) {
      document.querySelectorAll('.paper-surface p').forEach((el, i) => {
        if (i === 0) { el.dataset.m = 'html-p'; el.dataset.label = 'HTML page body text'; }
      });
    }
    if (scenario === 'accordion') {
      document.querySelectorAll('button span').forEach((el, i) => {
        if (i === 0) { el.dataset.m = 'help-title'; el.dataset.label = 'Accordion title'; }
        if (i === 1) { el.dataset.m = 'help-chevron-real'; el.dataset.label = 'Accordion chevron'; el.dataset.decorative = 'true'; }
      });
    }
  }, [sheet, html, scenario]);
  // Re-measure after marking.
  React.useEffect(() => {
    const t = window.setTimeout(() => setResults(measure()), 400);
    return () => window.clearTimeout(t);
  }, [results.length, sheet, html, scenario]);

  return (
    <>
      <style>{`.canvas { background-color: rgb(var(--bg-main)); }`}</style>
      <div className={`canvas ${skinClass}`} tabIndex={0} aria-label="Harness canvas — scrollable content area">
        {scenario === 'probes' && <ProbesScenario />}
        {scenario === 'invoice' && <InvoiceScenario />}
        {scenario === 'htmlpage' && <HtmlPageScenario />}
        {scenario === 'accordion' && <AccordionScenario />}
        {results.length > 0 && (
          <div className="fixed top-0 right-0 m-3 max-h-[45vh] overflow-auto text-xs font-mono bg-black/70 text-white rounded-md p-3 space-y-0.5" style={{ zIndex: 100 }} id="results">
            <div className="font-bold">{scenario} · {theme} · {skin}</div>
            {results.map((r) => (
              <div key={r.id} className={r.ok ? 'text-emerald-300' : 'text-rose-300'}>{r.ratio.toFixed(2)}:1 {r.ok ? '✓' : '✗'} {r.id}{r.decorative ? ' (decorative)' : ''} {r.fg} on {r.bg}</div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};

createRoot(document.getElementById('root')!).render(<Harness />);
