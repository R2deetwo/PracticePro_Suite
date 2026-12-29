/**
 * IntakeSheetCard — PHASE 2: the editable, confirmable intake sheet.
 *
 * The model proposed it; deterministic code grounded it; this card is where a
 * lawyer checks and corrects it. NOTHING is created until the Confirm button is
 * pressed — a tool handler never writes (house rule 1), and this card never
 * claims a step happened that did not.
 *
 * Honesty rules rendered here:
 *   • an UNGROUNDED value (one the grounding could not tie to the narrative)
 *     shows an "unconfirmed — check" chip. Text plus icon, never colour alone;
 *   • a field the lawyer has edited is marked `edited`, so the provenance of
 *     every value on the sheet is visible at a glance;
 *   • money is shown in naira from the stored integer kobo;
 *   • the verbatim narrative is one tap away, so the sheet can always be read
 *     against what the client actually said;
 *   • GAPS render as one list with an input each. Answering a gap updates the
 *     sheet and NEVER triggers a model turn.
 *
 * Edits persist on the message row (the same way the packet card persists
 * `bundleId`), so a reload keeps the lawyer's corrections.
 *
 * Semantic tokens only; 390px-safe (no fixed widths, wrapping rows); motion-safe.
 */
import React, { useMemo, useState } from 'react';
import { Button, Input } from '../ui';
import { DocumentTextIcon, ChevronDownIcon, ChevronRightIcon, CheckCircleIcon } from '../../constants';
import { formatKoboAsNaira, type IntakeSheet } from '../../legal/intake/intakeSheet';
import { useIntakeConfirm } from './useIntakeConfirm';

export interface IntakeSheetCardProps {
    initialSheet: IntakeSheet;
    /** Field paths the grounding could not tie to the narrative. */
    ungrounded: string[];
    /** The verbatim narrative, one tap away. */
    narrative: string;
    conversationId: string | null;
    /** Persist the lawyer's edits on the message row (survives a reload). */
    onPersistEdits?: (sheet: IntakeSheet, editedPaths: string[]) => void;
    onDismiss?: () => void;
    /** Sends the fixed, user-visible follow-up that triggers analysis + packet planning. */
    onAnalyseAndPlan?: (matterId: string) => void;
    onOpenMatter?: (matterId: string) => void;
}

const UNGROUNDED_LABEL = 'unconfirmed — check';

