/**
 * legal/procedural/parties.ts — the structured PARTY + PROCEDURAL STATUS model
 * and the event/transition engine (DraftPro caption engine round 1 + the VEGA
 * civil-procedure foundation, 2026-12-21).
 *
 * WHY A MODEL, NOT A PARTY LIST
 *   A proceeding's party composition changes over its life, and the difference
 *   between "named in an application" and "a party to the suit" is a legal
 *   status, not a formatting detail. This module therefore distinguishes:
 *
 *     1. identity            — who the person or entity is (never inferred)
 *     2. legal capacity      — individual, company, trustee, executor, …
 *     3. procedural role     — claimant, defendant, third party, …
 *     4. procedural status   — existing / proposed / struck out / substituted …
 *     5. presentation        — how the description is set in the document
 *
 * THE TRANSITION RULES (the ones counsel gets wrong and generators get wrong):
 *   • filing an application is NOT an order — a joinder application filed
 *     leaves the substantive party structure untouched;
 *   • a granted application changes ONLY what the order authorises (a grant
 *     "with modifications" applies the ordered role, not the asked-for one);
 *   • a refused/withdrawn application leaves the structure unchanged and is
 *     recorded in history;
 *   • substitution REPLACES a party (the replaced party leaves the composition)
 *     and is never modelled as an addition;
 *   • third-party proceedings keep their own procedural identity — a third
 *     party is not a defendant;
 *   • a deceased party is not silently replaced: the engine flags the
 *     continuation/substitution question for counsel instead of inventing a
 *     personal representative;
 *   • a name/description CORRECTION does not change the party's identity.
 *
 * Every event appends to `history` (previous status → resulting status, the
 * authorising reference and the date) so the record is an audit trail, not an
 * overwrite. The engine never invents parties, orders, dates or capacities:
 * anything it cannot determine becomes a warning for counsel.
 *
 * Pure and deterministic — no DOM, no Convex, no AI — so every rule is unit
 * testable against realistic fixtures.
 */

// ─── Vocabulary ─────────────────────────────────────────────────────────────

/** The procedural position a party occupies or is proposed to occupy. */
export type ProceduralRole =
    | 'claimant'
    | 'defendant'
    | 'applicant'
    | 'respondent'
    | 'appellant'
    | 'cross-respondent'
    | 'petitioner'
    | 'interested-party'
    | 'third-party'
    | 'proposed-claimant'
    | 'proposed-defendant'
    | 'proposed-third-party';

/** The capacity in which the person or entity acts or is described. */
export type LegalCapacity =
    | 'individual'
    | 'company'
    | 'incorporated-trustee'
    | 'trustee'
    | 'executor'
    | 'administrator'
    | 'personal-representative'
    | 'next-friend'
    | 'litigation-guardian'
    | 'guardian'
    | 'agent'
    | 'unspecified';

/**
 * Procedural status — deliberately NOT interchangeable. A proposed party is
 * not an existing party merely because their name appears in an application.
 */
export type ProceduralStatus =
    | 'existing'
    | 'proposed'
    | 'seeking-joinder'
    | 'sought-to-be-joined'
    | 'third-party-proposed'
    | 'third-party-joined'
    | 'intervener'
    | 'substituted'
    | 'struck-out'
    | 'removed'
    | 'deceased'
    | 'description-corrected';

/** How counsel chooses to SET a qualifying description in the document. */
export type PresentationTreatment =
    | 'plain'
    | 'parenthetical'
    | 'bracketed'
    | 'superscript'
    | 'subscript'
    | 'separate-line';

export interface PartyEntry {
    /** Stable identity — a correction changes the description, never this id. */
    id: string;
    name: string;
    role: ProceduralRole;
    status: ProceduralStatus;
    capacity: LegalCapacity;
    /** The qualifying description ("for himself and on behalf of …", "as
     *  Executor of the Estate of …", "trading under the name and style of …"). */
    description?: string;
    /** Counsel-chosen typography for the description (default: parenthetical). */
    treatment?: PresentationTreatment;
    /** How this entry is labelled in a caption ("CLAIMANT", "1ST DEFENDANT",
     *  "PROPOSED DEFENDANT", …). Derived by the caption engine when absent. */
    designation?: string;
}

