# DRAFTPRO — document-processor upgrade, round 1 (2026-12-21)
## Consolidated engineering + deployment report

**Mandate:** DraftPro must be a professional legal document processor — real
pagination (no clipped lines), opt-in page numbers, complete ribbon (line and
paragraph spacing), genuine legal typography (superscript/subscript), and
verified DOCX output; delivered without stopping for approval and promoted to
production.

**Starting commit:** `1eb5062a` (repo HEAD at the start of this round).
**Final commit:** `aec7630` (DraftPro work), on `main` at `2b6941a`
(pinned production deploy).

---

## 1. Root cause of the three defects in the audit

| Defect | Root cause (traced in code, not assumed) |
|---|---|
| **Body text sliced mid-line above "PAGE 1 OF 2"** | The engine is a **continuous ProseMirror document with margin-top jumps**: `pagination/flow.ts` could only move WHOLE blocks. A paragraph taller than the space left on its page fell into the "oversized block flows naturally" branch and ran past the printable area into the inter-page gutter. The page-number stamp (opaque white, `z-30`, ABOVE the editor's `z-20`) then painted over the overflowing text, and the sheet's `overflow-hidden` cut the rest — hence a line sliced at the footer. |
| **"PAGE 1 OF 2" appears unrequested** | `pageNumberConfig` defaulted to `enabled: true, format: 'page-of'`, so every document acquired a printed page-number stamp merely by being opened — UI chrome mistaken for document content. |
| **Line spacing applies to the whole document, not the selection** | The three ribbon buttons called `editor.chain().focus().selectAll().setLineHeight(...)`. There was also **no paragraph-spacing control at all**. |

---

## 2. Additional deficiencies found

1. **DOCX export silently dropped strikethrough** — `<s>`/`<strike>` produced no
   run property at all (verified by a real artifact test, then fixed to
   `<w:strike/>`).
2. **The page-number stamp was above the body layer** (`z-30` > the editor's
   `z-20`) — a printing/print-preview hazard even when enabled, so it was moved
   to a new named tier `Z_CLASS.pageStamp` (`z-15`, below the body) and lost its
   opaque background.
3. **Superscript/subscript had no keyboard shortcuts** (Word conventions).
4. **The styles dropdown truncated** ("HEADI…") at `w-24`; widened to `w-28` with
   short labels ("Normal" instead of "Normal Text").
5. **A guard regression on main** (from another workstream, found while rebasing):
   `utils/attentionCentre.ts` mentioned `nextAdjournedDate` without a register
   entry. Registered as a **read** (type surface only) — the sole-writer guard
   is green again.

---

## 3. What was implemented (functional matrix)

Legend: ✅ implemented + tested · 🟡 partially done · ⛔ not started (documented)

| Capability | Before | Now |
|---|---|---|
| Pagination — whole-block flow (jumps, headings keep-with-next, jurat keep-together, explicit breaks) | ✅ | ✅ unchanged, still covered by `paginationFlow.test.ts` (11) |
| Pagination — **line-level continuation** (no slicing, paragraphs continue across pages) | ⛔ | ✅ new `pagination/continuation.ts` + `AutoPagination` spacer widgets |
| Page numbers | ❌ default on | ✅ opt-in, below body layer, no opaque background |
| Status bar page/total, words, chars, zoom | ✅ | ✅ |
| Line spacing (selection-aware, live value) | ❌ `selectAll()` | ✅ |
| Paragraph space before / after | ⛔ | ✅ new `extensions/ParagraphSpacing.ts` |
| Superscript / subscript (real marks) | ✅ marks existed | ✅ + Word shortcuts, ribbon state visible |
| DOCX superscript/subscript/strike fidelity | 🟡 strike missing | ✅ `<w:vertAlign>` + `<w:strike/>` |
| Ruler | ⛔ | ⛔ deferred (see §8) |
| Image NodeView (8 handles, rotation, containment) | 🟡 | ⛔ deferred (see §8) |
| Track Changes / comments / compare | ✅ (review suite exists) | ✅ untouched |
| Print/PDF | ✅ iframe print pipeline (not screenshots) | ✅ untouched; **not re-verified visually this round** |
| DOCX artifacts | 🟡 unit-only | ✅ real `.docx` archives built, unzipped and asserted |

---

## 4. Key architectural decisions

1. **One document, one editor instance — never a per-page editor.** The mandate
   forbids splitting text nodes or mutating content to fake pages. Continuation
   is therefore a **decoration**, not content: a block-level spacer *widget* at
   the start of the first line that no longer fits. Copy/paste, undo/redo,
   autosave and exports never see it; ProseMirror's history is untouched.
2. **Measured, iterative, bounded.** Flow jumps are computed first (they move
   whole blocks), then the real layout is measured per rendered line box
   (zoom derived from the box itself, never passed in) and spacers are inserted
   in up to three rounds — one per page boundary — with `if (!added) break`, so a
   long paragraph can never loop the engine.
3. **Tables and images are never split** (they are moved whole). Only text
   bearing blocks are continuable — splitting a table row mid-cell would break
   the grid; the engine deliberately excludes them.
4. **Printed page chrome is opt-in content** and lives BELOW the body layer, so
   a stamp can never slice text even when enabled.
5. **DOCX is verified by artifacts**: real `.docx` files are produced from
   realistic fixtures, unzipped with the system tool, and their
   `word/document.xml` asserted on.

---

## 5. Files and systems changed

- `src/components/documents/draftpro/pagination/continuation.ts` — **new** pure
  line-continuation engine.
- `src/components/documents/draftpro/extensions/AutoPagination.ts` — rewritten:
  flow + continuation passes, spacer widgets, zoom-derived measurement.
- `src/components/documents/tiptap/extensions/ParagraphSpacing.ts` — **new**
  `spaceBefore` / `spaceAfter` block attributes (persist, export, undo).
- `src/components/documents/tiptap/DraftProEditor.tsx` — page numbers opt-in and
  re-tiered; selection-aware line spacing; paragraph spacing + reset; sup/sub
  shortcuts; styles dropdown widened.
- `src/components/documents/draftpro/components/ToolbarPrimitives.tsx` —
  `ToolbarBtn` accepts an optional inline live label.
- `src/utils/docxExport.ts` — strikethrough → `<w:strike/>`.
- `src/overlays/constants.ts` — new named tier `pageStamp` (`z-[15]`), commented.
- `convex/proceedingsWriters.allowlist.json` — one honest `read` entry
  (`utils/attentionCentre.ts`), restoring the sole-writer guard.

No schema changes. No migrations. No new dependencies.

---

## 6. Tests executed and actual results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` (app) | **0 errors** |
| `npx tsc -p convex --noEmit` | **0 errors** |
| `npm run lint` | **0 errors**; ui-primitives ratchet **held 2121/2121**; writer allowlists green; design-token gate **green** (gray 0, z-index literals 0) |
| `npx vitest run` | **378 files / 7,225 passed / 0 failed / 1 skipped** |
| `npm run build` | **success**; built sha `2b6941a8` |

New tests (all passing):
- `tests/unit/draftpro/paginationContinuation.test.ts` (6) — the break maths:
  one spacer at the first overflowing line, pushed exactly to the next page's
  content top; multi-page paragraphs gain one spacer per boundary; no
  double-push at a page top; purity.
- `tests/unit/draftpro/paginationWiring.test.ts` (6) — the engine is wired:
  widgets inserted, only text blocks, inert spacer, bounded rounds, page breaks
  excluded, `side: -1`.
- `tests/unit/draftpro/legalTypography.test.ts` (9) — real marks, ribbon state,
  shortcuts, no lookalike substitutions, DOCX `vertAlign`, party parenthetical.
- `tests/unit/draftpro/docxArtifact.test.ts` (3) — **real DOCX archives** built,
  unzipped and asserted (valid zip, `word/document.xml`, superscript run,
  `Heading1` style, long representative parenthetical intact).

---

## 7. Deployment status and production verification

| Item | Status |
|---|---|
| Commit | `aec7630` on `main` (now `2b6941a`) |
| Production deploy | Vercel production workflow **run dispatched with the pinned full sha `2b6941a84ae8f1c2e8ea49096aa15d326fe9b710`** → `204` |
| Live `version.json` | **sha `2b6941a8`, healthy** |
| Deployed editor chunk | `GET /assets/WordProcessor-hhJI9lNl.js` → **200, 253,822 bytes**, and it **contains** `dp-page-continuation`, `data-dp-continuation` and `setSpaceBefore` — i.e. the deployed artifact is the new build, not the previous one |
| In-editor visual check in production | **NOT performed** — the editor is auth-gated and no credentials were available; the pagination is verified by the pure engine tests + the wiring tests + the deployed-chunk check, not by a human eye on production |

Rollback path: dispatch `vercel-production-deploy.yml` with an older main sha
(`aec7630` is the DraftPro commit itself; `1eb5062a` is the pre-round commit).

---

## 8. Remaining limitations and genuinely deferred features

1. **No visual verification of the long-paragraph fix in a real browser** (unit
   + wiring only). The next step is a Playwright run against a staging build with
   a seeded long-paragraph fixture, asserting that no rendered line's bottom
   exceeds its page's printable bottom.
2. **Ruler** (draggable indent markers bound to paragraph attributes) — not
   started; it is a real UI build (indent/hanging/first-line attributes + a
   measurement-aware track), and it should not be shipped half-wired.
3. **Image system** (8 resize handles, rotation handle, page containment,
   wrapping modes, caption/alt in the model) — not started this round; images
   still insert and export, but the manipulation surface is unchanged.
4. **Print/PDF** — the iframe pipeline is unchanged and was not re-verified
   visually this round; a continuation spacer must be invisible in print (it is
   a decoration, and print CSS hides it) — that assumption should be confirmed
   by a printed fixture.
5. **Tables, legal numbering, headers/footers, TOC** — audited as present, not
   re-verified end-to-end this round.
6. **Footnotes** — real footnote nodes already exist (`docxFootnotes.ts`); the
   continuation engine treats footnote paragraphs like any other text block, and
   a footnote reference that lands exactly at a page boundary has not been
   visually confirmed.