export const IntakeSheetCard: React.FC<IntakeSheetCardProps> = ({
    initialSheet,
    ungrounded,
    narrative,
    conversationId,
    onPersistEdits,
    onDismiss,
    onAnalyseAndPlan,
    onOpenMatter,
}) => {
    const [sheet, setSheet] = useState<IntakeSheet>(() => ({ ...initialSheet, gaps: [...(initialSheet.gaps || [])] }));
    const [edited, setEdited] = useState<string[]>([]);
    const [dismissed, setDismissed] = useState(false);
    const [showNarrative, setShowNarrative] = useState(false);
    const [chosenContactId, setChosenContactId] = useState<string | null>(null);
    const [created, setCreated] = useState<{ matterId: string; matterTitle: string } | null>(null);

    const confirm = useIntakeConfirm(conversationId);

    const ungroundedSet = useMemo(() => new Set(ungrounded || []), [ungrounded]);
    const clientMatches = useMemo(
        () => (sheet.clientName ? confirm.contactsMatchingName(sheet.clientName) : []),
        [confirm, sheet.clientName],
    );
    const conflictMatches = useMemo(() => confirm.conflicts(sheet), [confirm, sheet]);

    const canConfirm =
        String(sheet.clientName || '').trim().length > 0 &&
        String(sheet.matterTitle || '').trim().length > 0 &&
        confirm.status !== 'running';

    const markEdited = (path: string) => {
        setEdited((prev) => (prev.includes(path) ? prev : [...prev, path]));
    };

    /** Write one path into the sheet, mark it edited and persist. */
    const setPath = (path: string, apply: (draft: IntakeSheet) => IntakeSheet) => {
        setSheet((prev) => {
            const next = apply({ ...prev });
            markEdited(path);
            onPersistEdits?.(next, [...edited, path]);
            return next;
        });
    };

    const chip = (path: string) => {
        if (edited.includes(path)) {
            return <span className="text-2xs text-muted">· edited</span>;
        }
        if (ungroundedSet.has(path)) {
            return (
                <span className="inline-flex items-center gap-1 text-2xs text-muted">
                    <span aria-hidden>?</span>
                    {UNGROUNDED_LABEL}
                </span>
            );
        }
        return null;
    };

    const answerGap = (index: number, value: string) => {
        setSheet((prev) => {
            const gaps = [...(prev.gaps || [])];
            if (!gaps[index]) return prev;
            gaps[index] = { ...gaps[index], question: gaps[index].question, answer: value } as any;
            const next = { ...prev, gaps };
            markEdited(`gaps[${index}]`);
            onPersistEdits?.(next, [...edited, `gaps[${index}]`]);
            return next;
        });
    };

    if (dismissed) return null;

    if (created) {
        return (
            <div className="mt-3 flex flex-col gap-2 rounded-lg border border-hairline bg-surface p-3">
                <div className="flex items-center gap-2 text-strong">
                    <CheckCircleIcon className="h-4 w-4" />
                    <span className="text-xs font-bold">Matter created and this thread is bound to it.</span>
                </div>
                <span className="text-2xs text-subtle">{created.matterTitle}</span>
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" minTouchTarget onClick={() => onAnalyseAndPlan?.(created.matterId)}>
                        Analyse and plan documents
                    </Button>
                    <Button size="sm" variant="ghost" minTouchTarget onClick={() => onOpenMatter?.(created.matterId)}>
                        Open matter
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="mt-3 flex flex-col gap-3 rounded-lg border border-hairline bg-surface p-3 text-body">
            <div className="flex flex-wrap items-center gap-2">
                <DocumentTextIcon className="h-4 w-4 text-subtle" />
                <span className="text-xs font-bold text-strong">Intake sheet — check and confirm</span>
                <span className="text-2xs text-subtle">nothing is created until you confirm</span>
            </div>

            {/* Advisory conflict scan — information only, never a block. */}
            {conflictMatches.length > 0 ? (
                <div className="rounded-md border border-hairline bg-surface-2 p-2 text-2xs text-muted">
                    <span className="font-bold">Possible existing records (advisory only):</span>
                    <ul className="mt-1 list-disc pl-4">
                        {conflictMatches.map((m, i) => (
                            <li key={i}>
                                {m.name} — a {m.kind} already on record, matching the party “{m.party}”. Nothing is decided by this.
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            <Field label="Client">
                <Input
                    value={sheet.clientName}
                    onChange={(e) => setPath('clientName', (d) => ({ ...d, clientName: e.target.value }))}
                    aria-label="Client name"
                    styleVariant="bare"
                    inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                />
                {chip('clientName')}
            </Field>

            {/* Existing contacts: pick one, or create a new contact. Never auto-merged. */}
            {clientMatches.length > 0 ? (
                <div className="flex flex-col gap-1 text-2xs text-muted">
                    <span>Existing contacts with a similar name — pick one, or leave unset to create a new contact:</span>
                    <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant={chosenContactId === null ? 'secondary' : 'ghost'} onClick={() => setChosenContactId(null)}>
                            Create new
                        </Button>
                        {clientMatches.map((c) => (
                            <Button
                                key={c.id}
                                size="sm"
                                variant={chosenContactId === c.id ? 'secondary' : 'ghost'}
                                onClick={() => setChosenContactId(c.id)}
                            >
                                {c.name}
                            </Button>
                        ))}
                    </div>
                </div>
            ) : null}

            <Field label="Matter title">
                <Input
                    value={sheet.matterTitle}
                    onChange={(e) => setPath('matterTitle', (d) => ({ ...d, matterTitle: e.target.value }))}
                    aria-label="Matter title"
                    styleVariant="bare"
                    inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                />
                {chip('matterTitle')}
            </Field>

            <Field label="Practice area">
                <Input
                    value={sheet.practiceArea || ''}
                    onChange={(e) => setPath('practiceArea', (d) => ({ ...d, practiceArea: e.target.value }))}
                    aria-label="Practice area"
                    styleVariant="bare"
                    inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                />
                {chip('practiceArea')}
            </Field>

            {/* Parties */}
            <div className="flex flex-col gap-1">
                <span className="text-2xs font-bold uppercase tracking-widest text-muted">Parties</span>
                {sheet.opposingParties.map((p, i) => (
                    <Field key={`o${i}`} label={p.role || 'Opposing'}>
                        <Input
                            value={p.name}
                            onChange={(e) =>
                                setPath(`opposingParties[${i}].name`, (d) => {
                                    const next = [...d.opposingParties];
                                    next[i] = { ...next[i], name: e.target.value };
                                    return { ...d, opposingParties: next };
                                })
                            }
                            aria-label="Opposing party"
                            styleVariant="bare"
                            inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                        />
                        {chip(`opposingParties[${i}].name`)}
                    </Field>
                ))}
                {sheet.otherParties.map((p, i) => (
                    <div key={`t${i}`} className="text-xs">
                        <span className="text-strong">{p.name}</span>
                        <span className="text-2xs text-muted"> · {p.role}</span>
                        {chip(`otherParties[${i}].name`)}
                    </div>
                ))}
                {sheet.opposingParties.length === 0 && sheet.otherParties.length === 0 ? (
                    <span className="text-2xs text-subtle">No parties were tied to the narrative.</span>
                ) : null}
            </div>

            {/* Property */}
            {sheet.property ? (
                <div className="flex flex-col gap-1 text-xs">
                    <span className="text-2xs font-bold uppercase tracking-widest text-muted">Property</span>
                    <span className="text-strong">{sheet.property.description || sheet.property.location || ''}</span>
                    <span className="text-2xs text-muted">
                        {[sheet.property.location, sheet.property.state].filter(Boolean).join(', ')}
                    </span>
                </div>
            ) : null}

            {/* Facts, documents, money */}
            <div className="flex flex-col gap-1 text-xs">
                <span className="text-2xs font-bold uppercase tracking-widest text-muted">Key facts</span>
                {sheet.keyFacts.length === 0 ? <span className="text-2xs text-subtle">None extracted.</span> : null}
                {sheet.keyFacts.map((f, i) => (
                    <div key={i} className="flex flex-wrap items-baseline gap-1">
                        <span>{f.text}</span>
                        {f.date ? <span className="text-2xs text-muted">({f.date})</span> : null}
                        {chip(`keyFacts[${i}].text`)}
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-1 text-xs">
                <span className="text-2xs font-bold uppercase tracking-widest text-muted">Documents</span>
                {sheet.documentsHeld.length === 0 ? <span className="text-2xs text-subtle">None named.</span> : null}
                {sheet.documentsHeld.map((d, i) => (
                    <div key={i} className="flex flex-wrap items-baseline gap-1">
                        <span>{d.name}</span>
                        <span className="text-2xs text-muted">· {d.status.replace('_', ' ')}</span>
                        {chip(`documentsHeld[${i}].name`)}
                    </div>
                ))}
            </div>

            {sheet.amounts.length > 0 ? (
                <div className="flex flex-col gap-1 text-xs">
                    <span className="text-2xs font-bold uppercase tracking-widest text-muted">Amounts (naira)</span>
                    {sheet.amounts.map((a, i) => (
                        <div key={i} className="flex flex-wrap items-baseline gap-1">
                            <span className="text-strong">{formatKoboAsNaira(a.kobo)}</span>
                            <span className="text-2xs text-muted">· {a.label}</span>
                            {chip(`amounts[${i}].kobo`)}
                        </div>
                    ))}
                </div>
            ) : null}

            {sheet.urgency ? (
                <div className="text-xs">
                    <span className="text-2xs font-bold uppercase tracking-widest text-muted">Urgency · </span>
                    <span>{sheet.urgency.reason}</span>
                    {chip('urgency.reason')}
                </div>
            ) : null}

            {sheet.reliefSought ? (
                <Field label="Relief sought">
                    <Input
                        value={sheet.reliefSought}
                        onChange={(e) => setPath('reliefSought', (d) => ({ ...d, reliefSought: e.target.value }))}
                        aria-label="Relief sought"
                        styleVariant="bare"
                        inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                    />
                    {chip('reliefSought')}
                </Field>
            ) : null}

            {sheet.clientNextStep ? (
                <div className="text-xs">
                    <span className="text-2xs font-bold uppercase tracking-widest text-muted">Client's next step · </span>
                    <span>{sheet.clientNextStep.text}</span>
                    {sheet.clientNextStep.dueText ? <span className="text-2xs text-muted"> ({sheet.clientNextStep.dueText})</span> : null}
                    {sheet.clientNextStep.dueDate ? (
                        <span className="text-2xs text-muted"> — resolves to {sheet.clientNextStep.dueDate}</span>
                    ) : null}
                </div>
            ) : null}

            {/* GAPS — asked ONCE, here. Answering never triggers a model turn. */}
            {sheet.gaps.length > 0 ? (
                <div className="flex flex-col gap-2 rounded-md border border-hairline bg-surface-2 p-2">
                    <span className="text-2xs font-bold uppercase tracking-widest text-muted">Still needed from the client</span>
                    {sheet.gaps.map((g, i) => (
                        <div key={i} className="flex flex-col gap-1">
                            <span className="text-xs">{g.question}</span>
                            <Input
                                value={(g as any).answer || ''}
                                onChange={(e) => answerGap(i, e.target.value)}
                                placeholder="Answer (optional)"
                                aria-label={`Answer: ${g.question}`}
                                styleVariant="bare"
                                inputClassName="min-h-[38px] w-full rounded-md border border-hairline bg-surface px-2 text-xs text-strong focus:outline-none"
                            />
                        </div>
                    ))}
                </div>
            ) : null}

            {/* The verbatim narrative, one tap away. */}
            <div>
                <Button
                    size="sm"
                    variant="ghost"
                    minTouchTarget
                    icon={showNarrative ? ChevronDownIcon : ChevronRightIcon}
                    onClick={() => setShowNarrative((v) => !v)}
                    aria-expanded={showNarrative}
                >
                    What the client actually said
                </Button>
                {showNarrative ? (
                    <p className="mt-1 whitespace-pre-wrap rounded-md border border-hairline bg-surface p-2 text-xs motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150">
                        {narrative}
                    </p>
                ) : null}
            </div>

            {confirm.status === 'failed' ? (
                <div className="rounded-md border border-hairline bg-surface-2 p-2 text-2xs text-muted" role="alert">
                    <span className="font-bold">Stopped at the {confirm.failedStep} step.</span> {confirm.error}
                    <span className="mt-1 block">The sheet is kept — nothing partial looks complete.</span>
                </div>
            ) : null}

            <div className="sticky bottom-0 -mx-3 -mb-3 flex flex-wrap items-center gap-2 border-t border-hairline bg-surface px-3 py-2">
                <Button
                    size="sm"
                    variant="primary"
                    minTouchTarget
                    disabled={!canConfirm}
                    loading={confirm.status === 'running'}
                    onClick={() => {
                        confirm
                            .run(sheet, narrative, chosenContactId ? { existingContactId: chosenContactId } : {})
                            .then((r) => setCreated(r))
                            .catch(() => { /* the failed-step panel above reports it */ });
                    }}
                >
                    Confirm and create matter
                </Button>
                <Button size="sm" variant="ghost" minTouchTarget onClick={() => { setDismissed(true); onDismiss?.(); }}>
                    Not a new matter
                </Button>
            </div>
        </div>
    );
};

/** A labelled field row: label, control, provenance chip. */
const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <label className="flex flex-col gap-1">
        <span className="text-2xs font-bold uppercase tracking-widest text-muted">{label}</span>
        {children}
    </label>
);
