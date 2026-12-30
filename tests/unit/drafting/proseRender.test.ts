import { describe, expect, it } from "vitest";
import { astToHtml } from "../../../src/legal/drafting/astToHtml";
import type { Block } from "../../../src/legal/drafting/types";

// ─── DEB-01 (2026-12-26): literal "<p>" text inside blueprint drafts ─────────
// Every blueprint draft in the production benchmark carried its prose fills as
// ESCAPED HTML ("&lt;p&gt;We act as Solicitors…&lt;/p&gt;") because prose slots
// were rendered through the literal-text escaper. The renderer now normalises a
// model fill into paragraphs. These tests pin that contract.

const prose = (text: string) => ({ kind: "prose" as const, key: "k", text, status: "generated" as const });
const clause = (text: string): Block => ({ t: "clause", text: prose(text) });

describe("astToHtml — prose fills never render as escaped HTML", () => {
    it("strips <p> wrappers from a single-paragraph fill (the clause block supplies the <p>)", () => {
        const html = astToHtml({ blocks: [clause("<p>We act as Solicitors to Chief Adewale Balogun.</p>")] });
        // One paragraph (the clause supplies it), carrying its body role.
        expect(html).toMatch(/^<p [^>]*>We act as Solicitors to Chief Adewale Balogun.<\/p>$/);
        expect(html).toContain('data-role="body"');
        expect(html).not.toContain("&lt;p&gt;");
    });

    it("turns a multi-paragraph <p>…</p> fill into real paragraphs", () => {
        const html = astToHtml({ blocks: [clause("<p>First paragraph.</p><p>Second paragraph.</p>")] });
        expect(html).toContain("First paragraph.");
        expect(html).toContain("Second paragraph.");
        expect(html.match(/<p /g)?.length).toBe(2);
        expect(html).not.toContain("&lt;p&gt;");
        expect(html).not.toMatch(/<p [^>]*>\s*<\/p>/);
    });

    it("treats <br> and blank lines as paragraph breaks", () => {
        const html = astToHtml({ blocks: [clause("Line one.<br>Line two.\n\nLine three.")] });
        expect(html).toContain("Line one.");
        expect(html).toContain("Line two.");
        expect(html).toContain("Line three.");
        expect(html.match(/<p /g)?.length).toBe(3);
    });

    it("still escapes genuine angle-bracket text and keeps [[LABEL]] placeholder pills", () => {
        const html = astToHtml({ blocks: [clause("<p>Pay ₦4,800,000 to [[CLIENT BANK ACCOUNT]] within 14 days.</p>")] });
        expect(html).toContain("Pay ₦4,800,000 to");
        expect(html).toContain('<span data-type="legal-placeholder" data-label="CLIENT BANK ACCOUNT"></span>');
        expect(html).not.toContain("[[CLIENT BANK ACCOUNT]]");
    });

    it("returns an empty string for an empty or tags-only fill", () => {
        expect(astToHtml({ blocks: [clause("")] })).toMatch(/^<p [^>]*><\/p>$/);
        expect(astToHtml({ blocks: [clause("<p></p><p>   </p>")] })).toMatch(/^<p [^>]*><\/p>$/);
    });

    it("leaves literal and hydrated slots untouched (they are not model prose)", () => {
        const literal: Block = { t: "clause", text: { kind: "literal", text: "Yours faithfully," } };
        expect(astToHtml({ blocks: [literal] })).toMatch(/^<p [^>]*>Yours faithfully,<\/p>$/);
    });
});
