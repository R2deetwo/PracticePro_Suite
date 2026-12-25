/**
 * contactsImport — pure parsing / normalisation / export utilities for the
 * contacts import feature (CSV + vCard). Rebuild of previously lost work
 * (task 2-c).
 *
 * Pins for this module:
 *  - Pure functions only — no React, no DOM, no convex imports. Everything
 *    here runs unchanged under vitest (node) and inside the browser bundle.
 *  - Phone handling ALWAYS preserves the original string the source gave
 *    us; the normalised value is only a MATCH KEY. Nigerian digit shapes
 *    delegate to normaliseNgPhone (src/utils/ngPhone.ts — the pinned client
 *    twin of convex/ngPhone.ts) so '08012345678' → '2348012345678' and the
 *    twins can never drift.
 *  - detectDuplicates only REPORTS candidates; it never suggests
 *    overwriting — callers decide what to do with each match.
 */

import { digitsOnly, normaliseNgPhone } from './ngPhone';
import { csvField } from './csvExport';

// ─── Draft shape ─────────────────────────────────────────────────────────────

/** A single contact as it moves through the import pipeline. `issues`
 * carries non-fatal per-contact warnings — e.g. 'Missing name',
 * 'Invalid email: x', 'Unrecognised phone: x' — the import can proceed. */
export interface ContactDraft {
  sourceRow: number;
  fullName: string;
  firstName?: string;
  lastName?: string;
  organization?: string;
  title?: string;
  emails: string[];
  phones: { original: string; normalized: string }[];
  address?: string;
  note?: string;
  url?: string;
  issues: string[];
}

// ─── CSV parsing (RFC-4180-ish) ──────────────────────────────────────────────

/**
 * Parse a CSV file into headers + row objects.
 *
 * Tolerances: UTF-8 BOM, CRLF / LF / lone-CR line endings, double-quoted
 * fields with "" escapes (commas, quotes and line breaks inside quotes),
 * quotes appearing mid-field (treated literally). Fully-empty rows are
 * skipped everywhere — including before the header row, so a leading blank
 * line cannot produce empty headers. Header cells are trimmed; data cells
 * are kept verbatim (mapping trims later). Rows longer than the header are
 * reported and their extra fields dropped.
 */
export function parseCsvContacts(
  text: string,
): { headers: string[]; rows: Record<string, string>[]; issues: string[] } {
  const issues: string[] = [];
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const records: { line: number; fields: string[] }[] = [];
  let field = '';
  let fields: string[] = [];
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endField = (): void => {
    fields.push(field);
    field = '';
  };
  const endRecord = (): void => {
    endField();
    records.push({ line: recordLine, fields });
    fields = [];
  };

  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (inQuotes) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      if (ch === '\r') {
        if (body[i + 1] !== '\n') line += 1;
      } else if (ch === '\n') {
        line += 1;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && body[i + 1] === '\n') i += 2;
      else i += 1;
      line += 1;
      endRecord();
      recordLine = line;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) {
    issues.push(`Unterminated quoted field starting on line ${recordLine}`);
  }
  if (field !== '' || fields.length > 0) endRecord();

  const isBlank = (fs: string[]): boolean => fs.every((f) => f.trim() === '');
  const nonEmpty = records.filter((r) => !isBlank(r.fields));
  if (nonEmpty.length === 0) return { headers: [], rows: [], issues };

  const headers = nonEmpty[0].fields.map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < nonEmpty.length; r++) {
    const { line: ln, fields: rec } = nonEmpty[r];
    if (rec.length > headers.length) {
      issues.push(
        `Row ${ln} has ${rec.length} fields but the header row has ${headers.length} — extra fields ignored`,
      );
    }
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = rec[idx] ?? '';
    });
    rows.push(row);
  }
  return { headers, rows, issues };
}

// ─── vCard parsing (2.1 / 3.0 / 4.0 tolerant) ────────────────────────────────

