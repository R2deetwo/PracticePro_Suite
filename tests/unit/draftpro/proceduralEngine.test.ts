/**
 * proceduralEngine.test.ts — the structured PARTY + PROCEDURAL STATUS model,
 * the event/transition engine, the caption composer and the jurisdiction-aware
 * basis lookup (src/legal/procedural/*, 2026-12-21).
 *
 * The fixtures follow the acceptance list in the owner's brief: representative
 * proceedings, estate matters, a PENDING joinder application, a granted one, a
 * refused one, a grant with modifications, third-party proceedings,
 * substitution following death, continuation, correction of names, persons
 * under legal disability, and long multiline descriptions — plus the
 * jurisdictional-separation rule (a Lagos rule never silently applies to the
 * Federal High Court).
 *
 * The invariants that matter legally:
 *   • filing ≠ granted — a pending application never alters the composition;
 *   • a refused application leaves the substantive structure untouched;
 *   • a grant with modifications applies the ORDERED role, not the asked-for one;
 *   • substitution REPLACES (the replaced party leaves) — never an addition;
 *   • a third party keeps a distinct procedural identity;
 *   • the engine never invents a personal representative, an order or a date;
 *   • history is append-only (the record is an audit trail, not an overwrite).
 */
import { describe, it, expect } from 'vitest';
import {
    applyProceduralEvent,
    isExistingParty,
    labelFor,
    type PartyRecord,
    type PartyEntry,
} from '../../../src/legal/procedural/parties';
import { composeCaption, type CaptionSpec } from '../../../src/legal/procedural/caption';
import { proceduralBasis, COURT_PROFILES, VERIFIED_PROVISIONS } from '../../../src/legal/procedural/jurisdiction';

// ─── Fixtures ───────────────────────────────────────────────────────────────

const CLETUS: PartyEntry = {
    id: 'p_cletus',
    name: 'Mr. Cletus Sixtus',
    role: 'claimant',
    status: 'existing',
    capacity: 'individual',
    description: 'for himself and on behalf of the Members of the Hospital Management Board Cooperative',
    treatment: 'parenthetical',
};

const HMB: PartyEntry = {
    id: 'p_hmb',
    name: 'Hospital Management Board',
    role: 'defendant',
    status: 'existing',
    capacity: 'unspecified',
};

const baseRecord = (parties: PartyEntry[] = [CLETUS, HMB]): PartyRecord => ({ parties, history: [] });

const PROPOSED = {
    name: 'Lagos State Health Service Commission',
    role: 'proposed-defendant' as const,
    capacity: 'unspecified' as const,
};

// ─── The transition engine ──────────────────────────────────────────────────

