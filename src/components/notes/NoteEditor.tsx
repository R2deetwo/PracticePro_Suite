import React, { useEffect, useRef, useCallback, useState } from 'react';
import { NotePage, Matter } from '../../types';
import { timeAgo } from '../../utils/colorUtils';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { useMatterState } from '../../contexts/MatterContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useProduct } from '../../contexts/ProductContext';
import { searchEntities, EntitySearchResult } from '../../utils/linkParser';
import { convertBlobToWav, extractWebmInitSegment, buildBatchBlob, WebmInitSplit } from '../../utils/webmToWav';

import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';

import { Z_CLASS } from '../../overlays/constants';
// ─── Dictation engine (Voice Capture Engine retrofit, 2026-11-18) ──────
// The browser-level Web Speech API is RETIRED here — it was the fragile
// path the owner called out (silent failures on mobile, network-dependent,
// WebView quirks). Dictation now records with MediaRecorder and routes every
// batch through the DEDICATED backend transcription service (Whisper, with
// the Gemini fallback) via api.voiceCapture.transcribeBatch — same engine
// family as Quick Capture Mode.
import { transcribeBatch } from '../../services/voice/voiceCaptureService';
import { acquireMicStream, releaseMicStream } from '../../services/voice/micStream';
import { recorderSupported } from '../../services/voice/audioRecorder';
import { appendSeparatorLabel } from '../../services/voice/draftUtils';
import { Button } from '../ui';
import { safeGetHTML, isEditorLive } from '../../utils/editorHtml';

const BackIcon: React.FC = () => (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
        <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
    </svg>
);

/** Mic with a plus — the "Append by Voice" affordance (owner addendum). */
const MicPlusIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/>
        <line x1="8" y1="23" x2="16" y2="23"/>
        <line x1="18" y1="2" x2="18" y2="8"/>
        <line x1="15" y1="5" x2="21" y2="5"/>
    </svg>
);

interface BreadcrumbItem {
    name: string;
    path: string[];
}

interface NoteEditorProps {
    page: NotePage;
    matter: Matter | undefined;
    onSave: (pageId: string, title: string, content: string) => void;
    onDelete: (pageId: string) => void;
    onCopy: (pageId: string) => void;
    onNavigateToMatter: (matterId: string) => void;
    onBack: () => void;
    showBackButton?: boolean;
    breadcrumbItems?: BreadcrumbItem[];
    onBreadcrumbNav?: (path: string[]) => void;
}