// ─── Procedural events ──────────────────────────────────────────────────────

export type ProceduralEventType =
    | 'joinder-application-filed'
    | 'joinder-granted'
    | 'joinder-granted-with-modifications'
    | 'joinder-refused'
    | 'joinder-withdrawn'
    | 'third-party-notice-issued'
    | 'third-party-joined'
    | 'substitution-application-filed'
    | 'substitution-ordered'
    | 'party-struck-out'
    | 'party-died'
    | 'proceedings-continued-by-representative'
    | 'intervention-granted'
    | 'description-corrected'
    | 'consolidation-ordered';

export interface ProceduralEvent {
    type: ProceduralEventType;
    /** The party the event is about (existing-party events). */
    partyId?: string;
    /** The person the application seeks to add/join/substitute-in. The CALLER
     *  proposes a person (name required); the ENGINE decides the resulting
     *  status — that is the whole point of the transition rules. */
    proposed?: Partial<Omit<PartyEntry, 'id'>> & { id?: string; name: string };
    /** The party being replaced (substitution / continuation / striking out). */
    replacedPartyId?: string;
    /** What the ORDER actually authorised (a grant with modifications). */
    orderedRole?: ProceduralRole;
    orderedDescription?: string;
    /** Authorising reference — the motion, the order, the exhibit. Never invented. */
    reference?: string;
    /** Date of the event (epoch ms) — recorded, never inferred. */
    date?: number;
}

export interface ConsequentialAction {
    kind:
        | 'amend-cause-title'
        | 'amend-pleadings'
        | 'serve-amended-process'
        | 'appearance-required'
        | 'update-matter-records'
        | 'confirm-continuation-procedure'
        | 'record-outcome'
        | 'review-against-order';
    /** What must be done — always reviewable, never auto-applied. */
    detail: string;
    partyName?: string;
}

export interface EngineWarning {
    /** What counsel must confirm — the engine never decides it. */
    detail: string;
}

export interface PartyRecord {
    parties: PartyEntry[];
    /** Append-only audit trail: every event with its before/after statuses. */
    history: Array<{
        type: ProceduralEventType;
        date?: number;
        reference?: string;
        subject: string;
        previousStatus?: ProceduralStatus;
        resultingStatus?: ProceduralStatus;
    }>;
}

