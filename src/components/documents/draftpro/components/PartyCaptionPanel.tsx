/**
 * PartyCaptionPanel — the CAUSE-TITLE / PARTY-COMPOSITION side panel
 * (DraftPro caption engine round 1, 2026-12-21).
 *
 * What counsel can do here, in one compact surface:
 *   1. BUILD the party composition: identity, capacity, procedural role,
 *      qualifying description and its typographical treatment — or record a
 *      PROCEDURAL EVENT (joinder filed / granted / refused, third-party notice,
 *      substitution, death, continuation, correction) and let the transition
 *      engine (legal/procedural/parties.ts) keep the statuses honest.
 *   2. COMPOSE the caption for the document's context: a substantive cause
 *      title, a joinder motion (existing parties in their positions + the
 *      proposed party under its own heading), a third-party notice, a
 *      substitution application, or an estate caption — via
 *      legal/procedural/caption.ts, which composes REAL DraftPro nodes
 *      (partyRow dotted-leader rows, party groups, genuine sup/sub marks).
 *   3. INSERT the composed caption at the cursor. DraftPro never overwrites a
 *      filed or approved document: insertion is an explicit counsel action.
 *   4. SEE the consequences of a recorded order as a REVIEWABLE CHECKLIST —
 *      cause title, pleadings, service, appearance, records — with the
 *      engine's warnings (a pending application changes nothing; a refused
 *      application changes nothing; a death invents no representative).
 *
 * Everything structured comes from the pure modules; this panel only renders
 * forms and results. Counsel's judgment stays with counsel.
 */
import React from 'react';
import type { Editor } from '@tiptap/core';
import { Button, Input, Select } from '../../../ui';
import {
    applyProceduralEvent,
    isExistingParty,
    labelFor,
    pluralLabel,
    type PartyEntry,
    type PartyRecord,
    type ProceduralEventType,
    type ProceduralRole,
    type LegalCapacity,
    type PresentationTreatment,
} from '../../../../legal/procedural/parties';
import { composeCaption, type CaptionContext, type CaptionSpec } from '../../../../legal/procedural/caption';
import { COURT_PROFILES, proceduralBasis, type PartyProcedure } from '../../../../legal/procedural/jurisdiction';

const CLAIMANT_SIDE_ROLES: ProceduralRole[] = ['claimant', 'applicant', 'petitioner', 'appellant'];
const DEFENDANT_SIDE_ROLES: ProceduralRole[] = ['defendant', 'respondent', 'cross-respondent'];

const ROLE_OPTIONS: Array<{ value: ProceduralRole; label: string }> = [
    { value: 'claimant', label: 'Claimant' },
    { value: 'defendant', label: 'Defendant' },
    { value: 'applicant', label: 'Applicant' },
    { value: 'respondent', label: 'Respondent' },
    { value: 'appellant', label: 'Appellant' },
    { value: 'petitioner', label: 'Petitioner' },
    { value: 'interested-party', label: 'Interested party' },
    { value: 'third-party', label: 'Third party' },
    { value: 'proposed-claimant', label: 'Proposed claimant' },
    { value: 'proposed-defendant', label: 'Proposed defendant' },
];

const CAPACITY_OPTIONS: Array<{ value: LegalCapacity; label: string }> = [
    { value: 'individual', label: 'Individual' },
    { value: 'company', label: 'Company / entity' },
    { value: 'incorporated-trustee', label: 'Incorporated trustee' },
    { value: 'trustee', label: 'Trustee' },
    { value: 'executor', label: 'Executor' },
    { value: 'administrator', label: 'Administrator' },
    { value: 'personal-representative', label: 'Personal representative' },
    { value: 'next-friend', label: 'Next friend' },
    { value: 'litigation-guardian', label: 'Litigation guardian' },
    { value: 'guardian', label: 'Guardian (disability)' },
    { value: 'unspecified', label: 'Not specified' },
];

