
import * as React from 'react';
import { AloaMessage, AriaChatContext } from '../types';
import { useLocalFileSystem, LocalFile } from '../hooks/useLocalFileSystem';
import { useDataState } from './DataContext';
import { FileText, Building2 } from 'lucide-react';
import { saveAloaSession, loadAloaSession, loadGlobalAloaSession, deriveAloaContextKey } from '../utils/aloaSession';
import { AloaActivity, completeActivity } from '../assistant/core/activity';

export type UrgencyStatus = 'none' | 'important' | 'urgent';
export type AloaState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
export type AloaModel = 'auto' | 'flash' | 'pro' | 'research';
// ROUND 23 (owner spec §1): the redundant quick-notes pencil MODE is gone —
// Aloa Vox (the Consultation / Note pane) owns voice capture and notes.
// 'form' (Edit Note) and 'details' (Note Details) remain for notes opened
// from the conversation/history.
export type AloaView = 'chat' | 'details' | 'form';

/**
 * The panel's top-level mode (owner addendum 2026-11-18: "House Quick
 * Capture inside the ALOA section"): 'chat' is the main ALOA assistant;
 * 'capture' renders the Quick Capture voice interface in the same panel —
 * one unified home for voice, dictation and AI workflows. 'court' renders
 * the ALOA Court Mode diary (Round 19 — Vega litigation only).
 */
export type AloaPanelMode = 'chat' | 'capture' | 'court';

/** Extra panel-open options. matterId is the Court Mode deep-link target
 *  (the MatterDetailView / EventDetailModal entry points). */
export interface AloaPanelOpenOptions {
    matterId?: string;
}

interface AloaContextType {
    // Standardized naming for visibility
    isPanelOpen: boolean;
    togglePanel: () => void;
    closePanel: () => void;
    /** Opens the ALOA panel, optionally straight into Quick Capture or
     *  Court Mode (the Header mic button, the Dashboard card, and the
     *  MatterDetailView/EventDetailModal Court Mode buttons use this).
     *  opts.matterId deep-links Court Mode to a specific matter briefing. */
    openPanel: (mode?: AloaPanelMode, opts?: AloaPanelOpenOptions) => void;
    /** The mode the panel should start in the next time it opens.
     *  AloaPanel consumes this on open and manages switching afterwards. */
    panelInitialMode: AloaPanelMode;
    /** The matter the panel should open Court Mode on (consumed on open;
     *  null means land on the diary). */
    panelInitialMatterId: string | null;

    messages: AloaMessage[];
    setMessages: React.Dispatch<React.SetStateAction<AloaMessage[]>>;
    isLoading: boolean;
    setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
    resetChat: () => void;

    urgencyStatus: UrgencyStatus;
    setUrgencyStatus: React.Dispatch<React.SetStateAction<UrgencyStatus>>;
    isUrgencyAcknowledged: boolean;
    acknowledgeUrgency: () => void;

    hasBeenBriefedToday: boolean;
    markAsBriefedToday: () => void;

    aloaState: AloaState;
    setAloaState: React.Dispatch<React.SetStateAction<AloaState>>;
    isMuted: boolean;
    toggleIsMuted: () => void;

    preferredModel: AloaModel;
    setPreferredModel: React.Dispatch<React.SetStateAction<AloaModel>>;

    localFiles: LocalFile[];
    setLocalFiles: React.Dispatch<React.SetStateAction<LocalFile[]>>;

    isFirmSearchEnabled: boolean;
    setIsFirmSearchEnabled: React.Dispatch<React.SetStateAction<boolean>>;

    activeConversationId: string | null;
    setActiveConversationId: (id: string | null) => void;
    deleteConversation: (id: string) => Promise<void>;

    wordProcessorState: any;
    setWordProcessorState: any;
    closeWordProcessor: () => void;

    activeView: AloaView;
    setActiveView: (view: AloaView) => void;
    activeNoteId: string | null;
    setActiveNoteId: (id: string | null) => void;

