/**
 * geminiModelTag — the ONE normaliser for Gemini model identifiers on URL paths.
 *
 * Why this exists (DEB-01 benchmark, 2026-12-26): the browser's
 * providerStreamGenerateContent builds a `modelTag` that already carries the
 * `models/` prefix and posts it to the authenticated `/ai/stream` proxy; the
 * proxy then prefixed `models/` AGAIN, producing
 * `models/models/gemini-2.5-flash:streamGenerateContent` — a 404 at Google for
 * EVERY entry of the drafting ladder. Chat survived only because its stream
 * failure falls back to the non-streaming action; DraftPro's streamDraft has
 * no such fallback, so every firm-key (proxy-mode) firm lost drafting
 * entirely. Both sides now normalise through this pure helper.
 */

/** Strip a leading `models/` (and slashes/whitespace) from a model identifier. */
export function geminiModelPath(model: string | null | undefined): string {
  return String(model ?? '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/^models\//i, '');
}

/** The v1beta streaming generateContent URL for a model identifier. */
export function geminiStreamUrl(model: string | null | undefined): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${geminiModelPath(model)}:streamGenerateContent?alt=sse`;
}
