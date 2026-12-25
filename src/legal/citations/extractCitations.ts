/**
 * Citation extraction — the shared, pure extractor for Nigerian law-report
 * citations (NWLR / SC / LPELR / All FWLR-style patterns).
 *
 * DEB-01 (2026-12-25): this logic lived only in the chat service
 * (geminiService.extractCitationsFromText) while the server-side drafting
 * pipeline had NO citation visibility — a generated document could present
 * a fabricated case as settled law with nothing noticing. The extractor is
 * now a pure module both surfaces import; the pipeline pairs it with the
 * honest-disclosure gate in agentExecution (citationAudit + an editor-only
 * caveat block on unverified authorities).
 *
 * No imports: mirrors the skillCatalogue constraint (bundled by Convex,
 * unit-testable with plain Node).
 */

/** The report/citation patterns the chat reviewer has always used. */
const PATTERNS: RegExp[] = [
    /\((?:19|20)\d{2}\)\s*\d*\s*(?:N?WLR|SC|NWLR|NSC|NCC|Q?LR)\s*(?:\(Pt\.?\s*\d+\))?[^<\n.;]{0,40}/g,
    /\[(?:19|20)\d{2}\]\s*(?:SC|CA|LPELR|NWLR)[^\s<]{0,30}/g,
    /LPELR-\d{4,6}-[A-Z]{0,3}\d{0,2}/g,
];

/** Extract the distinct law-report citation strings appearing in `text`. */
export function extractCitationsFromText(text: string): string[] {
    const value = String(text || '');
    if (!value) return [];
    const found: string[] = [];
    for (const p of PATTERNS) {
        const m = value.match(p);
        if (m) found.push(...m);
    }
    return [...new Set(found.map((s) => s.trim()))];
}

/** Comparison key: whitespace-collapsed uppercase prefix of a citation. */
export function citationKey(citation: string): string {
    return String(citation || '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 28);
}

/**
 * Citations present in `draftText` that do NOT appear in `suppliedText`
 * (the instructions, matter context and knowledge-corpus candidates).
 * Comparison is on the citationKey prefix so "(1987) 2 NWLR (Pt. 55) 50"
 * matches the same citation regardless of trailing pincite noise.
 */
export function unverifiedCitations(draftText: string, suppliedText: string): string[] {
    const supplied = new Set(extractCitationsFromText(suppliedText).map(citationKey));
    return extractCitationsFromText(draftText).filter((c) => !supplied.has(citationKey(c)));
}
