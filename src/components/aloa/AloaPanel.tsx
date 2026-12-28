
import * as React from 'react';
import { useAloa } from '../../contexts/AloaProvider';
import { AloaChat } from './AloaChat';
import { useUI } from '../../contexts/UIContext';
import ErrorBoundary from '../ErrorBoundary';
import { useHapticFeedback } from '../../hooks/useHapticFeedback';
// Owner addendum (2026-11-18): "House Quick Capture inside the ALOA
// section" — the panel is one unified home for voice, dictation and AI.
// ROUND 24 (§1.1 one navigation model): the panel owns EXACTLY ONE top row
// in every mode — [ALOA mark] · [segmented: Ask | Vox | Court] · [Close].
// 'chat' renders the ALOA assistant pane ("Ask"), 'capture' the Vox
// Consultation/Note pane, 'court' the Court Mode pane. Pane headers keep
// only pane-specific actions; mode-level nav lives in this row alone.
import { QuickCaptureView } from '../quickcapture/QuickCaptureView';
import { AloaCourtMode } from './AloaCourtMode';
import { SegmentedToggle } from './court/SegmentedToggle';
import { AloaHandoff, buildAloaHandoff } from './handoff';
// 7-day Vox-card rule (owner brief 2026-11-24): entering capture mode =
// "launched Aloa Vox" — stamp the usage timestamp.
import { stampVoxUsedAt } from '../../utils/voxUsageTracking';
// ROUND 24 (§1.2 no accidental loss): Close/backdrop/Escape open the shared
// ConfirmDialog while a take is live — never a silent discard.
import { useConfirm } from '../ui/ConfirmDialog';
// PHASE 3: scroll-lock adoption (lock-only — see the call site for the
// designed decision around dictation).
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
// OVERLAY-INTERACTION ROUND (2026-12-26): reliable outside dismissal. The
// panel's drawers/popovers share ONE primitive — clicks inside (including
// inside portaled ui/Menu panels) never dismiss; outside pointer down+up
// dismisses; dragging, resizing and text selection never dismiss; the busy
// confirm still guards every path. Escape moved onto the shared escape
// stack so a nested modal above the panel closes first.
import { useClickOutsideDismiss } from '../../overlays/primitives/clickOutsideDismiss';
// ROUND 24 (§1.4 close semantics): Tab is trapped inside the panel while
// open; focus returns to the FAB on close (useFocusTrap restores it).
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { AloaIcon, XMarkIcon, CogIcon, SparklesIcon } from '../../constants';
import { Button } from '../ui/Button';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui';
import { readWhisperPref, writeWhisperPref } from '../quickcapture/QuickCaptureView';
import { getStartupViewPreference, setStartupViewPreference } from '../../utils/startupViewPreference';
import { useAuth } from '../../contexts/AuthContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useProduct } from '../../contexts/ProductContext';
import { getAssistantName } from '../../utils/assistantIdentity';

