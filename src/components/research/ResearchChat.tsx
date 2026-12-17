
import React, { useState, useRef, useEffect } from 'react';
import { ResearchMessage, ResearchSource } from '../../types';
import { AloaIcon, SendIcon, UserCircleIcon } from '../../constants';
import Tooltip from '../Tooltip';
import { AutoExpandingChatInput } from '../ui/AutoExpandingChatInput';
import { MessageThread } from '../messaging/MessageThread';
import { normalizeResearchMessage, UnifiedMessage } from '../../messaging/model';
import { parseAloaMarkdown } from '../../utils/markdownUtils';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { sanitize } from '../../utils/sanitization';
import { useProduct } from '../../contexts/ProductContext';
import { getAssistantName } from '../../utils/assistantIdentity';
import { useStreamingVox } from '../../hooks/useStreamingVox';
import { VoxTrigger } from '../vox/VoxTrigger';

interface ResearchChatProps {
    messages: ResearchMessage[];
    sources: ResearchSource[];
    selectedSourceIds: string[];
    notebookId: string;
    onSendMessage: (notebookId: string, content: string, sourceIds?: string[]) => void;
    /**
     * Prompt-First Research Pipeline: when set, the chat input is pre-filled
     * with this AI-generated search query but NOT auto-sent. The user reviews,
     * edits if needed, and presses Enter to run the live web search.
     *
     * After the user sends the first message, the AI fires an automatic
     * "invitation" prompt offering to validate the loaded sources.
     */
    prefillQuery?: string;
    /** Context that produced the prefillQuery — shown in a banner above the input */
    prefillContext?: string;
    /** Document title that the citations came from — shown in the banner */
    prefillDocumentTitle?: string;
}

// ─── Bubble slot renderers (ride the shared MessageThread) ────────────────
// Research chat now renders through the SAME thread component as Team and
// Client/Tenant conversations (Path B unification). The pieces that are
// genuinely Research-specific — markdown body, citations, copy affordance,
// thinking dots, branded avatar — are provided as slots on the shared frame.

const ResearchBody: React.FC<{ msg: UnifiedMessage }> = ({ msg }) => {
    const isThinking = (msg.raw as any).isThinking === true;
    if (isThinking) {
        return (
            <div className="flex items-center gap-1.5 py-1">
                <span className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                <span className="text-xs text-slate-400 ml-1">Analyzing sources...</span>
            </div>
        );
    }
    const contentHtml = parseAloaMarkdown(msg.content || '');
    return (
        <div
            className="prose prose-sm dark:prose-invert max-w-none break-words selectable overflow-x-auto
                prose-headings:font-bold prose-headings:tracking-tight
                prose-h2:text-base prose-h2:mt-5 prose-h2:mb-2 prose-h2:border-b prose-h2:border-slate-100 dark:prose-h2:border-zinc-700 prose-h2:pb-1.5
                prose-h3:text-sm prose-h3:mt-4 prose-h3:mb-1.5 prose-h3:uppercase prose-h3:tracking-wider prose-h3:text-slate-700 dark:prose-h3:text-zinc-200
                prose-p:my-2 prose-p:leading-relaxed
                prose-li:my-1 prose-li:leading-relaxed
                prose-strong:font-bold prose-strong:text-slate-900 dark:prose-strong:text-white
                prose-em:italic
                prose-blockquote:border-l-primary-400 dark:prose-blockquote:border-l-primary-700 prose-blockquote:pl-3 prose-blockquote:italic prose-blockquote:text-slate-600 dark:prose-blockquote:text-zinc-400
                prose-a:text-primary-600 dark:prose-a:text-primary-400 prose-a:font-semibold prose-a:underline prose-a:underline-offset-2
                prose-code:bg-slate-100 dark:bg-zinc-800 dark:prose-code:bg-zinc-700 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-xs prose-code:before:content-none prose-code:after:content-none
                prose-pre:bg-slate-900 prose-pre:text-slate-100 prose-pre:rounded-lg prose-pre:overflow-x-auto prose-pre:my-3 prose-pre:text-xs
                prose-ul:list-disc prose-ul:pl-5 prose-ol:list-decimal prose-ol:pl-5
                prose-hr:border-slate-200 dark:prose-hr:border-zinc-700 prose-hr:my-4"
            style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
            dangerouslySetInnerHTML={{ __html: sanitize(contentHtml) }}
        />
    );
};

