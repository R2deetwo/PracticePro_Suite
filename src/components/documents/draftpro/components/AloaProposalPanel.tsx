/**
 * AloaProposalPanel — contextual AI editing with CONTROLLED application
 * (DraftPro rebuild, Phase 6 §14.2). ALOA never overwrites the document
 * silently: the suggestion is shown next to the original passage and the
 * lawyer chooses Replace · Insert below · Copy · Reject · Retry.
 */
import React, { useState } from 'react';
import { Check, Copy, CornerDownRight, RefreshCw, X } from 'lucide-react';
import { Button } from '../../../ui/Button';

export type AloaProposalMode = 'improve' | 'expand' | 'summarise' | 'explain';

export const ALOA_MODE_LABEL: Record<AloaProposalMode, string> = {
    improve: 'Improve',
    expand: 'Expand',
    summarise: 'Summarise',
    explain: 'Explain',
};

export interface AloaProposal {
    mode: AloaProposalMode;
    before: string;
    after: string;
}

export const AloaProposalPanel: React.FC<{
    proposal: AloaProposal | null;
    busy: boolean;
    busyLabel: string;
    tracking: boolean;
    onReplace: () => void;
    onInsertBelow: () => void;
    onCopy: () => void;
    onReject: () => void;
    onRetry: () => void;
}> = ({ proposal, busy, busyLabel, tracking, onReplace, onInsertBelow, onCopy, onReject, onRetry }) => {
    const [copied, setCopied] = useState(false);
    if (!proposal && !busy) return null;
    const isExplain = proposal?.mode === 'explain';
    return (
        <div className="mx-3 mt-2 flex flex-col gap-2 rounded-2xl border border-blue-300 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/30 px-3 py-2.5" role="region" aria-label="ALOA suggestion">
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                    {busy ? `${busyLabel} the selected passage…` : `${ALOA_MODE_LABEL[proposal!.mode]} suggestion`}
                </p>
                <span className="text-3xs text-blue-600/70 dark:text-blue-300/70">review before applying — nothing changes until you choose</span>
            </div>
            {proposal && (
                <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded-lg bg-white/70 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-700 p-2">
                            <p className="text-3xs font-bold uppercase text-slate-400 mb-1">Selected text</p>
                            <p className="text-xs leading-snug text-slate-700 dark:text-zinc-200 whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar">{proposal.before}</p>
                        </div>
                        <div className="rounded-lg bg-white/70 dark:bg-zinc-900/60 border border-blue-200 dark:border-blue-800 p-2">
                            <p className="text-3xs font-bold uppercase text-blue-500 mb-1">{isExplain ? 'Explanation' : 'Suggested text'}</p>
                            <p className="text-xs leading-snug text-slate-800 dark:text-zinc-100 whitespace-pre-wrap max-h-40 overflow-y-auto custom-scrollbar">{proposal.after}</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {!isExplain && (
                            <Button variant="primary" size="sm" onClick={onReplace} title={tracking ? 'Replace the selection as a tracked change' : 'Replace the selected passage'}>
                                <Check className="w-3 h-3 mr-1" /> {tracking ? 'Replace (tracked)' : 'Replace selection'}
                            </Button>
                        )}
                        {!isExplain && (
                            <Button variant="secondary" size="sm" onClick={onInsertBelow} title="Insert the suggestion as a new paragraph after the selection">
                                <CornerDownRight className="w-3 h-3 mr-1" /> Insert below
                            </Button>
                        )}
                        <Button variant="secondary" size="sm" onClick={() => {
                            void navigator.clipboard?.writeText(proposal.after).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
                        }} title="Copy the suggestion to the clipboard">
                            <Copy className="w-3 h-3 mr-1" /> {copied ? 'Copied' : 'Copy'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={onRetry} title="Ask again">
                            <RefreshCw className="w-3 h-3 mr-1" /> Retry
                        </Button>
                        <Button variant="ghost" size="sm" onClick={onReject} title="Discard the suggestion — the document is unchanged">
                            <X className="w-3 h-3 mr-1" /> Reject
                        </Button>
                        <span className="ml-auto text-3xs text-slate-400">{tracking ? 'Track Changes is on — Replace records a revision.' : 'Suggestions never invent authorities; verify any citation before filing.'}</span>
                    </div>
                </>
            )}
        </div>
    );
};

export default AloaProposalPanel;
