# Modern Workspace — Master-Detail Standardisation

**Status:** implemented (Atrium Properties → Units live; Vega Matters adapter contract below)
**Source design:** owner-supplied Google Stitch file `palm_grove_court_units.html`
**Scope of this document:** what was standardised, which primitives are shared, how a sibling module adopts them, and what each product must never do inside the shared kit.

---

## 1. What changed

| Surface | Before | After |
|---|---|---|
| Modern chrome | 56 px icon rail + shared Header + tab bar | One slim horizontal top bar (48 px) + browser-style tab strip; rail retired |
| Header controls (Modern) | hamburger, launcher at rail bottom | workspace moniker **is** the existing switcher (header variant); four-square App Tray opens the one `AppLauncher`; back/forward; pinned shortcuts |
| Header controls (Classic) | hamburger + back/forward | **unchanged** — the hamburger renders only when `mode !== 'modern'` |
| Properties master pane | 400 px, slate/zinc | 296 px (resizable 260–560), MW surface ladder |
| Property detail header | text + underline tabs | compact entity header + `EntityTabBar` (icon-led, accent underline) |
| Units tab | toolbar + CONSOLE/CARDS toggle + intro banner + attention callout + CSS-grid rows | one `UnifiedFilterToolbar` + `HealthDataTable` with inline `UnitDetailBand` expansion |
| Legacy | `uview=cards`, per-user Cards default | `uview=cards` still renders cards; the per-user Cards default is **not** applied |

No backend, Convex query, mutation, permission, product-policy or financial/tenancy rule changed.

---

## 2. Design tokens (Phase 1)

All values are copied from the Stitch file; none are approximated.

- **Type register** — `@fontsource/montserrat` (600/700), `@fontsource/instrument-sans` (400/500/600), `@fontsource/source-code-pro` (500), self-hosted like every other register in `src/index.css` (no font CDN at runtime).
- **Compiled sizes** (`tailwind.config.ts → fontSize`): `headline-lg` 26/32 −0.4 700 · `headline-md` 18/24 −0.2 700 · `headline-sm` 15/20 −0.1 600 · `title-md` 14/20 600 · `body-md` 13/18 · `body-sm` 12/16 · `label-lg` 13/18 0.1 600 · `label-md` 12/14 0.3 600 · `label-sm` 12/14 0.4 600 · `mono-sm` 12/14 500.
- **Families**: `font-mw-headline`, `font-mw-body`, `font-mw-mono` (var-backed).
- **Surfaces** (CSS vars under `[data-mw]`, dark twin under `.dark [data-mw]`): light `#F5FBF4 / #FFFFFF / #EFF5EE / #E9F0E8 / #E4EAE3`; dark `#111315 / #16191C / #1C1F23 / #23272C / #2C3137`.
- **Roles**: `bg-mw-base`, `bg-mw-surface(-1…4)`, `text-mw-fg`, `text-mw-fg-muted`, `text-mw-fg-subtle`, `border-mw-line`, `border-mw-line-strong`, status trios `mw-success|-warning|-danger` + `-container` + `on-*-container` + text-safe `-text` variants, and the product accent family `mw-accent`, `mw-on-accent`, `mw-accent-text`, `mw-accent-container`, `mw-on-accent-container`, `mw-accent-hover`.
- **Geometry**: `rounded-mw` 8 px (controls) · `rounded-mw-lg` 12 px (table/card) · chips `rounded-full` · 32 px toolbar controls · `duration-state-change` 120 ms.

**Scoping.** `data-mw` is set on `ModernWorkspaceShell`'s root; every `--mw-*` variable resolves there. Classic, marketing, portals, DraftPro canvas and Sentry standalone never see them — the global product typography is untouched.

**Product identity ≠ surface.** The accent family reads the active app skin's `--color-primary-*` ramp (`.app-skin-atrium` jade · `.app-skin-vega` / `.app-skin-komplete` blue). Shared components therefore wear the right accent automatically; no component hard-codes a product colour. The Stitch "Amber/Gold" treatment is **not** used in-app — Atrium's approved UI accent is the emerald register (index.css brand hierarchy note).

