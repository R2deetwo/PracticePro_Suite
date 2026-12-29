
import React, { useState, useEffect } from 'react';
import { useAloa } from '../../contexts/AloaProvider';
import { useUI } from '../../contexts/UIContext';
import { AloaHint } from '../../types';
import { hasConcreteLabel, deriveActionLabel } from '../../utils/actionValidation';
import { CompactActionSuggestionCard, type CompactSuggestionDetails } from './CompactActionSuggestionCard';
import { 
    ZapIcon, PlusIcon, EditIcon, ClipboardListIcon, CloudArrowUpIcon, 
    BookmarkIcon, CheckIcon, ChevronRightIcon, ScalesIcon, SparklesIcon, SearchIcon 
} from '../../constants';

interface ActionCardProps {
    actionName: string;
    args: any;
    onExecute: () => void;
    executed?: boolean;
    insights?: AloaHint[];
    isLastMessage?: boolean;
    completedResult?: { id: string; title: string; type: string };
    /**
     * When true, the action button is styled as a prominent pulsing CTA.
     * Used when a draft is ready but the popup was blocked — the user
     * must click this button (a real user gesture) to open the draft tab.
     */
    pendingOpen?: boolean;
    /**
     * Override the auto-derived button label. Used for the pending-open
     * case where we want "Open DraftPro" instead of "Open Editor".
     */
    customLabel?: string;
}

