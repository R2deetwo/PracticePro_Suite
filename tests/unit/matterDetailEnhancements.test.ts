import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("matter detail workflow enhancements", () => {
  it("allows an originating-process flag to be edited and saves it with the document", () => {
    const form = read("src/components/forms/DocumentForm.tsx");
    const schema = read("convex/schema.ts");

    expect(form).toContain("Mark as Originating Process");
    expect(form).toContain("setIsOriginatingProcess((value) => !value)");
    expect(form).toContain("isOriginatingProcess,");
    expect(schema).toContain("isOriginatingProcess: nullableBoolean");
  });

  it("pins marked matter documents above Applications and opens their viewer", () => {
    const card = read("src/components/details/ApplicationsCard.tsx");
    const matter = read("src/components/details/MatterDetailView.tsx");
    const pinnedSection = card.indexOf("originatingProcesses.length > 0");
    const applicationsHeading = card.indexOf('>Applications</h3>');

    expect(pinnedSection).toBeGreaterThan(-1);
    expect(applicationsHeading).toBeGreaterThan(pinnedSection);
    expect(card).toContain('navigateTo("documentDetail", document.id, { document })');
    expect(card).toContain("...(documents || []), ...documentState.documents");
    expect(read("src/components/details/DocumentDetailView.tsx")).toContain("routedDocument && String(routedDocument.id) === String(selectedId)");
    expect(matter).toContain("documents={documents}");
  });

  it("marks elapsed adjourned dates and persists attributed follow-up completion", () => {
    const discussion = read("src/components/details/TeamDiscussionTab.tsx");
    const backend = read("convex/myFunctions.ts");
    const schema = read("convex/schema.ts");
    const types = read("src/types.ts");

    expect(discussion).toContain("isAdjournedDateElapsed");
    expect(discussion).toContain("ELAPSED");
    // Post-polish §5: the follow-up checkboxes are split into active /
    // completed groups — the aria-checked state follows the group (active
    // rows unchecked, completed rows checked) and unticking restores the row.
    expect(discussion).toContain('aria-checked={false}');
    expect(discussion).toContain('aria-checked={true}');
    expect(discussion).toContain("onToggleFollowUp");
    expect(backend).toContain('if (table === "notePages" && Array.isArray(patchData.followUpActionStates))');
    expect(backend).toContain("completedBy: String(callerUser?.name || \"\") || null");
    expect(schema).toContain("followUpActionStates: v.optional");
    expect(types).toContain("followUpActionStates?:");
  });
});
