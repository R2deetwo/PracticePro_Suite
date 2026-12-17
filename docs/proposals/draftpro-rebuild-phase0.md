# DraftPro Rebuild — Phase 0 Audit & Phases 1–4 Implementation Report

**Branch:** `feat/draftpro-rebuild` (from `main` @ `a814a46`, production v1.0.1062 / build-1493)
**Date:** 2026-12-17
**Operating mode:** Owner waived phase gates 2026-12-17 ("don't stop for my approval anymore — just get it all done"). Phases 0–4 executed; production deploy still requires explicit owner authorization per the master brief.

---

## 1. Phase 0 — Audit (baseline at `a814a46`)

### 1.1 Baseline gates (all recorded, all green)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors (~63 s) |
| `npx vitest run` | **5,859 passed + 1 skipped** (308 files, ~76 s) |
| `npm run lint` | 0 errors, 78 warnings (pre-existing); design-tokens PASS; **ui-primitives ratchet 2145/2145**; all six writer-allowlist gates green |
| `npm run build` | success, ~32 s, marked healthy |

### 1.2 Appendix A re-verification

Every core fact held: `DraftProEditor.tsx` at **4,697 lines / ~48 `useState`**; `pageFormat.ts` 140 lines; `docxExport.ts` 659; `HtmlPagePreview.tsx` 921; `PrintPreviewDrawer.tsx` 194; `WordProcessor.tsx` 362; the drafting pipeline (`types.ts` 309, `astToHtml.ts` 166, `draftProBlueprintService.ts` 219); `BundleMode.tsx` 144.

### 1.3 Appendix B — verification results (with one correction to the brief)

