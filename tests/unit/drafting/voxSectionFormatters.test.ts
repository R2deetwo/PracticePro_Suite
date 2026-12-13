/**
 * CHUNK 1 (owner spec 2026-12-08) — the dedicated Nigerian Vox section
 * formatters and the authentic multi-part Writ anatomy.
 *
 * 1. VOX_SECTION_PROMPTS: every drafting section has its OWN formatter and
 *    the styles never mix (motion prayers ≠ endorsement ≠ pleading).
 * 2. formatVoxText accepts sectionType and routes to the section prompt.
 * 3. The Writ of Summons carries its Endorsement of Claim on the REVERSE
 *    (backing sheet) with a real page break — face → duplex turn → backing.
 * 4. The blueprint never prints the endorsement twice (writ carries it; the
 *    standalone sheet is dropped from the same bundle).
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { VOX_SECTION_PROMPTS } from "../../../convex/voiceCapture";
import { TEMPLATES } from "../../../src/legal/drafting/templates/registry";
import { hydrate } from "../../../src/legal/drafting/hydrate";
import { astToHtml } from "../../../src/legal/drafting/astToHtml";
import { LAGOS_HIGH_COURT } from "../../../src/legal/drafting/jurisdictionProfiles";
import type { HydratedDraftContext } from "../../../src/legal/drafting/types";

const read = (p: string): string => fs.readFileSync(p, "utf8");

const ALL_SECTIONS = [
  "court_endorsement",
  "writ_endorsement",
  "motion_prayers",
  "motion_grounds",
  "authorities",
  "affidavit",
  "witness_statement",
  "statement_of_claim",
  "statement_of_defence",
  "case_note",
];

describe("CHUNK 1 — Vox section formatters (Nigerian legal anatomy)", () => {
  it("every legal section has its own dedicated formatter prompt", () => {
    for (const section of ALL_SECTIONS) {
      expect(VOX_SECTION_PROMPTS[section], `missing section formatter: ${section}`).toBeTruthy();
    }
  });

  it("motion prayers speak the formal Nigerian operative language", () => {
    const p = VOX_SECTION_PROMPTS.motion_prayers;
    expect(p).toContain("AN ORDER of this Honourable Court");
    expect(p).toContain("AND FOR SUCH FURTHER OR OTHER ORDERS as this Honourable Court may deem fit to make in the circumstances");
    // spoken cues are stripped, not transcribed into prayers
    expect(p).toContain("number one");
    expect(p).toContain("I want the court to order");
  });

  it("the writ endorsement opens with the formal claim sentence and lettered reliefs", () => {
    const p = VOX_SECTION_PROMPTS.writ_endorsement;
    expect(p).toContain("The Claimant's claim against the Defendant is for");
    expect(p).toContain("(a), (b), (c)");
  });

  it("grounds are numbered propositions of fact/law — never a narrative", () => {
    const p = VOX_SECTION_PROMPTS.motion_grounds;
    expect(p).toContain("1., 2., 3.");
    expect(p).toContain("proposition");
  });

  it("authorities standardise Nigerian citation FORMS and never fabricate them", () => {
    const p = VOX_SECTION_PROMPTS.authorities;
    expect(p).toContain("Constitution of the Federal Republic of Nigeria 1999 (as amended)");
    expect(p).toContain("Order X Rule Y");
    expect(p).toContain("NEVER fabricate");
  });

  it("affidavit / witness statements are first-person numbered depositions WITHOUT jurat generation", () => {
    const aff = VOX_SECTION_PROMPTS.affidavit;
    expect(aff).toContain("first-person numbered paragraphs");
    expect(aff).toContain("NOT generated");
    expect(aff).toContain("1., 2., 3.");
    const ws = VOX_SECTION_PROMPTS.witness_statement;
    expect(ws).toContain("first-person numbered paragraphs");
    expect(ws).toContain("jurat");
    expect(ws).toContain("1., 2., 3.");
  });

  it("pleadings separate material facts from reliefs and legal argument", () => {
    expect(VOX_SECTION_PROMPTS.statement_of_claim).toContain("MATERIAL FACTS ONLY");
    expect(VOX_SECTION_PROMPTS.statement_of_defence).toContain("numbered paragraphs");
  });

  it("case notes never borrow court-caption formatting", () => {
    const p = VOX_SECTION_PROMPTS.case_note;
    expect(p).toContain("NO court-caption formatting");
    expect(p).toContain("ACTION ITEMS");
  });

  it("formatVoxText wires sectionType to the dedicated section prompt", () => {
    const src = read("convex/voiceCapture.ts");
    expect(src).toContain("sectionType: v.optional(v.string())");
    expect(src).toContain("args.sectionType && VOX_SECTION_PROMPTS[args.sectionType]");
  });

  it("the client format wrapper passes sectionType through", () => {
    const svc = read("src/services/vox/voxFormatService.ts");
    expect(svc).toContain("sectionType: request.sectionType || undefined");
    const types = read("src/services/vox/types.ts");
    expect(types).toContain("sectionType?: string");
  });
});

describe("CHUNK 1 — the Writ of Summons backing-sheet convention", () => {
  const fixtureMatter = {
    id: "m1",
    title: "Ade v. Okafor",
    suitNumber: "LD/1234/2026",
    court: "High Court of Lagos State",
    judicialDivision: "Lagos",
    courtLocation: "Lagos",
    parties: [
      { name: "Chief Ade", role: "Claimant" },
      { name: "Mr. Okafor", role: "Defendant" },
    ],
    attorneyNotes: [],
  };
  const blueprint = {
    documents: [{ documentCategory: "litigation_process", documentType: "writ_of_summons", order: 1 }],
    matchedMatterId: "m1",
    matchConfidence: 0.9,
    matchAlternatives: [],
    dictated: {
      reliefs: ["The sum of ₦5,000,000.00 being the unpaid invoice"],
      groundsOrFacts: ["The Claimant supplied goods in January 2026 and the Defendant has not paid"],
      amounts: [],
      periods: [],
      dates: [],
      namedPeople: [],
      specialInstructions: [],
    },
    missingCriticalFields: [],
    rawTranscript: "…",
  };
  const ctx = hydrate({
    blueprint: blueprint as never,
    matter: fixtureMatter as never,
    firm: { name: "Giovani et. Vargas", address: "1 Marina, Lagos" } as never,
    user: { name: "Barr. Test Counsel", barNumber: "NBA/2020/1" } as never,
  }) as unknown as HydratedDraftContext;

  it("the writ is a TWO-SIDED instrument: face → page break → reverse backing", () => {
    const ast = TEMPLATES.writ_of_summons.build(ctx, {});
    const html = astToHtml(ast);
    // the face
    expect(html).toContain("WRIT OF SUMMONS");
    expect(html).toContain("cause an appearance to be entered");
    // the duplex turn — a REAL page break between face and backing
    expect(html).toContain('data-type="page-break"');
    const faceEnds = html.indexOf('data-type="page-break"');
    // the reverse carries the endorsement, not the appearance command
    const reverse = html.slice(faceEnds);
    expect(reverse).toContain("INDEORSEMENT OF CLAIM");
    expect(reverse).toContain("REVERSE OF THE WRIT SHEET");
    expect(reverse).not.toContain("cause an appearance to be entered");
  });

  it("the blueprint drops the standalone indorsement when the writ carries it", () => {
    const src = read("src/legal/drafting/blueprint.ts");
    expect(src).toContain("indorsement_of_claim");
    expect(src).toContain("resolved.includes(\"writ_of_summons\")");
  });
});
