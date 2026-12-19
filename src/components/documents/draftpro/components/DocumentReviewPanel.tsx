/**
 * DocumentReviewPanel — the right-hand review surface of the rebuilt
 * DraftPro workspace (master brief §13, Phase 5/6): tracked changes,
 * comments, the pre-finalisation review, find & replace and the redline
 * comparison against the version opened in this session.
 *
 * Built on the ui/ primitives (ADR-0004). Every action is functional.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { X, Check, RotateCcw, MessageSquare, MessageSquarePlus, Trash2, Search, GitCompare, ShieldCheck, ChevronUp, ChevronDown, CornerDownLeft, ListOrdered, Plus } from 'lucide-react';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { Textarea } from '../../../ui/Textarea';
import { listTrackedChanges } from '../review/tracking/TrackChanges';
import { safeGetHTML, isEditorLive } from '../../../../utils/editorHtml';
import type { TrackedChange } from '../review/tracking/engine';
import { getThreads, threadAnchorText } from '../review/comments/Comments';
import type { CommentThread } from '../review/comments/commentStore';
import { reviewDocument } from '../review/prefinalisation';
import { listFootnotes } from '../footnotes/Footnote';
import { compareHtml } from '../review/compare/redline';
import { hitsOf, searchKey } from '../review/search/SearchHighlight';

export type ReviewView = 'changes' | 'comments' | 'finalise' | 'find' | 'compare' | 'notes';

const TABS: { id: ReviewView; label: string; icon: any }[] = [
    { id: 'changes', label: 'Changes', icon: Check },
    { id: 'comments', label: 'Comments', icon: MessageSquare },
    { id: 'finalise', label: 'Finalise', icon: ShieldCheck },
    { id: 'find', label: 'Find', icon: Search },
    { id: 'compare', label: 'Compare', icon: GitCompare },
    { id: 'notes', label: 'Notes', icon: ListOrdered },
];

export interface ReviewPanelProps {
    editor: Editor | null;
    view: ReviewView;
    onViewChange: (v: ReviewView) => void;
    onClose: () => void;
    /** Snapshot of the document when the editor opened — the compare baseline. */
    baselineHtml: string;
    onRebaseline: () => void;
    /** Auto-fill resolver for the pre-finalisation review (matter/property/firm). */
    resolveAutoFill?: (label: string) => string | null;
    filledThisSession: number;
    allowUnfilledPlaceholders: boolean;
    /** Open the existing fill-placeholders modal. */
    onFillPlaceholders: () => void;
    /** Continue the gated action (export/print) despite warnings. */
    onContinue: () => void;
    /** Present when the panel was opened BY a gate (export/print/save-final). */
    gateMode: boolean;
    /** Footnote position to focus when the Notes view opens (0 = none). */
    focusFootnotePos: number;
}

const relTime = (iso: string | undefined) => {
    if (!iso) return '';
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

function PanelButton({ children, onClick, disabled, className = '', title }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; className?: string; title?: string }) {
    return (
        <Button variant="bare" onClick={onClick} disabled={disabled} title={title}
            className={`text-2xs px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-40 ${className}`}>
            {children}
        </Button>
    );
}

function Empty({ text }: { text: string }) {
    return <p className="text-2xs text-slate-400 dark:text-zinc-500 px-3 py-6 text-center leading-relaxed">{text}</p>;
}