export const NoteEditor: React.FC<NoteEditorProps> = ({ page, matter, onSave, onDelete, onCopy, onNavigateToMatter, onBack, showBackButton = true, breadcrumbItems = [], onBreadcrumbNav }) => {
    const { addToast } = useUI();
    const saveTimeoutRef = useRef<number | null>(null);
    const isProgrammaticChange = useRef(false);
    const currentPageId = useRef<string | null>(null);

    // ─── PRODUCT-AWARE DICTATION (Aug 2026 rebuild) ──────────────────────
    // Vega (legal) mode: dual-output architecture
    //   - RAW transcript preserved verbatim (liability protection)
    //   - CLEANED pass via Gemini (filler removal, structure)
    //   - User can toggle between raw/cleaned in the editor
    // Atrium (property) mode: single-pass, lighter-weight
    //   - No raw preservation (property notes don't carry liability weight)
    //   - Optional light cleanup via Gemini (controlled by user preference)
    // Komplete firms: mode follows the note's contextType — a note attached
    // to a matter uses Vega mode, a note attached to a property uses Atrium.
    const { isProperty, isLegal, isUnified } = useProduct();
    const { currentUser, bearerToken } = useAuth();

    // Determine dictation mode based on product + note context
    const dictationMode: 'vega_dual' | 'atrium_single' | null = (() => {
        if (isUnified) {
            // Komplete: mode follows the note's context
            if (page.matterId) return 'vega_dual';
            if (page.propertyId) return 'atrium_single';
            // Default for unattached Komplete notes: Vega (safer default)
            return 'vega_dual';
        }
        if (isLegal) return 'vega_dual';
        if (isProperty) return 'atrium_single';
        return null;
    })();

    const isDualMode = dictationMode === 'vega_dual';

    // ─── Bidirectional Linking ──────────────────────────────────────────
    const { matterState } = useMatterState();
    const { documentState } = useDocumentState();
    const { coreState } = useCoreState();
    const [linkQuery, setLinkQuery] = useState('');
    const [linkResults, setLinkResults] = useState<EntitySearchResult[]>([]);
    const [linkVisible, setLinkVisible] = useState(false);
    const [linkSelectedIndex, setLinkSelectedIndex] = useState(0);
    const [linkPosition, setLinkPosition] = useState({ top: 0, left: 0 });
    const linkStartPos = useRef<number>(-1);

    // Entities for autocomplete search
    const linkEntities = {
        matters: matterState.matters,
        contacts: matterState.contacts,
        properties: coreState.properties,
        documents: documentState.documents,
        notes: documentState.notePages,
    };

    // ─── Dictation (Voice-to-Text Transcription) ─────────────────────
    // Voice Capture Engine retrofit (2026-11-18): the browser-level Web
    // Speech API is RETIRED — dictation records with MediaRecorder and every
    // ~10s batch is transcribed by the DEDICATED backend service (Whisper
    // first, Gemini fallback). Text lands at the saved cursor, the verbatim
    // transcript accumulates in rawTranscriptRef, and the Vega dual-output
    // ceremony (clean + save both tiers) runs on stop.
    const [isDictating, setIsDictating] = useState(false);
    const [dictationSupported, setDictationSupported] = useState(false);
    const [interimText, setInterimText] = useState('');
    // ─── DICTATION REPAIR REFS ──────────────────────────────────────
    // userStoppedRef: user explicitly tapped stop
    // insertPosRef: saved editor position so transcript always lands at the
    //   cursor the user had when dictation started, even if they tap
    //   elsewhere mid-dictation.
    const userStoppedRef = useRef(false);
    const insertPosRef = useRef<number | null>(null);

    // ─── VEGA DUAL-OUTPUT STATE (Aug 2026) ───────────────────────────────
    // rawTranscriptRef: accumulates the verbatim transcript during dictation.
    //   On stop, this is persisted to notePages.rawTranscript via the
    //   saveTranscripts mutation. Never edited — the source of truth for
    //   dispute resolution if the cleaned version is ever challenged.
    // isCleaning: shows a spinner during the Gemini cleanup pass (Vega mode)
    // showRawTranscript: UI toggle to switch the editor between raw/cleaned
    //   views. Default = cleaned (more readable), but the user can flip to
    //   raw to verify or copy verbatim text.
    const rawTranscriptRef = useRef<string>('');
    const [isCleaning, setIsCleaning] = useState(false);
    const [showRawTranscript, setShowRawTranscript] = useState(false);
    const [hasExistingTranscript, setHasExistingTranscript] = useState(false);
    const cleanTranscriptAction = useAction(api.noteDictation.cleanTranscript) as any;
    const saveTranscripts = useMutation(api.noteDictation.saveTranscripts);

    // ─── THE DICTATION ENGINE (A1, promoted to primary 2026-11-18) ────
    // MediaRecorder captures the mic; every ~10 seconds the buffered audio
    // is converted to 16 kHz WAV and transcribed by the backend provider
    // chain (Whisper → Gemini) with the Nigerian-English verbatim prompt.
    // Text lands at the saved cursor, the verbatim transcript accumulates
    // in rawTranscriptRef, and the Vega dual-output ceremony runs on stop
    // (cleanTranscript + saveTranscripts).
    const aiRecorderRef = useRef<MediaRecorder | null>(null);
    const aiStreamRef = useRef<MediaStream | null>(null);
    const aiChunksRef = useRef<Blob[]>([]);
    const aiTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const aiTailRef = useRef('');               // last words of the previous segment
    const aiProcessingRef = useRef(false);      // guards concurrent segment calls
    const aiGotAnyTextRef = useRef(false);      // drives the "no speech detected" toast
    // WebM init segment (2026-11-25): MediaRecorder timeslices carry the
    // header only in chunk 1 — later Cluster-only batches are undecodable
    // without the init prepended (see webmToWav.ts header note).
    const aiInitSegmentRef = useRef<Blob | null>(null);
    const aiInitSplitPromiseRef = useRef<Promise<WebmInitSplit | null> | null>(null);
    const aiChunkedModeRef = useRef<boolean | null>(null); // false = non-WebM → whole-take mode
    const [aiTranscribing, setAiTranscribing] = useState(false); // status bar indicator

    // ─── APPEND BY VOICE (owner addendum, 2026-11-18) ───────────────────
    // "When viewing a previously saved voice note or attendance note inside
    // a Matter, include a compact 'Append by Voice' button that opens the
    // recorder and appends new transcribed dictation onto the bottom of
    // that existing note (with an optional timestamp separator)."
    // pendingAppendRef: when the user taps Append while viewing the RAW
    // transcript tier, we first flip back to the content view (the effect
    // below rewrites the editor), THEN run the separator + dictation start.
    const pendingAppendRef = useRef(false);

    /** Insert the timestamp separator at the very end of the note and start
     * the dictation engine with the cursor parked after it — every spoken
     * word lands in a new timestamped block at the bottom of the note. */
    const beginAppendDictation = async () => {
        if (!editor || isDictating || isCleaning) return;
        // Seed the raw accumulator with the note's EXISTING transcript so
        // the stop ceremony re-runs the cleanup pass across the COMBINED
        // text (smart re-evaluation on appended text).
        const existingRaw = (page.rawTranscript || '').trim();
        rawTranscriptRef.current = existingRaw ? existingRaw + ' ' : '';
        userStoppedRef.current = false;
        try {
            const end = editor.state.doc.content.size;
            editor.chain().focus().setTextSelection(end).run();
            editor.chain().insertContent(`<p><em>${appendSeparatorLabel(new Date())}</em></p>`).run();
            insertPosRef.current = editor.state.selection.from;
        } catch {
            insertPosRef.current = null;
        }
        await startAiAudioDictation();
    };

    const startAppendVoiceDictation = async () => {
        if (!editor || isDictating || isCleaning) return;
        if (showRawTranscript) {
            // The raw/cleaned toggle effect rewrites the editor content on
            // switch — defer the separator until after that settles.
            pendingAppendRef.current = true;
            setShowRawTranscript(false);
            return;
        }
        await beginAppendDictation();
    };

    // Check if the current note already has transcripts (from a prior dictation)
    useEffect(() => {
        setHasExistingTranscript(!!(page.rawTranscript || page.cleanedTranscript));
    }, [page.rawTranscript, page.cleanedTranscript, page.id]);

    useEffect(() => {
        // Voice Capture Engine: support = secure context + getUserMedia +
        // MediaRecorder (NOT the Web Speech API — retired).
        setDictationSupported(recorderSupported());
    }, []);

    // A1 (2026-10-07): release the mic if the editor unmounts mid-dictation.
    useEffect(() => () => {
        if (aiTimerRef.current) clearInterval(aiTimerRef.current);
        try { if (aiRecorderRef.current && aiRecorderRef.current.state !== 'inactive') aiRecorderRef.current.stop(); } catch {}
        // Release our claim on the SHARED mic stream (micStream.ts owns the
        // tracks — stopping them here would race the next recording).
        if (aiStreamRef.current) {
            releaseMicStream();
            aiStreamRef.current = null;
        }
    }, []);

    // Process transcript — convert spoken punctuation commands to actual punctuation
    const processTranscript = (text: string): string => {
        return text
            .replace(/\bperiod\b/gi, '.')
            .replace(/\bcomma\b/gi, ',')
            .replace(/\bquestion mark\b/gi, '?')
            .replace(/\bexclamation (mark|point)\b/gi, '!')
            .replace(/\bnew line\b/gi, '\n')
            .replace(/\bnew paragraph\b/gi, '\n\n')
            .replace(/\bcolon\b/gi, ':')
            .replace(/\bsemicolon\b/gi, ';')
            .replace(/\bopen quote\b/gi, '"')
            .replace(/\bclose quote\b/gi, '"')
            .replace(/\bhyphen\b/gi, '-');
    };

    // ─── Insert transcript at the saved cursor position ─────────────────
    // Avoids editor.chain().focus() which steals focus from the mic indicator
    // and (worse) scrolls the page. Inserts at insertPosRef if set, else at
    // the current cursor.
    const insertTranscript = (text: string) => {
        if (!editor) return;
        try {
            const pos = insertPosRef.current;
            if (pos !== null && pos >= 0 && pos <= editor.state.doc.content.size) {
                // Restore the saved cursor and insert there
                editor.chain().setTextSelection(pos).insertContent(text).run();
                // Advance the saved position past what we just inserted
                insertPosRef.current = pos + text.length;
            } else {
                // Fallback: insert at current cursor (no focus stealing)
                editor.chain().insertContent(text).run();
            }
        } catch (err) {
            console.warn('[Dictation] insertContent failed:', err);
        }
    };

    // ─── A1: AI-audio segment processing ────────────────────────────
    // Transcribes one ~10s batch of audio chunks and lands the text in the
    // editor + the raw accumulator. Mirrors the proven SaveToNoteForm
    // engine (Unified Dictation), adapted to the dual-output pipeline.
    const processAiAudioChunks = async (chunks: Blob[]): Promise<string> => {
        if (chunks.length === 0) return '';
        const totalSize = chunks.reduce((s, b) => s + b.size, 0);
        if (totalSize < 500) return ''; // sub-second noise — final handler warns

        setAiTranscribing(true);
        try {
            const combined = buildBatchBlob(aiInitSegmentRef.current, chunks, chunks[0]?.type || 'audio/webm');
            const wavBlob = await convertBlobToWav(combined);
            const base64Audio: string = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('Failed to read audio data.'));
                reader.onloadend = () => {
                    const result = reader.result as string;
                    if (!result || !result.includes(',')) {
                        reject(new Error('Audio data was empty.'));
                        return;
                    }
                    resolve(result);
                };
                reader.readAsDataURL(wavBlob);
            });

            // Voice Capture Engine (2026-11-18): the batch goes through the
            // DEDICATED backend transcription service — Whisper when the
            // platform key is configured, Gemini otherwise. Same verbatim
            // Nigerian-English prompt, same continuity tail.
            const { text } = await transcribeBatch({
                audioBase64: base64Audio,
                continuationTail: aiTailRef.current || undefined,
            });

            if (text && text.trim()) {
                aiGotAnyTextRef.current = true;
                // Vega raw transcript: verbatim source of truth (same contract
                // as the Web Speech path — accumulated before any processing).
                if (isDualMode) {
                    rawTranscriptRef.current += text.trim() + ' ';
                }
                // Gemini punctuates natively — no spoken-command substitution
                // here (processTranscript stays Web-Speech-only: applying it to
                // prose would mangle phrases like "the period of limitation").
                insertTranscript(text.trim() + ' ');
                aiTailRef.current = text.trim().split(/\s+/).slice(-10).join(' ');
                setInterimText('');
                return text.trim();
            }
            return '';
        } catch (err: any) {
            // Mid-session segment failures shouldn't kill the dictation — the
            // remaining audio is still valuable. Only the final segment warns.
            console.warn('[AI Dictation] segment failed:', err?.message);
            return '';
        } finally {
            setAiTranscribing(false);
        }
    };

    const startAiAudioDictation = async () => {
        let claimedMic = false;
        try {
            // Shared mic manager — see micStream.ts (ONE stream per session).
        const stream = await acquireMicStream();
        claimedMic = true;
            // Pick the best supported codec — same preference order as the
            // Unified Dictation Engine in SaveToNoteForm.
            let mimeType = 'audio/webm';
            if (!MediaRecorder.isTypeSupported('audio/webm')) {
                if (MediaRecorder.isTypeSupported('audio/mp4')) mimeType = 'audio/mp4';
                else if (MediaRecorder.isTypeSupported('audio/ogg')) mimeType = 'audio/ogg';
                else if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) mimeType = 'audio/webm;codecs=opus';
            }
            const recorder = new MediaRecorder(stream, { mimeType });
            aiRecorderRef.current = recorder;
            aiStreamRef.current = stream;
            aiChunksRef.current = [];
            aiTailRef.current = '';
            aiGotAnyTextRef.current = false;
            aiInitSegmentRef.current = null;
            aiInitSplitPromiseRef.current = null;
            aiChunkedModeRef.current = null;

            recorder.ondataavailable = (e) => {
                if (e.data.size === 0) return;
                aiChunksRef.current.push(e.data);
                // FIRST chunk: split once into init segment + Cluster tail;
                // later batches are re-headed with the init (webmToWav.ts).
                if (!aiInitSplitPromiseRef.current) {
                    aiInitSplitPromiseRef.current = extractWebmInitSegment(e.data)
                        .then((split) => {
                            if (split) {
                                aiInitSegmentRef.current = split.initSegment;
                                aiChunkedModeRef.current = true;
                                if (split.remainder) {
                                    aiChunksRef.current = [split.remainder, ...aiChunksRef.current.slice(1)];
                                } else {
                                    aiChunksRef.current = aiChunksRef.current.slice(1);
                                }
                            } else {
                                aiChunkedModeRef.current = false;
                            }
                            return split;
                        })
                        .catch(() => {
                            aiChunkedModeRef.current = false;
                            return null;
                        });
                }
            };

            recorder.start(1000); // 1s timeslices — segments drain every ~10s
            // Focus the editor ONCE at start so the cursor is valid (mirrors
            // the Web Speech path; no re-focus during dictation).
            editor?.commands.focus();
            setIsDictating(true);

            aiTimerRef.current = setInterval(async () => {
                if (aiProcessingRef.current) return;
                // Non-WebM recorders (Safari mp4 etc.) have no init segment —
                // keep accumulating; the whole take transcribes once at stop.
                if (aiChunkedModeRef.current === false) return;
                if (aiRecorderRef.current?.state === 'recording' && aiChunksRef.current.length > 0) {
                    aiProcessingRef.current = true;
                    try {
                        await aiInitSplitPromiseRef.current;
                        const batch = aiChunksRef.current;
                        aiChunksRef.current = [];
                        await processAiAudioChunks(batch);
                    }
                    finally { aiProcessingRef.current = false; }
                }
            }, 10_000);
        } catch (err: any) {
       
            if (claimedMic) releaseMicStream();     console.error('[AI Dictation] mic/stream failed:', err);
            addToast('Microphone unavailable. Grant microphone permission and try again.', { type: 'error' });
            setIsDictating(false);
        }
    };

    // Stops the AI-audio engine and drains the final segment BEFORE the
    // dual-output ceremony runs — the ceremony reads rawTranscriptRef, so it
    // must not race the last in-flight audio.
    const stopAiAudioDictation = (): Promise<void> => new Promise((resolve) => {
        if (aiTimerRef.current) { clearInterval(aiTimerRef.current); aiTimerRef.current = null; }
        const finish = async () => {
            if (aiStreamRef.current) {
                releaseMicStream();
                aiStreamRef.current = null;
            }
            const finalChunks = aiChunksRef.current;
            aiChunksRef.current = [];
            // The first-chunk split must settle before the final batch is
            // assembled (mirrors the periodic tick).
            try { await aiInitSplitPromiseRef.current; } catch { /* fallback set */ }
            try { await processAiAudioChunks(finalChunks); } catch { /* keep whatever raw we have */ }
            if (!aiGotAnyTextRef.current) {
                addToast('No speech detected. Speak a little louder or closer to the microphone.', { type: 'info' });
            }
            resolve();
        };
        const recorder = aiRecorderRef.current;
        if (!recorder || recorder.state === 'inactive') { finish(); return; }
        recorder.onstop = () => { finish(); };
        try { recorder.stop(); } catch { finish(); }
    });

    const toggleDictation = async () => {
        if (isDictating) {
            userStoppedRef.current = true;
            // Drain the final audio segment BEFORE the ceremony reads
            // rawTranscriptRef — otherwise the last ~10s of speech would
            // miss the cleanup + save.
            try { await stopAiAudioDictation(); } catch { /* keep whatever raw we have */ }
            setIsDictating(false);
            setInterimText('');

            // ─── VEGA DUAL-OUTPUT: clean the accumulated raw transcript ────
            // After the user stops dictating, send the raw transcript to Gemini
            // for cleanup. Both versions are persisted to notePages so the
            // user can toggle between them. The raw is preserved verbatim
            // (liability protection); the cleaned is what they'll normally view.
            //
            // Atrium mode skips this entirely — property notes are lighter-weight
            // and don't need the dual-output ceremony.
            if (isDualMode && rawTranscriptRef.current.trim() && page.id) {
                const rawToClean = rawTranscriptRef.current.trim();
                setIsCleaning(true);
                // Build a context hint for better cleanup decisions
                const contextHint = page.matterId
                    ? 'legal matter note'
                    : page.propertyId
                        ? 'property note'
                        : 'legal practice note';
                // Fire-and-forget — the cleanup runs in the background while
                // the user keeps editing. Toasts update them on success/failure.
                (async () => {
                    try {
                        const cleaned = await cleanTranscriptAction({
                            rawTranscript: rawToClean,
                            contextHint,
                            // P1 FIX (2026-09-15): the firm key lives at
                            // aiSettings.firmGeminiApiKey (AgentSettings save
                            // path, geminiService readers). The old read used
                            // the same field WITHOUT the "firm" prefix — a
                            // field nobody writes — so dictation cleanup
                            // silently lost the firm fallback key on every
                            // call.
                            firmGeminiApiKey: (coreState.firmDetails as any)?.aiSettings?.firmGeminiApiKey,
                            // ROUND QA (§3): the action is session-gated now.
                            sessionToken: (bearerToken ?? undefined),
                        });
                        // Persist both versions to the backend
                        await saveTranscripts({
                            noteId: page.id as any,
                            rawTranscript: rawToClean,
                            cleanedTranscript: cleaned || undefined,
                            dictationMode: 'vega_dual',
                            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                        });
                        addToast(
                            'AI cleaned your dictation. Raw transcript preserved — toggle to view it.',
                            { type: 'success', duration: 5000 }
                        );
                        setHasExistingTranscript(true);
                    } catch (e: any) {
                        console.error('[Dictation] Cleanup failed:', e);
                        // Still save the raw transcript so it's not lost
                        try {
                            await saveTranscripts({
                                noteId: page.id as any,
                                rawTranscript: rawToClean,
                                cleanedTranscript: undefined,
                                dictationMode: 'vega_dual',
                                userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                            });
                        } catch {}
                        addToast(
                            `AI cleanup failed: ${e?.message || 'unknown error'}. Raw transcript saved — you can edit manually or retry from the toolbar.`,
                            { type: 'warning', duration: 7000 }
                        );
                    } finally {
                        setIsCleaning(false);
                    }
                })();
                // Reset for next session
                rawTranscriptRef.current = '';
            } else if (dictationMode === 'atrium_single') {
                // Atrium: optionally run a light cleanup pass
                // For now, just persist the raw + dictationMode so the backend
                // knows this note was dictated. The light cleanup is a future
                // enhancement — current behavior matches the old single-pass flow.
                if (page.id) {
                    try {
                        await saveTranscripts({
                            noteId: page.id as any,
                            rawTranscript: rawTranscriptRef.current.trim(),
                            cleanedTranscript: undefined,
                            dictationMode: 'atrium_single',
                            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                        });
                    } catch (e) {
                        console.warn('[Dictation] Atrium save failed:', e);
                    }
                }
                rawTranscriptRef.current = '';
            }
            return;
        }
        if (!editor) return;

        // Reset state for a fresh session
        userStoppedRef.current = false;
        // Reset raw transcript accumulator (Vega mode)
        rawTranscriptRef.current = '';
        // Save the current cursor position so transcripts land here regardless
        // of where the user taps during dictation.
        try {
            insertPosRef.current = editor.state.selection.from;
        } catch {
            insertPosRef.current = null;
        }

        // ─── THE ENGINE (2026-11-18): the backend-audio dictation engine is
        // the ONLY path — MediaRecorder capture, Whisper-class backend
        // transcription, dual-output ceremony on stop. The browser-level Web
        // Speech API is retired (silent failures on mobile, WebView quirks).
        await startAiAudioDictation();
    };


    const savePendingChanges = useCallback((html?: string) => {
        if (currentPageId.current) {
            const titleInput = document.getElementById(`note-title-input-${currentPageId.current}`) as HTMLInputElement;
            const title = titleInput ? titleInput.value : page.title;
            const content = html !== undefined ? html : (page.content || ''); // We inject html explicitly
            onSave(currentPageId.current, title, content);
        }
    }, [page, onSave]);

    const debouncedSave = useCallback((html: string) => {
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = window.setTimeout(() => {
            savePendingChanges(html);
        }, 1500);
    }, [savePendingChanges]);

    const editor = useEditor({
        extensions: [
            StarterKit,
            Underline,
            Link.configure({ openOnClick: false }),
            Placeholder.configure({ placeholder: 'Start writing your note... Type [[ to link to a matter, contact, or document.' }),
        ],
        content: page.content || '',
        onUpdate: ({ editor }) => {
            if (!isProgrammaticChange.current) {
                debouncedSave(safeGetHTML(editor));

                // ─── Bidirectional Link Autocomplete ────────────────────
                // Check if the user just typed [[ and show autocomplete
                const cursorPos = editor.state.selection.from;
                // TipTap v3: editor.getText() takes 0-1 args. Use the ProseMirror
                // doc API directly to get text between two positions.
                const textBefore = editor.state.doc.textBetween(0, cursorPos, '\n', '\n');
                const lastOpen = textBefore.lastIndexOf('[[');
                if (lastOpen !== -1) {
                    const textBetween = textBefore.substring(lastOpen + 2);
                    // No closing ]] yet, no newline, and less than 50 chars
                    if (!textBetween.includes(']]') && !textBetween.includes('\n') && textBetween.length < 50) {
                        setLinkQuery(textBetween);
                        setLinkVisible(true);
                        linkStartPos.current = lastOpen;
                        const results = searchEntities(textBetween, linkEntities, 8);
                        setLinkResults(results);
                        setLinkSelectedIndex(0);

                        // Position the dropdown near the cursor
                        const coords = editor.view.coordsAtPos(cursorPos);
                        setLinkPosition({ top: coords.bottom + 4, left: coords.left });
                    } else {
                        setLinkVisible(false);
                    }
                } else {
                    setLinkVisible(false);
                }
            }
        },
        editorProps: {
            attributes: {
                class: 'prose dark:prose-invert prose-sm sm:prose-base focus:outline-none min-h-[500px] w-full max-w-none px-4 sm:px-6 py-4 custom-scrollbar',
            },
            handleKeyDown: (view, event) => {
                // Handle autocomplete keyboard navigation
                if (linkVisible && linkResults.length > 0) {
                    if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        setLinkSelectedIndex(prev => Math.min(prev + 1, linkResults.length - 1));
                        return true;
                    }
                    if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        setLinkSelectedIndex(prev => Math.max(prev - 1, 0));
                        return true;
                    }
                    if (event.key === 'Enter' && linkResults[linkSelectedIndex]) {
                        event.preventDefault();
                        insertLink(linkResults[linkSelectedIndex]);
                        return true;
                    }
                    if (event.key === 'Escape') {
                        setLinkVisible(false);
                        return true;
                    }
                }
                return false;
            },
        },
    });

    // Insert a [[Link]] into the editor at the cursor position
    const insertLink = (result: EntitySearchResult) => {
        if (!editor) return;
        const startPos = linkStartPos.current;
        if (startPos === -1) return;

        const cursorPos = editor.state.selection.from;
        // Delete the [[partial text and insert [[Full Label]]
        editor.chain()
            .focus()
            .deleteRange({ from: startPos + 1, to: cursorPos }) // delete from [ to cursor
            .insertContent(`[${result.label}]]`)
            .run();

        setLinkVisible(false);
        setLinkQuery('');
    };

    // Cleanup effect to save on unmount/re-render
    useEffect(() => {
        const pageIdToSave = currentPageId.current;
        const currentHtml = isEditorLive(editor) ? safeGetHTML(editor) : undefined;

        return () => {
            if (saveTimeoutRef.current) {
                clearTimeout(saveTimeoutRef.current);
            }
            if (pageIdToSave && currentHtml !== undefined) {
                const titleInput = document.getElementById(`note-title-input-${pageIdToSave}`) as HTMLInputElement;
                const title = titleInput ? titleInput.value : page.title;
                onSave(pageIdToSave, title, currentHtml);
            }
        };
    }, [onSave, page.title, editor]);


    useEffect(() => {
        if (editor && page) {
            if (currentPageId.current !== page.id) {
                isProgrammaticChange.current = true;
                editor.commands.setContent(page.content || '');
                isProgrammaticChange.current = false;
            }
        }
        currentPageId.current = page ? page.id : null;
    }, [page, editor]);

    // ─── VEGA DUAL-OUTPUT: swap editor content when toggling raw/cleaned ──
    // When the user clicks the "Raw ⇄ Cleaned" toggle, swap the editor's
    // content between the cleaned version (page.content, the default view)
    // and the verbatim raw transcript (page.rawTranscript, wrapped in <pre>
    // to preserve whitespace and visually distinguish it).
    useEffect(() => {
        if (!editor || !hasExistingTranscript || !isDualMode) return;
        isProgrammaticChange.current = true;
        if (showRawTranscript && page.rawTranscript) {
            // Show raw transcript — preserve as plain text in a <pre> block
            // so the user can see exactly what was recognized, including
            // any recognition errors the AI cleanup would have fixed.
            editor.commands.setContent(`<pre>${page.rawTranscript.replace(/</g, '&lt;')}</pre>`);
        } else {
            // Show cleaned/content version
            editor.commands.setContent(page.content || '');
        }
        isProgrammaticChange.current = false;
        // Append by Voice deferred start: the view just settled — drop the
        // timestamp separator and open the mic now.
        if (pendingAppendRef.current) {
            pendingAppendRef.current = false;
            void beginAppendDictation();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showRawTranscript, hasExistingTranscript]);

    const isDemo = currentUser?.email === 'demo@practicepro.ng';

    // PHASE 1: Fetch full content on-demand if missing
    // ID FIX (Practice Notes crash, 2026-12-17): prefer the Convex `_id` over
    // the client-preserved UUID in `id` — db.get() throws on non-base32 ids.
    const pageConvexId = (page as any)?._id ? String((page as any)._id) : page.id;
    const fullPage = useQuery(
        api.myFunctions.getNotePage,
        !isDemo && currentUser?.firmId ? { pageId: pageConvexId, firmId: currentUser?.firmId || '', sessionToken: (bearerToken ?? undefined) } : 'skip'
    ) as any;

    useEffect(() => {
        if (fullPage && fullPage.content !== undefined && editor && isEditorLive(editor)) {
            const currentContent = safeGetHTML(editor);
            if (!currentContent || currentContent === '<p></p>' || (page.content === undefined && fullPage.content)) {
                isProgrammaticChange.current = true;
                editor.commands.setContent(fullPage.content || '');
                isProgrammaticChange.current = false;
            }
        }
    }, [fullPage, editor, page.content]);

    return (
        <div className="flex-grow flex flex-col min-w-0 h-full">
            <div className="p-4 sm:p-6 border-b border-slate-200 dark:border-dim-700 flex-shrink-0 space-y-2">
                {showBackButton && (
                    <button onClick={onBack} className="flex md:hidden items-center text-sm font-semibold text-slate-600 dark:text-zinc-300 hover:text-primary-600 mb-2">
                        <BackIcon /> Back
                    </button>
                )}
                {breadcrumbItems.length > 0 && onBreadcrumbNav && (
                    <div className="hidden md:flex items-center gap-1 text-sm text-slate-500 dark:text-zinc-400 truncate">
                        {breadcrumbItems.map((item, index) => (
                            <React.Fragment key={index}>
                                {index < breadcrumbItems.length - 1 ? (
                                    <>
                                        <button onClick={() => onBreadcrumbNav(item.path)} className="hover:underline truncate max-w-[120px]">{item.name}</button>
                                        <span>/</span>
                                    </>
                                ) : (
                                    <span className="font-semibold text-slate-700 dark:text-zinc-200 truncate">{item.name}</span>
                                )}
                            </React.Fragment>
                        ))}
                    </div>
                )}
                <div className="flex items-start gap-2">
                    <div className="flex-grow">
                        <input autoComplete="off" data-lpignore="true" 
                            id={`note-title-input-${page.id}`}
                            type="text"
                            key={page.id}
                            defaultValue={page.title}
                            onChange={(e) => {
                                if (editor) debouncedSave(safeGetHTML(editor));
                            }}
                            className="text-3xl font-bold bg-transparent focus:outline-none w-full text-slate-900 dark:text-white"
                            placeholder="Untitled Page"
                        />
                        <div className="text-xs text-slate-500 dark:text-dim-400 mt-2">
                            Last updated: {timeAgo(page.updatedAt)}
                            <button onClick={() => onCopy(page.id)} className="ml-4 font-semibold text-primary-600 hover:underline">Copy</button>
                            <button onClick={() => onDelete(page.id)} className="ml-4 font-semibold text-red-500 hover:underline">Delete</button>
                        </div>
                    </div>
                    <div className="flex-shrink-0 ml-4 flex items-center gap-2 mt-2">
                        {matter && (
                            <button onClick={() => onNavigateToMatter(matter.id)} className="flex-shrink-0 px-3 py-1 bg-primary-100 dark:bg-primary-900/40 text-primary-800 dark:text-primary-200 rounded-full text-xs font-semibold hover:bg-primary-200 dark:hover:bg-primary-900/60">
                                {matter.title}
                            </button>
                        )}
                    </div>
                </div>
                
                {/* Minimal Tiptap Toolbar + Dictation */}
                {editor && (
                    <div className="flex items-center gap-1 pt-2 flex-wrap">
                        <button onClick={() => editor.chain().focus().toggleBold().run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('bold') ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'}`}><b className="font-serif">B</b></button>
                        <button onClick={() => editor.chain().focus().toggleItalic().run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('italic') ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'}`}><i className="font-serif">I</i></button>
                        <button onClick={() => editor.chain().focus().toggleUnderline().run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('underline') ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'}`}><u className="font-serif">U</u></button>
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1"></div>
                        <button onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('heading', { level: 1 }) ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'} text-xs font-bold leading-none`}>H1</button>
                        <button onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('heading', { level: 2 }) ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'} text-xs font-bold leading-none`}>H2</button>
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1"></div>
                        <button onClick={() => editor.chain().focus().toggleBulletList().run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('bulletList') ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'} text-xs leading-none`}>• List</button>
                        <button onClick={() => editor.chain().focus().toggleOrderedList().run()} className={`p-1.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 ${editor.isActive('orderedList') ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/20' : 'text-slate-500'} text-xs leading-none`}>1. List</button>
                        {/* Dictation (Voice-to-Text). A1 (2026-10-07): two engines,
                            one button — Web Speech API where the browser supports
                            it (Chrome/Edge/Android WebView), AI-audio fallback
                            (MediaRecorder → 16 kHz WAV → Gemini 2.5 Flash with
                            domain prompt) on Safari/Firefox. Both feed the same
                            Vega dual-output ceremony on stop. */}
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1"></div>
                        <button
                            onClick={toggleDictation}
                            disabled={isCleaning}
                            className={`p-1.5 rounded transition-all flex items-center gap-1 ${
                                isDictating
                                    ? 'bg-red-500 text-white animate-pulse'
                                    : isCleaning
                                        ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400'
                                        : 'hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500'
                            }`}
                            title={
                                isDictating ? 'Stop dictation'
                                : isCleaning ? 'AI cleaning transcript…'
                                : (isDualMode
                                    ? 'Start voice dictation (Vega mode — preserves raw + cleaned transcript; text appears every ~10 seconds)'
                                    : 'Start voice dictation (single-pass; text appears every ~10 seconds)')
                            }
                        >
                            {isCleaning ? (
                                <div className="w-3.5 h-3.5 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
                            ) : (
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                                    <line x1="12" y1="19" x2="12" y2="23"/>
                                    <line x1="8" y1="23" x2="16" y2="23"/>
                                </svg>
                            )}
                            {isDictating && <span className="text-3xs font-bold">Listening...</span>}
                            {isCleaning && <span className="text-3xs font-bold">Cleaning...</span>}
                        </button>
                        {/* APPEND BY VOICE (owner addendum, 2026-11-18): opens
                            the recorder and appends a timestamped dictation
                            block onto the BOTTOM of this existing note — for
                            attendance notes and saved voice notes inside a
                            matter. The stop ceremony re-cleans the COMBINED
                            transcript (raw + cleaned tiers both updated).
                            Built on the ui/ Button primitive (ADR-0004 — no
                            new raw form elements). */}
                        <Button
                            variant="primary"
                            size="sm"
                            minTouchTarget
                            icon={MicPlusIcon}
                            onClick={startAppendVoiceDictation}
                            disabled={isDictating || isCleaning || !dictationSupported}
                            title="Append by Voice — adds a timestamped dictation block to the end of this note. Your words are transcribed by the same voice engine and the AI cleanup re-runs across the whole note."
                        >
                            Append by Voice
                        </Button>
                        {/* VEGA DUAL-OUTPUT: raw/cleaned toggle + AI-disclosure marker.
                            Only shown after dictation completes (hasExistingTranscript).
                            Atrium mode doesn't get the toggle — single-pass only. */}
                        {hasExistingTranscript && isDualMode && (
                            <button
                                onClick={() => setShowRawTranscript(!showRawTranscript)}
                                className="px-2 py-1 rounded text-3xs font-bold uppercase tracking-wider bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400 hover:bg-violet-100 dark:hover:bg-violet-900/40 transition-colors flex items-center gap-1"
                                title="Toggle between AI-cleaned and verbatim raw transcript. Raw is preserved for dispute resolution — never edited automatically."
                            >
                                {showRawTranscript ? '📄 Raw' : '✨ Cleaned'}
                                <span className="opacity-60">⇄</span>
                            </button>
                        )}
                        {hasExistingTranscript && isDualMode && !showRawTranscript && (
                            <span className="text-3xs text-violet-500 dark:text-violet-400 italic">
                                AI-cleaned from dictation
                            </span>
                        )}
                        {/* Note Templates — quick-start templates for common note types */}
                        <div className="w-px h-4 bg-slate-200 dark:bg-zinc-700 mx-1"></div>
                        <select
                            onChange={(e) => {
                                if (!editor || !e.target.value) return;
                                const templates: Record<string, string> = {
                                    meeting: '<h2>Meeting Notes</h2><p><strong>Date:</strong> </p><p><strong>Attendees:</strong> </p><p><strong>Agenda:</strong></p><ul><li> </li></ul><p><strong>Discussion:</strong></p><p></p><p><strong>Action Items:</strong></p><ul><li> </li></ul><p><strong>Next Meeting:</strong> </p>',
                                    matter_summary: '<h2>Matter Summary</h2><p><strong>Matter:</strong> </p><p><strong>Client:</strong> </p><p><strong>Stage:</strong> </p><p><strong>Key Facts:</strong></p><ul><li> </li></ul><p><strong>Legal Issues:</strong></p><ul><li> </li></ul><p><strong>Strategy:</strong></p><p></p><p><strong>Next Steps:</strong></p><ul><li> </li></ul>',
                                    property_inspection: '<h2>Property Inspection Report</h2><p><strong>Property:</strong> </p><p><strong>Unit:</strong> </p><p><strong>Date:</strong> </p><p><strong>Inspector:</strong> </p><p><strong>Condition:</strong></p><ul><li>Exterior: </li><li>Interior: </li><li>Plumbing: </li><li>Electrical: </li><li>Structural: </li></ul><p><strong>Issues Found:</strong></p><ul><li> </li></ul><p><strong>Recommendations:</strong></p><ul><li> </li></ul>',
                                    deposition: '<h2>Deposition Notes</h2><p><strong>Witness:</strong> </p><p><strong>Date:</strong> </p><p><strong>Matter:</strong> </p><p><strong>Key Testimony:</strong></p><ul><li> </li></ul><p><strong>Contradictions:</strong></p><ul><li> </li></ul><p><strong>Follow-up Questions:</strong></p><ul><li> </li></ul>',
                                    call_log: '<h2>Call Log</h2><p><strong>Date/Time:</strong> </p><p><strong>Caller:</strong> </p><p><strong>Recipient:</strong> </p><p><strong>Duration:</strong> </p><p><strong>Summary:</strong></p><p></p><p><strong>Action Items:</strong></p><ul><li> </li></ul>',
                                };
                                const template = templates[e.target.value];
                                if (template) {
                                    editor.chain().focus().setContent(template).run();
                                    addToast('Template inserted', { type: 'success' });
                                }
                                e.target.value = '';
                            }}
                            className="text-2xs font-bold px-1.5 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-700"
                            defaultValue=""
                            title="Insert a template"
                        >
                            <option value="">Template</option>
                            <option value="meeting">Meeting Notes</option>
                            <option value="matter_summary">Matter Summary</option>
                            <option value="property_inspection">Property Inspection</option>
                            <option value="deposition">Deposition Notes</option>
                            <option value="call_log">Call Log</option>
                        </select>
                    </div>
                )}
            </div>
            <div className="flex-grow min-h-0 relative overflow-y-auto custom-scrollbar">
                {!isDemo && !fullPage && !page.content && (
                    <div className="absolute inset-0 z-10 bg-white/50 dark:bg-zinc-900/50 flex items-center justify-center backdrop-blur-[1px]">
                        <div className="flex items-center gap-2 text-slate-500 text-sm font-medium">
                            <div className="w-4 h-4 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
                            Loading content...
                        </div>
                    </div>
                )}
                <EditorContent editor={editor} />

                {/* Bidirectional Link Autocomplete Dropdown */}
                {linkVisible && linkResults.length > 0 && (
                    <div
                        className={`fixed ${Z_CLASS.modal} bg-white dark:bg-zinc-800 rounded-lg shadow-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden min-w-[280px] max-w-[360px] animate-in zoom-in-95 duration-150`}
                        style={{ top: linkPosition.top, left: linkPosition.left }}
                    >
                        <div className="px-3 py-1.5 bg-slate-50 dark:bg-zinc-900/50 border-b border-slate-100 dark:border-zinc-700">
                            <p className="text-2xs font-bold text-slate-400 uppercase tracking-wider">Link to</p>
                        </div>
                        <div className="max-h-[240px] overflow-y-auto py-1">
                            {linkResults.map((result, index) => (
                                <button
                                    key={`${result.type}-${result.id}`}
                                    onMouseDown={(e) => { e.preventDefault(); insertLink(result); }}
                                    onMouseEnter={() => setLinkSelectedIndex(index)}
                                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors ${index === linkSelectedIndex ? 'bg-indigo-50 dark:bg-indigo-900/20' : 'hover:bg-slate-50 dark:hover:bg-zinc-700/50'}`}
                                >
                                    <div className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-3xs font-black uppercase ${
                                        result.type === 'matter' ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400' :
                                        result.type === 'contact' ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400' :
                                        result.type === 'property' ? 'bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400' :
                                        result.type === 'document' ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400' :
                                        'bg-violet-100 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400'
                                    }`}>
                                        {result.type.charAt(0)}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className={`text-sm font-semibold truncate ${index === linkSelectedIndex ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-700 dark:text-zinc-300'}`}>
                                            {result.label}
                                        </p>
                                        <p className="text-2xs text-slate-400 dark:text-zinc-500 capitalize">{result.subtitle}</p>
                                    </div>
                                </button>
                            ))}
                        </div>
                        <div className="px-3 py-1 bg-slate-50 dark:bg-zinc-900/50 border-t border-slate-100 dark:border-zinc-700 flex items-center gap-3 text-3xs text-slate-400">
                            <span>↑↓ Navigate</span>
                            <span>↵ Select</span>
                            <span>Esc Close</span>
                        </div>
                    </div>
                )}
                {/* Interim dictation text — shows words as they're being spoken
                    but not yet finalized. Appears as greyed text at the bottom
                    of the editor so the user sees real-time transcription. */}
                {isDictating && interimText && (
                    <div className="px-4 sm:px-6 pb-2 text-sm text-slate-400 dark:text-zinc-500 italic">
                        {interimText}…
                    </div>
                )}
            </div>

            {/* Dictation status bar — floating at the bottom while listening */}
            {isDictating && (
                <div className="flex-shrink-0 bg-red-500/10 border-t border-red-200 dark:border-red-900/30 px-4 py-2 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                        <span className="text-xs font-bold text-red-600 dark:text-red-400">Listening…</span>
                        {/* The backend engine transcribes in ~10s batches, so
                            there is no word-by-word interim. */}
                        <span className="text-2xs text-slate-400">
                            {aiTranscribing ? 'Transcribing last segment…' : 'Your words appear every ~10 seconds'}
                        </span>
                    </div>
                    <button
                        onClick={toggleDictation}
                        className="px-3 py-1 bg-red-500 text-white rounded-lg text-xs font-bold hover:bg-red-600 transition-colors"
                    >
                        Stop
                    </button>
                </div>
            )}

            {/* Footer — word count + markdown export */}
            <div className="flex-shrink-0 border-t border-slate-200 dark:border-dim-700 px-4 py-1.5 flex items-center justify-between text-2xs text-slate-400 dark:text-zinc-500">
                <span>
                    {(() => {
                        const text = editor?.getText() || '';
                        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
                        return `${words} word${words !== 1 ? 's' : ''}`;
                    })()}
                </span>
                <button
                    onClick={() => {
                        if (!editor) return;
                        const text = editor.getText();
                        const title = (document.getElementById(`note-title-input-${page.id}`) as HTMLInputElement)?.value || page.title || 'Note';
                        const blob = new Blob([`# ${title}\n\n${text}`], { type: 'text/markdown' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${title.replace(/[^a-z0-9]/gi, '_')}.md`;
                        a.click();
                        URL.revokeObjectURL(url);
                    }}
                    className="hover:text-primary-600 dark:hover:text-primary-400 font-semibold transition-colors"
                    title="Export as Markdown"
                >
                    ⬇ Export .md
                </button>
            </div>
        </div>
    );
};