describe('procedural engine — joinder lifecycle', () => {
    it('filing a joinder application does NOT alter the substantive party structure', () => {
        const before = baseRecord();
        const { record, actions, warnings } = applyProceduralEvent(before, {
            type: 'joinder-application-filed',
            proposed: PROPOSED,
            reference: 'MOTION NO: ID/5678/2026',
        });
        // The two existing parties are untouched; the applicant is a PROPOSED party.
        expect(record.parties.filter((p) => isExistingParty(p))).toHaveLength(2);
        const applied = record.parties.find((p) => p.name === PROPOSED.name)!;
        expect(applied.status).toBe('seeking-joinder');
        expect(isExistingParty(applied)).toBe(false);
        // The engine says so explicitly.
        expect(warnings.some((w) => w.detail.includes('must not change while the application is pending'))).toBe(true);
        expect(actions.length).toBeGreaterThan(0);
        // History records the event.
        expect(record.history.at(-1)?.resultingStatus).toBe('seeking-joinder');
        // The input was not mutated (append-only model).
        expect(before.parties).toHaveLength(2);
    });

    it('a joinder grant makes the proposed party EXISTING in the position sought', () => {
        const pending = applyProceduralEvent(baseRecord(), { type: 'joinder-application-filed', proposed: PROPOSED }).record;
        const { record, actions } = applyProceduralEvent(pending, {
            type: 'joinder-granted',
            reference: 'Order of 12 February 2026',
        });
        const joined = record.parties.find((p) => p.name === PROPOSED.name)!;
        expect(joined.status).toBe('existing');
        expect(joined.role).toBe('proposed-defendant');
        const kinds = actions.map((a) => a.kind);
        expect(kinds).toContain('amend-cause-title');
        expect(kinds).toContain('amend-pleadings');
        expect(kinds).toContain('serve-amended-process');
        expect(kinds).toContain('appearance-required');
        expect(actions.some((a) => a.detail.includes('ONLY to the extent the order directs'))).toBe(true);
        expect(record.history.at(-1)?.resultingStatus).toBe('existing');
    });

    it('a grant WITH MODIFICATIONS applies the ordered role, not the asked-for one', () => {
        const pending = applyProceduralEvent(baseRecord(), { type: 'joinder-application-filed', proposed: PROPOSED }).record;
        const { record } = applyProceduralEvent(pending, {
            type: 'joinder-granted-with-modifications',
            orderedRole: 'claimant',
            reference: 'Order: joined as 2nd Claimant',
        });
        const joined = record.parties.find((p) => p.name === PROPOSED.name)!;
        expect(joined.role).toBe('claimant');
        expect(labelFor(joined.role)).toBe('CLAIMANT');
    });

    it('a refused application leaves the substantive structure UNCHANGED', () => {
        const pending = applyProceduralEvent(baseRecord(), { type: 'joinder-application-filed', proposed: PROPOSED }).record;
        const { record, actions, warnings } = applyProceduralEvent(pending, { type: 'joinder-refused' });
        expect(record.parties.filter((p) => isExistingParty(p))).toHaveLength(2);
        const applied = record.parties.find((p) => p.name === PROPOSED.name)!;
        expect(isExistingParty(applied)).toBe(false);
        expect(warnings.some((w) => w.detail.includes('must NOT appear in the substantive cause title'))).toBe(true);
        expect(actions[0].kind).toBe('record-outcome');
    });

    it('a joinder grant with no proposed party and no pending application throws', () => {
        expect(() => applyProceduralEvent(baseRecord(), { type: 'joinder-granted' }))
            .toThrow(/must identify the joined party/);
    });

    it('filing a joinder application FOR AN EXISTING PARTY throws', () => {
        expect(() => applyProceduralEvent(baseRecord(), { type: 'joinder-application-filed', proposed: { name: HMB.name } }))
            .toThrow(/already an existing party/);
    });
});

describe('procedural engine — third-party proceedings keep their own identity', () => {
    it('a third party is a THIRD PARTY — never a defendant, never a joined party', () => {
        const { record, warnings } = applyProceduralEvent(baseRecord(), {
            type: 'third-party-notice-issued',
            proposed: { name: 'Acme Suppliers Ltd' },
        });
        const tp = record.parties.find((p) => p.name === 'Acme Suppliers Ltd')!;
        expect(tp.status).toBe('third-party-proposed');
        expect(tp.role).toBe('third-party');
        expect(tp.designation).toBe('THIRD PARTY');
        expect(warnings.some((w) => w.detail.includes('not a defendant, and not a joined party'))).toBe(true);
        // The substantive title is unchanged.
        expect(record.parties.filter((p) => isExistingParty(p))).toHaveLength(2);

        const joined = applyProceduralEvent(record, { type: 'third-party-joined' }).record;
        expect(joined.parties.find((p) => p.name === 'Acme Suppliers Ltd')!.status).toBe('third-party-joined');
        expect(labelFor('third-party')).toBe('THIRD PARTY');
    });
});

describe('procedural engine — substitution is replacement, never addition', () => {
    it('substitution REPLACES the party in the same position; the replaced party leaves', () => {
        const filed = applyProceduralEvent(baseRecord(), {
            type: 'substitution-application-filed',
            replacedPartyId: HMB.id,
            proposed: { name: 'Lagos State Ministry of Health' },
        }).record;
        // The replaced party remains of record while the application is pending.
        expect(filed.parties.find((p) => p.id === HMB.id)!.status).toBe('existing');
        expect(filed.parties.find((p) => p.name === 'Lagos State Ministry of Health')!.status).toBe('proposed');

        const { record, actions } = applyProceduralEvent(filed, {
            type: 'substitution-ordered',
            replacedPartyId: HMB.id,
            reference: 'Order of 3 March 2026',
        });
        expect(record.parties.find((p) => p.id === HMB.id)!.status).toBe('removed');
        const replacement = record.parties.find((p) => p.name === 'Lagos State Ministry of Health')!;
        expect(replacement.status).toBe('substituted');
        expect(replacement.role).toBe('defendant'); // the SAME procedural position
        expect(actions.some((a) => a.detail.includes('substitution — not an additional party'))).toBe(true);
        // History keeps BOTH parties.
        expect(record.history.at(-1)?.subject).toContain('substituted for Hospital Management Board');
    });
});

