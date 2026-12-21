/**
 * legal/procedural/caption.ts — the CAUSE-TITLE / MOTION-CAPTION composer
 * (DraftPro caption engine round 1, 2026-12-21).
 *
 * The caption is composed from the STRUCTURED party model (parties.ts), never
 * assembled from template strings with the parties already typed in. It knows
 * the difference between:
 *
 *   • a substantive cause title (existing parties only);
 *   • a joinder application's caption (existing parties in their substantive
 *     positions + the proposed party under its OWN section — a proposed party
 *     is never dropped into the BETWEEN group);
 *   • a third-party notice (the third party is its own section — not a
 *     defendant);
 *   • a substitution application (the proposed replacement is its own section
 *     — substitution is not addition);
 *   • estate proceedings (the deceased, the estate and the representative are
 *     distinct).
 *
 * THE OUTPUT IS STRUCTURED, NOT A PICTURE OF A CAPTION:
 *   composeCaption returns caption ELEMENTS plus HTML that inserts as REAL
 *   DraftPro nodes — the existing `partyRow` blocks (name | uniform dotted
 *   leader | designation, exported to Word as a right-tab + dot-leader
 *   paragraph) and `legalPartiesGroup` braces. No typed dot strings, no
 *   fragile character braces, no images. Qualifying descriptions are set with
 *   the treatment counsel chooses — including GENUINE superscript/subscript
 *   marks (never Unicode lookalikes) — and remain editable text.
 *
 * The composer also refuses to be confidently wrong: where the procedural
 * context is ambiguous it returns a NOTE for counsel instead of a guess.
 */
import { PartyEntry, ProceduralRole, labelFor, pluralLabel, isExistingParty } from './parties';

// ─── Spec ───────────────────────────────────────────────────────────────────

export type CaptionContext =
    | 'substantive'
    | 'joinder-application'
    | 'third-party-notice'
    | 'substitution-application'
    | 'estate';

export interface CaptionSide {
    /** The side's designation ("CLAIMANT", "DEFENDANT", "APPLICANT", …). */
    label: string;
    parties: PartyEntry[];
    /** Group-label override (e.g. "1ST – 5TH CLAIMANTS"). Derived when absent. */
    groupLabel?: string;
}

export interface CaptionSection {
    /** Centered section label ("PARTY SEEKING TO BE JOINED", "THIRD PARTY"…). */
    label: string;
    parties: PartyEntry[];
    designation?: string;
}

export interface CaptionSpec {
    courtLine?: string;
    division?: string;
    suitNumber?: string;
    /** e.g. "BETWEEN" — omitted for estate/lawyer-administration captions. */
    intro?: string;
    sides: CaptionSide[];
    context: CaptionContext;
    proposedSection?: CaptionSection;
    thirdPartySection?: CaptionSection;
    substitutionSection?: CaptionSection;
    estateLines?: string[];
    /** Number parties inside a group (default: true when a side has 2+). */
    numberParties?: boolean;
}

// ─── Elements ───────────────────────────────────────────────────────────────

export type CaptionElement =
    | { kind: 'line'; text: string; align: 'center' | 'left'; bold?: boolean }
    | { kind: 'section-label'; text: string }
    | { kind: 'party-row'; nameHtml: string; designation: string }
    | { kind: 'separate-line'; text: string; partyName: string }
    | { kind: 'group'; label: string; rows: Array<{ nameHtml: string; designation: string }> };