    liveInsights: any[];
    setLiveInsights: React.Dispatch<React.SetStateAction<any[]>>;
    setActionResult: (result: { id: string; title: string; type: string }) => void;

    /** The active deep-context entity injected when opening chat from a resource screen. */
    injectedContext: AriaChatContext | null;
    setInjectedContext: (ctx: AriaChatContext | null) => void;
    /** Opens the chat panel and pre-loads context from a specific entity (property, matter, etc.) */
    openWithContext: (ctx: AriaChatContext) => void;

    /** ALOA ACTIVITY STATUS (shared typed contract — src/assistant/core/activity.ts).
     *  Lives in the provider so a panel close/reopen mid-generation keeps the
     *  truthful "what is ALOA doing" label instead of a bare cursor. */
    activity: AloaActivity | null;
    /** The last few completed stages, newest first (small transparency trail). */
    recentActivity: AloaActivity[];
    /** Report a new active stage; the previous one moves into recentActivity. */
    reportActivity: (next: AloaActivity) => void;
    /** Mark the current stage completed (or failed/cancelled) and settle it into the trail. */
    finishActivity: (status?: 'completed' | 'failed' | 'cancelled') => void;
    /** Clear the stage and the trail (new turn / close). */
    resetActivity: () => void;
}

export const AloaContext = React.createContext<AloaContextType | undefined>(undefined);

