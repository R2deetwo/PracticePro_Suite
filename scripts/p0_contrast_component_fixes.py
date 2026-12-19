#!/usr/bin/env python3
"""
P0 dark-contrast regression — targeted component fixes that the global
token decoupling (src/index.css override block) cannot express:

  Family A — text-white on accents that stay LIGHT in dark themes
  (amber-500/yellow-500/orange-500 badges & CTAs). Before the DraftPro
  comma->space fix, dark:text-white resolved to the dark surface value,
  which on these light accents was accidentally readable (dark-on-amber).
  The global fix makes text-white light again, so these elements get an
  explicit dark:text-zinc-900 (dark text on the unmapped light accent —
  readable in every dark theme, light theme unchanged).

  Family B — the inverted-CTA family: bg-slate-900 dark:bg-white …
  text-white dark:text-slate-900. dark:bg-white resolves through the
  --color-white surface remap (dark card), pairing dark-on-dark. The
  inverted intent is kept with literal light zinc shades (never remapped
  by .dark): dark:bg-white -> dark:bg-zinc-50. Where a component carried
  BOTH dark:bg-white and dark:bg-zinc-900 (duplicate-class accidents) the
  dark branch is cleaned to the dark surface + light foreground.

Idempotent: each edit is skipped if its target text is already applied.
Line numbers are asserted before editing (1-based, from the 2026-12-19 audit).
"""
import re, sys

ROOT = '/home/z/my-project/repo'