---

## 3. Shared kit (`src/components/ui/`)

| Component | Role | Knows nothing about |
|---|---|---|
| `AppTrayLauncher` | four-square trigger for the one `AppLauncher` (props `open`, `onToggle`) | apps, registry, Convex |
| `EntityTabBar` | icon + label tabs, roving tabindex, arrow keys, counts, `hidden` | units, matters |
| `UnifiedFilterToolbar` | search (32 px, rounded-mw) · optional group select · chips with `(n)` counts + `aria-pressed` · primary/overflow slots | filter semantics — keys are opaque |
| `HealthDataTable` | leading health dot, uppercase heads, tabular numerals, danger tint, cursor ring, inline expansion row, row-action island, group header rows | health derivation — caller supplies `tone` |
| `MasterDetailSplit` (alias of `SplitMasterDetail`, `appearance="workspace"`) | 296 px resizable master, min/max, mobile cutover, MW surfaces | domain |

`WorkspaceChromeContext` (`src/workspace/`) hands the Header the shell's pinned apps + label overrides; `launcherState` is the single open/closed store of the AppLauncher so the tray trigger and the phone bar share one truthful `aria-expanded`.

Composed on the existing primitives: `ui/Table` gained a third density (`stitch`, 12 px cells) so `HealthDataTable` is a UX-48 composer, not a new table architecture.

---

## 4. Atrium adapter (Properties → Units)

- Toolbar chips: `All (counts.all)` · `Action (counts.action = health.level === 'action')` · `Arrears (counts.arrears = a RECORDED overdue demand — missing billing information never counts)` · `Expiring (counts.expiring = occupied && termProgress ≥ 75 %)`. Chips are **focus** filters (one at a time; same chip again = All) and compose with search/grouping; ⋮ rows are **toggle** filters; deep links still replace the set.
- Row tone: `action → danger`, `watch → warning`, `ok → success`, `none → neutral` (a vacant unit never earns green). Urgent rows carry `bg-mw-danger-container/15`.
- Occupancy chip (status dropdown) and tenancy badge stay two separate dimensions; "Occupied + expired lease" never renders "Vacant".
- Arrears & Issues cell: recorded overdue tokens (red container) · due tokens (amber) · open tickets as an operational issue · `unverified` / `no record` / `needs info` (amber text — information gaps, not debts) · `advance` (quiet green) · `Up to date`.
- Keyboard: `/` focus+select · ↑/↓ cursor · Enter toggle · Esc (typing → blur, search → clear, row → collapse) — never while typing, never while a menu/dialog owns the keyboard. `g then c/v` retired with the toggle.

---

## 5. Vega Matters — adoption contract (ready, not yet wired)

Nothing in Vega changed in this task. The adapter below is the low-risk path when Matters adopts the architecture:

