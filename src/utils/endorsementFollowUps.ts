/**
 * Helpers for parsing, splitting, and toggling follow-up tasks and
 * NEXT ADJOURNED DATE lines inside Matter Endorsements.
 */

export interface ParsedFollowUpItem {
  id: string;
  text: string;
  done: boolean;
  lineIndex: number;
}

/**
 * Split a compound or multi-sentence follow-up dictation/note into discrete,
 * actionable follow-up task items.
 */
export function splitFollowUpStatements(raw: string): string[] {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return [];

  // 1. First split on explicit newlines or bullet/numbered prefixes
  const rawLines = cleaned
    .split(/\r?\n|(?:\s*[;•]\s*)/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]\])\s*/, '').trim())
    .filter(Boolean);

  const items: string[] = [];
  for (const line of rawLines) {
    // 2. Split multi-sentence lines (e.g. "File motion on notice. Serve opposing counsel. Obtain hearing date.")
    // Avoid splitting on common legal abbreviations like "v.", "No.", "Mr.", "Hon.", "Dr.", "Ltd.", "pp."
    const parts = line
      .split(/(?<!\b(?:v|vs|No|Mr|Mrs|Ms|Dr|Hon|Prof|Justice|J|Ltd|Plc|Inc|Co|pp|St|Rd|Ave|Feb|Jan|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec))\.\s+(?=[A-Z])/g)
      .flatMap((s) => s.split(/\s+(?:and then|then also|after that,?|thereafter,?)\s+/i))
      .map((s) => s.replace(/\.+$/, '').trim())
      .filter((s) => s.length >= 3);

    for (const p of parts) {
      if (!items.includes(p)) items.push(p);
    }
  }

  return items;
}

/**
 * Extract interactive follow-up items from an endorsement's content.
 * Recognizes `- [ ] ...`, `- [x] ...`, and `FOLLOW-UP:` / `NEXT STEPS:` / `ACTION ITEMS:` sections.
 */
export function parseEndorsementFollowUps(content: string): ParsedFollowUpItem[] {
  const lines = String(content || '').split(/\r?\n/);
  const items: ParsedFollowUpItem[] = [];
  let inFollowUpSection = false;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    const checkboxMatch = /^[-*]?\s*\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (checkboxMatch) {
      items.push({
        id: `fu-${idx}`,
        done: checkboxMatch[1].toLowerCase() === 'x',
        text: checkboxMatch[2].trim(),
        lineIndex: idx,
      });
      return;
    }

    if (/^(?:FOLLOW[- ]?UP(?:S| ACTIONS?)?|ACTION ITEMS?|NEXT STEPS?)\s*:/i.test(trimmed)) {
      inFollowUpSection = true;
      const afterColon = trimmed.replace(/^[^:]+:\s*/, '').trim();
      if (afterColon) {
        items.push({
          id: `fu-${idx}`,
          done: false,
          text: afterColon,
          lineIndex: idx,
        });
      }
      return;
    }

    if (inFollowUpSection) {
      if (!trimmed || /^[A-Z][A-Z /]+:/.test(trimmed)) {
        inFollowUpSection = false;
        return;
      }
      const bulletText = trimmed.replace(/^[-*•]\s*/, '').trim();
      if (bulletText) {
        items.push({
          id: `fu-${idx}`,
          done: false,
          text: bulletText,
          lineIndex: idx,
        });
      }
    }
  });

  return items;
}

/**
 * Toggle a follow-up item's checkbox state inside endorsement content.
 * Converts plain follow-up lines into `- [x]` / `- [ ]` checklist lines cleanly.
 */
export function toggleFollowUpInContent(
  content: string,
  lineIndex: number,
  nextDone: boolean
): string {
  const lines = String(content || '').split(/\r?\n/);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;

  const line = lines[lineIndex];
  const trimmed = line.trim();
  const mark = nextDone ? 'x' : ' ';

  if (/^[-*]?\s*\[[ xX]\]\s+/.test(trimmed)) {
    lines[lineIndex] = trimmed.replace(/^[-*]?\s*\[[ xX]\]\s+/, `- [${mark}] `);
  } else if (/^(?:FOLLOW[- ]?UP(?:S| ACTIONS?)?|ACTION ITEMS?|NEXT STEPS?)\s*:/i.test(trimmed)) {
    const label = trimmed.match(/^([^:]+:)/)?.[1] || 'FOLLOW-UP:';
    const rest = trimmed.replace(/^[^:]+:\s*/, '').replace(/^[-*•]\s*/, '').trim();
    lines[lineIndex] = rest ? `${label}\n- [${mark}] ${rest}` : line;
  } else {
    const clean = trimmed.replace(/^[-*•]\s*/, '').trim();
    lines[lineIndex] = `- [${mark}] ${clean}`;
  }

  return lines.join('\n');
}

