# DraftPro Rebuild — Phases 5–7 Completion Report

**Branch:** `feat/draftpro-rebuild` (from `main` @ `a814a46`, production v1.0.1062 / build-1493)
**Date:** 2026-12-17
**Operating mode:** Owner waived phase gates 2026-12-17 ("dont stop for my approval anymore...just get it all done"). Phases 0–4 are recorded in `draftpro-rebuild-phase0.md`; this report covers Phases 5–7 and the two audit items that were deliberately left open (B-2, B-8). Production deployment still requires explicit owner authorization per the master brief — nothing in this report has been deployed.

---

## 1. Original architecture assessment

A single 4,697-line `DraftProEditor.tsx` owned editing, pagination, generation, placeholders, voice editing, export and print. Three disagreeing page engines (canvas margins 96 px vs print 25 mm; `HtmlPagePreview` character count; DOCX US Letter), a position-only pagination pass without keep rules, a one-strip toolbar with ~40 controls, no review model at all (no tracked changes, no anchored comments, no inline comparison), a `PAGE_MARGIN.px` constant wrong by 10×, and no tests over the editor, the pagination pass or the preview engine. The appendix B pre-audit was confirmed on every point, with one correction: the DOCX/pageFormat/session pipeline did have 30 tests; the gap was the editor surface itself.

## 2. New architecture

```
src/components/documents/draftpro/
  constants.ts · documentProfiles.ts
  pagination/flow.ts (pure) · pagination/measure.ts (measured preview)
  extensions/AutoPagination.ts
  footnotes/Footnote.tsx
  review/
    tracking/engine.ts (pure) · tracking/TrackChanges.ts (marks + capture plugin)
    comments/commentStore.ts (pure) · comments/Comments.ts (mark + store node)
    compare/redline.ts (pure) · search/SearchHighlight.ts · prefinalisation.ts (pure)
  components/DraftProRibbon · DocumentOutline · DocumentReviewPanel · AloaProposalPanel · ToolbarPrimitives
src/utils/docxExport.ts (+ docxImages.ts, docxFootnotes.ts) · pageFormat.ts (single contract)
```

One layout contract (`pageFormat.ts`) feeds every surface; the pagination rules are a pure function the editor and the preview share; the review model is data (marks + a hidden store node) rather than painted colours; the DOCX exporter writes what Word itself writes (revisions, footnotes, media, merged tables). `DraftProEditor.tsx` remains the integration component (4,871 lines) — the toolbar, pagination, profiles, snippets, review, proposals and search clusters are now separate modules; a full component split is still outstanding (see limitations).

## 3. Components created

| Module | Role |
|---|---|
| `review/tracking/engine.ts` | Pure tracked-change model: collect, accept/reject one or all, mark deleted slices, change attributes |
| `review/tracking/TrackChanges.ts` | `trackInsert` / `trackDelete` marks; capture plugin (insertions marked, deletions re-inserted struck via inverted steps); commands |
| `review/comments/commentStore.ts` · `Comments.ts` | Comment threads + `comment` mark + hidden `commentsStore` node inside the document; add/reply/resolve/reopen/delete |
| `review/compare/redline.ts` | Two-level LCS (blocks, then words) → view-only redline HTML + statistics |
| `review/prefinalisation.ts` | Placeholder classification (unresolved / requires-confirmation / optional / resolved), pending changes, open comments → ready / attention / blocked |
| `review/search/SearchHighlight.ts` | Find across textblocks, highlight decorations, replace current/all |
| `footnotes/Footnote.tsx` | Inline footnote atom numbered in document order |
| `pagination/measure.ts` | Measured pagination for stored-content previews with a contract-derived fallback |
| `components/DocumentReviewPanel.tsx` | Changes · Comments · Finalise · Find · Compare · Notes |
| `components/AloaProposalPanel.tsx` | Controlled application of ALOA suggestions |
| `utils/docxImages.ts` · `utils/docxFootnotes.ts` | Image decoding/probing/drawing XML; footnotes part + print Notes block |

## 4. Components modified

`DraftProEditor.tsx` (review extensions, state and panel; finalisation gate on print/export; ALOA proposals; shortcuts; contract-derived constants; print Notes block), `DraftProRibbon.tsx` (Review tab rebuilt; Insert → Footnote; AI Tools → Selected text; View → Shortcuts), `docxExport.ts` (revisions, footnotes, images, comments-store skip, tracked-changes flatten option), `pageFormat.ts` (print CSS for review furniture), `AutoPagination.ts` (skip the comments store), `HtmlPagePreview.tsx` (shared contract + measured pagination), `WordProcessor.tsx` (stale-session guard), `DocumentComparisonModal.tsx` (Redline / Side by side).

## 5. Components retired

None removed. The Classic toolbar and the Classic Workspace remain available as reversible fallbacks; the private `CHARS_PER_PAGE` engine inside `HtmlPagePreview` and its local A4 constants were replaced by the shared contract and the measured flow engine (the character heuristic survives only as the no-layout fallback, now contract-derived).