```tsx
<MasterDetailSplit appearance="workspace" resizable storageKey="matters"
  defaultMaster={320} minMaster={280} maxMaster={560} detailFloor={420}
  isDetailVisible={!!matterId} onCloseDetail={…}
  sidebarContent={<MatterMasterList />}          // Vega's existing list, re-skinned
  detailContent={<MatterDetailView />} />

<EntityTabBar ariaLabel="Matter sections" activeId={tab} onChange={setTab}
  tabs={[
    { id: 'overview',     label: 'Overview',              icon: <FileText …/> },
    { id: 'tasks',        label: 'Tasks & Deadlines',      icon: <CalendarClock …/>, count: openDeadlines },
    { id: 'documents',    label: 'Documents / DraftPro',  icon: <FileSignature …/>, hidden: !canDraft },
    { id: 'filings',       label: 'Filings & Court Dates', icon: <Gavel …/> },
    { id: 'billing',       label: 'Billing & Trust',       icon: <Wallet …/>, hidden: !canViewBilling },
    { id: 'activity',      label: 'Activity',              icon: <History …/> },
  ]} />

<UnifiedFilterToolbar
  search={{ value: q, onChange: setQ, placeholder: 'Search matters (/', ariaLabel: 'Search matters', inputRef }}
  group={{ value: group, onChange: setGroup, ariaLabel: 'Group matters', options: groupOptions }}
  chips={[
    { key: 'all',     label: 'All',                 count: matters.length, selected: noneActive },
    { key: 'urgent',  label: 'Urgent / Court Soon', count: urgentCount,    selected: solo('urgent'),  tone: 'danger' },
    { key: 'unbilled', label: 'Unbilled',           count: unbilledCount,  selected: solo('unbilled') },
    { key: 'awaiting', label: 'Awaiting Client',    count: awaitingCount,  selected: solo('awaiting'), tone: 'warning' },
  ]}
  onChip={(k) => (k === 'all' ? clear() : focus(k))}
  chipsAriaLabel="Filter matters by attention state"
  primaryAction={<Button variant="primary" icon={Plus} className="h-8 rounded-mw">New Matter</Button>}
  overflow={<MatterOverflowMenu />} />

<HealthDataTable ariaLabel="Matters" sortKey="deadline"
  columns={[
    { key: 'ref',      header: 'Reference' },
    { key: 'title',    header: 'Matter' },
    { key: 'client',   header: 'Client / Parties' },
    { key: 'status',   header: 'Status' },
    { key: 'deadline', header: 'Next deadline / court date' },
    { key: 'billing',  header: 'Billing' },
  ]}
  rows={matters.map(m => ({
    id: m.id,
    tone: urgencyTone(m),                       // Vega's OWN deadline/urgency rule
    healthLabel: urgencyReasons(m).join('; '),
    cells: { ref: m.reference, title: m.title, client: parties(m), status: <StatusBadge …/>, deadline: <DeadlineCell …/>, billing: <BillingCell …/> },
    actions: <MatterRowActionsMenu matter={m} />,  // existing handlers
    expandedContent: <MatterDetailBand matter={m} />,
    expanded: expandedId === m.id, onToggle: () => toggle(m),
    isCursor: cursor === m.id,
  }))} />
```

**Rules for the adapter**

1. Accent colour comes from `.app-skin-vega` through the `mw-accent*` tokens. Never pass `text-success`, `bg-emerald-*`, or any Atrium class into a shared component.
2. `tone` and `healthLabel` come from Vega's matter urgency/deadline logic — never from `useUnitHealth`, and never inferred from missing data (a matter with no deadline date is `neutral`, not `success`).
3. Keep Vega's data, court deadlines, document permissions, billing logic and DraftPro integration untouched; the adapter changes presentation only.
4. Modules with no meaningful health/urgency state (Residents, Contacts, Tasks) use the toolbar and table **without** the dot: pass `tone: 'neutral'` for every row, or omit the health label.

**Sibling modules** (Residents · Contacts · Tasks) can adopt `UnifiedFilterToolbar` (32 px controls, same chip grammar) and `HealthDataTable` (same header scale) independently of master/detail; the `/`, `↑/↓`, `Enter` contract is implemented in each host (the console's handler is the reference implementation).

---

## 6. Guardrails that stay in force

- One launcher, one switcher, one tab model, one split primitive, one health engine, one set of row handlers. The stitch restyle added none.
- UI-primitives ratchet: raw `<button>/<input>/<select>/<textarea>` under `src/components` **shrank** (2112 → 2106); new kit lives in `src/components/ui/` and composes `ui/Input`, `ui/Select`, `ui/Button`, `ui/Table`.
- Design-token gates hold: no `rounded-xl`, no `text-[Npx]`, no raw `z-[N]`, `animate-pulse` unchanged.
- Tests: `tests/unit/modernWorkspaceMasterDetail.test.tsx` (24 cases — chrome, primitives, chips/filters/search, keyboard, row actions, theming parity, accent isolation, responsive).