/**
 * Extract the NEXT ADJOURNED DATE string from endorsement content if present.
 */
export function extractNextAdjournedLine(content: string): string | null {
  const match = /^NEXT ADJOURNED DATE\s*:\s*(.+)$/im.exec(String(content || ''));
  if (!match) return null;
  const val = match[1].trim();
  if (!val || /^none\b/i.test(val) || /^not stated/i.test(val)) return null;
  return val;
}

/**
 * Update or append `NEXT ADJOURNED DATE:` in endorsement content.
 */
export function updateNextAdjournedInContent(
  content: string,
  newDateISO: string,
  purpose?: string
): string {
  const formatted = new Date(`${newDateISO.slice(0, 10)}T09:00:00`).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const lineValue = purpose?.trim() ? `${formatted} — ${purpose.trim()}` : formatted;
  const lines = String(content || '').split(/\r?\n/);
  const idx = lines.findIndex((l) => /^NEXT ADJOURNED DATE\s*:/i.test(l.trim()));
  if (idx >= 0) {
    lines[idx] = `NEXT ADJOURNED DATE: ${lineValue}`;
    return lines.join('\n');
  }
  return `${content.trim()}\nNEXT ADJOURNED DATE: ${lineValue}`;
}

/**
 * Compute whether a YYYY-MM-DD (or ISO) adjourned date has elapsed relative to today.
 */
export function isAdjournedDateElapsed(
  dateStr: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!dateStr) return false;
  const isoMatch = String(dateStr).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  let targetMidnight: number;
  if (isoMatch) {
    const [y, m, d] = isoMatch[1].split('-').map(Number);
    targetMidnight = Date.UTC(y, m - 1, d);
  } else {
    const parsed = Date.parse(String(dateStr));
    if (Number.isNaN(parsed)) return false;
    const dt = new Date(parsed);
    targetMidnight = Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate());
  }
  const now = new Date(nowMs);
  const todayMidnight = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return targetMidnight < todayMidnight;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Post-polish round (2026-12-16, owner spec §4): the endorsement body on the
 * timeline must not DUPLICATE the interactive controls. A jacket that carries
 * a "NEXT ADJOURNED DATE:" line (or a FOLLOW-UP: block, or raw "- [ ]"
 * checklist lines) rendered both the plain text AND the interactive pill /
 * checkboxes under it. The interactive controls are the single source of
 * truth on the display; the raw note.content record keeps everything
 * byte-for-byte (the edit box still edits the raw record).
 * ──────────────────────────────────────────────────────────────────────────── */

/** One "FOLLOW-UP:"-style section header line. */
const FOLLOW_UP_HEADER_RE =
  /^(?:FOLLOW[- ]?UPS?(?:\s+(?:ACTIONS?|ITEMS?|TASKS?))?|ACTION\s+ITEMS?|NEXT\s+STEPS?)\s*:\s*(.*)$/i;

/** A raw checklist line ("- [ ] …" / "* [x] …"). */
const CHECKLIST_LINE_RE = /^[-*•]?\s*\[[ xX]\]\s+/;

/** A plain NEXT ADJOURNED DATE line, any casing. */
const NEXT_ADJOURNED_LINE_RE = /^NEXT\s+ADJOURNED\s+DATE\s*:/i;

/**
 * The DISPLAY copy of an endorsement's body: the jacket's plain-text
 * NEXT ADJOURNED DATE line, FOLLOW-UP: section headers, their plain bullet
 * lines and raw checklist lines are stripped — the interactive pill and the
 * follow-up checkboxes render that information once, cleanly. Everything
 * else (Date, Appearances, the lawyer's own words) stays verbatim.
 */
export function displayEndorsementBody(content: string): string {
  const lines = String(content || '').split(/\r?\n/);
  const out: string[] = [];
  let inFollowUpSection = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (NEXT_ADJOURNED_LINE_RE.test(trimmed)) continue;

    // Raw checklist lines are always follow-up material, wherever they sit.
    if (CHECKLIST_LINE_RE.test(trimmed)) continue;

    if (FOLLOW_UP_HEADER_RE.test(trimmed)) {
      inFollowUpSection = true;
      continue;
    }
    if (inFollowUpSection) {
      // The section ends at the first blank line (kept — it separates the
      // surrounding paragraphs) or a jacket-style label line ("Endorsement:",
      // "Date:", …); other non-blank lines belong to the section and are
      // displayed by the interactive checkboxes instead.
      if (!trimmed) {
        inFollowUpSection = false;
        out.push(line);
      } else if (/^[A-Z][A-Za-z /]*:$/.test(trimmed)) {
        inFollowUpSection = false;
        out.push(line);
      } else {
        continue;
      }
    } else {
      out.push(line);
    }
  }

  // Collapse the doubled blank lines the removals can leave behind.
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