// ─── Tracked changes ────────────────────────────────────────────────────────
const ChangesView: React.FC<{ editor: Editor | null; changes: TrackedChange[]; tracking: boolean }> = ({ editor, changes, tracking }) => {
    const jump = (c: TrackedChange) => {
        if (!editor) return;
        const r = c.ranges[0];
        editor.chain().focus().setTextSelection({ from: r.from, to: r.to }).run();
    };
    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-2 flex items-center justify-between border-b border-slate-200 dark:border-zinc-800">
                <span className={`text-2xs font-bold ${tracking ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                    {tracking ? '● Tracking on' : '○ Tracking off'}
                </span>
                <span className="flex gap-1">
                    <PanelButton onClick={() => editor?.commands.acceptChange()} disabled={!changes.length} title="Accept all changes">Accept all</PanelButton>
                    <PanelButton onClick={() => editor?.commands.rejectChange()} disabled={!changes.length} title="Reject all changes">Reject all</PanelButton>
                </span>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                {changes.length === 0 && <Empty text={tracking ? 'No tracked changes yet. Edits you make now will be recorded here.' : 'No tracked changes. Turn on Track Changes (Review tab) to record edits.'} />}
                {changes.map((c) => (
                    <div key={`${c.id}:${c.type}`} className="px-3 py-2 border-b border-slate-100 dark:border-zinc-800/70 hover:bg-slate-50 dark:hover:bg-zinc-800/40 cursor-pointer" onClick={() => jump(c)} role="button" tabIndex={0}>
                        <div className="flex items-start gap-2">
                            <span className={`mt-0.5 text-3xs font-bold px-1 rounded ${c.type === 'insert' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'}`}>
                                {c.type === 'insert' ? 'INS' : 'DEL'}
                            </span>
                            <p className={`flex-1 text-xs leading-snug ${c.type === 'delete' ? 'line-through text-rose-700 dark:text-rose-300' : 'text-slate-700 dark:text-zinc-200'}`}>
                                {c.excerpt || '—'}
                            </p>
                        </div>
                        <div className="flex items-center justify-between mt-1 pl-7">
                            <span className="text-3xs text-slate-400 dark:text-zinc-500">{c.author} · {relTime(c.date)}</span>
                            <span className="flex gap-1" onClick={(e) => e.stopPropagation()} role="group">
                                <PanelButton onClick={() => editor?.chain().focus().acceptChange(c.id).run()} title={c.type === 'insert' ? 'Keep this insertion' : 'Accept this deletion'}>Accept</PanelButton>
                                <PanelButton onClick={() => editor?.chain().focus().rejectChange(c.id).run()} title={c.type === 'insert' ? 'Remove this insertion' : 'Restore this text'}>Reject</PanelButton>
                            </span>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

// ─── Comments ───────────────────────────────────────────────────────────────
const CommentsView: React.FC<{ editor: Editor | null; threads: CommentThread[]; selectionText: string }> = ({ editor, threads, selectionText }) => {
    const [draft, setDraft] = useState('');
    const [replyTo, setReplyTo] = useState<string | null>(null);
    const [replyDraft, setReplyDraft] = useState('');
    const [showResolved, setShowResolved] = useState(false);

    const jump = (t: CommentThread) => {
        if (!editor) return;
        let target: { from: number; to: number } | null = null as { from: number; to: number } | null;
        editor.state.doc.descendants((node: any, pos: number) => {
            if (target) return false;
            if (node.isText && node.marks.some((m: any) => m.type.name === 'comment' && m.attrs.tid === t.id)) {
                target = { from: pos, to: pos + node.nodeSize };
                return false;
            }
            return true;
        });
        if (target) {
            editor.chain().focus().setTextSelection({ from: target.from, to: target.to }).run();
        }
    };

    const open = threads.filter((t) => !t.resolved);
    const resolved = threads.filter((t) => t.resolved);

    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-zinc-800">
                <Textarea
                    aria-label="New comment"
                    placeholder={selectionText ? `Comment on “${selectionText.slice(0, 40)}${selectionText.length > 40 ? '…' : ''}”` : 'Select text in the document, then write a comment'}
                    value={draft}
                    onChange={(e: any) => setDraft(e.target.value)}
                    rows={2}
                    styleVariant="bare"
                    className="w-full text-xs bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-2 py-1.5"
                    containerClassName="mb-1"
                />
                <div className="flex items-center justify-between">
                    <span className="text-3xs text-slate-400">{open.length} open · {resolved.length} resolved</span>
                    <Button variant="primary" size="sm" disabled={!draft.trim() || !selectionText}
                        onClick={() => { editor?.chain().focus().setComment(draft.trim()).run(); setDraft(''); }}
                        title={selectionText ? 'Add comment to the selected text' : 'Select text first'}>
                        <MessageSquarePlus className="w-3 h-3 mr-1" /> Add
                    </Button>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                {threads.length === 0 && <Empty text="Select a passage in the document and add a comment. Comments stay out of every export." />}
                {open.map((t) => (
                    <ThreadCard key={t.id} t={t} editor={editor} onJump={() => jump(t)} replyTo={replyTo} setReplyTo={setReplyTo} replyDraft={replyDraft} setReplyDraft={setReplyDraft} anchor={threadAnchorText(editor?.state.doc, t.id)} />
                ))}
                {resolved.length > 0 && (
                    <div className="mt-1">
                        <Button variant="bare" onClick={() => setShowResolved((v) => !v)} className="text-3xs text-slate-400 px-3 py-1">
                            {showResolved ? <ChevronUp className="w-3 h-3 inline mr-1" /> : <ChevronDown className="w-3 h-3 inline mr-1" />}
                            {resolved.length} resolved
                        </Button>
                        {showResolved && resolved.map((t) => (
                            <ThreadCard key={t.id} t={t} editor={editor} onJump={() => jump(t)} replyTo={replyTo} setReplyTo={setReplyTo} replyDraft={replyDraft} setReplyDraft={setReplyDraft} anchor={threadAnchorText(editor?.state.doc, t.id)} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

const ThreadCard: React.FC<{
    t: CommentThread; editor: Editor | null; onJump: () => void; anchor: string;
    replyTo: string | null; setReplyTo: (v: string | null) => void; replyDraft: string; setReplyDraft: (v: string) => void;
}> = ({ t, editor, onJump, anchor, replyTo, setReplyTo, replyDraft, setReplyDraft }) => (
    <div className={`px-3 py-2 border-b border-slate-100 dark:border-zinc-800/70 ${t.resolved ? 'opacity-70' : ''}`}>
        {anchor && <p className="text-3xs italic text-slate-500 dark:text-zinc-400 mb-1 cursor-pointer hover:text-slate-700 dark:hover:text-zinc-200" onClick={onJump}>“{anchor.slice(0, 80)}”</p>}
        <div className="flex items-start gap-2">
            <div className="flex-1">
                <p className="text-xs text-slate-800 dark:text-zinc-100 leading-snug">{t.text}</p>
                <p className="text-3xs text-slate-400 mt-0.5">{t.author} · {relTime(t.createdAt)}</p>
            </div>
            <Button variant="bare" onClick={onJump} title="Go to passage" className="text-3xs text-slate-400 hover:text-slate-600 p-0.5"><CornerDownLeft className="w-3 h-3" /></Button>
        </div>
        {t.replies.map((r) => (
            <div key={r.id} className="mt-1 pl-3 border-l-2 border-slate-200 dark:border-zinc-700">
                <p className="text-xs text-slate-700 dark:text-zinc-200 leading-snug">{r.text}</p>
                <p className="text-3xs text-slate-400">{r.author} · {relTime(r.createdAt)}</p>
            </div>
        ))}
        {replyTo === t.id && (
            <div className="mt-1.5 flex gap-1">
                <Input aria-label="Reply" styleVariant="bare" value={replyDraft} onChange={(e: any) => setReplyDraft(e.target.value)}
                    className="flex-1 text-xs h-7 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-2" />
                <Button variant="secondary" size="sm" onClick={() => { editor?.chain().focus().addCommentReply(t.id, replyDraft).run(); setReplyDraft(''); setReplyTo(null); }} disabled={!replyDraft.trim()}>Reply</Button>
            </div>
        )}
        <div className="flex gap-1 mt-1.5">
            <Button variant="bare" onClick={() => { setReplyTo(replyTo === t.id ? null : t.id); setReplyDraft(''); }} className="text-3xs text-slate-500 hover:text-slate-700 dark:hover:text-zinc-200 px-1">Reply</Button>
            <Button variant="bare" onClick={() => editor?.chain().focus().setCommentResolved(t.id, !t.resolved).run()} className="text-3xs text-slate-500 hover:text-slate-700 dark:hover:text-zinc-200 px-1">
                {t.resolved ? 'Reopen' : 'Resolve'}
            </Button>
            <Button variant="bare" onClick={() => editor?.chain().focus().removeComment(t.id).run()} className="text-3xs text-rose-500 hover:text-rose-700 px-1 inline-flex items-center gap-0.5"><Trash2 className="w-3 h-3" /> Delete</Button>
            {t.resolved && <span className="text-3xs text-emerald-600 ml-auto inline-flex items-center gap-0.5"><Check className="w-3 h-3" /> resolved{t.resolvedBy ? ` by ${t.resolvedBy}` : ''}</span>}
        </div>
    </div>
);

// ─── Pre-finalisation review ────────────────────────────────────────────────
const FinaliseView: React.FC<{
    editor: Editor | null; html: string; resolveAutoFill?: (label: string) => string | null;
    filledThisSession: number; allowUnfilledPlaceholders: boolean; onFillPlaceholders: () => void; onContinue: () => void; gateMode: boolean;
}> = ({ editor, html, resolveAutoFill, filledThisSession, allowUnfilledPlaceholders, onFillPlaceholders, onContinue, gateMode }) => {
    const result = useMemo(() => reviewDocument({
        html,
        resolveAutoFill,
        filledThisSession,
        allowUnfilledPlaceholders,
        threads: editor ? getThreads(editor.state.doc) : [],
        trackedChanges: editor ? countTracked(editor) : undefined,
    }), [html, resolveAutoFill, filledThisSession, allowUnfilledPlaceholders, editor]);

    const badge = result.status === 'ready'
        ? { label: 'Ready to finalise', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' }
        : result.status === 'attention'
            ? { label: 'Review recommended', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' }
            : { label: 'Action required', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' };

    const placeholderRows = [
        ...result.placeholders.unresolved.map((p) => ({ ...p, label2: 'Unresolved' })),
        ...result.placeholders.requiresConfirmation.map((p) => ({ ...p, label2: 'Confirm auto-fill' })),
        ...result.placeholders.optional.map((p) => ({ ...p, label2: 'Optional' })),
    ];

    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-2">
                <span className={`text-2xs font-bold px-2 py-0.5 rounded ${badge.cls}`}>{badge.label}</span>
                <span className="text-3xs text-slate-400 ml-auto">{result.placeholders.resolved} filled this session</span>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar text-xs">
                {result.blockers.map((b, i) => (
                    <p key={`b${i}`} className="mx-3 mt-2 px-2 py-1.5 rounded bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-300">{b}</p>
                ))}
                {result.warnings.map((w, i) => (
                    <p key={`w${i}`} className="mx-3 mt-2 px-2 py-1.5 rounded bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300">{w}</p>
                ))}
                {placeholderRows.length > 0 && (
                    <div className="mx-3 mt-3">
                        <div className="flex items-center justify-between mb-1">
                            <p className="text-3xs font-bold uppercase tracking-wide text-slate-400">Placeholders</p>
                            <Button variant="bare" onClick={onFillPlaceholders} className="text-3xs text-blue-600 hover:text-blue-800 px-1">Fill…</Button>
                        </div>
                        {placeholderRows.map((p) => (
                            <div key={`${p.label}-${p.index}`} className="flex items-start justify-between gap-2 py-1 border-b border-slate-100 dark:border-zinc-800/60">
                                <div>
                                    <p className="font-medium text-slate-700 dark:text-zinc-200">{p.label}</p>
                                    {p.suggestion && <p className="text-3xs text-slate-500">Suggested from records: {p.suggestion}</p>}
                                </div>
                                <span className={`text-3xs px-1 rounded whitespace-nowrap ${p.state === 'optional' ? 'bg-slate-100 text-slate-500' : p.state === 'requires-confirmation' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>{p.label2}</span>
                            </div>
                        ))}
                    </div>
                )}
                {(result.tracked.insertions + result.tracked.deletions) > 0 && (
                    <div className="mx-3 mt-3">
                        <p className="text-3xs font-bold uppercase tracking-wide text-slate-400 mb-1">Tracked changes</p>
                        <p className="text-slate-600 dark:text-zinc-300 mb-1">{result.tracked.insertions} insertion(s) · {result.tracked.deletions} deletion(s) pending</p>
                        <div className="flex gap-1">
                            <PanelButton onClick={() => editor?.chain().focus().acceptChange().run()}>Accept all</PanelButton>
                            <PanelButton onClick={() => editor?.chain().focus().rejectChange().run()}>Reject all</PanelButton>
                        </div>
                    </div>
                )}
                {result.openComments > 0 && (
                    <div className="mx-3 mt-3">
                        <p className="text-3xs font-bold uppercase tracking-wide text-slate-400 mb-1">Comments</p>
                        <p className="text-slate-600 dark:text-zinc-300">{result.openComments} open thread(s) — resolve them in the Comments tab.</p>
                    </div>
                )}
                {result.status === 'ready' && <Empty text="Every placeholder is filled, no tracked changes are pending and no comments are open." />}
            </div>
            {gateMode && (
                <div className="p-2 border-t border-slate-200 dark:border-zinc-800 flex gap-2">
                    {result.blockers.length === 0 && (
                        <Button variant="primary" size="sm" onClick={onContinue} className="flex-1">Continue anyway</Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={onFillPlaceholders} className="flex-1">Fill placeholders</Button>
                </div>
            )}
        </div>
    );
};

function countTracked(editor: Editor) {
    const changes = listTrackedChanges(editor.state.doc);
    return { insertions: changes.filter((c) => c.type === 'insert').length, deletions: changes.filter((c) => c.type === 'delete').length };
}

// ─── Find & replace ─────────────────────────────────────────────────────────
const FindView: React.FC<{ editor: Editor | null }> = ({ editor }) => {
    const [query, setQuery] = useState('');
    const [replacement, setReplacement] = useState('');
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [wholeWord, setWholeWord] = useState(false);
    const [count, setCount] = useState(0);
    const [active, setActive] = useState(0);

    useEffect(() => {
        if (!editor) return;
        editor.commands.setSearch(query, { caseSensitive, wholeWord });
    }, [query, caseSensitive, wholeWord, editor]);

    useEffect(() => {
        if (!editor) return;
        const update = () => {
            setCount(hitsOf(editor.state).length);
            setActive((searchKey.getState(editor.state)?.active ?? 0) + 1);
        };
        update();
        editor.on('transaction', update);
        return () => { editor.off('transaction', update); };
    }, [editor]);

    const replaceCurrent = () => {
        editor?.chain().focus().replaceCurrent(replacement).run();
    };

    return (
        <div className="flex flex-col h-full text-xs">
            <div className="p-3 flex flex-col gap-2 border-b border-slate-200 dark:border-zinc-800">
                <div className="flex gap-1">
                    <Input aria-label="Find" styleVariant="bare" placeholder="Find in document" value={query} onChange={(e: any) => setQuery(e.target.value)}
                        className="flex-1 h-8 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-2"
                        onKeyDown={(e: any) => { if (e.key === 'Enter') { e.preventDefault(); editor?.chain().focus().nextSearchResult().run(); } }} />
                    <PanelButton onClick={() => editor?.chain().focus().previousSearchResult().run()} disabled={!count} title="Previous (Shift+Enter)"><ChevronUp className="w-3.5 h-3.5" /></PanelButton>
                    <PanelButton onClick={() => editor?.chain().focus().nextSearchResult().run()} disabled={!count} title="Next (Enter)"><ChevronDown className="w-3.5 h-3.5" /></PanelButton>
                </div>
                <div className="flex items-center gap-2 text-3xs text-slate-500">
                    <Button variant="bare" onClick={() => setCaseSensitive((v) => !v)} className={`px-1.5 py-0.5 rounded border ${caseSensitive ? 'border-blue-400 text-blue-600' : 'border-slate-200 dark:border-zinc-700'}`} title="Match case">Aa</Button>
                    <Button variant="bare" onClick={() => setWholeWord((v) => !v)} className={`px-1.5 py-0.5 rounded border ${wholeWord ? 'border-blue-400 text-blue-600' : 'border-slate-200 dark:border-zinc-700'}`} title="Whole word">Word</Button>
                    <span className="ml-auto">{query ? (count ? `${Math.min(active, count)} of ${count}` : 'No matches') : ''}</span>
                </div>
                <div className="flex gap-1">
                    <Input aria-label="Replace with" styleVariant="bare" placeholder="Replace with" value={replacement} onChange={(e: any) => setReplacement(e.target.value)}
                        className="flex-1 h-8 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-2" />
                    <PanelButton onClick={replaceCurrent} disabled={!count || !query}>Replace</PanelButton>
                    <PanelButton onClick={() => editor?.chain().focus().replaceAll(replacement).run()} disabled={!count || !query}>All</PanelButton>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                {query && count === 0 && <Empty text="No matches. Try fewer words or turn off “Match case”." />}
                {!query && <Empty text="Search the whole document. Hits are highlighted on the page; Enter jumps to the next one." />}
            </div>
        </div>
    );
};

// ─── Compare ────────────────────────────────────────────────────────────────
const CompareView: React.FC<{ html: string; baselineHtml: string; onRebaseline: () => void }> = ({ html, baselineHtml, onRebaseline }) => {
    const result = useMemo(() => compareHtml(baselineHtml, html), [html, baselineHtml]);
    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between text-3xs">
                <span className="text-slate-500 dark:text-zinc-400">
                    {result.identical
                        ? 'No changes since this document was opened.'
                        : `+${result.stats.addedBlocks} · −${result.stats.removedBlocks} · ~${result.stats.modifiedBlocks} paragraphs`}
                </span>
                <Button variant="bare" onClick={onRebaseline} className="text-3xs text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 px-1" title="Treat the current text as the new baseline"><RotateCcw className="w-3 h-3 inline mr-0.5" />Reset baseline</Button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar px-3 py-2 text-xs leading-relaxed text-slate-700 dark:text-zinc-200">
                {result.identical
                    ? <Empty text="Edit the document and the redline against the opened version appears here. Neither version is modified by the comparison." />
                    : <div className="dp-compare-output" dangerouslySetInnerHTML={{ __html: result.html }} />}
            </div>
        </div>
    );
};

// ─── Footnotes ──────────────────────────────────────────────────────────────
const NotesView: React.FC<{ editor: Editor | null; focusPos: number }> = ({ editor, focusPos }) => {
    const [notes, setNotes] = useState<{ pos: number; id: string; content: string; index: number }[]>([]);
    const [drafts, setDrafts] = useState<Record<number, string>>({});

    useEffect(() => {
        if (!editor) return;
        const update = () => setNotes(listFootnotes(editor.state.doc));
        update();
        editor.on('transaction', update);
        return () => { editor.off('transaction', update); };
    }, [editor]);

    useEffect(() => {
        if (focusPos > 0) {
            const n = notes.find((x) => x.pos === focusPos);
            if (n) setDrafts((d) => ({ ...d, [n.pos]: n.content }));
        }
    }, [focusPos, notes]);

    const commit = (pos: number) => {
        const text = drafts[pos];
        if (text === undefined) return;
        editor?.chain().focus().updateFootnote(pos, text).run();
    };

    return (
        <div className="flex flex-col h-full">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
                <span className="text-2xs font-bold text-slate-600 dark:text-zinc-300">{notes.length} footnote{notes.length === 1 ? '' : 's'}</span>
                <Button variant="secondary" size="sm" onClick={() => editor?.chain().focus().setFootnote('').run()} disabled={!editor} title="Insert a footnote at the cursor">
                    <Plus className="w-3 h-3 mr-1" /> Insert at cursor
                </Button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
                {notes.length === 0 && <Empty text="Place the cursor where a note belongs and choose “Insert at cursor” (or Insert → Footnote). Footnotes export to Word as real footnotes." />}
                {notes.map((n) => (
                    <div key={n.id} className="px-3 py-2 border-b border-slate-100 dark:border-zinc-800/70">
                        <div className="flex items-center gap-2 mb-1">
                            <span className="text-3xs font-bold text-blue-700 dark:text-blue-300">{n.index}</span>
                            <Button variant="bare" onClick={() => editor?.chain().focus().setTextSelection(Math.min(n.pos + 1, editor.state.doc.content.size)).run()} className="text-3xs text-slate-400 hover:text-slate-600 p-0"><CornerDownLeft className="w-3 h-3" /></Button>
                            <Button variant="bare" onClick={() => { editor?.chain().focus().deleteRange({ from: n.pos, to: n.pos + 1 }).run(); }} className="ml-auto text-3xs text-rose-500 hover:text-rose-700 p-0 inline-flex items-center gap-0.5"><Trash2 className="w-3 h-3" /> Remove</Button>
                        </div>
                        <Textarea
                            aria-label={`Footnote ${n.index}`}
                            styleVariant="bare"
                            rows={2}
                            value={drafts[n.pos] ?? n.content}
                            onChange={(e: any) => setDrafts((d) => ({ ...d, [n.pos]: e.target.value }))}
                            onBlur={() => commit(n.pos)}
                            className="w-full text-xs bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded px-2 py-1.5"
                            containerClassName=""
                        />
                    </div>
                ))}
            </div>
        </div>
    );
};

// ─── Shell ──────────────────────────────────────────────────────────────────
export const DocumentReviewPanel: React.FC<ReviewPanelProps> = (props) => {
    const { editor, view, onViewChange, onClose, baselineHtml, onRebaseline, resolveAutoFill, filledThisSession, allowUnfilledPlaceholders, onFillPlaceholders, onContinue, gateMode, focusFootnotePos } = props;
    const [changes, setChanges] = useState<TrackedChange[]>([]);
    const [threads, setThreads] = useState<CommentThread[]>([]);
    const [tracking, setTracking] = useState(false);
    const [selectionText, setSelectionText] = useState('');
    const [html, setHtml] = useState('');

    useEffect(() => {
        if (!editor || !isEditorLive(editor)) return;
        const update = () => {
            // Tiptap destroys the instance one tick after unmount; a late
            // transaction must not touch a dead editor (the Komplete crash).
            if (!isEditorLive(editor)) return;
            try {
                setChanges(listTrackedChanges(editor.state.doc));
                setThreads(getThreads(editor.state.doc));
                setTracking(!!(editor.storage.trackChanges as any)?.enabled);
                const { from, to } = editor.state.selection;
                setSelectionText(from === to ? '' : editor.state.doc.textBetween(from, to, ' ').slice(0, 80));
                setHtml(safeGetHTML(editor));
            } catch {
                /* editor torn down mid-update — nothing to review */
            }
        };
        update();
        editor.on('transaction', update);
        return () => { editor.off('transaction', update); };
    }, [editor]);

    const counts: Record<ReviewView, number> = {
        changes: changes.length,
        comments: threads.filter((t) => !t.resolved).length,
        finalise: 0,
        find: 0,
        compare: 0,
        notes: 0,
    };

    return (
        <aside className="w-[300px] shrink-0 h-full flex flex-col bg-white dark:bg-zinc-900 border-l border-slate-200 dark:border-zinc-800 select-none" aria-label="Review panel">
            <div className="flex items-center border-b border-slate-200 dark:border-zinc-800 px-1 pt-1">
                {TABS.map((t) => (
                    <Button key={t.id} variant="bare" onClick={() => onViewChange(t.id)} title={t.label}
                        className={`flex-1 flex flex-col items-center py-1 text-3xs font-semibold border-b-2 ${view === t.id ? 'border-primary-600 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200'}`}>
                        <t.icon className="w-3.5 h-3.5" />
                        <span className="relative">{t.label}{counts[t.id] > 0 && <span className="absolute -top-1 -right-2 min-w-[12px] h-3 px-0.5 rounded-full bg-rose-500 text-white text-3xs leading-3 text-center">{counts[t.id]}</span>}</span>
                    </Button>
                ))}
                <Button variant="bare" onClick={onClose} title="Close panel" className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"><X className="w-3.5 h-3.5" /></Button>
            </div>
            <div className="flex-1 min-h-0">
                {view === 'changes' && <ChangesView editor={editor} changes={changes} tracking={tracking} />}
                {view === 'comments' && <CommentsView editor={editor} threads={threads} selectionText={selectionText} />}
                {view === 'finalise' && (
                    <FinaliseView editor={editor} html={html} resolveAutoFill={resolveAutoFill} filledThisSession={filledThisSession} allowUnfilledPlaceholders={allowUnfilledPlaceholders} onFillPlaceholders={onFillPlaceholders} onContinue={onContinue} gateMode={gateMode} />
                )}
                {view === 'find' && <FindView editor={editor} />}
                {view === 'compare' && <CompareView html={html} baselineHtml={baselineHtml} onRebaseline={onRebaseline} />}
                {view === 'notes' && <NotesView editor={editor} focusPos={focusFootnotePos} />}
            </div>
        </aside>
    );
};

export default DocumentReviewPanel;
