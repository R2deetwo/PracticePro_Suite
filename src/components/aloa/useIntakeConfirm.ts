/**
 * useIntakeConfirm — PHASE 2: the ONE place an intake sheet becomes a matter.
 *
 * The model proposes a sheet; the lawyer edits and confirms; THIS hook is the
 * only thing that writes. It reuses the firm's existing create paths and adds
 * no parallel writer:
 *
 *   1. ADVISORY CONFLICT SCAN (deterministic, shown before anything is
 *      created): a normalised name match of the opposing and other parties
 *      against the caller's visible contacts and matters. Shown as information —
 *      it never blocks and never asserts law.
 *   2. CLIENT CONTACT: existing contacts matching the client's name are offered;
 *      the user picks one or creates a new contact. NEVER auto-merged.
 *   3. CREATE THE MATTER through `onAddMatter(matter, client)`.
 *   4. SAVE THE VERBATIM NARRATIVE as a matter note — never summarised, never
 *      edited, titled "Intake narrative (verbatim)".
 *   5. BIND THE THREAD (Phase 1's `bindAloaConversationToMatter`) and inject
 *      the matter context through the single `buildMatterChatContext`.
 *
 * If ANY step fails, the run STOPS, names the failed step, and the sheet is
 * kept — nothing partial is ever made to look complete. There is no rollback
 * of a matter that already saved (that would be a parallel destructive path);
 * the failure is surfaced honestly instead.
 */

import { useCallback, useMemo, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useFeatureResult } from './useFeatureResult';
import { useAuth } from '../../contexts/AuthContext';
import { useDataActions } from '../../contexts/DataContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useAloa } from '../../contexts/AloaProvider';
import { buildMatterChatContext } from './matterContext';
import { intakeToMatterInput, normaliseForMatch, type IntakeSheet } from '../../legal/intake/intakeSheet';

export type IntakeConfirmStep = 'contact' | 'matter' | 'note' | 'bind';

export interface IntakeConfirmResult {
    matterId: string;
    matterTitle: string;
}

export interface ConflictMatch {
    /** Where the match was found. */
    kind: 'contact' | 'matter';
    name: string;
    /** Which party on the sheet produced the match. */
    party: string;
}

export interface IntakeConfirmApi {
    /** Existing contacts whose normalised name contains the client's name. */
    contactsMatchingName: (name: string) => Array<{ id: string; name: string }>;
    /** Advisory only — never blocks. */
    conflicts: (sheet: IntakeSheet) => ConflictMatch[];
    run: (sheet: IntakeSheet, narrative: string, opts?: { existingContactId?: string }) => Promise<IntakeConfirmResult>;
    status: 'idle' | 'running' | 'done' | 'failed';
    failedStep: IntakeConfirmStep | null;
    error: string | null;
    reset: () => void;
}