const TREATMENT_OPTIONS: Array<{ value: PresentationTreatment; label: string }> = [
    { value: 'parenthetical', label: 'Parentheses (…)' },
    { value: 'bracketed', label: 'Square brackets […]' },
    { value: 'superscript', label: 'Superscript (real mark)' },
    { value: 'subscript', label: 'Subscript (real mark)' },
    { value: 'separate-line', label: 'Separate line' },
    { value: 'plain', label: 'Inline, plain' },
];

const CONTEXT_OPTIONS: Array<{ value: CaptionContext; label: string }> = [
    { value: 'substantive', label: 'Substantive cause title' },
    { value: 'joinder-application', label: 'Joinder application (motion caption)' },
    { value: 'third-party-notice', label: 'Third-party notice' },
    { value: 'substitution-application', label: 'Substitution application' },
    { value: 'estate', label: 'Estate / representation proceedings' },
];

const EVENT_OPTIONS: Array<{ value: ProceduralEventType; label: string }> = [
    { value: 'joinder-application-filed', label: 'Joinder application FILED (composition unchanged)' },
    { value: 'joinder-granted', label: 'Joinder GRANTED as sought' },
    { value: 'joinder-granted-with-modifications', label: 'Joinder granted WITH MODIFICATIONS' },
    { value: 'joinder-refused', label: 'Joinder REFUSED' },
    { value: 'joinder-withdrawn', label: 'Joinder withdrawn' },
    { value: 'third-party-notice-issued', label: 'Third-party notice ISSUED' },
    { value: 'third-party-joined', label: 'Third party JOINED by order' },
    { value: 'substitution-application-filed', label: 'Substitution application FILED' },
    { value: 'substitution-ordered', label: 'Substitution ORDERED' },
    { value: 'party-struck-out', label: 'Party STRUCK OUT' },
    { value: 'party-died', label: 'Party DIED' },
    { value: 'proceedings-continued-by-representative', label: 'Proceedings continued BY A REPRESENTATIVE' },
    { value: 'intervention-granted', label: 'Intervention granted' },
    { value: 'description-corrected', label: 'Name / description CORRECTED' },
];

const uid = () => `p_${Math.random().toString(36).slice(2, 9)}`;

interface FormParty {
    id: string;
    name: string;
    role: ProceduralRole;
    capacity: LegalCapacity;
    description: string;
    treatment: PresentationTreatment;
}

const emptyParty = (): FormParty => ({
    id: uid(),
    name: '',
    role: 'claimant',
    capacity: 'individual',
    description: '',
    treatment: 'parenthetical',
});

