/**
 * titleAutofill — the smart description→title derivation.
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Post-polish round (owner spec 2026-12-16, §6): when a user dictates or
 * types a DESCRIPTION (Vox or text) in a form that also carries a TITLE
 * field (New Event, New Task, …), the title should not stay a stub or empty
 * — a concise, natural summary is derived from the description
 * ("File brief of arguments and letter applying for a date for the appeal
 * to be heard." → "File brief of arguments & letter applying for a date").
 *
 * Deterministic and honest: NO LLM, no invention — only mechanical
 * rules (first sentence, label stripping, " and " → " & " compaction,
 * a word-boundary cap that never ends on a hanging preposition, sentence
 * casing). The caller keeps the field EDITABLE and owns the no-clobber
 * rule: a title the user typed themselves is never overwritten.
 */

/** Leading field labels a dictated description often carries. */
const LEADING_LABEL_RE = /^(?:notes?|description|details?|details of (?:the )?(?:event|task|matter))\s*[:\-–—]\s*/i;

/** Small words a natural title never ENDS on after a word cap. */
const TRAILING_SMALL_WORD_RE = /^(?:&|and|for|to|of|the|a|an|in|on|at|by|with|from|per|re)$/i;

/**
 * Derive a concise title from a description. Returns '' when nothing
 * sensible can be derived (the caller leaves the field as it was).
 */
export function deriveTitleFromDescription(description: string, maxWords = 12): string {
  let text = String(description || '')
    .replace(/<[^>]*>/g, ' ')           // rich notes: tags become spaces
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';

  // Drop a leading "Notes:" / "Description:" label.
  text = text.replace(LEADING_LABEL_RE, '');
  if (!text) return '';

  // First sentence only — a title is one thought.
  const sentence = text.split(/(?<=[.!?])\s+/)[0] || text;

  // Compact " and " → " & " so two parallel actions read as one title.
  const words = sentence.replace(/\s+and\s+/gi, ' & ').split(' ').filter(Boolean);

  const capped = words.length > maxWords ? words.slice(0, maxWords) : words;

  // A word cap can land on a hanging preposition — trim down to a clean
  // boundary ("…applying for a date", never "…applying for a date for").
  let end = capped.length;
  while (end > 1 && TRAILING_SMALL_WORD_RE.test(capped[end - 1])) end -= 1;
  let out = capped.slice(0, end).join(' ').replace(/[.,;:]+$/, '').trim();
  if (!out) return '';

  // Sentence-case the first letter — words are never otherwise touched.
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out;
}