describe('procedural engine — death, estates and continuation', () => {
    const ESTATE_BASE: PartyEntry[] = [
        { id: 'p_deceased', name: 'Chief John Alabi', role: 'claimant', status: 'existing', capacity: 'individual' },
        HMB,
    ];

    it('a death is recorded and flagged — the engine invents NO representative', () => {
        const { record, actions, warnings } = applyProceduralEvent({ parties: ESTATE_BASE, history: [] }, {
            type: 'party-died',
            partyId: 'p_deceased',
            reference: 'Death certificate exhibited to the affidavit',
        });
        expect(record.parties.find((p) => p.id === 'p_deceased')!.status).toBe('deceased');
        expect(actions[0].kind).toBe('confirm-continuation-procedure');
        expect(warnings.some((w) => w.detail.includes('has NOT created a personal representative'))).toBe(true);
        // Nothing else changed.
        expect(record.parties.filter((p) => isExistingParty(p))).toHaveLength(1);
    });

    it('continuation by a personal representative keeps the deceased, the estate and the representative distinct', () => {
        const died = applyProceduralEvent({ parties: ESTATE_BASE, history: [] }, { type: 'party-died', partyId: 'p_deceased' }).record;
        const { record, actions } = applyProceduralEvent(died, {
            type: 'proceedings-continued-by-representative',
            replacedPartyId: 'p_deceased',
            proposed: { name: 'Mrs. Funke Alabi', capacity: 'personal-representative' },
            reference: 'Letters of Administration exhibited',
        });
        const rep = record.parties.find((p) => p.name === 'Mrs. Funke Alabi')!;
        expect(rep.status).toBe('substituted');
        expect(rep.role).toBe('claimant'); // the SAME position the deceased held
        expect(rep.description).toBe('as Personal Representative of the Estate of the Late Chief John Alabi');
        expect(record.parties.find((p) => p.id === 'p_deceased')!.status).toBe('removed');
        expect(actions.some((a) => a.detail.includes('matches the grant of probate/letters of administration'))).toBe(true);
        // Counsel chose the administrator wording — the engine honours it verbatim.
        const admin = applyProceduralEvent(died, {
            type: 'proceedings-continued-by-representative',
            replacedPartyId: 'p_deceased',
            proposed: { name: 'Mrs. Funke Alabi', capacity: 'administrator' },
        }).record;
        expect(admin.parties.find((p) => p.name === 'Mrs. Funke Alabi')!.description)
            .toBe('as Administrator of the Estate of the Late Chief John Alabi');
    });

    it('an executor description supplied by counsel is preserved VERBATIM', () => {
        const died = applyProceduralEvent({ parties: ESTATE_BASE, history: [] }, { type: 'party-died', partyId: 'p_deceased' }).record;
        const { record } = applyProceduralEvent(died, {
            type: 'proceedings-continued-by-representative',
            replacedPartyId: 'p_deceased',
            proposed: { name: 'Barr. Ada Okafor', capacity: 'executor', description: 'as Executor of the Estate of the Late Chief John Alabi' },
        });
        expect(record.parties.find((p) => p.name === 'Barr. Ada Okafor')!.description)
            .toBe('as Executor of the Estate of the Late Chief John Alabi');
    });
});