export const PartyCaptionPanel: React.FC<{ editor: Editor | null; onClose: () => void }> = ({ editor, onClose }) => {
    const [courtId, setCourtId] = React.useState<string>('lagos-hc');
    const [division, setDivision] = React.useState('');
    const [suitNumber, setSuitNumber] = React.useState('');
    const [estateLines, setEstateLines] = React.useState('');
    const [context, setContext] = React.useState<CaptionContext>('substantive');
    const [record, setRecord] = React.useState<PartyRecord>({ parties: [], history: [] });
    const [form, setForm] = React.useState<FormParty>(emptyParty());
    const [eventType, setEventType] = React.useState<ProceduralEventType | ''>('');
    const [eventReference, setEventReference] = React.useState('');
    const [lastResult, setLastResult] = React.useState<{ actions: any[]; warnings: any[] } | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    // The role the court ACTUALLY ordered (a grant with modifications) — entered
    // by counsel in the panel, never taken from the application's own request.
    const [orderedRole, setOrderedRole] = React.useState<ProceduralRole>('defendant');

    // The parties the form edits (existing parties + pending applications).
    const parties = record.parties;
    const update = (id: string, patch: Partial<FormParty>) =>
        setRecord((r) => ({ ...r, parties: r.parties.map((p) => (p.id === id ? { ...p, ...patch } as PartyEntry : p)) }));
    const remove = (id: string) => setRecord((r) => ({ ...r, parties: r.parties.filter((p) => p.id !== id) }));
    const addParty = () => {
        if (!form.name.trim()) return;
        const status: PartyEntry['status'] =
            context === 'joinder-application' ? 'seeking-joinder'
                : context === 'substitution-application' ? 'proposed'
                    : context === 'third-party-notice' ? 'third-party-proposed'
                        : 'existing';
        setRecord((r) => ({ ...r, parties: [...r.parties, { ...form, id: uid(), name: form.name.trim(), status }] }));
        setForm(emptyParty());
    };

    // ── Caption spec derived from the RECORD (one source of truth) ──
    const spec: CaptionSpec = React.useMemo(() => {
        const profile = COURT_PROFILES[courtId];
        const existing = parties.filter((p) => isExistingParty(p) || p.status === 'intervener' || p.status === 'third-party-joined');
        const sideOf = (roles: ProceduralRole[]) => existing.filter((p) => roles.includes(p.role as ProceduralRole));
        const claimantSide = sideOf(CLAIMANT_SIDE_ROLES);
        const defendantSide = sideOf(DEFENDANT_SIDE_ROLES);
        const sides = [] as any[];
        if (claimantSide.length) sides.push({ label: claimantSide.length > 1 ? pluralLabel(claimantSide[0].role) : labelFor(claimantSide[0].role), parties: claimantSide });
        if (defendantSide.length) sides.push({ label: defendantSide.length > 1 ? pluralLabel(defendantSide[0].role) : labelFor(defendantSide[0].role), parties: defendantSide });

        const proposed = parties.filter((p) => p.status === 'seeking-joinder' || p.status === 'proposed');
        const thirdParties = parties.filter((p) => p.status === 'third-party-proposed' || p.status === 'third-party-joined');

        return {
            courtLine: profile?.captionLine,
            division: division.trim() || undefined,
            suitNumber: suitNumber.trim() || undefined,
            intro: context === 'estate' ? undefined : 'BETWEEN',
            sides,
            context,
            estateLines: estateLines.split('\n').map((s) => s.trim()).filter(Boolean),
            proposedSection: context === 'joinder-application' && proposed.length
                ? { label: 'PARTY SEEKING TO BE JOINED', parties: proposed }
                : undefined,
            thirdPartySection: (context === 'third-party-notice' || context === 'substantive') && thirdParties.length
                ? { label: 'THIRD PARTY', parties: thirdParties }
                : undefined,
            substitutionSection: context === 'substitution-application' && proposed.length
                ? { label: 'PERSON SOUGHT TO BE SUBSTITUTED', parties: proposed }
                : undefined,
        } as CaptionSpec;
    }, [record, courtId, division, suitNumber, context, estateLines]);

    const composed = React.useMemo(() => composeCaption(spec), [spec]);
    const court = COURT_PROFILES[courtId];
    const basis: Record<string, ReturnType<typeof proceduralBasis>> = {
        joinder: proceduralBasis(courtId, 'joinder'),
        'addition-or-striking-out': proceduralBasis(courtId, 'addition-or-striking-out'),
        substitution: proceduralBasis(courtId, 'substitution'),
        thirdParty: proceduralBasis(courtId, 'third-party'),
        continuation: proceduralBasis(courtId, 'continuation-after-death'),
    };

    // ── Events ──
    const recordEvent = () => {
        setError(null);
        if (!eventType) return;
        try {
            // The event payload comes from the panel's own state — the proposed
            // party for joinder/third-party/substitution events, the party id
            // for correction/striking-out. Nothing is invented.
            const proposedParty = parties.find((p) => p.status === 'seeking-joinder' || p.status === 'proposed' || p.status === 'third-party-proposed');
            const needsProposed = ['joinder-application-filed', 'joinder-granted', 'third-party-notice-issued', 'substitution-application-filed', 'proceedings-continued-by-representative', 'intervention-granted'].includes(eventType);
            const event: any = {
                type: eventType,
                reference: eventReference.trim() || undefined,
                date: Date.now(),
            };
            if (needsProposed) {
                if (!proposedParty && eventType !== 'proceedings-continued-by-representative') {
                    setError('No pending proposed party is recorded — add one first (the engine never invents a person).');
                    return;
                }
                if (proposedParty) event.proposed = { name: proposedParty.name, role: proposedParty.role, capacity: proposedParty.capacity, description: proposedParty.description, treatment: proposedParty.treatment, id: proposedParty.id };
                if (eventType === 'proceedings-continued-by-representative') {
                    const deceased = parties.find((p) => p.status === 'deceased');
                    if (!deceased) { setError('Record the death first — the engine will not guess whose proceedings continue.'); return; }
                    event.replacedPartyId = deceased.id;
                    if (!proposedParty) { setError('Add the representative as a party first (name + capacity).'); return; }
                    event.proposed = { name: proposedParty.name, capacity: proposedParty.capacity, description: proposedParty.description, treatment: proposedParty.treatment, id: proposedParty.id };
                }
            }
            if (eventType === 'joinder-granted-with-modifications') {
                // The ordered role is counsel's entry (the panel's field), not
                // the application's ask — that is the whole distinction.
                event.orderedRole = orderedRole;
            }
            if (eventType === 'party-struck-out' || eventType === 'description-corrected' || eventType === 'substitution-ordered' || eventType === 'party-died') {
                const target = parties.find((p) => isExistingParty(p) || p.status === 'deceased');
                if (!target) { setError('Select the party first (the engine will not guess).'); return; }
                if (eventType === 'party-died' || eventType === 'substitution-ordered') event.replacedPartyId = target.id;
                else event.partyId = target.id;
            }
            const result = applyProceduralEvent(record, event);
            setRecord(result.record);
            setLastResult({ actions: result.actions, warnings: result.warnings });
        } catch (e: any) {
            setError(e?.message || 'That transition is not permitted.');
        }
    };

    const insertCaption = () => {
        if (!editor) return;
        editor.chain().focus().insertContent(composed.html).run();
    };

    const insertAmended = () => {
        if (!editor) return;
        // The proposed amended title is inserted AFTER the cursor — counsel
        // reviews it and replaces the filed title themselves. Never overwritten.
        editor.chain().focus().insertContent(`<p style="text-align:center;font-weight:700;">PROPOSED AMENDED CAUSE TITLE (FOR COUNSEL'S REVIEW — NOT FILED)</p>${composed.html}`).run();
    };

    return (
        <div className="flex flex-col h-full">
            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-zinc-800">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Caption &amp; parties — procedural composition</h3>
                <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close caption panel">Close</Button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5 text-sm">
                {/* ── Court / context ── */}
                <div className="space-y-2">
                    <Select
                        label="Court"
                        value={courtId}
                        onChange={(e: any) => setCourtId(e.target.value)}
                        options={Object.values(COURT_PROFILES).map((p) => ({ value: p.id, label: p.court }))}
                    />
                    <div className="grid grid-cols-2 gap-2">
                        <Input label="Judicial division" value={division} onChange={(e: any) => setDivision(e.target.value)} placeholder="Lagos" />
                        <Input label="Suit number" value={suitNumber} onChange={(e: any) => setSuitNumber(e.target.value)} placeholder="ID/1234/2026" />
                    </div>
                    <Select
                        label="What are you drafting?"
                        value={context}
                        onChange={(e: any) => setContext(e.target.value as CaptionContext)}
                        options={CONTEXT_OPTIONS}
                    />
                    {context === 'estate' && (
                        <Input label="Estate line(s), one per line" value={estateLines} onChange={(e: any) => setEstateLines(e.target.value)} placeholder="IN THE ESTATE OF THE LATE …" />
                    )}
                    {/* The procedural bases are shown with their verification state and
                        provenance — never a confident order number the repo cannot substantiate.
                        Round 2: instrument-identified citations are shown WITH their source. */}
                    <div className="rounded-lg bg-slate-50 dark:bg-zinc-800/60 p-2.5 text-2xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                        <p className="font-semibold text-slate-700 dark:text-zinc-200">{court?.court}</p>
                        <p>Instrument: {court?.civilProcedureInstrument}</p>
                        <div className="mt-1.5 space-y-1.5">
                            {Object.values(basis).map((b) => (
                                <div key={b.procedure}>
                                    <p>
                                        <span
                                            className={
                                                b.verified === 'verified'
                                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                                    : b.verified === 'instrument-identified'
                                                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                                        : 'text-slate-500 dark:text-zinc-400 font-semibold'
                                            }
                                        >
                                            {b.verified === 'verified' ? 'VERIFIED' : b.verified === 'instrument-identified' ? 'IDENTIFIED' : 'UNVERIFIED'}
                                        </span>
                                        {' · '}
                                        {b.procedure}
                                        {b.provision ? ` — ${b.provision}` : ' — no provision verified'}
                                    </p>
                                    <p className="text-slate-500 dark:text-zinc-400">{b.counselNote}</p>
                                    {b.source && (
                                        <p className="text-slate-400 dark:text-zinc-500">
                                            Source: {b.source.name} (consulted {b.source.consultedOn})
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* ── Parties ── */}
                <div className="space-y-2">
                    <p className="text-2xs font-bold uppercase tracking-widest text-slate-400">Parties in this matter</p>
                    {parties.length === 0 && <p className="text-xs text-slate-500">No parties yet — add them below. Nothing is invented from the matter record without your entry.</p>}
                    {parties.map((p) => (
                        <div key={p.id} className="rounded-lg border border-slate-200 dark:border-zinc-700 p-3 space-y-2">
                            <div className="flex items-center gap-2">
                                <Input value={p.name} onChange={(e: any) => update(p.id, { name: e.target.value })} placeholder="Party name" aria-label="Party name" />
                                <Button variant="ghost" size="sm" onClick={() => remove(p.id)} aria-label={`Remove ${p.name}`}>Remove</Button>
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                                <Select value={p.role} onChange={(e: any) => update(p.id, { role: e.target.value })} options={ROLE_OPTIONS} aria-label="Procedural role" />
                                <Select value={p.capacity} onChange={(e: any) => update(p.id, { capacity: e.target.value })} options={CAPACITY_OPTIONS} aria-label="Legal capacity" />
                                <Select value={p.treatment || 'parenthetical'} onChange={(e: any) => update(p.id, { treatment: e.target.value })} options={TREATMENT_OPTIONS} aria-label="Description typography" />
                            </div>
                            <Input
                                value={p.description || ''}
                                onChange={(e: any) => update(p.id, { description: e.target.value })}
                                placeholder="Qualifying description — e.g. for himself and on behalf of … / as Executor of the Estate of …"
                                aria-label="Qualifying description"
                            />
                            <p className="text-2xs text-slate-500">
                                {isExistingParty(p) ? 'Existing party' : `Status: ${p.status.replace(/-/g, ' ')}`} · caption label: {p.designation || labelFor(p.role as ProceduralRole)}
                            </p>
                        </div>
                    ))}
                    <div className="rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 p-3 space-y-2">
                        <p className="text-2xs font-bold uppercase tracking-widest text-slate-400">Add a party</p>
                        <Input value={form.name} onChange={(e: any) => setForm({ ...form, name: e.target.value })} placeholder="Party name" aria-label="New party name" />
                        <div className="grid grid-cols-3 gap-2">
                            <Select value={form.role} onChange={(e: any) => setForm({ ...form, role: e.target.value })} options={ROLE_OPTIONS} aria-label="New party role" />
                            <Select value={form.capacity} onChange={(e: any) => setForm({ ...form, capacity: e.target.value })} options={CAPACITY_OPTIONS} aria-label="New party capacity" />
                            <Select value={form.treatment} onChange={(e: any) => setForm({ ...form, treatment: e.target.value })} options={TREATMENT_OPTIONS} aria-label="New party typography" />
                        </div>
                        <Input value={form.description} onChange={(e: any) => setForm({ ...form, description: e.target.value })} placeholder="Qualifying description (optional)" aria-label="New party description" />
                        <Button variant="secondary" size="sm" onClick={addParty} disabled={!form.name.trim()}>
                            Add {context === 'joinder-application' ? 'proposed party' : context === 'third-party-notice' ? 'third party' : 'party'}
                        </Button>
                        <p className="text-2xs text-slate-500">
                            In a joinder application, a party added here is recorded as SEEKING TO BE JOINED — the composer keeps them out of the substantive BETWEEN group.
                        </p>
                    </div>
                </div>

                {/* ── Events ── */}
                <div className="space-y-2">
                    <p className="text-2xs font-bold uppercase tracking-widest text-slate-400">Procedural events</p>
                    <Select value={eventType} onChange={(e: any) => setEventType(e.target.value as ProceduralEventType)} options={[{ value: '', label: 'Record an event…' }, ...EVENT_OPTIONS]} aria-label="Procedural event" />
                    <Input value={eventReference} onChange={(e: any) => setEventReference(e.target.value)} placeholder="Authorising reference — motion no. / order date / exhibit (never invented)" aria-label="Authorising reference" />
                    {eventType === 'joinder-granted-with-modifications' && (
                        <Select
                            label="Role the court actually ORDERED (not what was asked)"
                            value={orderedRole}
                            onChange={(e: any) => setOrderedRole(e.target.value)}
                            options={ROLE_OPTIONS}
                        />
                    )}
                    <Button variant="dark" size="sm" onClick={recordEvent} disabled={!eventType}>Record event</Button>
                    {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
                    {lastResult && (
                        <div className="rounded-lg border border-slate-200 dark:border-zinc-700 p-3 space-y-2">
                            <p className="text-2xs font-bold uppercase tracking-widest text-slate-400">Consequential actions — review against the order</p>
                            <ul className="space-y-1.5">
                                {lastResult.actions.map((a: any, i: number) => (
                                    <li key={i} className="text-xs text-slate-700 dark:text-zinc-300 flex gap-2">
                                        <span className="font-mono text-2xs text-slate-400 shrink-0">{a.kind}</span>
                                        <span>{a.detail}</span>
                                    </li>
                                ))}
                            </ul>
                            {lastResult.warnings.map((w: any, i: number) => (
                                <p key={i} className="text-xs font-semibold text-amber-700 dark:text-amber-400">{w.detail}</p>
                            ))}
                            <Button variant="secondary" size="sm" onClick={insertAmended}>
                                Insert proposed amended cause title (for review — not filed)
                            </Button>
                        </div>
                    )}
                    {record.history.length > 0 && (
                        <div className="rounded-lg bg-slate-50 dark:bg-zinc-800/60 p-2.5">
                            <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 mb-1">Audit trail</p>
                            <ul className="space-y-0.5">
                                {record.history.map((h, i) => (
                                    <li key={i} className="text-2xs text-slate-600 dark:text-zinc-400">
                                        {h.type.replace(/-/g, ' ')} — {h.subject}
                                        {h.previousStatus ? ` (${h.previousStatus} → ${h.resultingStatus ?? '—'})` : ''}
                                        {h.reference ? ` · ${h.reference}` : ''}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>

                {/* ── Preview ── */}
                <div className="space-y-2">
                    <p className="text-2xs font-bold uppercase tracking-widest text-slate-400">Caption preview</p>
                    <div className="rounded-lg border border-slate-200 bg-white p-5 text-slate-900" style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: '12px', lineHeight: 1.5 }}>
                        <div dangerouslySetInnerHTML={{ __html: composed.html }} />
                    </div>
                    {composed.notes.length > 0 && (
                        <ul className="space-y-1">
                            {composed.notes.map((n, i) => (
                                <li key={i} className="text-2xs text-amber-700 dark:text-amber-400 leading-relaxed">{n}</li>
                            ))}
                        </ul>
                    )}
                    <Button variant="primary" size="sm" onClick={insertCaption} disabled={!editor || !composed.html}>
                        Insert caption at cursor
                    </Button>
                    <p className="text-2xs text-slate-500">
                        Insertion is an explicit action — DraftPro never replaces a filed or approved document. The rows insert as real dotted-leader party rows and export to Word as right-tab + dot-leader paragraphs.
                    </p>
                </div>
            </div>
        </div>
    );
};

export default PartyCaptionPanel;