import { Z_CLASS } from '../../overlays/constants';
const AloaPanel: React.FC = () => {
    const { isPanelOpen, closePanel, panelInitialMode, panelInitialMatterId } = useAloa();
    const { dockedModalType, navigateTo, addToast } = useUI();
    const { currentUser } = useAuth();
    const { documentState } = useDocumentState();
    const { light } = useHapticFeedback();
    const { confirm, ConfirmDialog } = useConfirm();

    // ── PRODUCT BOUNDARY (Atrium isolation) ─────────────────────────────
    // ALOA/Vox/Court Mode are LEGAL-practice surfaces (Vega + Komplete).
    // Pure Atrium workspaces see ONE assistant pane branded ARIA — no Vox,
    // no Court Mode, no legal settings. Komplete keeps both tool sets.
    // The assistant NAME comes from the central naming authority.
    const { isProperty } = useProduct();
    const assistantName = getAssistantName(isProperty);
    const legalPanesAllowed = !isProperty;

    // Mobile detection
    const [isMobile, setIsMobile] = React.useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
    React.useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // ── Top-level panel mode: Ask (chat) | Vox (capture) | Court ──────────
    // Initialized from the requested mode when the panel opens (deep links
    // still land directly in Court Mode), reset to chat when it closes so
    // the next open starts fresh.
    // PRODUCT BOUNDARY: in pure Atrium mode the panel is Ask-only — a
    // stale 'capture'/'court' deep link (header mic, calendar event,
    // bookmarked URL caller from a legal session) is intercepted here
    // and lands on the ARIA chat pane instead. Vega/Komplete are unchanged.
    const [mode, setMode] = React.useState<'chat' | 'capture' | 'court'>('chat');
    // ROUND 49 (owner spec, image_cddce7): the Court → Vox handoff — set by
    // Court Mode's "Open in Vox with Context", rendered as a handoff card by
    // the Vox pane, cleared on dismiss/panel close.
    // ALOA OVERHAUL (2026-12-21): the untyped `string` is replaced by the
    // typed AloaHandoff contract (src/components/aloa/handoff.ts) — it
    // carries the matter id, the bounded text and the return mode, and the
    // same contract drives Vox → Ask and Court → Ask.
    const [handoff, setHandoff] = React.useState<AloaHandoff | null>(null);
    // Each Vox pane reports whether a take is live so the switcher and the
    // close path never silently drop one (mirrors Court Mode's own leave
    // guard).
    const [captureBusy, setCaptureBusy] = React.useState(false);
    const [courtBusy, setCourtBusy] = React.useState(false);
    const wasOpenRef = React.useRef(false);
    React.useEffect(() => {
        if (isPanelOpen && !wasOpenRef.current) {
            setMode(legalPanesAllowed ? panelInitialMode : 'chat');
            // Launching straight into capture = launching Aloa Vox.
            if (legalPanesAllowed && panelInitialMode === 'capture') stampVoxUsedAt();
        }
        if (!isPanelOpen && wasOpenRef.current) {
            setMode('chat');
            setCaptureBusy(false);
            setCourtBusy(false);
            setHandoff(null);
        }
        wasOpenRef.current = isPanelOpen;
    }, [isPanelOpen, panelInitialMode]);

    const openCaptureMode = React.useCallback((next?: AloaHandoff) => {
        stampVoxUsedAt();
        if (next) setHandoff(next);
        setMode('capture');
    }, []);

    const openCourtMode = React.useCallback((next?: AloaHandoff) => {
        if (next) setHandoff(next);
        setMode('court');
    }, []);

    /** ALOA OVERHAUL: the typed Ask handoff — Vox/Court → Ask pre-loads the
     *  composer with the bounded context and the matter entity (if any). */
    const openAskMode = React.useCallback((next?: AloaHandoff) => {
        if (next) setHandoff(next);
        setMode('chat');
    }, []);

    const isShifted = isPanelOpen && dockedModalType && window.innerWidth >= 1280;

    // ── §1.2 No accidental loss ──────────────────────────────────────────
    // A live take on either Vox pane: the busy pane registers how to STOP
    // the take while KEEPING what was recorded (Vox flushes its segments to
    // the on-device queue; Court Mode stops dictation and keeps the draft).
    const stopAndKeepRef = React.useRef<(() => Promise<unknown> | void) | null>(null);
    const registerStopAndKeep = React.useCallback((fn: (() => Promise<unknown> | void) | null) => {
        stopAndKeepRef.current = fn;
    }, []);

    const anyBusy = captureBusy || courtBusy;

    const handleClose = React.useCallback((e?: React.MouseEvent) => {
        if (e) { e.stopPropagation(); e.preventDefault(); }
        light();
        closePanel();
    }, [closePanel, light]);

    // Close/backdrop/Escape while busy → ConfirmDialog, then stop-and-keep.
    const requestClose = React.useCallback(async () => {
        if (anyBusy) {
            const stop = await confirm({
                title: "Stop and keep what you've recorded?",
                message: `Your recording is safe on this device. Stop it now and close ${assistantName}?`,
                confirmLabel: 'Stop and close',
                cancelLabel: 'Keep recording',
            });
            if (!stop) return;
            try { await stopAndKeepRef.current?.(); } catch { /* segments already flushed to the on-device queue */ }
        }
        handleClose();
    }, [anyBusy, confirm, handleClose]);

    // §1.2 Escape/busy discipline — VIA THE SHARED ESCAPE STACK now: the
    // handler below is registered once per open and fires only while this
    // panel is the TOPMOST overlay, so a nested modal (receipt drawer,
    // confirm dialog) above the panel closes by itself and the panel's
    // Escape is inert beneath it. Sub-menus (Vox callout, gear popover,
    // ModelMenu) intercept Escape before this bubble-phase listener sees
    // it, exactly as before. The busy case still routes through the same
    // confirm as Close/backdrop — never a silent discard.

    // §1.1 segment switching: entering the Vox pane is a Vox launch
    // (7-day card rule); a live take locks every other segment.
    // PRODUCT BOUNDARY: Atrium never leaves the chat pane.
    const switchMode = React.useCallback((next: string) => {
        const value = next as 'chat' | 'capture' | 'court';
        if (value === mode) return;
        if (!legalPanesAllowed && value !== 'chat') return;
        if (value === 'capture') stampVoxUsedAt();
        setMode(value);
    }, [mode, legalPanesAllowed]);

    // ── ROUND 45 (owner directive 2026-12-02): the ⚙ settings ALWAYS rest
    // in the panel's ONE top row (beside Ask | Vox | Court) — the embedded
    // Vox pane's "second header" strip (pulsating Vox box + old ⚙ whose
    // menu clipped inside the panel) is removed, so this menu is the ONE
    // settings home for the whole panel. Quiet Mode is pushed down to the
    // Vox pane (the capture hook reads it); the startup preference and
    // tips guide keep their original behaviors. ─────────────────────
    const [settingsOpen, setSettingsOpen] = React.useState(false);
    const settingsAnchorRef = React.useRef<HTMLDivElement>(null);
    const [whisperMode, setWhisperMode] = React.useState(readWhisperPref);
    const [startInQuickCapture, setStartInQuickCapture] = React.useState(
        getStartupViewPreference(currentUser?.id) === 'capture'
    );
    React.useEffect(() => {
        setStartInQuickCapture(getStartupViewPreference(currentUser?.id) === 'capture');
    }, [currentUser?.id, isPanelOpen]);

    const toggleWhisper = React.useCallback(() => {
        light();
        setWhisperMode((prev) => {
            const next = !prev;
            writeWhisperPref(next);
            addToast(
                next
                    ? 'Quiet Mode on — quiet speech is captured cleanly.'
                    : 'Quiet Mode off — standard noise filtering.',
                { type: 'success' }
            );
            return next;
        });
    }, [addToast, light]);

    const toggleStartup = React.useCallback(() => {
        if (!currentUser?.id) {
            addToast('Sign in to remember your launch preference.', { type: 'info' });
            return;
        }
        const next = !startInQuickCapture;
        setStartInQuickCapture(next);
        setStartupViewPreference(currentUser.id, next ? 'capture' : 'office');
    }, [addToast, currentUser?.id, startInQuickCapture]);

    // Voice-tips opener: the Vox pane registers its in-pane guide opener
    // imperatively (cleared on unmount) — the menu item only shows while
    // the pane is mounted (mode === 'capture').
    const openTipsRef = React.useRef<(() => void) | null>(null);
    const registerOpenTips = React.useCallback((fn: (() => void) | null) => {
        openTipsRef.current = fn;
    }, []);

    const exitToSettings = React.useCallback(() => {
        setSettingsOpen(false);
        closePanel();
        navigateTo('settings');
    }, [closePanel, navigateTo]);

    const disabledValues =
        mode === 'court' && courtBusy ? ['chat', 'capture']
        : mode === 'capture' && captureBusy ? ['chat', 'court']
        : [];

    // §1.4: Tab trapped inside the panel; focus returns to the FAB on close.
    const panelRef = React.useRef<HTMLDivElement>(null);
    useFocusTrap(panelRef, isPanelOpen);

    // PHASE 3 (designed decision — D9/D10 residual): the panel now locks the
    // page's body scroll while open, adopting the shared contract via
    // useOverlayBehavior with trapFocus/closeOnEscape OFF:
    //   - Trap + Escape stay with the existing implementations — Escape MUST
    //     route through requestClose so a live take is never silently
    //     discarded (the confirm flow above), and §1.4 owns trapping.
    //   - Scroll lock cannot interfere with dictation at all: it freezes the
    //     PAGE behind the veil, not the panel's own scroll, audio capture,
    //     or the keyboard. Dictation safety lives entirely in requestClose,
    //     which already guards every close path.
    useOverlayBehavior({
        isOpen: isPanelOpen,
        onClose: () => { void requestClose(); },
        panelRef,
        // Escape now rides the shared stack through THIS hook (topmost-first,
        // stable onClose ref); trapping stays with §1.4's useFocusTrap above.
        closeOnEscape: true,
        trapFocus: false,
    });

    // RELIABLE OUTSIDE DISMISSAL: one primitive replaces the backdrop's bare
    // onClick. Clicks inside the panel (and inside its portaled menus) never
    // dismiss; an outside pointer down+up does — unless a future caller pins
    // the panel (isPinned contract). Dragging, resizing and text selection
    // are never dismissal gestures. The busy confirm still guards the path.
    useClickOutsideDismiss({
        isOpen: isPanelOpen,
        onDismiss: () => { void requestClose(); },
        panelRef,
        isPinned: () => false,
    });

    return (
        <>
            {/* Backdrop — ONLY uses onClick, NOT onTouchEnd (the previous
                onTouchEnd with preventDefault() was intercepting touch
                events meant for the panel's buttons on mobile). §1.2: the
                click routes through requestClose so a live take is never
                silently discarded — in ANY mode, desktop included. */}
            {isPanelOpen && (
                /* Visual veil only — dismissal (outside clicks AND Escape) is
                    owned by useClickOutsideDismiss + the escape stack above,
                    both of which route through the same requestClose confirm.
                    A bare onClick here would double-fire requestClose alongside
                    the primitive's pointer gesture.
                    Owner brief 2026-12-28: on desktop the page behind the
                    pull-out is blurred (not just dimmed 5%) so attention
                    stays on the assistant; mobile keeps the plain dim because
                    the panel is full-screen there. */
                <div
                    className={`fixed inset-0 ${Z_CLASS.panelVeil} transition-opacity duration-200 ${isMobile ? 'bg-black/40' : 'bg-black/5 backdrop-blur-sm'}`}
                />
            )}

            {/* Main Side Panel */}
            {isPanelOpen && (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-modal={isMobile ? true : undefined}
                    aria-label={assistantName}
                    className={`aloa-drawer fixed top-0 bottom-0 right-0 h-app ${Z_CLASS.sidePanel} flex flex-col bg-white dark:bg-zinc-950 border-l border-slate-200 dark:border-zinc-800 animate-in slide-in-from-right duration-200 ${isMobile ? 'w-full inset-0 rounded-none pt-[var(--safe-top)]' : 'w-[520px] max-w-[calc(100vw-40px)] rounded-l-2xl overflow-hidden'}`}
                    data-layoutdbg="aloa-panel"
                    style={{ right: isShifted ? '520px' : '0' }}
                    // Only stop click propagation (NOT touch) so the backdrop
                    // doesn't close the panel when clicking inside it.
                    onClick={(e) => e.stopPropagation()}
                >
                    {/* §1.1 THE one top row, owned by AloaPanel, in every
                        mode: ALOA mark · Ask | Vox | Court · ⚙ · Close. The old
                        visual-only drag handle is deleted (§1.3) and the old
                        per-pane mode navigation (chat Close/mic, Vox `< ALOA`
                        back, Court mode-level Back) lives here instead.

                        ROUND 45 (owner directive 2026-12-02, TWO changes):
                          1. DEAD CENTER: the row is now a three-column grid
                             [1fr | auto | 1fr] — the two side columns are
                             equal fractions, so the Ask | Vox | Court pill
                             sits at the panel's exact horizontal center no
                             matter how wide the ALOA mark / ⚙+Close slots
                             are (the old flex justify-center centering sat
                             the pill left of dead-center because the left
                             slot was wider than the right). equalSegments
                             makes the three segments equal-width so "Vox"
                             itself is dead-center inside the pill.
                          2. ⚙ SETTINGS ALWAYS REST HERE — one settings home
                             for every mode (the embedded Vox pane's old
                             second-header ⚙ menu clipped inside the
                             panel's overflow-hidden and is gone). The menu
                             is the shared Menu primitive — portal to body,
                             measured clamping — so it can never clip. */}
                    <div data-layoutdbg="aloa-top-row" className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] flex-shrink-0 items-center gap-2 border-b border-slate-200 dark:border-zinc-800 bg-white px-3 py-2 dark:bg-zinc-950">
                        <div className="flex items-center gap-1.5 min-w-0 justify-self-start" aria-hidden="true">
                            <AloaIcon className="w-6 h-6 text-primary-600" />
                            <span className="text-sm font-extrabold text-slate-900 dark:text-white hidden sm:inline">{assistantName}</span>
                        </div>
                        {/* PRODUCT BOUNDARY: the Ask | Vox | Court pill is a
                            legal-practice affordance (Vega + Komplete only).
                            Pure Atrium renders the panel Ask-only under ARIA
                            branding — no Vox, no Court entry ever appears. */}
                        {legalPanesAllowed && (
                        <SegmentedToggle
                            label="ALOA pane"
                            equalSegments
                            options={[
                                { value: 'chat', label: 'Ask' },
                                { value: 'capture', label: 'Vox' },
                                { value: 'court', label: 'Court' },
                            ]}
                            value={mode}
                            onChange={switchMode}
                            disabledValues={disabledValues}
                            disabledReason="Finish or discard the dictation first."
                        />
                        )}
                        <div className="flex items-center gap-1 min-w-0 justify-self-end">
                            {/* ROUND 45: the ⚙ — always resting in the top row. */}
                            <div ref={settingsAnchorRef} className="flex-shrink-0">
                                <Button
                                    variant="ghost"
                                    size="md"
                                    iconOnly
                                    icon={CogIcon}
                                    onClick={(e) => { e.stopPropagation(); setSettingsOpen((v) => !v); }}
                                    aria-label={`${assistantName} settings`}
                                    title={`${assistantName} settings — Quiet Mode, launch preference, tips`}
                                    aria-haspopup="menu"
                                    aria-expanded={settingsOpen}
                                />
                                <Menu
                                    anchorRef={settingsAnchorRef}
                                    open={settingsOpen}
                                    onClose={() => setSettingsOpen(false)}
                                    align="end"
                                    minWidth={288}
                                    ariaLabel={`${assistantName} settings`}
                                >
                                    <MenuLabel>{assistantName} settings</MenuLabel>
                                    {/* PRODUCT BOUNDARY: Quiet Mode and the Vox
                                        launch preference are capture-pane (legal)
                                        settings — hidden in pure Atrium, where
                                        the panel is Ask-only under ARIA. */}
                                    {legalPanesAllowed && (
                                    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                                        <label
                                            htmlFor="aloa-quiet-mode-toggle"
                                            className="text-sm font-semibold text-slate-800 dark:text-zinc-200 leading-tight min-w-0"
                                        >
                                            Quiet Mode
                                            <span className="block text-2xs font-normal text-slate-400 dark:text-zinc-500 mt-0.5">
                                                Court galleries & quiet rooms — faint speech captured cleanly
                                            </span>
                                        </label>
                                        <div
                                            id="aloa-quiet-mode-toggle"
                                            role="switch"
                                            aria-checked={whisperMode}
                                            aria-label="Quiet Mode"
                                            tabIndex={0}
                                            onClick={() => toggleWhisper()}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    toggleWhisper();
                                                }
                                            }}
                                            className={`${
                                                whisperMode ? 'bg-primary-600' : 'bg-slate-300 dark:bg-zinc-700'
                                            } relative inline-flex items-center h-6 rounded-full w-11 transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2`}
                                        >
                                            <span
                                                className={`${
                                                    whisperMode ? 'translate-x-6' : 'translate-x-1'
                                                } inline-block w-4 h-4 transform bg-white dark:bg-zinc-900 rounded-full transition-transform`}
                                            />
                                        </div>
                                    </div>
                                    )}
                                    {legalPanesAllowed && isMobile ? (
                                        <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                                            <label
                                                htmlFor="aloa-startup-toggle"
                                                className="text-sm font-semibold text-slate-800 dark:text-zinc-200 leading-tight min-w-0"
                                            >
                                                Start in ALOA Vox on mobile
                                                <span className="block text-2xs font-normal text-slate-400 dark:text-zinc-500 mt-0.5">
                                                    Launch straight there instead of the dashboard
                                                </span>
                                            </label>
                                            <div
                                                id="aloa-startup-toggle"
                                                role="switch"
                                                aria-checked={startInQuickCapture}
                                                aria-label="Start in ALOA Vox on mobile"
                                                tabIndex={0}
                                                onClick={() => toggleStartup()}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        toggleStartup();
                                                    }
                                                }}
                                                className={`${
                                                    startInQuickCapture ? 'bg-primary-600' : 'bg-slate-300 dark:bg-zinc-700'
                                                } relative inline-flex items-center h-6 rounded-full w-11 transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2`}
                                            >
                                                <span
                                                    className={`${
                                                        startInQuickCapture ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block w-4 h-4 transform bg-white dark:bg-zinc-900 rounded-full transition-transform`}
                                                />
                                            </div>
                                        </div>
                                    ) : null}
                                    <MenuSeparator />
                                    {mode === 'capture' ? (
                                        <MenuItem
                                            icon={<SparklesIcon className="w-4 h-4" />}
                                            onClick={() => {
                                                setSettingsOpen(false);
                                                openTipsRef.current?.();
                                            }}
                                        >
                                            Voice tips, snippets & dictionary
                                        </MenuItem>
                                    ) : null}
                                    <MenuItem
                                        icon={<CogIcon className="w-4 h-4" />}
                                        onClick={exitToSettings}
                                    >
                                        All settings
                                    </MenuItem>
                                </Menu>
                            </div>
                            {/* §1.4 Close semantics: onClick (not pointerdown),
                                44x44 target, label shown ≥sm. */}
                            <Button
                                variant="ghost"
                                size="md"
                                icon={XMarkIcon}
                                onClick={(e) => { e.stopPropagation(); void requestClose(); }}
                                aria-label="Close"
                                title="Close"
                                className="flex-shrink-0"
                            >
                                <span className="hidden sm:inline">Close</span>
                            </Button>
                        </div>
                    </div>

                    {mode === 'court' && legalPanesAllowed ? (
                        <ErrorBoundary>
                            <AloaCourtMode
                                onClose={() => handleClose()}
                                initialMatterId={panelInitialMatterId ?? undefined}
                                onCaptureBusyChange={setCourtBusy}
                                registerStopAndKeep={registerStopAndKeep}
                                onOpenInVox={(seedText, matterId, matterTitle) => {
                                    // ROUND 49 (owner spec, image_cddce7): the
                                    // Court → Vox bridge — switch to the Vox
                                    // tab carrying the composer's text; the
                                    // Court draft itself persists, so nothing
                                    // is lost either way.
                                    // ALOA OVERHAUL: the handoff is the typed
                                    // contract and is bound to the matter
                                    // actually open in the composer (was
                                    // panelInitialMatterId — wrong when the
                                    // lawyer had switched matters).
                                    const activeMatterId = matterId || panelInitialMatterId;
                                    const processContext = (documentState.documents || [])
                                        .filter(document =>
                                            (document.matterId === activeMatterId || document.matter?.id === activeMatterId) &&
                                            document.tag === 'originating-process' &&
                                            document.aldiaReport,
                                        )
                                        .map(document => {
                                            const report = document.aldiaReport!;
                                            const process = report.processAnalysis;
                                            return `Originating process: ${document.title}\nPreliminary ALDIA summary: ${report.summary}${process ? `\nExtracted details: ${JSON.stringify(process)}` : ''}\nVerify against the original filing; not a legal conclusion or confirmed deadline.`;
                                        })
                                        .join('\n\n');
                                    setHandoff(buildAloaHandoff({
                                        sourceMode: 'court',
                                        destinationMode: 'vox',
                                        matterId: activeMatterId || undefined,
                                        matterTitle,
                                        text: processContext ? `${seedText}\n\n${processContext}` : seedText,
                                        requiresConfirmation: true,
                                        returnTo: 'court',
                                    }));
                                    setMode('capture');
                                }}
                                onAskAloa={(seedText, matterId, matterTitle) => {
                                    // ALOA OVERHAUL: Court → Ask with the typed
                                    // handoff (matter + hearing question).
                                    setHandoff(buildAloaHandoff({
                                        sourceMode: 'court',
                                        destinationMode: 'ask',
                                        matterId,
                                        matterTitle,
                                        text: seedText,
                                        requiresConfirmation: false,
                                        returnTo: 'court',
                                    }));
                                    setMode('chat');
                                }}
                            />
                        </ErrorBoundary>
                    ) : mode === 'capture' && legalPanesAllowed ? (
                        // Vox: ROUND 45 — the embedded pane's compact header
                        // strip (the "second header" with the pulsating Vox
                        // box) is REMOVED; the pane renders only its stage
                        // (search/ask bar, mic, recent notes) and the bottom
                        // mode bar. The panel top row owns ALL chrome.
                        <ErrorBoundary>
                            <QuickCaptureView
                                embedded
                                onExitEmbedded={closePanel}
                                onCaptureBusyChange={setCaptureBusy}
                                registerStopAndKeep={registerStopAndKeep}
                                whisperModeOverride={whisperMode}
                                registerOpenTips={registerOpenTips}
                                handoff={handoff}
                                onDismissHandoff={() => setHandoff(null)}
                                onAskAloa={(next) => openAskMode(next)}
                            />
                        </ErrorBoundary>
                    ) : (
                        <AloaChat
                            isMobile={isMobile}
                            onOpenCapture={legalPanesAllowed ? openCaptureMode : undefined}
                            onOpenCourt={legalPanesAllowed ? openCourtMode : undefined}
                            onClosePanel={() => handleClose()}
                            handoff={handoff && handoff.destinationMode === 'ask' ? handoff : null}
                            onHandoffConsumed={() => setHandoff(null)}
                        />
                    )}
                </div>
            )}
            {ConfirmDialog}
        </>
    );
};

export default AloaPanel;