interface VCardAcc {
  startLine: number;
  fn: string;
  n: string;
  tels: string[];
  emails: string[];
  org: string;
  title: string;
  adr: string;
  note: string;
  url: string;
  hasContent: boolean;
}

/** Split `NAME;PARAMS:VALUE` at the first colon outside double quotes. */
function splitVCardLine(
  line: string,
): { name: string; params: string[]; value: string } | null {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ':' && !inQuotes) {
      const head = line.slice(0, i);
      const value = line.slice(i + 1);
      const parts = head.split(';');
      const name = (parts[0] ?? '').trim().toUpperCase();
      if (!name) return null;
      return {
        name,
        params: parts
          .slice(1)
          .map((p) => p.trim())
          .filter(Boolean),
        value,
      };
    }
  }
  return null;
}

/** Split on `sep`, keeping escaped (`\` + char) sequences intact. */
function splitUnescaped(value: string, sep: string): string[] {
  const parts: string[] = [];
  let cur = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      cur += ch + value[i + 1];
      i += 1;
      continue;
    }
    if (ch === sep) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

function unescapeVCardText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function escapeVCardText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold one raw property into the accumulator (first value wins for
 * single-valued properties; TEL/EMAIL collect in order). */
function accumulateVCardProp(
  card: VCardAcc,
  prop: { name: string; params: string[]; value: string },
): void {
  const value = prop.value.trim();
  switch (prop.name) {
    case 'FN':
      if (!card.fn && value) {
        card.fn = unescapeVCardText(value);
        card.hasContent = true;
      }
      break;
    case 'N': {
      if (card.n) break;
      const comps = splitUnescaped(prop.value, ';').map(unescapeVCardText);
      if (comps.some((c) => c.trim() !== '')) {
        card.n = prop.value;
        card.hasContent = true;
      }
      break;
    }
    case 'TEL': {
      const tel = value.replace(/^tel:/i, '').trim();
      if (!tel) break;
      card.tels.push(tel);
      card.hasContent = true;
      break;
    }
    case 'EMAIL': {
      const em = value.replace(/^mailto:/i, '').trim();
      if (!em) break;
      card.emails.push(em);
      card.hasContent = true;
      break;
    }
    case 'ORG': {
      if (card.org) break;
      const comps = splitUnescaped(prop.value, ';').map(unescapeVCardText);
      const org = comps.find((c) => c.trim() !== '') ?? '';
      if (org.trim()) {
        card.org = org.trim();
        card.hasContent = true;
      }
      break;
    }
    case 'TITLE':
      if (!card.title && value) {
        card.title = unescapeVCardText(value);
        card.hasContent = true;
      }
      break;
    case 'ADR': {
      if (card.adr) break;
      const comps = splitUnescaped(prop.value, ';')
        .map(unescapeVCardText)
        .map((c) => c.trim());
      const joined = comps.filter(Boolean).join(', ');
      if (joined) {
        card.adr = joined;
        card.hasContent = true;
      }
      break;
    }
    case 'NOTE':
      if (!card.note && value) {
        card.note = unescapeVCardText(value);
        card.hasContent = true;
      }
      break;
    case 'URL':
      if (!card.url && value) {
        card.url = value;
        card.hasContent = true;
      }
      break;
    default:
      // VERSION, PHOTO, UID, X-… extensions: tolerated, ignored.
      break;
  }
}