export const AloaProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { appState } = useDataState();
    // Renamed from isAloaVisible to isPanelOpen to match component expectations
    const [isPanelOpen, setIsPanelOpen] = React.useState(false);
    // Which top-level mode ('chat' | 'capture' | 'court') the panel opens in.
    const [panelInitialMode, setPanelInitialMode] = React.useState<AloaPanelMode>('chat');
    // Court Mode deep-link target (Round 19) — consumed on panel open.
    const [panelInitialMatterId, setPanelInitialMatterId] = React.useState<string | null>(null);
    const [messages, setMessages] = React.useState<AloaMessage[]>([]);
    const [isLoading, setIsLoading] = React.useState(false);
    const [urgencyStatus, setUrgencyStatus] = React.useState<UrgencyStatus>('none');
    const [isUrgencyAcknowledged, setIsUrgencyAcknowledged] = React.useState(false);
    const [hasBeenBriefedToday, setHasBeenBriefedToday] = React.useState(false);

    const [aloaState, setAloaState] = React.useState<AloaState>('idle');
    const [isMuted, setIsMuted] = React.useState(false);
    const [preferredModel, setPreferredModelState] = React.useState<AloaModel>(() => {
        // Persist model preference to localStorage so it survives page reloads
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('practicepro_aloa_model');
            if (saved === 'auto' || saved === 'flash' || saved === 'pro' || saved === 'research') {
                return saved as AloaModel;
            }
        }
        return 'auto';
    });
    const setPreferredModel = React.useCallback((updater: React.SetStateAction<AloaModel>) => {
        setPreferredModelState(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            if (typeof window !== 'undefined') {
                localStorage.setItem('practicepro_aloa_model', next);
            }
            return next;
        });
    }, []);
    const [localFiles, setLocalFiles] = React.useState<LocalFile[]>([]);
    const [isFirmSearchEnabled, setIsFirmSearchEnabled] = React.useState(false);
    const [activeConversationId, setActiveConversationId] = React.useState<string | null>(null);
    const [activeView, setActiveView] = React.useState<AloaView>('chat');
    const [activeNoteId, setActiveNoteId] = React.useState<string | null>(null);
    const [liveInsights, setLiveInsights] = React.useState<any[]>([]);
    const [injectedContext, setInjectedContext] = React.useState<AriaChatContext | null>(null);

    // ─── ALOA ACTIVITY STATUS (shared typed contract) ─────────────────────
    // The activity stage used to be a local string in AloaChat and vanished on
    // remount (panel close → reopen mid-generation left a bare cursor while
    // isLoading stayed true). It now lives here; recentActivity keeps a small
    // trail of completed stages for transparency.
    const [activity, setActivity] = React.useState<AloaActivity | null>(null);
    const [recentActivity, setRecentActivity] = React.useState<AloaActivity[]>([]);
    const activityRef = React.useRef<AloaActivity | null>(null);

    const reportActivity = React.useCallback((next: AloaActivity) => {
        const prev = activityRef.current;
        if (prev && prev.id !== next.id) {
            const settled = completeActivity(prev);
            if (settled) {
                setRecentActivity(r => [settled, ...r.filter(x => x.id !== settled.id)].slice(0, 5));
            }
        }
        activityRef.current = next;
        setActivity(next);
    }, []);

    const finishActivity = React.useCallback((status: 'completed' | 'failed' | 'cancelled' = 'completed') => {
        const prev = activityRef.current;
        if (prev) {
            const settled = completeActivity(prev, status);
            if (settled) {
                setRecentActivity(r => [settled, ...r.filter(x => x.id !== settled.id)].slice(0, 5));
            }
        }
        activityRef.current = null;
        setActivity(null);
    }, []);

    const resetActivity = React.useCallback(() => {
        activityRef.current = null;
        setActivity(null);
        setRecentActivity([]);
    }, []);

    const [wordProcessorState, setWordProcessorState] = React.useState({
        isOpen: false, title: '', content: '', disclaimer: '', status: 'thinking'
    });

    React.useEffect(() => {
        try {
            const todayStr = new Date().toISOString().split('T')[0];
            const lastBriefingDate = localStorage.getItem('practicepro_last_briefing_date');
            if (lastBriefingDate === todayStr) {
                setHasBeenBriefedToday(true);
            }
        } catch (error) {
            console.error("Could not access localStorage for briefing status:", error);
        }
    }, []);

    // ─── ALOA Session Persistence ────────────────────────────────────────
    // When activeConversationId changes, persist it to localStorage so the
    // user can navigate away and come back to the same conversation.
    // On mount, restore the last active conversation (if any).
    React.useEffect(() => {
        if (activeConversationId) {
            saveAloaSession(`global:${firmProduct || 'unknown'}`, {
                conversationId: activeConversationId,
                lastMessageAt: Date.now(),
            });
        }
    }, [activeConversationId]);

    // On mount, try to restore the last active conversation.
    // SESSION RESTORE TIMING FIX (owner brief §7, 2026-12-30): the restore
    // used to be ONE-SHOT at mount — but the per-product session key needs the
    // firm's product, which hydrates AFTER mount. The one-shot read then ran
    // with the literal key 'global:' (empty product), found nothing, and
    // locked itself out with the restoredRef guard — so a REFRESH silently
    // restored no conversation even though every message was intact on the
    // server ("reopening a conversation silently loses completed responses").
    // The restore now waits for the product to hydrate, then reads the
    // product-qualified key with the always-maintained 'global' pointer as
    // fallback, and keeps the recent-session window.
    const restoredRef = React.useRef(false);
    React.useEffect(() => {
        if (restoredRef.current) return;
        const product = String(appState?.firmDetails?.product ?? '');
        if (!product) return; // hydration pending — the key is meaningless now
        restoredRef.current = true;
        try {
            const session =
                loadAloaSession(`global:${product}`) || loadGlobalAloaSession();
            // Restore if the session is recent (< 24 hours old).
            if (session && Date.now() - session.lastMessageAt < 24 * 60 * 60 * 1000) {
                setActiveConversationId(session.conversationId);
            }
        } catch { /* ignore */ }
    }, [appState?.firmDetails?.product]);

    const markAsBriefedToday = React.useCallback(() => {
        try {
            const todayStr = new Date().toISOString().split('T')[0];
            localStorage.setItem('practicepro_last_briefing_date', todayStr);
            setHasBeenBriefedToday(true);
        } catch (error) {
            console.error("Could not save briefing status to localStorage:", error);
        }
    }, []);

    const togglePanel = () => {
        setIsPanelOpen(prev => {
            if (prev) {
                window.speechSynthesis.cancel();
                setAloaState('idle');
            }
            return !prev;
        });
    };

    const closePanel = React.useCallback(() => {
        // Wrap speechSynthesis in try-catch — some Android WebViews throw
        // if speechSynthesis is unavailable, which would silently prevent
        // setIsPanelOpen(false) from executing. This was a hidden cause of
        // the "close button doesn't work" bug.
        try { window.speechSynthesis?.cancel?.(); } catch {}
        setAloaState('idle');
        setIsPanelOpen(false);
    }, []);

    const openPanel = React.useCallback((mode?: AloaPanelMode, opts?: AloaPanelOpenOptions) => {
        if (mode) setPanelInitialMode(mode);
        else setPanelInitialMode('chat');
        // The deep-link target only applies to a Court Mode open; any other
        // open lands on the diary.
        setPanelInitialMatterId(mode === 'court' ? (opts?.matterId ?? null) : null);
        setIsPanelOpen(true);
    }, []);

    const toggleIsMuted = () => {
        setIsMuted(prev => {
            if (!prev === true) {
                window.speechSynthesis.cancel();
                setAloaState('idle');
            }
            return !prev;
        });
    };

    const acknowledgeUrgency = React.useCallback(() => {
        setIsUrgencyAcknowledged(true);
    }, []);

    const resetChat = React.useCallback(() => {
        setMessages([]);
        // ALOA overhaul (defect A6): a new chat must not inherit a submitted
        // message. The '__new__' composer mirror is the one every brand-new
        // conversation writes to before it has an id — clear it with the
        // thread. The active conversation's own mirror is cleared by the
        // send path; this covers the "New chat" button pressed while a draft
        // is sitting unsent in the composer.
        try {
            sessionStorage.removeItem('aloa:composer-draft:__new__');
        } catch { /* private mode */ }
        setActiveConversationId(null);
        setUrgencyStatus('none');
        setIsUrgencyAcknowledged(false);
        setInjectedContext(null);
    }, []);

    // ─── PRODUCT-IDENTITY GUARD (interaction round 2026-12-26) ───────────
    // The provider is global and survives product switches; without this
    // guard a VEGA conversation (messages, injected matter context, live
    // activity) rehydrated under ATRIUM/ARIA — stale branding AND stale
    // interface state. When the firm's product actually CHANGES (two defined
    // values, not the initial async load), the assistant state resets: the
    // identity, titles and placeholder re-resolve from the new product, and
    // the conversation starts clean. The per-firm session key (below) keeps
    // the previous conversation restorable per product.
    const firmProduct = String(appState?.firmDetails?.product ?? '');
    const lastProductRef = React.useRef<string>('');
    React.useEffect(() => {
        const prev = lastProductRef.current;
        lastProductRef.current = firmProduct;
        if (!firmProduct || !prev || prev === firmProduct) return;
        if (messages.length > 0 || activeConversationId || injectedContext) {
            resetChat();
        }
        resetActivity();
        setIsLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only on a real product transition
    }, [firmProduct]);

    const closeWordProcessor = React.useCallback(() => {
        setWordProcessorState(prev => ({ ...prev, isOpen: false }));
    }, []);

    const setActionResult = React.useCallback((result: { id: string; title: string; type: string }) => {
        setMessages(prev => {
            const lastWithTool = [...prev].reverse().find(m => m.toolAction);
            let updated = prev;
            if (lastWithTool) {
                updated = prev.map(m => m.id === lastWithTool.id ? { ...m, completedResult: result } : m);
            }
            
            // AUTO-FOLLOW UP FOR MATTERS
            if (result.type === 'matter') {
                const firmProduct = appState?.firmDetails?.product;
                const isPropertyFirm = firmProduct === 'property' || firmProduct === 'atrium';

                const followUp: AloaMessage = {
                    id: Math.random().toString(36).substr(2, 9),
                    role: 'model',
                    // 2026-12-23 ordering contract: EVERY optimistic message
                    // carries createdAt — normalizeAloaMessage maps it to
                    // sentAt and MessageThread sorts oldest-first; without
                    // it sentAt=0 and the follow-up sorts ABOVE the entire
                    // history until reload.
                    createdAt: Date.now(),
                    content: isPropertyFirm
                        ? `Success! **${result.title}** has been initialized in your workspace. <br/><br/> Shall we begin drafting the **tenancy agreement** or any other required property documents?`
                        : `Success! **${result.title}** has been initialized in your workspace. <br/><br/> Shall we begin drafting the **originating process** (Writ of Summons) or any other required documents?`,
                    toolAction: {
                        type: 'drafting',
                        modalType: 'newDraft',
                        context: { 
                            matterId: result.id, 
                            title: result.title,
                            suggestedDocs: isPropertyFirm
                                ? ['Tenancy Agreement', 'Notice to Quit', 'Service Charge Notice']
                                : ['Writ of Summons', 'Statement of Claim', 'List of Witnesses']
                        },
                        insights: isPropertyFirm
                            ? [{ id: 'h1', icon: <Building2 className="w-4 h-4" />, text: 'Ensure all tenancy agreements comply with the relevant State Tenancy Law and the Land Use Act.', type: 'info' }]
                            : [{ id: 'h1', icon: <FileText className="w-4 h-4" />, text: 'Originating process must be filed within 7 days of suit initialization as per Lagos High Court rules.', type: 'info' }]
                    }
                };
                return [...updated, followUp];
            }
            return updated;
        });
        // Clear live insights on success
        setLiveInsights([]);
    }, [appState]);

    const deleteConversation = React.useCallback(async (id: string) => {
        // This will be handled by the component using the mutation
        if (activeConversationId === id) {
            setActiveConversationId(null);
            setMessages([]);
        }
    }, [activeConversationId]);

    /** Opens the chat panel and eagerly hydrates context from a specific entity. */
    const openWithContext = React.useCallback((ctx: AriaChatContext) => {
        setInjectedContext(ctx);
        setIsPanelOpen(true);
        setMessages([]);               // Fresh conversation for this entity
        setActiveConversationId(null);
    }, []);

    const value = {
        isPanelOpen,
        togglePanel,
        closePanel,
        openPanel,
        panelInitialMode,
        panelInitialMatterId,
        messages,
        setMessages,
        isLoading,
        setIsLoading,
        resetChat,
        urgencyStatus,
        setUrgencyStatus,
        isUrgencyAcknowledged,
        acknowledgeUrgency,
        hasBeenBriefedToday,
        markAsBriefedToday,
        aloaState,
        setAloaState,
        isMuted,
        toggleIsMuted,
        preferredModel,
        setPreferredModel,
        localFiles,
        setLocalFiles,
        isFirmSearchEnabled,
        setIsFirmSearchEnabled,
        activeConversationId,
        setActiveConversationId,
        deleteConversation,
        wordProcessorState,
        setWordProcessorState,
        closeWordProcessor,
        activeView,
        setActiveView,
        activeNoteId,
        setActiveNoteId,
        liveInsights,
        setLiveInsights,
        setActionResult,
        injectedContext,
        setInjectedContext,
        openWithContext,
        activity,
        recentActivity,
        reportActivity,
        finishActivity,
        resetActivity
    };

    return (
        <AloaContext.Provider value={value}>
            {children}
        </AloaContext.Provider>
    );
};

export const useAloa = () => {
    const context = React.useContext(AloaContext);
    if (!context) {
        throw new Error('useAloa must be used within an AloaProvider');
    }
    return context;
};