export function useIntakeConfirm(conversationId: string | null): IntakeConfirmApi {
    const { currentUser, bearerToken } = useAuth();
    const { matterState } = useMatterState();
    const { onAddMatter, handleAddContact } = useDataActions();
    const { documentActions } = useDocumentState();
    const { setInjectedContext, setInjectedContextSource } = useAloa();

    const bindMutation = useMutation(api.myFunctions.bindAloaConversationToMatter);
    // PHASE 3 producer (intake): once the matter exists and the thread is bound,
    // the matter gains a next-actions strip (analyse + plan / open matter).
    const { record: recordFeatureResult } = useFeatureResult();

    const [status, setStatus] = useState<IntakeConfirmApi['status']>('idle');
    const [failedStep, setFailedStep] = useState<IntakeConfirmStep | null>(null);
    const [error, setError] = useState<string | null>(null);

    const auth = useMemo(
        () => ({ sessionToken: (bearerToken ?? undefined) || undefined, userEmail: currentUser?.email }),
        [bearerToken, currentUser?.email],
    );

    const contactsMatchingName = useCallback(
        (name: string) => {
            const needle = normaliseForMatch(name);
            if (!needle) return [];
            const seen = new Set<string>();
            const out: Array<{ id: string; name: string }> = [];
            for (const c of matterState.contacts || []) {
                const cname = String((c as any)?.name || '');
                if (!cname) continue;
                if (!normaliseForMatch(cname).includes(needle)) continue;
                const id = String((c as any)?.id || '');
                if (seen.has(id)) continue;
                seen.add(id);
                out.push({ id, name: cname });
                if (out.length >= 5) break;
            }
            return out;
        },
        [matterState.contacts],
    );

    /** Deterministic name match against the caller's VISIBLE records. */
    const conflicts = useCallback(
        (sheet: IntakeSheet): ConflictMatch[] => {
            const parties = [
                ...(sheet.opposingParties || []).map((p) => ({ name: p.name, party: p.name })),
                ...(sheet.otherParties || []).map((p) => ({ name: p.name, party: p.name })),
            ].filter((p) => p.name);
            if (parties.length === 0) return [];
            const out: ConflictMatch[] = [];
            const push = (m: ConflictMatch) => {
                if (!out.some((x) => x.kind === m.kind && normaliseForMatch(x.name) === normaliseForMatch(m.name) && x.party === m.party)) {
                    out.push(m);
                }
            };
            for (const party of parties) {
                const needle = normaliseForMatch(party.name);
                if (!needle) continue;
                for (const c of matterState.contacts || []) {
                    const cname = String((c as any)?.name || '');
                    if (cname && normaliseForMatch(cname).includes(needle)) {
                        push({ kind: 'contact', name: cname, party: party.party });
                    }
                }
                for (const m of matterState.matters || []) {
                    const mtitle = String((m as any)?.title || '');
                    if (mtitle && normaliseForMatch(mtitle).includes(needle)) {
                        push({ kind: 'matter', name: mtitle, party: party.party });
                    }
                }
            }
            return out.slice(0, 8);
        },
        [matterState.contacts, matterState.matters],
    );

    const reset = useCallback(() => {
        setStatus('idle');
        setFailedStep(null);
        setError(null);
    }, []);

    const run = useCallback(
        async (sheet: IntakeSheet, narrative: string, opts: { existingContactId?: string } = {}) => {
            setStatus('running');
            setFailedStep(null);
            setError(null);

            // Guard rails: the card disables Confirm without these, but the hook
            // must never create a nameless record regardless of the caller.
            if (!String(sheet.clientName || '').trim() || !String(sheet.matterTitle || '').trim()) {
                setStatus('failed');
                setFailedStep('matter');
                setError('A client name and a matter title are required before anything can be created.');
                throw new Error(error ?? 'Missing client name or matter title');
            }

            const matterInput = intakeToMatterInput(sheet);

            // ── Step 1: the client contact ────────────────────────────────────
            let clientToCreate: { data: any; createPortal: boolean } | null = null;
            if (!opts.existingContactId) {
                const contactData = {
                    name: String(sheet.clientName).trim(),
                    category: 'Client',
                };
                clientToCreate = { data: contactData, createPortal: false };
            } else {
                (matterInput as any).clientId = String(opts.existingContactId);
            }

            let created: any;
            try {
                setStatus('running');
                created = await onAddMatter(matterInput, clientToCreate);
                if (!created?.id) throw new Error('The matter did not come back with an id.');
            } catch (e: any) {
                setStatus('failed');
                setFailedStep('matter');
                setError(`The matter could not be created: ${e?.message || e}`);
                throw e;
            }

            // The created contact (if any) must be linked, exactly as MatterForm
            // does — otherwise the matter displays "Deleted Client".
            if (clientToCreate) {
                try {
                    const newContact = await handleAddContact(
                        { ...(clientToCreate.data as any), matterId: created.id },
                        clientToCreate.createPortal,
                    );
                    const contactId = String((newContact as any)?._id || (newContact as any)?.id || '');
                    if (contactId) {
                        (matterInput as any).clientId = contactId;
                    }
                } catch (e: any) {
                    setStatus('failed');
                    setFailedStep('contact');
                    setError(`The matter was created but the client contact failed: ${e?.message || e}`);
                    throw e;
                }
            }

            // ── Step 2: the verbatim narrative note ────────────────────────────
            try {
                await documentActions.handleAddMatterNote(
                    String(created.id),
                    'Intake narrative (verbatim)',
                    String(narrative || ''),
                    'user',
                );
            } catch (e: any) {
                setStatus('failed');
                setFailedStep('note');
                setError(`The matter was created but the narrative note failed: ${e?.message || e}`);
                throw e;
            }

            // ── Step 3: bind the thread to the new matter ─────────────────────
            if (conversationId) {
                try {
                    await bindMutation({
                        conversationId,
                        matterId: String(created.id),
                        ...auth,
                    });
                    // The context is rebuilt from the created record, never from a
                    // stored display string.
                    setInjectedContext(buildMatterChatContext({
                        id: String(created.id),
                        title: String(created.title || sheet.matterTitle),
                        type: String(created.type || sheet.practiceArea || ''),
                        stage: String(created.stage || ''),
                        status: String(created.status || 'Active'),
                        court: String(created.court || ''),
                        clientId: String((matterInput as any).clientId || created.clientId || ''),
                    } as any));
                    setInjectedContextSource('thread');
                } catch (e: any) {
                    setStatus('failed');
                    setFailedStep('bind');
                    setError(`The matter was created but the thread could not be bound to it: ${e?.message || e}`);
                    throw e;
                }
            }

            setStatus('done');
            // PHASE 3 producer — the hook swallows its own failure; the matter
            // and the binding are already real, so a failed record changes nothing.
            void recordFeatureResult({
                matterId: String(created.id),
                source: 'intake',
                artifactType: 'matter',
                artifactId: String(created.id),
            });
            return { matterId: String(created.id), matterTitle: String(created.title || sheet.matterTitle) };
        },
        [
            onAddMatter,
            handleAddContact,
            documentActions,
            bindMutation,
            auth,
            conversationId,
            setInjectedContext,
            setInjectedContextSource,
            error,
            recordFeatureResult,
        ],
    );

    return { contactsMatchingName, conflicts, run, status, failedStep, error, reset };
}