# (file, line_no, old_snippet, new_snippet, description)
EDITS = [
    # ── Family A: light accents that stay light in dark themes ──
    ('src/components/DailyFocusView.tsx', 86,
     'bg-orange-500 text-white', 'bg-orange-500 text-white dark:text-zinc-900', 'A'),
    ('src/components/FounderDashboard.tsx', 201,
     'bg-amber-500 rounded-full flex items-center justify-center text-white',
     'bg-amber-500 rounded-full flex items-center justify-center text-white dark:text-zinc-900', 'A'),
    ('src/components/MessagesView.tsx', 1549,
     'bg-amber-500 text-white text-2xs font-bold', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold', 'A'),
    ('src/components/MessagesView.tsx', 1568,
     'bg-amber-500 text-white text-2xs font-bold', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold', 'A'),
    ('src/components/MessagesView.tsx', 1597,
     'bg-amber-500 text-white text-2xs font-bold', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold', 'A'),
    ('src/components/FullScreenSearch.tsx', 42,
     'bg-amber-500 text-white', 'bg-amber-500 text-white dark:text-zinc-900', 'A'),
    ('src/components/BillingMonitorView.tsx', 579,
     'bg-amber-500 text-white hover:bg-amber-600', 'bg-amber-500 text-white dark:text-zinc-900 hover:bg-amber-600', 'A'),
    ('src/components/BillingMonitorView.tsx', 851,
     'bg-amber-500 text-white hover:bg-amber-600', 'bg-amber-500 text-white dark:text-zinc-900 hover:bg-amber-600', 'A'),
    ('src/components/aloa/AloaFAB.tsx', 236,
     'bg-amber-500 text-white rounded-full', 'bg-amber-500 text-white dark:text-zinc-900 rounded-full', 'A'),
    ('src/components/documents/tiptap/DraftProEditor.tsx', 4112,
     'bg-amber-500 text-white font-bold', 'bg-amber-500 text-white dark:text-zinc-900 font-bold', 'A'),
    ('src/components/documents/tiptap/DraftProEditor.tsx', 4313,
     'bg-amber-500 text-white font-bold', 'bg-amber-500 text-white dark:text-zinc-900 font-bold', 'A'),
    ('src/components/forms/SaveToNoteForm.tsx', 589,
     'bg-amber-500 text-white text-2xs font-bold text-center', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold text-center', 'A'),
    ('src/components/forms/SaveToNoteForm.tsx', 633,
     'bg-amber-500 text-white border-amber-400', 'bg-amber-500 text-white dark:text-zinc-900 border-amber-400', 'A'),
    ('src/components/portal/SetupPassword.tsx', 266,
     'bg-amber-500 text-white text-sm font-bold', 'bg-amber-500 text-white dark:text-zinc-900 text-sm font-bold', 'A'),
    ('src/components/portal/SetupPassword.tsx', 601,
     'bg-amber-500 text-white rounded-lg', 'bg-amber-500 text-white dark:text-zinc-900 rounded-lg', 'A'),
    ('src/components/dashboard/StatsWidget.tsx', 95,
     'bg-yellow-500 text-white shadow-sm', 'bg-yellow-500 text-white dark:text-zinc-900 shadow-sm', 'A'),
    ('src/components/dashboard/StatsWidget.tsx', 101,
     'bg-amber-500 text-white shadow-sm', 'bg-amber-500 text-white dark:text-zinc-900 shadow-sm', 'A'),
    ('src/components/settings/SubscriptionSettings.tsx', 1209,
     'bg-amber-500 text-white text-2xs font-black', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-black', 'A'),
    ('src/components/settings/SubscriptionSettings.tsx', 1278,
     'bg-amber-500 text-white text-3xs font-black', 'bg-amber-500 text-white dark:text-zinc-900 text-3xs font-black', 'A'),
    ('src/components/details/PropertyTrackingView.tsx', 655,
     'bg-orange-500 text-white', 'bg-orange-500 text-white dark:text-zinc-900', 'A'),
    ('src/components/details/ServiceChargeBars.tsx', 530,
     'text-white text-xs font-bold rounded-lg bg-amber-500', 'text-white dark:text-zinc-900 text-xs font-bold rounded-lg bg-amber-500', 'A'),
    ('src/components/modals/OnboardUnitLedgerModal.tsx', 276,
     'bg-amber-500 hover:bg-amber-600 text-white', 'bg-amber-500 hover:bg-amber-600 text-white dark:text-zinc-900', 'A'),
    ('src/admin/FounderBottomNav.tsx', 389,
     'bg-amber-500 text-white text-2xs font-bold', 'bg-amber-500 text-white dark:text-zinc-900 text-2xs font-bold', 'A'),
    ('src/admin/views/SecurityCenter.tsx', 331,
     'bg-amber-500 text-white hover:bg-amber-600', 'bg-amber-500 text-white dark:text-zinc-900 hover:bg-amber-600', 'A'),
    ('src/admin/views/SalesPipeline.tsx', 85,
     'bg-amber-500 text-white text-sm font-black', 'bg-amber-500 text-white dark:text-zinc-900 text-sm font-black', 'A'),
    ('src/sites/vega/sections/CollabPresence.tsx', 83,
     'bg-amber-500 text-white', 'bg-amber-500 text-white dark:text-zinc-900', 'A'),

    # ── Family B1: inverted CTAs — dark:bg-white -> dark:bg-zinc-50 ──
    ('src/components/Dashboard.tsx', 221,
     'bg-slate-900 dark:bg-white text-white dark:text-slate-900',
     'bg-slate-900 dark:bg-zinc-50 text-white dark:text-slate-900', 'B1'),
    ('src/admin/views/RefundRequestsCenter.tsx', 357,
     "'bg-slate-900 dark:bg-white text-white dark:text-zinc-900'",
     "'bg-slate-900 dark:bg-zinc-50 text-white dark:text-zinc-900'", 'B1'),
    ('src/components/BillingMonitorView.tsx', 333,
     "'bg-slate-900 text-white dark:bg-white dark:text-slate-900'",
     "'bg-slate-900 text-white dark:bg-zinc-50 dark:text-slate-900'", 'B1'),
    ('src/components/documents/HtmlPagePreview.tsx', 581,
     'dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200',
     'dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200', 'B1'),
    ('src/components/documents/DocumentPreviewModal.tsx', 219,
     'dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200',
     'dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200', 'B1'),
    ('src/components/ErrorBoundary.tsx', 50,
     'bg-slate-900 dark:bg-white text-white dark:text-slate-900',
     'bg-slate-900 dark:bg-zinc-50 text-white dark:text-slate-900', 'B1'),
    ('src/components/documents/tiptap/DraftProEditor.tsx', 3918,
     'dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900',
     'dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900', 'B1'),

    # ── Family B2: duplicate-class accidents — keep the dark surface, light fg ──
    ('src/components/forms/SaveToNoteForm.tsx', 682,
     'bg-slate-900 dark:bg-white dark:bg-zinc-900 text-white dark:text-slate-950',
     'bg-slate-900 dark:bg-zinc-900 text-white', 'B2'),
    ('src/components/settings/SecuritySettings.tsx', 414,
     'bg-slate-900 dark:bg-white dark:bg-zinc-900 text-white dark:text-slate-900',
     'bg-slate-900 dark:bg-zinc-900 text-white', 'B2'),
    ('src/components/settings/AutomationSettings.tsx', 453,
     'bg-slate-900 dark:bg-white dark:bg-zinc-900 text-white dark:text-slate-900',
     'bg-slate-900 dark:bg-zinc-900 text-white', 'B2'),
]

applied = skipped = errors = 0
by_file = {}
for rel, lineno, old, new, fam in EDITS:
    path = f"{ROOT}/{rel}"
    try:
        with open(path, encoding='utf8') as f:
            lines = f.readlines()
    except FileNotFoundError:
        print(f"MISSING FILE: {rel}"); errors += 1; continue
    idx = lineno - 1
    if idx >= len(lines):
        print(f"LINE OUT OF RANGE: {rel}:{lineno}"); errors += 1; continue
    line = lines[idx]
    if new in line:
        skipped += 1
        continue
    if old not in line:
        print(f"SNIPPET NOT FOUND on {rel}:{lineno} (family {fam}):\n  want: {old}\n  line: {line.strip()[:180]}")
        errors += 1
        continue
    lines[idx] = line.replace(old, new, 1)
    with open(path, 'w', encoding='utf8') as f:
        f.writelines(lines)
    applied += 1
    by_file.setdefault(rel, []).append(lineno)

print(f"applied={applied} skipped(already)={skipped} errors={errors}")
for f, ls in sorted(by_file.items()):
    print(f"  {f}: lines {ls}")
sys.exit(1 if errors else 0)
