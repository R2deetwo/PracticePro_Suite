/**
 * researchNotesPolish suite — the 2026-12-15 owner brief, Chunk 1:
 *
 *   - "Save to Note" modal: Save wording (never "Archive"), bounded saving
 *     (no infinite spinner), ui/Button CTA with a real loading state.
 *   - Practice Notes: single-page notebooks open DIRECTLY in the editor (no
 *     dead middle column), the PAGES IN column collapses for full-width
 *     reading, orphaned sub-pages are rescued into the top-level list (the
 *     invisible-notes bug), and page ordering guards undefined `order`.
 *   - AI Notes audit: wiring stays honest — ALOA chat saves into notes via
 *     the saveToNote modal; the Studio's Save targets documents by design;
 *     the Contract Analyzer is intentionally untouched.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("Save to Note — wording (Save, never Archive)", () => {
  const form = read("src/components/forms/SaveToNoteForm.tsx");

  it("the drawer heading + subtitle say SAVE", () => {
    expect(form).toContain(">SAVE NOTE</h3>");
    expect(form).toContain("Save to your firm library");
    expect(form).not.toContain("Archive to your firm library");
  });

  it("the submit CTA says Save Note / Saving… (never Archive Note / Archiving)", () => {
    expect(form).toContain("{isSubmitting ? 'Saving…' : 'Save Note'}");
    expect(form).not.toContain("Archive Note");
    expect(form).not.toContain("'Archiving…'");
  });

  it("the success toast says the note was saved (not archived)", () => {
    expect(form).toContain('"Note saved."');
    expect(form).not.toContain("Note successfully archived.");
  });
});

describe("Save to Note — the hang fix (bounded saves)", () => {
  const form = read("src/components/forms/SaveToNoteForm.tsx");

  it("every awaited write races a timeout so the button can never spin forever", () => {
    // The helper + its use on the three writes (notebook create, note
    // create, note update) — the dead-but-"online" socket case.
    expect(form).toContain("const SAVE_TIMEOUT_MS = 20_000;");
    expect(form).toContain("const withSaveTimeout = <T,>(p: Promise<T>): Promise<T> =>");
    // Exactly the three awaited writes are wrapped (count of CALL sites —
    // the definition line is an arrow expression, not a call).
    const uses = form.split("await withSaveTimeout(").length - 1;
    expect(uses, `expected 3 wrapped writes, found ${uses}`).toBe(3);
  });

  it("the CTA is a ui/Button with a real loading state (responsive feedback)", () => {
    expect(form).toContain("import { Button } from '../ui';");
    expect(form).toMatch(/<Button\s*\n\s*onClick=\{handleSubmit\}\s*\n\s*loading=\{isSubmitting\}/);
  });

  it("the UX-04 double-submit guard survives the redesign", () => {
    expect(form).toContain("if (isSubmitting) return;");
    expect(form).toContain("setIsSubmitting(false)");
  });
});

describe("Practice Notes — direct open + collapsible pages column", () => {
  const view = read("src/components/NotesView.tsx");

  it("a single-page notebook opens its note DIRECTLY (no dead middle column)", () => {
    expect(view).toContain("const handleSelectNotebook = (level: number, id: string) => {");
    expect(view).toContain("if (pages.length === 1) {");
    expect(view).toContain("setSelectionPath([id, `page_${pages[0].id}`]);");
    // Column 1 routes notebook clicks through the direct-open wrapper.
    expect(view).toMatch(/onSelect=\{handleSelectNotebook\}/);
  });

  it("the PAGES IN column collapses for full-width reading/editing (desktop)", () => {
    expect(view).toContain("const [pagesCollapsed, setPagesCollapsed] = useState(false);");
    expect(view).toContain("setPagesCollapsed(v => !v)");
    // A ui/Button edge strip (ratchet-safe), desktop-only, with honest labels.
    expect(view).toContain("icon={pagesCollapsed ? PanelRightOpen : PanelRightClose}");
    expect(view).toContain("aria-expanded={!pagesCollapsed}");
    expect(view).toMatch(/pagesCollapsed && !isMatterNotebook\s*\?\s*\(isMobileCol2 \? 'block md:hidden' : 'hidden'\)/);
  });

  it("orphaned sub-pages are rescued into the top-level list (invisible-notes fix)", () => {
    expect(view).toContain("const topLevelPagesFor = useCallback((nbId: string): NotePage[] => {");
    expect(view).toContain("const isOrphan = (p: NotePage) =>");
    expect(view).toContain(".filter(p => p.parentId === null || isOrphan(p))");
    // The practice column consumes the rescued list.
    expect(view).toContain("items={topLevelPagesFor(selectedNotebook.id)}");
  });

  it("page ordering guards undefined `order` (NaN comparators gone)", () => {
    expect(view).toContain(".sort((a, b) => (a.order ?? 0) - (b.order ?? 0))");
    const col = read("src/components/notes/NoteColumn.tsx");
    expect(col).toContain(".sort((a, b) => (a.order ?? 0) - (b.order ?? 0))");
    expect(col).not.toMatch(/a\.order - b\.order/);
    expect(view).not.toMatch(/a\.order - b\.order/);
  });

  it("the UX-27 read-only matter contract survives (exactly one onAddPage)", () => {
    const onAdd = (view.match(/onAddPage=/g) || []).length;
    expect(onAdd).toBe(1);
    expect(view).toContain("MatterPageReadOnly");
  });
});

describe("AI Notes — audit pins (Contract Analyzer untouched)", () => {
  it("ALOA chat remains the Save-to-Note bridge (openModal 'saveToNote')", () => {
    const chat = read("src/components/aloa/AloaChat.tsx");
    expect(chat).toContain("openModal('saveToNote', null, { content })");
  });

  it("the Studio's Save still targets documents by design (not notes)", () => {
    const studio = read("src/components/research/ResearchStudio.tsx");
    expect(studio).toContain("openModal('newDocument'");
  });

  it("the Contract Analyzer is untouched by this round (no edits)", () => {
    // No saveToNote/NotesView references were added into the analyzer.
    const analyzer = read("src/components/draftpro/ContractAnalyzer.tsx");
    expect(analyzer).not.toContain("saveToNote");
    expect(analyzer).not.toContain("topLevelPagesFor");
  });
});