function buildDraftFromCard(card: VCardAcc, ordinal: number): ContactDraft | null {
  if (!card.hasContent) return null; // blank card — skipped silently

  const issues: string[] = [];
  let fullName = card.fn;
  let firstName: string | undefined;
  let lastName: string | undefined;
  if (card.n) {
    // N = Last;First;Middle;Prefix;Suffix
    const comps = splitUnescaped(card.n, ';')
      .map(unescapeVCardText)
      .map((c) => c.trim());
    const nLast = comps[0] ?? '';
    const nFirst = comps[1] ?? '';
    const nMiddle = comps[2] ?? '';
    if (nFirst) firstName = nFirst;
    if (nLast) lastName = nLast;
    if (!fullName) fullName = [nFirst, nMiddle, nLast].filter(Boolean).join(' ');
  }
  if (!fullName) issues.push('Missing name');

  const phones = card.tels.map((tel) => {
    const res = normalisePhonePreserveOriginal(tel);
    if (!res.normalized) issues.push(`Unrecognised phone: ${res.original}`);
    return res;
  });

  const emails: string[] = [];
  for (const em of card.emails) {
    if (isValidEmail(em)) emails.push(em);
    else issues.push(`Invalid email: ${em}`);
  }

  const draft: ContactDraft = { sourceRow: ordinal, fullName, emails, phones, issues };
  if (firstName) draft.firstName = firstName;
  if (lastName) draft.lastName = lastName;
  if (card.org) draft.organization = card.org;
  if (card.title) draft.title = card.title;
  if (card.adr) draft.address = card.adr;
  if (card.note) draft.note = card.note;
  if (card.url) draft.url = card.url;
  return draft;
}

/**
 * Parse vCard 2.1 / 3.0 / 4.0 text into drafts. BEGIN:VCARD…END:VCARD
 * blocks; folded lines (CRLF — or bare LF, tolerated — followed by a single
 * space/tab) are unfolded first. FN is preferred for the full name, else N
 * ('Last;First;Middle;Prefix;Suffix') is decomposed. Multiple TEL/EMAIL are
 * collected in order; blank cards are skipped; VERSION is tolerated.
 */
export function parseVCardContacts(text: string): {
  drafts: ContactDraft[];
  issues: string[];
} {
  const issues: string[] = [];
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // Unfold (RFC 2425 §5.8.1): a line break followed by one space/tab is a
  // continuation — drop the break and the marker whitespace. Bare-LF and
  // bare-CR files are tolerated alongside CRLF.
  const unfolded = body
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .replace(/\r[ \t]/g, '');
  const lines = unfolded.split(/\r\n|\n|\r/);

  const drafts: ContactDraft[] = [];
  const emit = (card: VCardAcc): void => {
    const draft = buildDraftFromCard(card, drafts.length + 1);
    if (draft) drafts.push(draft);
  };

  let current: VCardAcc | null = null;
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i].trim();
    if (!line) continue;

    if (/^BEGIN:\s*VCARD$/i.test(line)) {
      if (current) {
        issues.push(
          `vCard starting on line ${current.startLine} was never closed — importing it before the next BEGIN:VCARD`,
        );
        emit(current);
      }
      current = {
        startLine: lineNo,
        fn: '',
        n: '',
        tels: [],
        emails: [],
        org: '',
        title: '',
        adr: '',
        note: '',
        url: '',
        hasContent: false,
      };
      continue;
    }
    if (/^END:\s*VCARD$/i.test(line)) {
      if (!current) {
        issues.push(`END:VCARD on line ${lineNo} has no matching BEGIN:VCARD — ignored`);
        continue;
      }
      emit(current);
      current = null;
      continue;
    }
    if (!current) continue; // text outside any card (preamble) — ignored

    const prop = splitVCardLine(line);
    if (!prop) {
      issues.push(`vCard line ${lineNo} has no ':' — ignored`);
      continue;
    }
    accumulateVCardProp(current, prop);
  }
  if (current) {
    issues.push(
      `vCard starting on line ${current.startLine} was never closed — importing up to the end of file`,
    );
    emit(current);
  }

  return { drafts, issues };
}

// ─── Column auto-mapping ─────────────────────────────────────────────────────

/** Headers that are metadata, not data — never map them to an atrium field. */
const AUTO_MAP_BLOCKED = [
  'phonetic',
  'yomi',
  'type',
  'label',
  'suffix',
  'prefix',
  'middle',
  'additional',
];

/**
 * Heuristic mapping atriumField -> sourceHeader for: fullName, firstName,
 * lastName, organization, title, email, email2, phone, phone2, address,
 * note. Matching is lowercase-contains; only matched fields get entries (a
 * header-less file yields {}). Metadata-ish headers (Label / Type /
 * Phonetic / Yomi / Prefix / Suffix / Middle / Additional) are never mapped,
 * so Google-Contacts-style 'E-mail 1 - Label' / 'Phone 1 - Type' columns
 * can't steal the real value columns.
 */