describe('procedural engine — striking out, correction, intervention, history', () => {
    it('striking out removes the party from the composition and renumbering is flagged', () => {
        const { record, actions } = applyProceduralEvent(baseRecord(), { type: 'party-struck-out', partyId: HMB.id });
        expect(record.parties.find((p) => p.id === HMB.id)!.status).toBe('struck-out');
        expect(actions.some((a) => a.detail.includes('renumber the remaining parties'))).toBe(true);
    });

    it('a NON-existing party cannot be struck out', () => {
        const withProposed = applyProceduralEvent(baseRecord(), { type: 'joinder-application-filed', proposed: PROPOSED }).record;
        const proposed = withProposed.parties.find((p) => p.name === PROPOSED.name)!;
        expect(() => applyProceduralEvent(withProposed, { type: 'party-struck-out', partyId: proposed.id }))
            .toThrow(/not an existing party/);
    });

    it('a name CORRECTION changes the description, never the identity', () => {
        const { record, actions } = applyProceduralEvent(baseRecord(), {
            type: 'description-corrected',
            partyId: HMB.id,
            proposed: { name: 'Lagos State Hospital Management Board' },
            orderedDescription: 'a body corporate established by the Hospital Management Board Law',
            reference: 'Order correcting the description',
        });
        const corrected = record.parties.find((p) => p.id === HMB.id)!;
        expect(corrected.id).toBe(HMB.id);      // same identity
        expect(corrected.name).toBe('Lagos State Hospital Management Board');
        expect(corrected.description).toContain('body corporate');
        expect(corrected.status).toBe('description-corrected');
        expect(actions.some((a) => a.detail.includes('identity is unchanged'))).toBe(true);
    });

    it('an intervener is NOT a claimant or defendant with every right of a party', () => {
        const { record, warnings } = applyProceduralEvent(baseRecord(), {
            type: 'intervention-granted',
            proposed: { name: 'Nigerian Medical Association' },
        });
        const int = record.parties.find((p) => p.name === 'Nigerian Medical Association')!;
        expect(int.status).toBe('intervener');
        expect(int.role).toBe('interested-party');
        expect(isExistingParty(int)).toBe(false);
        expect(warnings.some((w) => w.detail.includes('not automatically as a claimant or defendant'))).toBe(true);
    });

    it('history is append-only and the input record is never mutated', () => {
        const input = baseRecord();
        const snapshot = JSON.stringify(input);
        const first = applyProceduralEvent(input, { type: 'joinder-application-filed', proposed: PROPOSED }).record;
        const second = applyProceduralEvent(first, { type: 'joinder-refused' }).record;
        expect(second.history).toHaveLength(2);
        expect(second.history[0].type).toBe('joinder-application-filed');
        expect(second.history[1].type).toBe('joinder-refused');
        expect(JSON.stringify(input)).toBe(snapshot);
    });
});

// ─── The caption composer ───────────────────────────────────────────────────

const captionBase = (overrides: Partial<CaptionSpec> = {}): CaptionSpec => ({
    courtLine: 'IN THE HIGH COURT OF LAGOS STATE',
    division: 'Lagos',
    suitNumber: 'SUIT NO: ID/1234/2026',
    intro: 'BETWEEN',
    sides: [
        { label: 'CLAIMANT', parties: [CLETUS] },
        { label: 'DEFENDANT', parties: [HMB] },
    ],
    context: 'substantive',
    ...overrides,
});