export const ActionCard: React.FC<ActionCardProps> = ({
    actionName, args, onExecute, insights = [], isLastMessage, completedResult,
    pendingOpen, customLabel,
}) => {
    const { liveInsights } = useAloa();
    const { navigateTo, openModal } = useUI();
    const [isExpanded, setIsExpanded] = useState(false);

    const onExecuteCustom = (customContext: any) => {
        openModal('newDraft', null, customContext);
    };
    
    // AUTO-EXPAND if live insights are streaming in for the last message
    useEffect(() => {
        if (isLastMessage && liveInsights.length > 0) {
            setIsExpanded(true);
        }
    }, [liveInsights, isLastMessage]);

    const displayInsights = isLastMessage && liveInsights.length > 0 ? liveInsights : insights;
    const hasWarnings = displayInsights.some(h => h.type === 'warning' || h.type === 'error');
    // ─── PHANTOM-ACTION GUARD (owner directive §4.2) ──────────────────────
    // Generic fallback labels ("Open Item" / "Open Document" / "Open Draft")
    // are BANNED. The label comes from the SHARED derivation
    // (deriveActionLabel — the same mapping the render gate validates with),
    // so an unmapped action with no label renders NOTHING instead of a
    // generic button.
    const lowerName = actionName.toLowerCase();
    const label = deriveActionLabel(actionName);
    const icon: React.ReactNode = (() => {
        if (lowerName.includes('matter') || lowerName.includes('contact') || lowerName.includes('task') || lowerName.includes('event')) return <PlusIcon className="w-4 h-4" />;
        if (lowerName.includes('drafting')) return <EditIcon className="w-4 h-4" />;
        if (lowerName.includes('workflow')) return <ClipboardListIcon className="w-4 h-4" />;
        if (lowerName.includes('ingestion')) return <CloudArrowUpIcon className="w-4 h-4" />;
        if (lowerName === 'note') return <BookmarkIcon className="w-4 h-4" />;
        if (lowerName.includes('web_search') || lowerName.includes('web search') || lowerName.includes('analysis')) return <SearchIcon className="w-4 h-4" />;
        return <ChevronRightIcon className="w-4 h-4" />;
    })();

    const isCompleted = args?.context?.isCompleted || !!completedResult;

    // Use customLabel if provided (e.g. "Open DraftPro" for pending-open),
    // otherwise fall back to the derived label / completed state.
    const buttonLabel = customLabel
        ? customLabel
        : completedResult
            ? `Open ${completedResult.title}`
            : isCompleted ? 'Action Completed' : label;

    // The hard ban: without a concrete label this card cannot render. The
    // guard runs AFTER the derivation so pendingOpen customLabels still work.
    if (!hasConcreteLabel(buttonLabel) && !pendingOpen) {
        return null;
    }

    // Compact strategy-aware card when the action is a single drafting/next-step
    // suggestion (without suggestedDocs multi-button list or live insight warnings).
    const compactEligible =
        !args?.context?.suggestedDocs &&
        displayInsights.length === 0 &&
        (lowerName.includes('draft') || lowerName === 'note' || lowerName.includes('research') || pendingOpen);
    if (compactEligible) {
        const details: CompactSuggestionDetails = {
            draftingObjective: args?.context?.draftPrompt ? String(args.context.draftPrompt).slice(0, 320) : undefined,
            strategicRationale: args?.context?.strategicRationale ? String(args.context.strategicRationale) : undefined,
            matterInformation: args?.context?.matterTitle ? `Matter: ${args.context.matterTitle}` : undefined,
            legalPositionAndSources: args?.context?.legalBasis ? String(args.context.legalBasis) : undefined,
            draftingConfiguration: args?.context?.documentType ? `Document type: ${args.context.documentType}` : undefined,
            outstandingInformation: args?.context?.missingInfo ? String(args.context.missingInfo) : undefined,
        };
        const summaryText =
            (args?.context?.summary && String(args.context.summary)) ||
            (pendingOpen
                ? `Prepared "${args?.context?.draftTitle || completedResult?.title || 'draft'}" — open in DraftPro to review and edit.`
                : `Ready to ${buttonLabel.toLowerCase()}.`);
        return (
            <CompactActionSuggestionCard
                heading={pendingOpen ? 'Draft Ready' : completedResult ? 'Completed' : 'Recommended next step'}
                summary={summaryText}
                primaryLabel={buttonLabel}
                onPrimaryAction={onExecute}
                details={details}
                completed={isCompleted && !completedResult && !pendingOpen}
                pendingOpen={pendingOpen}
                icon={icon}
            />
        );
    }

    return (
        <div className={`mt-2 p-4 bg-white dark:bg-zinc-900 rounded-2xl border ${pendingOpen ? 'border-emerald-400 dark:border-emerald-600 ring-2 ring-emerald-400/30 animate-pulse' : 'border-slate-200 dark:border-zinc-800'} ${isCompleted && !completedResult ? 'opacity-60' : ''}`}>
            <div className="text-2xs text-primary-600 dark:text-primary-400 mb-2 font-bold uppercase tracking-widest flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                    <ZapIcon className="w-2.5 h-2.5" />
                    {pendingOpen
                        ? 'Draft Ready — Click to Open'
                        : completedResult
                            ? 'Entity Created'
                            : 'System Action Available'}
                </span>
                {(isCompleted || completedResult) && <span className="text-emerald-500 flex items-center gap-1"><CheckIcon className="w-2.5 h-2.5" /> {completedResult ? 'Live Link' : 'Completed'}</span>}
            </div>
            
            {args?.context?.suggestedDocs ? (
                <div className="space-y-2 mt-2">
                    {args.context.suggestedDocs.map((doc: string) => (
                        <button
                            key={doc}
                            onClick={() => onExecuteCustom({ ...args.context, draftTitle: doc })}
                            className="w-full flex items-center justify-between p-3 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg hover:border-primary-500 transition-all duration-150 group/btn active:scale-[0.98]"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-1.5 bg-primary-100 dark:bg-primary-900/40 text-primary-600 rounded-lg">
                                    <EditIcon className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-xs font-bold text-slate-700 dark:text-zinc-200">Draft {doc}</span>
                            </div>
                            <ChevronRightIcon className="w-3 h-3 text-slate-300 group-hover/btn:text-primary-500 transition-colors" />
                        </button>
                    ))}
                </div>
            ) : (
                <button
                    onClick={() => {
                        if (completedResult) {
                            navigateTo(completedResult.type === 'matter' ? 'matterDetail' : 'dashboard', completedResult.id);
                        } else {
                            onExecute();
                        }
                    }}
                    disabled={isCompleted && !completedResult}
                    className={`w-full flex items-center justify-center gap-2 px-6 py-3 rounded-lg text-sm font-bold transition-all duration-150 active:scale-[0.98] ${
                        isCompleted && !completedResult
                        ? 'bg-slate-200 dark:bg-zinc-700 text-slate-500 cursor-not-allowed'
                        : pendingOpen
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white text-base py-4'
                            : completedResult
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                : 'bg-primary-600 hover:bg-primary-700 text-white'
                    }`}
                >
                    {pendingOpen
                        ? <EditIcon className="w-5 h-5" />
                        : completedResult
                            ? <ScalesIcon className="w-4 h-4" />
                            : isCompleted
                                ? <ZapIcon className="w-4 h-4 text-emerald-500" />
                                : icon}
                    {buttonLabel}
                </button>
            )}

            {displayInsights.length > 0 && (
                <div className="mt-3 pt-3 border-t border-slate-200/50 dark:border-zinc-700/50">
                    <button 
                        onClick={() => setIsExpanded(!isExpanded)}
                        className="w-full flex items-center justify-between text-2xs font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400 hover:text-primary-600 transition-colors"
                    >
                        <span className="flex items-center gap-2">
                            <SparklesIcon className="w-3 h-3 text-primary-500" />
                            Litigation Intelligence
                            {hasWarnings && !isExpanded && (
                                <span className="flex h-2 w-2 relative">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                                </span>
                            )}
                        </span>
                        <ChevronRightIcon className={`w-3 h-3 transition-transform duration-300 ${isExpanded ? 'rotate-90' : ''}`} />
                    </button>

                    {isExpanded && (
                        <div className="mt-2 space-y-2 animate-in slide-in-from-top-1 duration-200">
                            {displayInsights.map((hint, idx) => (
                                <div key={idx} className={`flex gap-2 p-2 rounded-lg text-2xs font-medium leading-relaxed ${
                                    hint.type === 'error' ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400' :
                                    hint.type === 'warning' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/20 dark:text-amber-400' :
                                    'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400'
                                }`}>
                                    <span className="text-xs">{hint.icon}</span>
                                    <span>{hint.text}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {args && args.context && (args.context.title || args.context.subCategoryName) && !isExpanded && (
                <p className="text-2xs text-center text-slate-600 dark:text-zinc-400 mt-2 italic px-2">
                    Ref: {args.context.title || args.context.subCategoryName}
                </p>
            )}
        </div>
    );
};