export function autoMapColumns(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const lowered = headers.map((h) => String(h).trim().toLowerCase());
  const used = new Set<number>();

  const isBlocked = (h: string): boolean =>
    h === '' || AUTO_MAP_BLOCKED.some((b) => h.includes(b));
  const matches = (h: string, patterns: string[]): boolean =>
    patterns.some((p) => h.includes(p));

  const takeFirst = (patterns: string[]): number => {
    for (let i = 0; i < lowered.length; i++) {
      if (used.has(i)) continue;
      const h = lowered[i];
      if (isBlocked(h) || !matches(h, patterns)) continue;
      used.add(i);
      return i;
    }
    return -1;
  };
  const collect = (patterns: string[], howMany: number): number[] => {
    const found: number[] = [];
    for (let i = 0; i < lowered.length && found.length < howMany; i++) {
      if (used.has(i)) continue;
      const h = lowered[i];
      if (isBlocked(h) || !matches(h, patterns)) continue;
      used.add(i);
      found.push(i);
    }
    return found;
  };
  const assign = (field: string, idx: number): void => {
    if (idx >= 0) mapping[field] = headers[idx];
  };

  const emailIdxs = collect(['mail'], 2); // covers 'Email' and 'E-mail'
  assign('email', emailIdxs[0] ?? -1);
  assign('email2', emailIdxs[1] ?? -1);
  const phoneIdxs = collect(['phone', 'mobile', 'tel', 'whatsapp'], 2);
  assign('phone', phoneIdxs[0] ?? -1);
  assign('phone2', phoneIdxs[1] ?? -1);
  assign('firstName', takeFirst(['first', 'given']));
  assign('lastName', takeFirst(['last', 'surname', 'family']));
  // fullName LAST among the name fields so First/Last/Given/Family claimed
  // their columns first ('First Name' must never become the full name).
  let fullIdx = takeFirst(['full name']);
  if (fullIdx < 0) fullIdx = takeFirst(['name']);
  assign('fullName', fullIdx);
  assign('organization', takeFirst(['company', 'org']));
  assign('title', takeFirst(['job', 'title', 'role']));
  assign('address', takeFirst(['address', 'street']));
  assign('note', takeFirst(['note', 'remark']));
  return mapping;
}

// ─── Row mapping ─────────────────────────────────────────────────────────────

/**
 * Map raw CSV rows to ContactDrafts. When `mapping` is omitted (or empty),
 * headers are derived from the first row's keys and autoMapColumns is used.
 * fullName falls back to firstName+' '+lastName, then organization, with a
 * 'Missing name' issue either way. Emails are validated (invalid ones are
 * excluded from `emails` but preserved in the issue text); every phone goes
 * through normalisePhonePreserveOriginal. Rows that are empty as far as the
 * mapping can see are skipped entirely. Top-level issues mirror the
 * per-draft issues prefixed with 'Row N: '.
 */