## 6. Database / schema changes

None. Tracked changes serialise as mark attributes in the document HTML; comments live in a hidden block node inside the document content, so both survive the existing vault round-trip without a Convex migration.

## 7. Migration details

Existing documents open unchanged: the new marks/nodes parse only from their own `data-*` attributes, and documents without them are byte-identical in behaviour. `PAGE_MARGIN.px` was corrected in Phase 3 (test-pinned). No data migration is required.

## 8. Pagination improvements

Single contract; pure `assignPages` with keep-with-next (headings), keep-together (jurat), explicit breaks forcing the next page top and oversized blocks flowing naturally; the stored-content preview now uses the same engine with measured heights (B-2 closed). Still open: per-row table splitting on the canvas and true per-page PDF footers (see limitations).

## 9. PDF rendering improvements

Print/PDF stays on the browser's vector engine with the contract CSS. Tracked changes print as markup (underlined insertions, struck deletions) exactly as Word prints them; comments and search highlights never print; footnotes print as a numbered Notes block because the browser engine cannot place per-page footers.

## 10. DOCX export improvements

Real Word revisions (`w:ins` / `w:del` with author and date, `w:delText`), with an explicit accept/reject flatten option; real footnotes (`footnotes.xml`, references, styles, rels, content types); images embedded as media parts with header-probed dimensions and inline drawings (data URLs, best-effort fetch, honest `[image]` fallback); merged cells, repeated header rows, colgroup widths, Heading 4–6 and hyperlinks (Phase 4); the comments store never reaches the package.

## 11. Save and recovery improvements

A stale local session can no longer resurrect over a newer repository save: WordProcessor compares the vault row's `updatedAt` with the session's `savedAt` through a pure resolver, shows the saved version and tells the user (B-8 closed). Print and DOCX export run the pre-finalisation review first; blocked actions wait for an explicit "Continue anyway".

## 12. Legal drafting improvements

Document profiles with structural snippets (caption, parties, signature, jurat, schedule); placeholders classified with auto-fill suggestions shown but never applied silently; optional fields recognised; footnotes and references; tracked changes, comments and redline comparison for revised pleadings and contracts; ALOA proposals on selected passages with controlled application and no-authority-invention instructions.

## 13. Features preserved

Classic toolbar and Classic Workspace fallbacks; structured drafting bundles, placeholder pills and navigation; voice editing; AI drafting and redraft; letterhead, watermark, page numbers; auto-format; save-to-vault with version snapshots; bundle exports; Citation extension; court-process preflight; VEGA/Atrium/Komplete skins (all new UI uses the existing ui primitives and design tokens).

## 14. Test commands executed

`npx tsc --noEmit` · `npx vitest run` · `npm run lint` (eslint + design-tokens + ui-primitives + six writer-allowlist gates) · `npm run build`.

## 15. Actual test results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | **5,996 passed + 1 skipped** (318 files) — +137 over the Phase 0–4 baseline (5,859) |
| `npm run lint` | 0 errors, 78 warnings (pre-existing); **ui-primitives ratchet held 2145 → 2145**; all writer gates green |
| `npm run build` | success (3,999 modules), healthy |

New suites (137 tests): tracked changes (13), tracked changes → DOCX (6), review tools — comments, redline, pre-finalisation, find (20), footnotes (5), DOCX images (6), preview pagination (6), stale-session guard (5), plus the 76 from Phases 0–4.

## 16. Known limitations

1. **Component split** — `DraftProEditor.tsx` still integrates ~4,900 lines; the review, pagination, toolbar and proposal clusters are extracted, the component itself is not.
2. **Per-page PDF footers / per-row table splitting on the canvas** — both need a fragmentation engine; Word paginates tables correctly (`tblHeader`), the canvas shows a long table crossing the sheet edge.
3. **Tracked-change capture** does not record undo/redo of a revision, whole-document replacements (AI drafting) or block-only atoms (images); paragraph splits are not marked.
4. **Comments** are single-user (author = current user); there is no permissions model beyond delete.
5. **Footnotes** are plain text; the browser print path shows them as an end block, not at the page foot.
6. **Comparison** is textual (formatting is not diffed).
7. The five-surface matrix against physical Word and the Android APK rendering need the owner's devices; the structural assertions are automated, the visual check is not.

## 17. Outstanding defects

None known at the time of writing. Items 1–3 above are scoped follow-ups, not defects observed in testing.

## 18. Recommended next steps

1. Owner review of the branch; sign-off before any merge to `main` (production deploy only with explicit authorization).
2. Open the Appendix C documents in DraftPro on VEGA, Atrium and Komplete; export each to DOCX and PDF; accept/reject a tracked change in Word; compare two saved versions in the repository.
3. Schedule the fragmentation engine (per-row table splitting, true page footers) and the `DraftProWorkspace` component split as the next rebuild round.
4. Add a Playwright pass that opens a 50-page fixture and records pagination timing in a real browser.