const ResearchBelow: React.FC<{ msg: UnifiedMessage; sources: ResearchSource[] }> = ({ msg, sources }) => {
    const isUser = msg.sender.role === 'user';
    const isThinking = (msg.raw as any).isThinking === true;
    const [copied, setCopied] = useState(false);

    const handleCopy = () => {
        navigator.clipboard.writeText(msg.content || '');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <>
            {/* Copy button — AI messages only, appears on hover */}
            {!isUser && !isThinking && msg.content && (
                <button
                    onClick={handleCopy}
                    className={`mt-1 px-2 py-0.5 rounded-md text-3xs font-bold transition-all flex items-center gap-1 ${
                        copied
                            ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400'
                            : 'bg-slate-100 dark:bg-zinc-700 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 opacity-0 group-hover:opacity-100'
                    }`}
                    title="Copy response"
                >
                    {copied ? (
                        <>
                            <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                            </svg>
                            Copied
                        </>
                    ) : (
                        <>
                            <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
                            </svg>
                            Copy
                        </>
                    )}
                </button>
            )}

            {/* Citations Footer (AI Only) */}
            {!isUser && !isThinking && msg.citations && msg.citations.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5 pl-1">
                    {msg.citations.map((citation: any, index: number) => {
                        const source = sources.find(s => s.id === citation.sourceId);
                        if (!source) return null;
                        return (
                            <Tooltip key={index} text={citation.snippet || "Source Reference"}>
                                <div className="flex items-center gap-1 px-2 py-0.5 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-md text-2xs text-blue-700 dark:text-blue-300 cursor-help">
                                    <span className="font-bold">[{index + 1}]</span>
                                    <span className="truncate max-w-[100px]">{source.name}</span>
                                </div>
                            </Tooltip>
                        );
                    })}
                </div>
            )}
        </>
    );
};

const STARTER_PROMPTS = [
    'Summarize the key facts of this case',
    'Identify all parties and their roles',
    'What are the main legal issues?',
    'Draft an IRAC analysis for liability',
];