export function mapRowsToDrafts(
  rows: Record<string, string>[],
  mapping?: Record<string, string>,
): { drafts: ContactDraft[]; issues: string[] } {
  const issues: string[] = [];
  if (!rows.length) return { drafts: [], issues };

  const headers = Object.keys(rows[0]);
  const resolved =
    mapping && Object.keys(mapping).length > 0 ? mapping : autoMapColumns(headers);
  if (Object.keys(resolved).length === 0) {
    issues.push(
      'No columns could be mapped from the header row — map the columns manually and retry',
    );
    return { drafts: [], issues };
  }

  const pick = (row: Record<string, string>, field: string): string => {
    const header = resolved[field];
    if (!header) return '';
    const v = row[header];
    return String(v ?? '').trim();
  };

  const drafts: ContactDraft[] = [];
  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const firstName = pick(row, 'firstName');
    const lastName = pick(row, 'lastName');
    const organization = pick(row, 'organization');
    const title = pick(row, 'title');
    const address = pick(row, 'address');
    const note = pick(row, 'note');
    const url = pick(row, 'url');
    const rawFullName = pick(row, 'fullName');
    const emailValues = Array.from(
      new Set([pick(row, 'email'), pick(row, 'email2')].filter(Boolean)),
    );
    const phoneValues = Array.from(
      new Set([pick(row, 'phone'), pick(row, 'phone2')].filter(Boolean)),
    );

    if (
      !rawFullName &&
      !firstName &&
      !lastName &&
      !organization &&
      !title &&
      !address &&
      !note &&
      !url &&
      emailValues.length === 0 &&
      phoneValues.length === 0
    ) {
      continue; // empty row (as far as the mapping can see) — skipped
    }

    const rowIssues: string[] = [];
    let fullName = rawFullName;
    if (!fullName) {
      fullName =
        [firstName, lastName].filter(Boolean).join(' ').trim() || organization || '';
      rowIssues.push('Missing name');
    }

    const emails: string[] = [];
    for (const e of emailValues) {
      if (isValidEmail(e)) emails.push(e);
      else rowIssues.push(`Invalid email: ${e}`);
    }

    const phones = phoneValues.map((p) => {
      const res = normalisePhonePreserveOriginal(p);
      if (!res.normalized) rowIssues.push(`Unrecognised phone: ${res.original}`);
      return res;
    });

    const draft: ContactDraft = { sourceRow: idx + 1, fullName, emails, phones, issues: rowIssues };
    if (firstName) draft.firstName = firstName;
    if (lastName) draft.lastName = lastName;
    if (organization) draft.organization = organization;
    if (title) draft.title = title;
    if (address) draft.address = address;
    if (note) draft.note = note;
    if (url) draft.url = url;
    drafts.push(draft);
    for (const issue of rowIssues) issues.push(`Row ${idx + 1}: ${issue}`);
  }
  return { drafts, issues };
}

// ─── Phone + email primitives ────────────────────────────────────────────────

/**
 * Preserve the original phone string VERBATIM and compute a normalised
 * match key. Nigerian digit shapes (11 digits starting 0, 13 starting 234,
 * plus the 2340…/0234…/00234… repairs) delegate to normaliseNgPhone so this
 * module and every WhatsApp/Sentry surface agree exactly. Non-Nigerian
 * input falls back to a generic digit rule set: '0'+10 digits →
 * '234'+rest; 10 digits not starting 0 → '234'+digits; starting '234' →
 * keep; otherwise digits as-is. Unrecognisable input (no digits) → ''.
 */
export function normalisePhonePreserveOriginal(raw: string): {
  original: string;
  normalized: string;
} {
  const original = String(raw ?? '');
  const d = digitsOnly(original);
  if (!d) return { original, normalized: '' };

  const ng = normaliseNgPhone(original);
  if (ng) return { original, normalized: ng };

  // Generic fallback (shapes normaliseNgPhone rejects).
  if (/^0\d{10}$/.test(d)) return { original, normalized: '234' + d.slice(1) };
  if (/^[1-9]\d{9}$/.test(d)) return { original, normalized: '234' + d };
  if (d.startsWith('234')) return { original, normalized: d };
  return { original, normalized: d };
}

/**
 * Pragmatic RFC-lite email check: exactly one '@', local part of
 * atext/dots without leading, trailing or doubled dots, domain of dotted
 * labels without leading/trailing hyphens and an alphabetic TLD of 2+.
 */
export function isValidEmail(value: string): boolean {
  const v = String(value ?? '').trim();
  if (!v || /\s/.test(v)) return false;
  let atCount = 0;
  for (const ch of v) if (ch === '@') atCount += 1;
  if (atCount !== 1) return false;
  const at = v.indexOf('@');
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  if (!local || !domain) return false;
  if (local.length > 64 || domain.length > 255) return false;
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (
    !/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(
      domain,
    )
  ) {
    return false;
  }
  if (!/\.[A-Za-z]{2,}$/.test(domain)) return false;
  return true;
}