describe('caption composer — substantive titles', () => {
    it('one claimant and one defendant: plain party rows, no grouping devices', () => {
        const { elements, html, notes } = composeCaption(captionBase());
        const rows = elements.filter((e) => e.kind === 'party-row');
        expect(rows).toHaveLength(2);
        expect(elements.some((e) => e.kind === 'group')).toBe(false);
        expect(html).toContain('data-type="party-row"');
        expect(html).toContain('border-bottom:1.5pt dotted');
        expect(html).not.toContain('data-type="legal-parties-group"');
        // The representative description rides the name, in parentheses.
        expect(html).toContain('(for himself and on behalf of the Members of the Hospital Management Board Cooperative)');
        expect(notes).toHaveLength(0);
    });

    it('multiple parties on a side: numbered, grouped, with a range label', () => {
        const { elements, html } = composeCaption(captionBase({
            sides: [
                { label: 'CLAIMANTS', parties: [
                    { ...CLETUS, description: undefined },
                    { id: 'p2', name: 'Mrs. Bisi Ade', role: 'claimant', status: 'existing', capacity: 'individual' },
                    { id: 'p3', name: 'Mr. Tunde Ade', role: 'claimant', status: 'existing', capacity: 'individual' },
                ] },
                { label: 'DEFENDANT', parties: [HMB] },
            ],
        }));
        const group = elements.find((e) => e.kind === 'group') as any;
        expect(group).toBeTruthy();
        expect(group.label).toBe('1ST – 3RD CLAIMANTS');
        expect(group.rows).toHaveLength(3);
        expect(group.rows[0].nameHtml.startsWith('1ST. ')).toBe(true);
        expect(group.rows[2].nameHtml.startsWith('3RD. ')).toBe(true);
        expect(html).toContain('data-type="legal-parties-group"');
    });

    it('superscript and subscript treatments are GENUINE marks, never lookalikes', () => {
        const { html } = composeCaption(captionBase({
            sides: [{ label: 'CLAIMANT', parties: [
                { ...CLETUS, description: 'for himself and for the members of the Cooperative', treatment: 'superscript' },
            ] }],
        }));
        expect(html).toContain('<sup>for himself and for the members of the Cooperative</sup>');
        expect(html).not.toMatch(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/);
        const sub = composeCaption(captionBase({
            sides: [{ label: 'CLAIMANT', parties: [{ ...CLETUS, treatment: 'subscript' }] }],
        })).html;
        expect(sub).toContain('<sub>for himself');
    });

    it('separate-line and bracketed treatments are honoured, and long descriptions survive', () => {
        const long = 'for himself and on behalf of all the members of the Hospital Management Board Cooperative Society of Lagos State, Nigeria, being the persons for whose benefit the claim is brought';
        const { elements, html } = composeCaption(captionBase({
            sides: [{ label: 'CLAIMANT', parties: [{ ...CLETUS, description: long, treatment: 'separate-line' }] }],
        }));
        expect(elements.some((e) => e.kind === 'separate-line' && e.text === long)).toBe(true);
        expect(html).toContain(long);
        const bracketed = composeCaption(captionBase({
            sides: [{ label: 'CLAIMANT', parties: [{ ...CLETUS, treatment: 'bracketed' }] }],
        })).html;
        expect(bracketed).toContain('[for himself and on behalf of');
    });

    it('estate captions carry the estate line and keep the deceased, the estate and the representative distinct', () => {
        const { html, notes } = composeCaption(captionBase({
            context: 'estate',
            estateLines: ['IN THE ESTATE OF THE LATE CHIEF JOHN ALABI'],
            sides: [
                { label: 'APPLICANT', parties: [{ id: 'p_rep', name: 'Mrs. Funke Alabi', role: 'applicant', status: 'existing', capacity: 'personal-representative', description: 'as Personal Representative of the Estate of the Late Chief John Alabi' }] },
                { label: 'RESPONDENT', parties: [HMB] },
            ],
        }));
        expect(html).toContain('IN THE ESTATE OF THE LATE CHIEF JOHN ALABI');
        expect(html).toContain('as Personal Representative of the Estate of the Late Chief John Alabi');
        // The deceased is NOT listed as a party.
        expect(html).not.toContain('Chief John Alabi was');
        expect(notes).toHaveLength(0);
    });

    it('an estate caption without an estate line is flagged, not guessed', () => {
        const { notes } = composeCaption(captionBase({ context: 'estate' }));
        expect(notes.some((n) => n.includes('IN THE ESTATE OF THE LATE'))).toBe(true);
    });
});