export const ResearchChat: React.FC<ResearchChatProps> = ({
    messages,
    sources,
    selectedSourceIds,
    notebookId,
    onSendMessage,
    prefillQuery,
    prefillContext,
    prefillDocumentTitle,
}) => {
    const { addToast } = useUI();
    const { isProperty } = useProduct();
    const [input, setInput] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    // The live query mirrored in a ref — the Vox engine reads the field at
    // start/stop time through it (never a stale closure).
    const inputRef = useRef(input);
    useEffect(() => { inputRef.current = input; }, [input]);

    // ── ALOA VOX in the research dock (ROUND 42): dictate the research
    //    question — the words stream into the query bar live, and on Stop
    //    the research pass distills them into one crisp, high-precision
    //    legal search query (Nigerian statutory / procedural / case-law
    //    terms preserved verbatim). NEVER auto-sends: Enter stays the
    //    user's trigger, so every query is reviewed first. An existing
    //    rough query can also be reformatted in place.
    const researchVox = useStreamingVox({
        surface: 'research',
        entityContext: [
            { key: 'Research notebook', value: notebookId },
            { key: 'Selected sources', value: String(selectedSourceIds.length) },
        ],
        getText: () => inputRef.current,
        onText: (text) => setInput(text),
        onError: (message, opts) => addToast(message, opts),
    });

    // ─── Prompt-First Research Pipeline ──────────────────────────────
    // When the component mounts (or when prefillQuery changes), populate
    // the input box with the AI-generated query but DO NOT auto-send.
    // The user reviews the query and presses Enter to run it.
    //
    // Track whether we've already applied a prefill so that re-renders
    // don't overwrite the user's edits.
    const [hasAppliedPrefill, setHasAppliedPrefill] = useState(false);
    useEffect(() => {
        if (prefillQuery && !hasAppliedPrefill && !input) {
            setInput(prefillQuery);
            setHasAppliedPrefill(true);
            // Auto-resize the textarea to fit the pre-filled query
            setTimeout(() => {
                if (textareaRef.current) {
                    textareaRef.current.style.height = 'auto';
                    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
                    // Focus the textarea so the user can immediately edit
                    textareaRef.current.focus();
                    // Place cursor at end
                    const len = textareaRef.current.value.length;
                    textareaRef.current.setSelectionRange(len, len);
                }
            }, 100);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefillQuery]);

    // Reset the prefill tracking when the notebook changes
    useEffect(() => {
        setHasAppliedPrefill(false);
    }, [notebookId]);

    const handleSend = () => {
        if (!input.trim()) return;
        onSendMessage(notebookId, input.trim(), selectedSourceIds.length > 0 ? selectedSourceIds : undefined);
        setInput('');
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        setInput(e.target.value);
        e.target.style.height = 'auto';
        e.target.style.height = `${Math.min(e.target.scrollHeight, 150)}px`;
    };

    // Check if the last message is a "thinking" AI message
    const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
    const isAiThinking = lastMessage?.role === 'model' && (lastMessage as any).isThinking === true;

    // Canonical model: researchMessages rows → UnifiedMessage (epoch-ms
    // sentAt regardless of the string timestamps the table stores).
    const unified = React.useMemo(
        () => messages.map(m => normalizeResearchMessage(m)),
        [messages],
    );

    return (
        <div className="flex flex-col h-full bg-slate-50 dark:bg-zinc-900/50 relative overflow-hidden">

            {/* Context pill */}
            <div className="flex-shrink-0 flex justify-center pt-3 pb-1 px-4">
                <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-semibold uppercase tracking-wider border ${selectedSourceIds.length > 0
                        ? 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                        : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400'
                    }`}>
                    <div className={`w-1.5 h-1.5 rounded-full ${selectedSourceIds.length > 0 ? 'bg-blue-500 animate-pulse' : 'bg-slate-300'}`} />
                    {selectedSourceIds.length > 0
                        ? `${selectedSourceIds.length} source${selectedSourceIds.length === 1 ? '' : 's'} selected`
                        : sources.length > 0
                            ? `All ${sources.length} source${sources.length === 1 ? '' : 's'} in context`
                            : 'No sources — answers will be ungrounded AI suggestions'
                    }
                </div>
            </div>

            {/* ─── Prompt-First Research Pipeline Banner ──────────────────
                Shown when the user arrived from DraftPro via the "Research"
                button on a citation. Explains that the AI generated a
                search query, which is pre-filled in the input below.
                The user reviews and presses Enter to run it. */}
            {prefillQuery && hasAppliedPrefill && messages.length === 0 && (
                <div className="flex-shrink-0 mx-4 mb-2 p-3 bg-gradient-to-br from-emerald-50 to-blue-50 dark:from-emerald-900/20 dark:to-blue-900/20 border border-emerald-200 dark:border-emerald-800/50 rounded-lg">
                    <div className="flex items-start gap-2.5">
                        <div className="flex-shrink-0 w-7 h-7 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center">
                            <svg className="w-4 h-4 text-emerald-600 dark:text-emerald-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z" />
                            </svg>
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
                                AI-Generated Search Query Ready
                            </p>
                            <p className="text-2xs text-slate-600 dark:text-zinc-300 mt-0.5 leading-relaxed">
                                {prefillDocumentTitle
                                    ? `From your draft "${prefillDocumentTitle}". `
                                    : ''}
                                I've prepared a precise query below. Review it, edit if needed, and press <kbd className="px-1 py-0.5 bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 rounded text-3xs font-mono font-bold">Enter</kbd> to send it to the notebook chat.
                            </p>
                            {prefillContext && (
                                <details className="mt-1.5">
                                    <summary className="text-2xs font-semibold text-emerald-700 dark:text-emerald-400 cursor-pointer hover:underline">
                                        View source context ({prefillContext.split('\n').length} citation{prefillContext.split('\n').length > 1 ? 's' : ''})
                                    </summary>
                                    <pre className="mt-1 p-2 bg-white dark:bg-zinc-800/80 rounded text-3xs text-slate-600 dark:text-zinc-300 whitespace-pre-wrap max-h-32 overflow-y-auto custom-scrollbar border border-slate-200 dark:border-zinc-700">
                                        {prefillContext}
                                    </pre>
                                </details>
                            )}
                            <p className="text-2xs text-amber-700 dark:text-amber-400 mt-1 leading-relaxed">
                                Note: pressing Enter sends this query to the notebook chat — your selected sources serve as context. No live web search runs here.
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {/* Messages — shared MessageThread (variant 'ai'), the same
                thread surface Team and Client/Tenant conversations use. */}
            <MessageThread
                variant="ai"
                threadKey={notebookId}
                messages={unified}
                className="bg-transparent"
                innerClassName="max-w-3xl mx-auto w-full"
                emptyState={
                    <div className="flex flex-col items-center justify-center text-center">
                        {/* ADR-0007 (one assistant): the research chat's empty
                            state presents the ONE assistant in research mode —
                            the same ALOA/ARIA identity the FAB and panel carry —
                            not a second standalone AI face. */}
                        <div className="p-4 bg-gradient-to-br from-primary-50 to-primary-100/60 dark:from-primary-900/20 dark:to-primary-900/10 border border-primary-100 dark:border-primary-800/50 rounded-2xl mb-4 shadow-sm">
                            <AloaIcon className="w-8 h-8 text-primary-600 dark:text-primary-400" />
                        </div>
                        <h3 className="text-lg font-bold text-slate-700 dark:text-zinc-200 tracking-tight">{getAssistantName(isProperty)} — Research</h3>
                        <p className="text-sm text-slate-500 dark:text-zinc-400 max-w-md mt-1.5 leading-relaxed">
                            Research mode: ask anything about your {isProperty ? 'documents' : 'case files'} and {getAssistantName(isProperty)} will answer with citations from your sources.
                        </p>

                        {sources.length > 0 && (
                            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-md mx-auto">
                                {STARTER_PROMPTS.map(prompt => (
                                    <button
                                        key={prompt}
                                        onClick={() => setInput(prompt)}
                                        className="p-3 text-left bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg hover:border-blue-400 dark:hover:border-blue-600 hover:shadow-md transition-all text-sm font-medium text-slate-600 dark:text-zinc-300"
                                    >
                                        <span className="text-blue-500 mr-1.5">→</span>
                                        {prompt}
                                    </button>
                                ))}
                            </div>
                        )}

                        {sources.length === 0 && (
                            <div className="mt-5 max-w-md mx-auto">
                                <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 rounded-lg leading-relaxed">
                                    <span className="font-bold">No sources yet.</span> Add at least one source (PDF, web page, or text) from the right panel to begin asking questions.
                                </p>
                            </div>
                        )}
                    </div>
                }
                renderAvatar={(m) => (
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 shadow-sm ${m.isMe
                            ? 'bg-blue-600 text-white'
                            : 'bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-600 text-primary-600 dark:text-primary-400'
                        }`}>
                        {/* ADR-0007: AI bubbles carry the assistant's own face
                            (AloaIcon, product accent) — the user sees the ONE
                            assistant doing research, not a second blue "AI". */}
                        {m.isMe ? <UserCircleIcon className="w-4 h-4" /> : <AloaIcon className="w-4 h-4" />}
                    </div>
                )}
                renderBubbleContent={(m) => <ResearchBody msg={m} />}
                renderBelowBubble={(m) => <ResearchBelow msg={m} sources={sources} />}
            />

            {/* Input Area — uses .chat-input-dock for correct bottom-nav spacing */}
            <div className="px-4 py-3 sm:px-6 chat-input-dock bg-white dark:bg-zinc-950 border-t border-slate-100 dark:border-zinc-800 shrink-0">
                <div className="max-w-3xl mx-auto">
                    <div className={`rounded-lg p-2 transition-all focus-within:ring-2
                        ${prefillQuery && hasAppliedPrefill && !input.trim()
                            ? 'bg-emerald-50 dark:bg-emerald-900/10 border-2 border-emerald-300 dark:border-emerald-700 focus-within:border-emerald-400 dark:focus-within:border-emerald-600 focus-within:ring-emerald-500/10'
                            : 'bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 focus-within:border-blue-400 dark:focus-within:border-blue-600 focus-within:ring-blue-500/10'
                        }`}>
                        <AutoExpandingChatInput
                            value={input}
                            onChange={setInput}
                            onSend={handleSend}
                            leadingSlot={
                                <VoxTrigger
                                    vox={researchVox}
                                    ariaLabelPrefix="Research query"
                                    reformatAvailable={!!input.trim()}
                                />
                            }
                            placeholder={isAiThinking
                                ? "AI is analyzing..."
                                : prefillQuery && hasAppliedPrefill
                                    ? "Review the AI-generated query above and press Enter to send it to the notebook chat…"
                                    : "Ask about your sources... (Enter to send)"}
                            disabled={isAiThinking}
                            sendDisabled={!input.trim() || isAiThinking}
                            sendOnEnter={true}
                            sendIcon={<SendIcon className="w-4 h-4" />}
                            sendAriaLabel={prefillQuery && hasAppliedPrefill ? "Send the query to the notebook chat" : "Send message"}
                            containerClassName="flex-1"
                            textareaClassName="bg-transparent border-none text-sm text-slate-900 dark:text-white p-1.5 focus:ring-0"
                            sendButtonClassName="bg-blue-600 hover:bg-blue-700"
                        />
                    </div>
                    <p className="text-2xs text-slate-400 text-center mt-1.5">
                        {prefillQuery && hasAppliedPrefill
                            ? 'Press Enter to send to the notebook chat · Shift+Enter for new line'
                            : 'Shift+Enter for new line'}
                    </p>
                </div>
            </div>
        </div>
    );
};