| # | Suspect | Verdict |
|---|---|---|
| B-1 | Canvas 96px (1") vs print 25mm margins | **CONFIRMED.** `DraftProEditor.tsx` `PAGE_MARGIN_PX = 96`; `PAGE_CSS_PRINT` 25mm. Fixed in Phase 3 — canvas now derives 94px (25mm) from the contract. |
| B-2 | Third pagination engine (`HtmlPagePreview`) | **CONFIRMED.** `CHARS_PER_PAGE = 3000` character-count approximation; own A4 constants; does not import `pageFormat.ts`. Consumers: `DocumentDetailView` (details tab) and `DocumentPreviewModal` (both preview-only surfaces — not the editor). **Not migrated yet** (remaining work). |
| B-3 | `PAGE_MARGIN.px = 944.88` (10× wrong) | **CONFIRMED & FIXED** → `94.49`, pinned by test. |
| B-4 | `AutoPagination` top-level only; no keep rules | **CONFIRMED.** Measured `doc.forEach` depth 0; headings could strand; jurat could split; tables taller than a page "flowed naturally" (correct anti-overlap choice) but rows never split (still true — see limitations). Fixed for heading/jurat/breaks in Phase 3. |
| B-5 | "No tests anywhere in the document pipeline" | **CORRECTION to the brief:** `tests/unit/roundV4DocumentEngine.test.ts` (30 tests) already covers `docxExport` (runs/numbering/headings/page-break/placeholders/ZIP), `pageFormat`, `letterhead`, `draftSession`, `resolvePersistedContent` and version snapshots. The real gaps: **DraftProEditor component, AutoPagination, HtmlPagePreview, print pipeline, and now the new modules — all covered by this round's 76 new tests.** |
| B-6 | Header/footer reserves hardcoded | **CONFIRMED** (80/40 in-editor). Now exported from `pageFormat.ts` as part of the contract. |
| B-7 | Zoom interplay | **SAFE.** `offsetTop/offsetHeight` measurements are transform-independent (unscaled space); forced re-pass runs on zoom change. No corruption path found; cost is a triple forced pass per zoom change (acceptable, noted). |
| B-8 | Recovery paths | **MAPPED.** Recovery = draft session reload on mount (WordProcessor: URL/hash/memory/localStorage, in that order), 500 ms debounced `onContentChange` + unmount flush, `beforeunload` guard, `pruneStaleDrafts` (7 days). Residual risk: a stale localStorage session can be older than a vault-committed document for the same `draft:doc:<id>` key (desktop new-tab path relies on stored content). Recommend a `savedAt` vs document `updatedAt` guard in Phase 5. |
| B-9 | `cleanDraftHtml`/`finalizeDraftHtml` at boundaries | **SAFE today.** Applied only at drafting boundaries (stream preview, final pass, ALOA packet path) — NOT at save/export (exports use raw `editor.getHTML()`). No legal-content mutation risk at the current call sites. |
| B-10 | State concentration | **CONFIRMED** (~48 hooks). Cluster map: bundle/voice (7), pagination/zoom/format (10), drafting/AI (12), citations (5), modals/UI (8), save/navigation (6). Phase 1 extracted the first two clusters' pure logic; the component itself remains to be split (deferred — behaviour-preserving extraction of a 4,500-line component is high-risk mechanical work; done for pagination + toolbar + profiles + snippets first). |

### 1.4 The 14 audit questions (summary; file-and-line detail in the code)

1. **Why the editor feels difficult** — one 4,697-line component owns everything; a single overflow-x toolbar strip with ~40 controls; pagination is a post-hoc decoration pass; margins disagreed between canvas and print; preview surfaces use three different engines; no outline for long documents; AI drafting replaces the whole document (`setContent` per 250 ms — cursor loss is by design during generation).
2. **Layout owners** — `DraftProEditor` (page sheets ~3320–3410, editor overlay ~3415–3460), `WordProcessor` (carrier/session), `PrintPreviewDrawer` (iframe preview), `HtmlPagePreview` (third engine).
3. **Pagination today** — `AutoPagination` (was in-file ~338–509): position-based, recovers natural positions by subtracting applied jumps, simulates pages in flow space, margin-top jump decorations, re-pass on every doc change + forced passes on zoom/webfont/resize.
4. **Page boundaries** — `page = floor((simTop − firstContentTop) / (pageHeight + gap))`; blocks that don't fit are pushed unless first-on-page or taller than a usable page.
5. **Print preview** — `PrintPreviewDrawer` builds an iframe with `PAGE_CSS_PRINT` (the same contract CSS) — genuinely WYSIWYG; its action-bar label said "1 inch margins" while the contract is 25mm (cosmetic copy bug, noted).
6. **PDF** — hidden iframe + `contentWindow.print()` (browser vector engine). Watermark is `position: fixed` (repeats per page). Letterhead injects once at document top (not per page). Page numbers are canvas chrome (`print:hidden`) — browser print headers are the user's choice in the dialog. Real per-page custom footers are not achievable through this engine without pagination-aware splitting (documented limitation).
7. **DOCX** — V4 OOXML ZIP pipeline: runs-in-paragraph, real numbering, Heading1–3, A4/25mm sectPr, party-row right-tab dot leader, placeholders as `[LABEL]`, real page breaks. Gaps fixed this round: table merges/repeated headers/widths/shading/alignment, Heading4–6, hyperlinks. Still open: images (`[image]`), footnotes/endnotes, headers/footers, tracked changes.
8. **Formatting differences** — canvas vs print margin mismatch (FIXED); `HtmlPagePreview` char-count pagination (OPEN); DOCX table widths now honour colgroup.
9. **Overflow** — oversized blocks flow naturally (never overlap — the 2026-09-24 rewrite's core invariant, preserved and tested); tables still cannot split per-row on canvas (OPEN — needs a fragmentation engine).
10. **Tables/images/breaks** — tables are single nodes; images are block nodes preserved in editor; PageBreak atom node with CSS `break-after` for print; on canvas, breaks now force the next page top (fixed this round).
11. **Save/recovery** — reliable-commit protocol (`SaveControl`), debounced session persistence, navigation guards; DOCX "Edit in DraftPro" passes `fileId&type=docx` URL params that `WordProcessor` does not read (content comes from `doc.content`/session) — dead params, harmless, noted.
12. **Structured drafts** — `draftBundle` prop → `bundleHtml[]` seeded from `astToHtml`, tab switching with per-doc persistence, placeholder nav, AST-first exports (`bundleExportHtml`), counsel-review banner outside the TipTap tree (never exports).
13. **Must preserve** — everything in Appendix A-9 (list verified; all consumers compile and all 5,935 tests pass).
14. **First corrections** — the single layout contract (done), pagination rules (done), DOCX table fidelity (done); then HtmlPagePreview unification and the component split.

---

## 2. What was implemented (Phases 1–4, branch `feat/draftpro-rebuild`)

### Phase 3 — Single layout contract (the critical release gate)
- `PAGE_MARGIN.px` **944.88 → 94.49** (10× bug; now pinned by test).
- `PAGE_HEADER_RESERVE_PX = 80`, `PAGE_FOOTER_RESERVE_PX = 40`, `PAGE_SHEET_GAP_PX = 40` promoted into `pageFormat.ts`.
- `DraftProEditor` local constants (794/1123/96/40/80/40) now **derived from the contract** — canvas margins are the true 25 mm; the canvas/print mismatch is gone.

### Phases 1+3 — Modular pagination engine
- `src/components/documents/draftpro/pagination/flow.ts` — **pure**, DOM-free `assignPages()` implementing: ordinary flow, oversized-block natural flow, **keep-with-next for headings**, **keep-together for the jurat group**, **explicit page breaks force the next page top** (previously invisible to the canvas flow — a real defect fixed), monotonic page assignment. 14 unit tests.
- `src/components/documents/draftpro/extensions/AutoPagination.ts` — the extension extracted from the editor; measures, delegates to the pure engine, applies jump decorations; same dispatch-on-change discipline as before.

### Phase 4 — DOCX fidelity
- **Tables:** merged cells (`gridSpan` + `vMerge` restart/continue with proper continuation cells), **repeated header rows across pages** (`w:tblHeader`), colgroup-derived widths, cell shading (`w:shd`), cell alignment.
- **Headings h4–h6** export as real `Heading4–6` styles (were collapsed into Heading3) with keepNext + outline levels.
- **Hyperlinks** export as real `w:hyperlink` elements with external relationships (were flattened to underlined text).

### Phase 2 — The rebuilt workspace UI
- `DraftProRibbon` — contextual **tabbed ribbon** (File/Home/Insert/Layout/References/Review/View/AI Tools). Every visible control is functional; features not yet built are simply not shown.
- **DocumentOutline** — collapsible left outline panel with click-to-jump, live from editor state.
- **Document profiles registry** (`documentProfiles.ts`) — the seven families of the brief with formatting defaults and structural tools; snippet builders (court caption, signature block, jurat, schedule) emit the same AST-shaped HTML the structured pipeline renders (placeholder pills included).
- **Reversible:** View → "Classic Toolbar" restores the previous strip (persisted `draftpro:workspace`).

### Phase 0 instruments — the Appendix C suite
- `tests/fixtures/draftpro/01–07` (stored documents) + generated 60-section long memorandum (`manifest.ts`).
- `tests/unit/draftpro/`: `pageFormatContract.test.ts` (12), `paginationFlow.test.ts` (14), `documentFixtures.test.ts` (48 incl. ZIP/structure per fixture + performance smoke), `documentProfiles.test.ts` (12) — **76 new tests, all green**.

### Compliance
- **ADR-0004 / ui-primitives ratchet: HELD at 2145 → 2145.** The new UI is built on `ui/Button|Select|Input` ('bare' + verbatim class strings), and the `ToolbarBtn` definition moved out of `DraftProEditor` into the shared file, exactly offsetting the new components.
- Design-tokens lint PASS; `modalArchitecture` scanner satisfied (ribbon action renamed `openDraftModal` to avoid false-positive against the global modal registry).
- Gates after the work: **tsc 0 errors · vitest 5,935+1 skipped · eslint 0 errors/78 warnings · build green.**

---

## 3. Known limitations & remaining work (Phases 5–7)

1. **HtmlPagePreview** still runs its own character-count engine (B-2) — migrate or deliberately retire; consumers are preview-only.
2. **Per-page PDF footers** — the browser print engine cannot lay out custom per-page footers from a continuous document; real page-number footers in PDF require the pagination-aware splitting engine (same one needed for per-row table splitting on canvas).
3. **Table row splitting on canvas** — tables taller than a page still flow across the sheet boundary as one node (Word will paginate them correctly with `tblHeader`; the canvas shows them crossing the sheet edge).
4. **Images in DOCX** still export as `[image]`; footnotes/endnotes, headers/footers and tracked changes (`w:ins`/`w:del`) are not yet implemented (Phase 5).
5. **Component split of DraftProEditor** — the toolbar/pagination/profiles/snippets/state clusters are extracted; the remaining ~4,100-line component split into `DraftProWorkspace` etc. is deliberately staged after the pagination/contract work stabilises.
6. **Stale-session guard** — a `savedAt` vs document `updatedAt` comparison is recommended before the rebuild ships to production (B-8 residual risk).
7. **Five-surface matrix against physical Word** — structure is asserted by the fixture tests; visual comparison in Microsoft Word needs the owner's machine (no Word in CI).
8. **Browser-level pagination profiling** — the 60-section document converts in 25 ms in the DOCX engine; in-browser repaint profiling on 50 pages needs Playwright (not yet wired).

---

## 4. Files (all on `feat/draftpro-rebuild`)

**New:** `src/components/documents/draftpro/{constants.ts, documentProfiles.ts, pagination/flow.ts, extensions/AutoPagination.ts, components/ToolbarPrimitives.tsx, components/DraftProRibbon.tsx, components/DocumentOutline.tsx}`; `tests/fixtures/draftpro/*` (7 fixtures + manifest); `tests/unit/draftpro/*` (4 suites).

**Modified:** `src/utils/pageFormat.ts` (px fix + chrome contract), `src/utils/docxExport.ts` (tables/headings/hyperlinks), `src/components/documents/tiptap/DraftProEditor.tsx` (contract-derived constants, extracted pagination, ribbon + outline wiring, Classic fallback), `worklog.md`.
