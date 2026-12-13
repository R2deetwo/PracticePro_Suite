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