describe('caption composer — applications keep proposed parties OUT of the substantive title', () => {
    it('a joinder motion: existing parties in their positions + the proposed party under its own heading', () => {
        const { elements, html, notes } = composeCaption(captionBase({
            context: 'joinder-application',
            proposedSection: { label: 'PARTY SEEKING TO BE JOINED', parties: [{ ...PROPOSED, id: 'x', status: 'seeking-joinder' }] },
        }));
        // The BETWEEN group still holds exactly the two existing parties.
        const rows = elements.filter((e) => e.kind === 'party-row');
        expect(rows).toHaveLength(3); // claimant, defendant, proposed section row
        expect(html).toContain('PARTY SEEKING TO BE JOINED');
        expect(html).toContain('Lagos State Health Service Commission');
        // The proposed party's row sits AFTER the section label, not inside a group.
        const order = elements.map((e) => e.kind);
        expect(order.indexOf('section-label')).toBeLessThan(order.lastIndexOf('party-row'));
        expect(notes.some((n) => n.includes('NOT been added to the substantive BETWEEN group'))).toBe(true);
    });

    it('a NON-existing party listed among the substantive sides is flagged for counsel', () => {
        const { notes } = composeCaption(captionBase({
            sides: [
                { label: 'CLAIMANT', parties: [CLETUS] },
                { label: 'DEFENDANT', parties: [HMB, { ...PROPOSED, id: 'x', status: 'proposed' } as PartyEntry] },
            ],
        }));
        expect(notes.some((n) => n.includes('not existing parties but appear among the substantive sides'))).toBe(true);
    });

    it('a third-party notice caption keeps the third party separate from the defendants', () => {
        const { elements, html, notes } = composeCaption(captionBase({
            context: 'third-party-notice',
            thirdPartySection: { label: 'THIRD PARTY', parties: [{ id: 'tp', name: 'Acme Suppliers Ltd', role: 'third-party', status: 'third-party-proposed', capacity: 'company' }] },
        }));
        expect(html).toContain('>THIRD PARTY<');
        expect(html).toContain('Acme Suppliers Ltd');
        expect(notes.some((n) => n.includes('neither a defendant nor a joined claimant'))).toBe(true);
        const labels = elements.filter((e) => e.kind === 'section-label') as any[];
        expect(labels[0].text).toBe('THIRD PARTY');
    });

    it('a substitution caption shows the proposed replacement under its own heading', () => {
        const { html, notes } = composeCaption(captionBase({
            context: 'substitution-application',
            substitutionSection: { label: 'PERSON SOUGHT TO BE SUBSTITUTED', parties: [{ id: 's', name: 'Lagos State Ministry of Health', role: 'proposed-defendant', status: 'proposed', capacity: 'unspecified' }] },
        }));
        expect(html).toContain('PERSON SOUGHT TO BE SUBSTITUTED');
        expect(notes.some((n) => n.includes('Substitution REPLACES the party'))).toBe(true);
    });
});

// ─── Jurisdiction-aware basis ───────────────────────────────────────────────

describe('jurisdiction — the engine never cites an unverified provision', () => {
    it('the Lagos HC profile identifies the instrument but does NOT invent order numbers', () => {
        const basis = proceduralBasis('lagos-hc', 'joinder');
        expect(basis.instrument).toContain('High Court of Lagos State (Civil Procedure) Rules 2019');
        expect(basis.verified).toBe('unverified');
        expect(basis.provision).toBeUndefined();
        expect(basis.counselNote).toContain('Confirm the governing provision');
    });

    it('jurisdictional separation: a Lagos rule is never applied to the Federal High Court', () => {
        const fhc = proceduralBasis('federal-hc', 'joinder');
        expect(fhc.court).toBe('Federal High Court of Nigeria');
        expect(fhc.instrument).not.toContain('Lagos');
        expect(fhc.counselNote).toContain('DO NOT apply');
        const nicn = proceduralBasis('nicn', 'substitution');
        expect(nicn.instrument).toContain('NICN');
    });

    it('an unknown court is refused, not guessed', () => {
        const basis = proceduralBasis('some-unknown-court', 'joinder');
        expect(basis.verified).toBe('unverified');
        expect(basis.counselNote).toContain('No court profile is configured');
    });

    it('the VERIFIED provisions in the repository are carried with their sources (round 2: SC + FHC O.3)', () => {
        expect(VERIFIED_PROVISIONS.length).toBeGreaterThanOrEqual(4);
        expect(VERIFIED_PROVISIONS[0]).toMatchObject({
            court: 'Supreme Court of Nigeria',
            provision: 'Order 4 Rule 15',
        });
        expect(VERIFIED_PROVISIONS.some((p) => p.provision === 'Order 3 Rule 15' && p.court.includes('Federal High Court'))).toBe(true);
        expect(COURT_PROFILES['supreme-court'].verifiedProvisions.length).toBeGreaterThan(0);
    });
});