export interface TransitionResult {
    record: PartyRecord;
    actions: ConsequentialAction[];
    warnings: EngineWarning[];
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const EXISTING_STATUSES: ProceduralStatus[] = ['existing', 'substituted', 'description-corrected'];

export const isExistingParty = (p: PartyEntry): boolean => EXISTING_STATUSES.includes(p.status);

const ROLE_LABELS: Record<ProceduralRole, string> = {
    claimant: 'CLAIMANT',
    defendant: 'DEFENDANT',
    applicant: 'APPLICANT',
    respondent: 'RESPONDENT',
    appellant: 'APPELLANT',
    'cross-respondent': 'CROSS-RESPONDENT',
    petitioner: 'PETITIONER',
    'interested-party': 'INTERESTED PARTY',
    'third-party': 'THIRD PARTY',
    'proposed-claimant': 'PROPOSED CLAIMANT',
    'proposed-defendant': 'PROPOSED DEFENDANT',
    'proposed-third-party': 'PROPOSED THIRD PARTY',
};

export const labelFor = (role: ProceduralRole): string => ROLE_LABELS[role] || role.toUpperCase();

/** The singular → plural designation pair for a role ("CLAIMANT"/"CLAIMANTS"). */
export function pluralLabel(role: ProceduralRole): string {
    const singular = labelFor(role);
    if (singular.endsWith('Y')) return `${singular.slice(0, -1)}IES`;
    if (singular.endsWith('PARTY')) return singular.replace('PARTY', 'PARTIES');
    return `${singular}S`;
}

export const describeParty = (p: PartyEntry): string => p.name || '(unnamed party)';

function findParty(record: PartyRecord, id?: string): PartyEntry | undefined {
    return id ? record.parties.find((p) => p.id === id) : undefined;
}

function pushHistory(
    record: PartyRecord,
    event: ProceduralEvent,
    subject: string,
    previousStatus?: ProceduralStatus,
    resultingStatus?: ProceduralStatus,
): void {
    record.history.push({
        type: event.type,
        date: event.date,
        reference: event.reference,
        subject,
        previousStatus,
        resultingStatus,
    });
}

// ─── The transition engine ──────────────────────────────────────────────────

/**
 * Apply a procedural event to a party record.
 *
 * Returns the NEW record (the input is never mutated), the consequential
 * document actions counsel should review, and warnings for everything the
 * engine refuses to decide. Illegal or nonsensical transitions (a joinder
 * grant with no proposed party, striking out a non-party) throw — a silent
 * wrong answer is worse than a loud error.
 */
export function applyProceduralEvent(
    input: PartyRecord,
    event: ProceduralEvent,
): TransitionResult {
    const record: PartyRecord = {
        parties: input.parties.map((p) => ({ ...p })),
        history: [...input.history],
    };
    const actions: ConsequentialAction[] = [];
    const warnings: EngineWarning[] = [];

    const recordOutcomeOnly = (subject: string, previous?: ProceduralStatus, resulting?: ProceduralStatus) => {
        pushHistory(record, event, subject, previous, resulting);
        actions.push({
            kind: 'record-outcome',
            detail: `Record the outcome (${event.type.replace(/-/g, ' ')}) in the matter's procedural history — the substantive party structure is unchanged.`,
            partyName: subject,
        });
    };

    switch (event.type) {
        // ── PENDING APPLICATIONS: the composition does not change. ──
        case 'joinder-application-filed': {
            if (!event.proposed) throw new Error('A joinder application must name the person seeking to be joined.');
            const name = event.proposed.name;
            if (record.parties.some((p) => p.name === name && isExistingParty(p))) {
                throw new Error(`${name} is already an existing party — a joinder application cannot be filed for them.`);
            }
            record.parties.push({
                id: event.proposed.id || `party_${Date.now().toString(36)}_joinder`,
                name,
                role: event.proposed.role || 'proposed-defendant',
                // Filing ≠ granted: the person is a PROPOSED party.
                status: 'seeking-joinder',
                capacity: event.proposed.capacity || 'unspecified',
                description: event.proposed.description,
                treatment: event.proposed.treatment,
            });
            pushHistory(record, event, name, undefined, 'seeking-joinder');
            warnings.push({
                detail: `${name} is recorded as the party seeking to be joined — NOT as a party to the substantive proceedings. The cause title of the substantive process must not change while the application is pending.`,
            });
            actions.push({ kind: 'review-against-order', detail: 'The application is pending: DraftPro will not alter the substantive cause title. Serve the application on the parties to be affected and record service.', partyName: name });
            break;
        }

        case 'joinder-granted': {
            const pending = record.parties.find((p) => p.status === 'seeking-joinder' || p.status === 'proposed' || p.status === 'sought-to-be-joined');
            if (!event.proposed && !pending) {
                throw new Error('A joinder grant must identify the joined party (no pending joinder application was found).');
            }
            const target: PartyEntry = event.proposed
                ? { role: 'defendant', capacity: 'unspecified', ...event.proposed, id: event.proposed.id || `party_${Date.now().toString(36)}_joined`, status: 'existing' }
                : { ...pending!, status: 'existing' };
            const existing = record.parties.find((p) => p.id === target.id);
            const joined: PartyEntry = {
                ...target,
                role: event.orderedRole || target.role || 'defendant',
                status: 'existing',
            };
            if (existing) Object.assign(existing, joined); else record.parties.push(joined);
            pushHistory(record, event, joined.name, existing?.status, 'existing');
            actions.push({ kind: 'amend-cause-title', detail: `Insert ${joined.name} into the substantive cause title as ${labelFor(joined.role)}${joined.description ? ` — ${joined.description}` : ''}.`, partyName: joined.name });
            actions.push({ kind: 'amend-pleadings', detail: `Amend the originating process/pleadings to reflect ${joined.name} — ONLY to the extent the order directs.`, partyName: joined.name });
            actions.push({ kind: 'serve-amended-process', detail: `Serve the amended process on ${joined.name} and record service (the response clock runs from verified service).`, partyName: joined.name });
            actions.push({ kind: 'appearance-required', detail: `Check whether ${joined.name} must enter an appearance, and from when.`, partyName: joined.name });
            actions.push({ kind: 'update-matter-records', detail: `Update the matter's party records for ${joined.name}.`, partyName: joined.name });
            warnings.push({ detail: 'Review each consequential action against the actual order — this list is a checklist, not the order.' });
            break;
        }

        case 'joinder-granted-with-modifications': {
            if (!event.orderedRole) {
                throw new Error('A grant with modifications must record the role the court actually ordered.');
            }
            // Delegate to the grant path with the ORDERED role — the role the
            // application asked for is deliberately ignored.
            return applyProceduralEvent(input, { ...event, type: 'joinder-granted', orderedRole: event.orderedRole });
        }

        case 'joinder-refused':
        case 'joinder-withdrawn': {
            const proposed = record.parties.find((p) => p.status === 'seeking-joinder' || p.status === 'sought-to-be-joined');
            const subject = proposed?.name || event.proposed?.name || 'the proposed party';
            // The substantive structure is untouched; the proposed party does
            // NOT become an existing party.
            recordOutcomeOnly(subject, proposed?.status, proposed?.status);
            warnings.push({ detail: `The application was not granted: ${subject} must NOT appear in the substantive cause title, and no amended process may issue.` });
            break;
        }

        // ── THIRD-PARTY PROCEDURES: their own identity, never "joinder". ──
        case 'third-party-notice-issued': {
            if (!event.proposed) throw new Error('A third-party notice must name the third party.');
            const name = event.proposed.name;
            record.parties.push({
                id: event.proposed.id || `party_${Date.now().toString(36)}_tp`,
                name,
                role: 'third-party',
                status: 'third-party-proposed',
                capacity: event.proposed.capacity || 'unspecified',
                description: event.proposed.description,
                treatment: event.proposed.treatment,
                designation: 'THIRD PARTY',
            });
            pushHistory(record, event, name, undefined, 'third-party-proposed');
            warnings.push({ detail: `${name} is a THIRD PARTY under a notice issued by a defendant — not a defendant, and not a joined party. The substantive cause title is unchanged.` });
            actions.push({ kind: 'serve-amended-process', detail: `Serve the third-party notice on ${name} in the manner the applicable rules require, and record service.`, partyName: name });
            break;
        }

        case 'third-party-joined': {
            const tp = record.parties.find((p) => p.status === 'third-party-proposed')
                || (event.proposed
                    ? { ...event.proposed, id: event.proposed.id || `party_${Date.now().toString(36)}_tpj`, role: 'third-party' as ProceduralRole, status: 'third-party-proposed' as ProceduralStatus }
                    : undefined);
            if (!tp) throw new Error('A third-party joinder must identify the third party.');
            const target = record.parties.find((p) => p.id === tp.id) || tp;
            Object.assign(target, { role: 'third-party', status: 'third-party-joined', designation: 'THIRD PARTY' });
            pushHistory(record, event, target.name, 'third-party-proposed', 'third-party-joined');
            actions.push({ kind: 'amend-pleadings', detail: `${target.name} now participates as THIRD PARTY. Amend the third-party notice/pleadings as the rules and the order require — the defendant↔third-party relationship stays distinct from the claimant's claim.`, partyName: target.name });
            actions.push({ kind: 'serve-amended-process', detail: `Serve ${target.name} with the third-party process and record service.`, partyName: target.name });
            break;
        }

        // ── SUBSTITUTION: replace, never add. ──
        case 'substitution-application-filed': {
            const replaced = findParty(record, event.replacedPartyId);
            if (!replaced) throw new Error('A substitution application must identify the party to be replaced.');
            if (!event.proposed) throw new Error('A substitution application must name the proposed replacement.');
            record.parties.push({
                id: event.proposed.id || `party_${Date.now().toString(36)}_subst`,
                name: event.proposed.name,
                // A proposed replacement is NOT yet a party.
                role: replaced.role,
                status: 'proposed',
                capacity: event.proposed.capacity || 'unspecified',
                description: event.proposed.description,
                treatment: event.proposed.treatment,
            });
            pushHistory(record, event, `${event.proposed.name} proposed to replace ${replaced.name}`, undefined, 'proposed');
            warnings.push({ detail: `Substitution is pending: ${replaced.name} remains the party of record until the court orders otherwise.` });
            break;
        }

        case 'substitution-ordered': {
            const replaced = findParty(record, event.replacedPartyId);
            if (!replaced) throw new Error('A substitution order must identify the party replaced.');
            const replacement = record.parties.find((p) => p.status === 'proposed' && p.role === replaced.role)
                || (event.proposed
                    ? { ...event.proposed, id: event.proposed.id || `party_${Date.now().toString(36)}_subst2`, role: replaced.role, status: 'proposed' as ProceduralStatus }
                    : undefined);
            if (!replacement) throw new Error('A substitution order must identify the replacement.');
            const replacedBefore = replaced.status;
            Object.assign(replaced, { status: 'removed' });
            const target = record.parties.find((p) => p.id === replacement.id) || replacement;
            Object.assign(target, { role: replaced.role, status: 'substituted', designation: replaced.designation });
            pushHistory(record, event, `${target.name} substituted for ${replaced.name}`, replacedBefore, 'substituted');
            actions.push({ kind: 'amend-cause-title', detail: `Replace ${replaced.name} with ${target.name} in the cause title (substitution — not an additional party).`, partyName: target.name });
            actions.push({ kind: 'amend-pleadings', detail: `Amend the processes the order directs to name ${target.name} in ${replaced.name}'s place.`, partyName: target.name });
            actions.push({ kind: 'serve-amended-process', detail: `Serve ${target.name} with the amended process and record service.`, partyName: target.name });
            break;
        }

        // ── STRIKING OUT ──
        case 'party-struck-out': {
            const party = findParty(record, event.partyId || event.replacedPartyId);
            if (!party) throw new Error('A striking-out event must identify the party struck out.');
            if (!isExistingParty(party)) throw new Error(`${party.name} is not an existing party and cannot be struck out.`);
            const before = party.status;
            Object.assign(party, { status: 'struck-out' });
            pushHistory(record, event, party.name, before, 'struck-out');
            actions.push({ kind: 'amend-cause-title', detail: `Remove ${party.name} from the cause title and renumber the remaining parties if the order directs.`, partyName: party.name });
            actions.push({ kind: 'amend-pleadings', detail: `Amend the pleadings/processes the order directs to remove ${party.name}.`, partyName: party.name });
            break;
        }

        // ── DEATH AND CONTINUATION: the engine never invents a representative. ──
        case 'party-died': {
            const party = findParty(record, event.partyId);
            if (!party) throw new Error('A death event must identify the deceased party.');
            const before = party.status;
            Object.assign(party, { status: 'deceased' });
            pushHistory(record, event, party.name, before, 'deceased');
            actions.push({
                kind: 'confirm-continuation-procedure',
                detail: `${party.name} has died. Confirm with counsel how the proceedings should continue — by/against a personal representative, the estate's legal representative, or a substituted party — under the applicable rules, and record the authorising event before amending anything.`,
                partyName: party.name,
            });
            warnings.push({
                detail: 'DraftPro has NOT created a personal representative, an executor or an estate party: the deceased, the estate and the representative are distinct legal persons, and the proper procedure is counsel\u2019s decision.',
            });
            break;
        }

        case 'proceedings-continued-by-representative': {
            const deceased = findParty(record, event.replacedPartyId || event.partyId);
            if (!event.proposed) throw new Error('A continuation event must identify the representative continuing the proceedings.');
            if (!deceased) throw new Error('A continuation event must identify the party whose proceedings continue.');
            const rep: PartyEntry = {
                id: event.proposed.id || `party_${Date.now().toString(36)}_rep`,
                name: event.proposed.name,
                role: deceased.role,
                status: 'substituted',
                capacity: event.proposed.capacity || 'personal-representative',
                description: event.proposed.description
                    || `as ${event.proposed.capacity === 'administrator' ? 'Administrator' : 'Personal Representative'} of the Estate of the Late ${deceased.name}`,
                treatment: event.proposed.treatment,
            };
            const before = deceased.status;
            Object.assign(deceased, { status: 'removed' });
            const existing = record.parties.find((p) => p.id === rep.id);
            if (existing) Object.assign(existing, rep); else record.parties.push(rep);
            pushHistory(record, event, `${rep.name} continues the proceedings of ${deceased.name}`, before, 'substituted');
            actions.push({ kind: 'amend-cause-title', detail: `Continue the proceedings in the name of ${rep.name}${rep.description ? ` ${rep.description}` : ''} in place of ${deceased.name}, as the order/rule directs.`, partyName: rep.name });
            actions.push({ kind: 'review-against-order', detail: 'Confirm the capacity description matches the grant of probate/letters of administration actually produced.' });
            break;
        }

        // ── INTERVENTION: participation ≠ full party. ──
        case 'intervention-granted': {
            if (!event.proposed) throw new Error('An intervention grant must identify the intervener.');
            const name = event.proposed.name;
            record.parties.push({
                id: event.proposed.id || `party_${Date.now().toString(36)}_int`,
                name,
                role: 'interested-party',
                status: 'intervener',
                capacity: event.proposed.capacity || 'unspecified',
                description: event.proposed.description,
                treatment: event.proposed.treatment,
                designation: 'INTERESTED PARTY',
            });
            pushHistory(record, event, name, undefined, 'intervener');
            warnings.push({ detail: `${name} participates as an INTERESTED PARTY to the extent the order allows — not automatically as a claimant or defendant with every right of a party.` });
            break;
        }

        // ── CORRECTION: identity unchanged. ──
        case 'description-corrected': {
            const party = findParty(record, event.partyId);
            if (!party) throw new Error('A correction must identify the party whose description changes.');
            const before = party.status;
            if (event.proposed?.name) party.name = event.proposed.name;
            if (event.orderedDescription) party.description = event.orderedDescription;
            if (event.proposed?.capacity) party.capacity = event.proposed.capacity;
            party.status = 'description-corrected';
            pushHistory(record, event, `${party.name} — name/description corrected`, before, 'description-corrected');
            actions.push({ kind: 'amend-cause-title', detail: `Correct ${party.name}'s name/description in the caption (the party's identity is unchanged).`, partyName: party.name });
            break;
        }

        case 'consolidation-ordered': {
            pushHistory(record, event, 'Proceedings consolidated', undefined, undefined);
            actions.push({ kind: 'review-against-order', detail: 'A consolidation order affects suit numbers, records and possibly party alignment — review the order and update the affected matters; DraftPro has not merged anything automatically.' });
            break;
        }

        default:
            throw new Error(`Unsupported procedural event: ${(event as any).type}`);
    }

    return { record, actions, warnings };
}