// ─── Duplicate detection ─────────────────────────────────────────────────────

export interface DuplicateMatch {
  draftIndex: number;
  existingId?: string;
  existingIndex?: number;
  matchOn: 'phone' | 'email' | 'name';
}

/**
 * Report duplicate candidates for each draft, against EARLIER DRAFTS IN THE
 * SAME FILE (existingIndex = draft index, existingId undefined) and against
 * `existing` records (existingIndex = position there, existingId set when
 * the record has one). Precedence per draft: phone > email > name (full
 * names compared trimmed/lowercased/whitespace-collapsed); the first match
 * in a tier wins. Empty keys never match. This only REPORTS — callers
 * decide whether to skip, merge or overwrite.
 */
export function detectDuplicates(
  drafts: ContactDraft[],
  existing: { id?: string; fullName?: string; emails?: string[]; phones?: { normalized: string }[] }[],
): DuplicateMatch[] {
  const nameKey = (name: string | undefined): string =>
    String(name ?? '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');

  const matches: DuplicateMatch[] = [];
  for (let i = 0; i < drafts.length; i++) {
    const draft = drafts[i];
    const draftPhones = new Set(draft.phones.map((p) => p.normalized).filter(Boolean));
    const draftEmails = new Set(draft.emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
    const draftName = nameKey(draft.fullName);
    let found: DuplicateMatch | null = null;

    // Tier 1 — phone (strongest signal).
    for (let j = 0; !found && j < i; j++) {
      if (drafts[j].phones.some((p) => p.normalized && draftPhones.has(p.normalized))) {
        found = { draftIndex: i, existingIndex: j, matchOn: 'phone' };
      }
    }
    for (let k = 0; !found && k < existing.length; k++) {
      const phones = (existing[k].phones ?? [])
        .map((p) => p.normalized)
        .filter(Boolean);
      if (phones.some((p) => draftPhones.has(p))) {
        const id = existing[k].id;
        found = { draftIndex: i, existingIndex: k, matchOn: 'phone' };
        if (id !== undefined) found.existingId = id;
      }
    }
    // Tier 2 — email.
    for (let j = 0; !found && j < i; j++) {
      if (drafts[j].emails.some((e) => draftEmails.has(e.trim().toLowerCase()))) {
        found = { draftIndex: i, existingIndex: j, matchOn: 'email' };
      }
    }
    for (let k = 0; !found && k < existing.length; k++) {
      const emails = (existing[k].emails ?? [])
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      if (emails.some((e) => draftEmails.has(e))) {
        const id = existing[k].id;
        found = { draftIndex: i, existingIndex: k, matchOn: 'email' };
        if (id !== undefined) found.existingId = id;
      }
    }
    // Tier 3 — name (weakest signal).
    if (draftName) {
      for (let j = 0; !found && j < i; j++) {
        if (nameKey(drafts[j].fullName) === draftName) {
          found = { draftIndex: i, existingIndex: j, matchOn: 'name' };
        }
      }
      for (let k = 0; !found && k < existing.length; k++) {
        if (nameKey(existing[k].fullName) === draftName) {
          const id = existing[k].id;
          found = { draftIndex: i, existingIndex: k, matchOn: 'name' };
          if (id !== undefined) found.existingId = id;
        }
      }
    }
    if (found) matches.push(found);
  }
  return matches;
}

// ─── Export ──────────────────────────────────────────────────────────────────

const CONTACTS_CSV_HEADERS = [
  'Full Name',
  'First Name',
  'Last Name',
  'Organization',
  'Title',
  'Email',
  'Email 2',
  'Phone',
  'Phone 2',
  'Address',
  'Note',
  'URL',
];

/** Serialise drafts back to RFC-4180 CSV (CRLF rows, quotes doubled inside
 * quoted fields). Phone columns carry the ORIGINAL strings so a round trip
 * never loses what the user typed. */
export function draftsToCsv(drafts: ContactDraft[]): string {
  const lines: string[] = [CONTACTS_CSV_HEADERS.join(',')];
  for (const d of drafts) {
    const cells = [
      d.fullName,
      d.firstName ?? '',
      d.lastName ?? '',
      d.organization ?? '',
      d.title ?? '',
      d.emails[0] ?? '',
      d.emails[1] ?? '',
      d.phones[0]?.original ?? '',
      d.phones[1]?.original ?? '',
      d.address ?? '',
      d.note ?? '',
      d.url ?? '',
    ];
    lines.push(cells.map((c) => csvField(c)).join(','));
  }
  return lines.join('\r\n');
}

/** Serialise drafts to VERSION:3.0 vCards (CRLF line endings, every card
 * terminated by END:VCARD + CRLF). N is derived from firstName/lastName,
 * falling back to a whitespace split of the full name. */
export function draftsToVCard(drafts: ContactDraft[]): string {
  const out: string[] = [];
  for (const d of drafts) {
    const fullName = d.fullName || [d.firstName, d.lastName].filter(Boolean).join(' ');
    let firstName = d.firstName ?? '';
    let lastName = d.lastName ?? '';
    if ((!firstName || !lastName) && fullName.trim()) {
      const parts = fullName.trim().split(/\s+/);
      if (!firstName && parts.length) firstName = parts[0] ?? '';
      if (!lastName && parts.length > 1) lastName = parts[parts.length - 1] ?? '';
    }
    const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0'];
    lines.push(`N:${escapeVCardText(lastName)};${escapeVCardText(firstName)};;;`);
    lines.push(`FN:${escapeVCardText(fullName)}`);
    if (d.organization) lines.push(`ORG:${escapeVCardText(d.organization)}`);
    if (d.title) lines.push(`TITLE:${escapeVCardText(d.title)}`);
    for (const p of d.phones) {
      const value = p.normalized || p.original;
      if (!value) continue;
      lines.push(`TEL;TYPE=VOICE:${escapeVCardText(value)}`);
    }
    for (const e of d.emails) {
      if (!e) continue;
      lines.push(`EMAIL:${escapeVCardText(e)}`);
    }
    if (d.address) {
      // ADR = PO Box;Extended;Street;Locality;Region;Postal;Country — we only
      // have a flat string, so park the whole address in the street slot.
      lines.push(`ADR:;;${escapeVCardText(d.address)};;;;`);
    }
    if (d.note) lines.push(`NOTE:${escapeVCardText(d.note)}`);
    if (d.url) lines.push(`URL:${escapeVCardText(d.url)}`);
    lines.push('END:VCARD');
    out.push(lines.join('\r\n') + '\r\n');
  }
  return out.join('');
}

/** Downloadable starter CSV: the standard contacts header plus one clearly
 * sample Nigerian row. Parses clean through parseCsvContacts +
 * mapRowsToDrafts with zero issues. */
export const CONTACTS_CSV_TEMPLATE: string = [
  CONTACTS_CSV_HEADERS.join(','),
  'Adaeze Obi,Adaeze,Obi,Sample Estates & Lettings,Tenant,adaeze@example.com,,+234 801 234 5678,,"12 Marina Street, Lagos Island",Sample contact - delete me before importing,',
].join('\r\n');

// ─── Import report ───────────────────────────────────────────────────────────

/** Human-readable multi-line summary: 'Imported 12 contacts (10 created,
 * 1 updated, 1 skipped, 0 failed)' plus a bulleted issue list when any. */
export function buildImportReport(
  created: number,
  updated: number,
  skipped: number,
  failed: number,
  issues: string[],
): string {
  const total = created + updated + skipped + failed;
  const head = `Imported ${total} contacts (${created} created, ${updated} updated, ${skipped} skipped, ${failed} failed)`;
  if (!issues.length) return head;
  return `${head}\n\nIssues:\n${issues.map((issue) => `• ${issue}`).join('\n')}`;
}