export interface ComposedCaption {
    elements: CaptionElement[];
    /** Counsel-facing guidance — never inserted into the document. */
    notes: string[];
    /** HTML that inserts as real DraftPro nodes (partyRow / groups / marks). */
    html: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const esc = (s: string) =>
    String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

const ORDINALS = ['1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH', '9TH', '10TH'];
const ordinal = (n: number) => ORDINALS[n - 1] || `${n}TH`;

/** The description as counsel's chosen typography — real marks, no lookalikes. */
function descriptionHtml(entry: PartyEntry): string {
    const d = (entry.description || '').trim();
    if (!d) return '';
    switch (entry.treatment || 'parenthetical') {
        case 'bracketed': return ` [${esc(d)}]`;
        case 'superscript': return `<sup>${esc(d)}</sup>`;
        case 'subscript': return `<sub>${esc(d)}</sub>`;
        case 'plain': return ` ${esc(d)}`;
        case 'separate-line': return '';
        case 'parenthetical':
        default: return ` (${esc(d)})`;
    }
}

const PARTY_ROW_STYLE =
    'display:flex;align-items:baseline;gap:10px;margin:0 0 0.35em 0;break-inside:avoid;';
const LEADER_SPAN =
    '<span aria-hidden="true" style="flex:1 1 auto;border-bottom:1.5pt dotted #111;transform:translateY(-0.22em);min-width:2em;"></span>';
const DESIGNATION_SPAN = (d: string) =>
    `<span style="white-space:nowrap;font-variant:all-small-caps;letter-spacing:0.06em;">${esc(d)}</span>`;

function partyRowHtml(nameHtml: string, designation: string): string {
    return `<div data-type="party-row" data-designation="${esc(designation)}" style="${PARTY_ROW_STYLE}"><span style="white-space:normal;">${nameHtml}</span>${LEADER_SPAN}${DESIGNATION_SPAN(designation)}</div>`;
}

/** The designation a party row shows, honouring an explicit override. */
function designationOf(entry: PartyEntry, sideLabel?: string): string {
    if (entry.designation) return entry.designation;
    if (sideLabel) return sideLabel;
    return labelFor(entry.role as ProceduralRole);
}

/** A range label for a grouped side: "1ST – 5TH CLAIMANTS". */
function groupLabelFor(side: CaptionSide, count: number): string {
    if (side.groupLabel) return side.groupLabel;
    const base = side.label || pluralLabel((side.parties[0]?.role || 'claimant') as ProceduralRole);
    if (count <= 1) return base;
    return `${ordinal(1)} \u2013 ${ordinal(count)} ${base}`;
}

// ─── The composer ───────────────────────────────────────────────────────────

export function composeCaption(spec: CaptionSpec): ComposedCaption {
    const elements: CaptionElement[] = [];
    const notes: string[] = [];
    const numberParties = spec.numberParties !== false;

    // ── Court / division / suit number ──
    if (spec.courtLine) elements.push({ kind: 'line', text: spec.courtLine, align: 'center', bold: true });
    if (spec.division) elements.push({ kind: 'line', text: `(${spec.division} DIVISION)`, align: 'center' });
    if (spec.suitNumber) elements.push({ kind: 'line', text: spec.suitNumber, align: 'center' });
    for (const line of spec.estateLines || []) {
        elements.push({ kind: 'line', text: line, align: 'center', bold: true });
    }
    if (spec.intro) elements.push({ kind: 'line', text: spec.intro, align: 'center', bold: true });

    // ── Substantive sides ──
    const renderSide = (side: CaptionSide) => {
        const parties = side.parties.filter((p) => isExistingParty(p) || p.status === 'intervener' || p.status === 'third-party-joined');
        if (parties.length === 0) return;
        if (parties.length === 1) {
            const p = parties[0];
            const nameHtml = `${esc(p.name)}${descriptionHtml(p)}`;
            elements.push({ kind: 'party-row', nameHtml, designation: designationOf(p, side.label) });
            if (p.treatment === 'separate-line' && p.description) {
                elements.push({ kind: 'separate-line', text: p.description, partyName: p.name });
            }
            return;
        }
        const rows = parties.map((p, i) => {
            const numbered = numberParties ? `${ordinal(i + 1)}. ` : '';
            return { nameHtml: `${numbered}${esc(p.name)}${descriptionHtml(p)}`, designation: designationOf(p) };
        });
        elements.push({
            kind: 'group',
            label: groupLabelFor(side, parties.length),
            rows,
        });
        for (const p of parties) {
            if (p.treatment === 'separate-line' && p.description) {
                elements.push({ kind: 'separate-line', text: p.description, partyName: p.name });
            }
        }
    };

    for (const side of spec.sides || []) renderSide(side);

    // ── Context sections ──
    if (spec.proposedSection && spec.proposedSection.parties.length > 0) {
        elements.push({ kind: 'section-label', text: spec.proposedSection.label || 'PARTY SEEKING TO BE JOINED' });
        for (const p of spec.proposedSection.parties) {
            const designation = spec.proposedSection.designation
                || p.designation
                || (p.role === 'proposed-claimant' ? 'PROPOSED CLAIMANT'
                    : p.role === 'proposed-third-party' ? 'PROPOSED THIRD PARTY'
                        : 'PROPOSED DEFENDANT');
            elements.push({ kind: 'party-row', nameHtml: `${esc(p.name)}${descriptionHtml(p)}`, designation });
            if (p.treatment === 'separate-line' && p.description) {
                elements.push({ kind: 'separate-line', text: p.description, partyName: p.name });
            }
        }
        notes.push(
            'The proposed party is set out in the MOTION caption under its own heading only. It has deliberately NOT been added to the substantive BETWEEN group: filing the application does not make them a party. If the application is granted, compose a fresh substantive cause title with the joined party in the position the order authorises.',
        );
    }

    if (spec.thirdPartySection && spec.thirdPartySection.parties.length > 0) {
        elements.push({ kind: 'section-label', text: spec.thirdPartySection.label || 'THIRD PARTY' });
        for (const p of spec.thirdPartySection.parties) {
            elements.push({ kind: 'party-row', nameHtml: `${esc(p.name)}${descriptionHtml(p)}`, designation: p.designation || 'THIRD PARTY' });
        }
        notes.push(
            'A third party stands in a distinct procedural relationship to the defendant who brought them in — they are neither a defendant nor a joined claimant. Keep the notice\u2019s caption separate from the substantive cause title.',
        );
    }

    if (spec.substitutionSection && spec.substitutionSection.parties.length > 0) {
        elements.push({ kind: 'section-label', text: spec.substitutionSection.label || 'PERSON SOUGHT TO BE SUBSTITUTED' });
        for (const p of spec.substitutionSection.parties) {
            elements.push({ kind: 'party-row', nameHtml: `${esc(p.name)}${descriptionHtml(p)}`, designation: p.designation || 'PROPOSED SUBSTITUTE' });
        }
        notes.push(
            'The proposed replacement is shown under its own heading. Substitution REPLACES the party in the same procedural position — it is not an additional party, and the replaced party remains of record until the order.',
        );
    }

    // ── Guard notes ──
    const substantiveParties = (spec.sides || []).flatMap((s) => s.parties);
    const nonExisting = substantiveParties.filter((p) => !isExistingParty(p) && p.status !== 'intervener' && p.status !== 'third-party-joined');
    if (nonExisting.length > 0) {
        notes.push(
            `Warning: ${nonExisting.map((p) => p.name).join(', ')} ${nonExisting.length === 1 ? 'is' : 'are'} not existing parties but appear among the substantive sides. Confirm with counsel before filing — a proposed party must not appear in the substantive cause title unless the joinder/substitution has been granted.`,
        );
    }
    if (spec.context === 'estate' && !(spec.estateLines || []).length) {
        notes.push('An estate caption usually carries an "IN THE ESTATE OF THE LATE …" line above the parties — none was supplied. Confirm how counsel wants the estate identified.');
    }

    // ── HTML ──
    const html = elements.map((el) => {
        switch (el.kind) {
            case 'line':
                return `<p style="text-align:${el.align};margin:0 0 0.4em 0;${el.bold ? 'font-weight:700;' : ''}">${esc(el.text)}</p>`;
            case 'section-label':
                return `<p style="text-align:center;margin:0.8em 0 0.4em 0;font-weight:700;">${esc(el.text)}</p>`;
            case 'party-row':
                return partyRowHtml(el.nameHtml, el.designation);
            case 'separate-line':
                return `<p style="margin:0 0 0.35em 2.5em;">${esc(el.text)}</p>`;
            case 'group': {
                const rows = el.rows.map((r) => partyRowHtml(r.nameHtml, r.designation)).join('');
                return `<div data-type="legal-parties-group" data-label="${esc(el.label)}">${rows}</div>`;
            }
            default:
                return '';
        }
    }).join('');

    return { elements, notes, html };
}
