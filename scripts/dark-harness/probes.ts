/**
 * Probes for the dark-legibility harness — the EXACT class strings the shipped
 * components use (pinned verbatim by tests/unit/darkTextForeground.test.ts §F,
 * so a probe can never drift from the real markup). Each probe renders on the
 * surface its component actually uses. `classes` is always a verbatim substring
 * of the named source file; `extra` carries harness-only layout classes.
 */
export interface Probe {
  id: string;
  label: string;
  /** The text element's class string, verbatim from the shipped component. */
  classes: string;
  /** Harness-only layout (padding, truncation) — never part of the pin. */
  extra?: string;
  /** The surface the element sits on in the real component (verbatim). */
  surface: string;
  /** Mark true where the element is decorative (an icon). */
  decorative?: boolean;
  /** 'input'/'select' probes measure ::placeholder / value against the control's own surface. */
  kind?: 'text' | 'input' | 'select';
  text?: string;
}

export const PROBES: Probe[] = [
  // ── Accounts → Invoices & Demands (src/components/BillingView.tsx) ──
  { id: 'acct-th', label: 'Accounts table header', classes: 'text-xs font-medium text-slate-500 dark:text-dim-300 uppercase tracking-wider', extra: 'p-3', surface: 'bg-slate-50 dark:bg-slate-700/50', text: 'CLIENT · ISSUE DATE · DUE DATE' },
  { id: 'acct-td', label: 'Accounts client / dates', classes: 'text-sm text-slate-700 dark:text-dim-300', extra: 'p-3', surface: 'bg-white dark:bg-zinc-800', text: 'Femi Okafor · 01/10/2026' },
  { id: 'acct-kicker', label: 'KPI card label (COLLECTED THIS MONTH)', classes: 'text-2xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400', extra: 'p-3', surface: 'bg-white dark:bg-zinc-800 border border-emerald-200 dark:border-emerald-800/30', text: 'COLLECTED THIS MONTH' },
  { id: 'acct-select', label: 'Status filter control', kind: 'select', ariaLabel: 'Filter invoices by status', classes: 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 border border-slate-300 dark:border-zinc-700 rounded-lg', extra: 'px-4 py-2 text-sm', surface: '', text: 'All statuses' },
  { id: 'acct-icon', label: 'Zoom / more icons', decorative: true, classes: 'text-slate-500 dark:text-zinc-400', surface: 'bg-white dark:bg-zinc-800', text: '⋯' },
  // ── Conversations thread list (src/components/MessagesView.tsx) ──
  { id: 'conv-name', label: 'Conversations — thread name', classes: 'font-medium text-slate-600 dark:text-zinc-300', extra: 'text-sm', surface: 'bg-white dark:bg-zinc-900', text: 'Obinna Afolayan' },
  { id: 'conv-preview', label: 'Conversations — last message preview', classes: 'text-xs text-slate-500 dark:text-zinc-400 line-clamp-2', surface: 'bg-white dark:bg-zinc-900', text: 'Please find the demand for service charge 2026 attached.' },
  // ── Help Centre accordion (src/components/Accordion.tsx) ──
  { id: 'help-title-closed', label: 'Help accordion title (collapsed)', classes: 'text-dim-800 dark:text-strong group-hover:text-primary-600 dark:group-hover:text-primary-400', extra: 'font-semibold text-lg', surface: 'bg-white dark:bg-zinc-800 border-b border-slate-200 dark:border-dim-700', text: 'Getting started with Accounts' },
  { id: 'help-chevron', label: 'Help accordion chevron', decorative: true, classes: 'text-dim-400 dark:text-muted group-hover:text-primary-500 dark:group-hover:text-primary-400', surface: 'bg-white dark:bg-zinc-800', text: '▾' },
  { id: 'help-body', label: 'Help accordion body (expanded)', classes: 'text-slate-600 dark:text-body prose prose-sm dark:prose-invert', extra: 'p-4', surface: 'bg-white dark:bg-zinc-800', text: 'Open Accounts, pick Invoices & Demands, then New.' },
  // ── Shared form controls (src/utils/formStyles.ts) ──
  { id: 'input-placeholder', label: 'Shared input placeholder', kind: 'input', ariaLabel: 'Search invoices by number, client, or property', classes: 'w-full bg-white dark:bg-zinc-800/60 border-none ring-1 ring-slate-200 dark:ring-zinc-700 rounded-sm px-4 py-2.5 text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-400', surface: 'bg-white dark:bg-zinc-800', text: '' },
  { id: 'input-value', label: 'Shared input value', kind: 'input', ariaLabel: 'Search invoices by number, client, or property', classes: 'w-full bg-white dark:bg-zinc-800/60 border-none ring-1 ring-slate-200 dark:ring-zinc-700 rounded-sm px-4 py-2.5 text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-400', surface: 'bg-white dark:bg-zinc-800', text: 'INV-DGEMNE-0002' },
  // ── Important utilities an explicit partner could never beat ──
  { id: 'important-600', label: '!text-slate-600 with a dark: partner (quickcapture)', classes: '!text-slate-600 dark:text-zinc-400', surface: 'bg-white dark:bg-zinc-800', text: 'Triage action' },
];
