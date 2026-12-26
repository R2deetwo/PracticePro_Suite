import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * ROUND 24 — ALOA FAB surface, Phase 1 (frame, FAB, navigation) pins.
 * Source-scan contracts in the established style: read the file, pin the
 * wiring, so the one-navigation-model rules cannot regress silently.
 * Every pin EXTENDS coverage; nothing existing is weakened.
 */
const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');

describe('ROUND 24 §1.1 — one navigation model', () => {
  const panel = read('src/components/aloa/AloaPanel.tsx');

  it('the panel owns exactly one top row in every mode: mark · Ask|Vox|Court · Close', () => {
    expect(panel).toContain("{ value: 'chat', label: 'Ask' }");
    expect(panel).toContain("{ value: 'capture', label: 'Vox' }");
    expect(panel).toContain("{ value: 'court', label: 'Court' }");
    expect(panel).toContain('label="ALOA pane"');
    // Chat included — the segments render regardless of mode.
    expect(panel).not.toContain("? (mode === 'capture' || mode === 'court')");
    expect(panel).not.toContain("mode === 'capture' || mode === 'court' ? (");
  });

  it('pane headers keep only pane-specific actions (no mode-back buttons)', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    const vox = read('src/components/quickcapture/QuickCaptureView.tsx');
    const court = read('src/components/aloa/AloaCourtMode.tsx');
    // Chat: no Close, no mic (panel owns both).
    expect(chat).not.toContain('aria-label="Close panel"');
    // Mic button routes directly to unified Aloa Vox mode (no legacy transcriber).
    expect(chat).toContain('aria-label="Open Vox mode"');
    expect(chat).not.toContain('onPointerDown={handleClose}');
    // Vox embedded: no `< ALOA` back, no Dashboard exit.
    expect(vox).toContain('{!embedded && compactHeader ? (');
    expect(vox).toContain('{!embedded && (');
    // Court: inner Back only (hidden at the diary root), no X.
    expect(court).toContain('{view !== "diary" ? (');
    expect(court).not.toContain('aria-label="Close Court Mode"');
    expect(court).not.toContain('onBackToChat');
  });

  it('the standalone Vox header keeps working (APK): back + Dashboard remain for non-embedded', () => {
    const vox = read('src/components/quickcapture/QuickCaptureView.tsx');
    expect(vox).toContain('handleBackToAloa');
    expect(vox).toContain('Dashboard');
    expect(vox).toContain('embedded = false');
  });
});

describe('ROUND 24 §1.2 — no accidental loss (busy guard)', () => {
  const panel = read('src/components/aloa/AloaPanel.tsx');

  it('backdrop, Close and Escape all route through the busy-guarded requestClose', () => {
    // OVERLAY-INTERACTION ROUND (2026-12-26): the veil is visual only —
    // outside dismissal rides useClickOutsideDismiss and Escape rides the
    // shared escape stack via useOverlayBehavior — every path still lands in
    // the same busy-guarded requestClose.
    expect(panel).toContain('useClickOutsideDismiss');
    expect(panel).toContain('closeOnEscape: true');
    expect(panel).toContain('void requestClose()');
    expect(panel).not.toMatch(/panelVeil[^\n]*onClick/);
    expect(panel).not.toContain("window.addEventListener('keydown', onKey)");
  });

  it('a live take opens the ConfirmDialog — Keep recording / Stop and close', () => {
    expect(panel).toContain("Stop and keep what you've recorded?");
    expect(panel).toContain("confirmLabel: 'Stop and close'");
    expect(panel).toContain("cancelLabel: 'Keep recording'");
    // Only after the confirm does the stop-and-keep run, then the close.
    expect(panel).toContain('stopAndKeepRef.current?.()');
    expect(panel).toContain('if (!stop) return;');
  });

  it('both busy panes register a stop-and-keep function (segments flush to the on-device queue)', () => {
    const vox = read('src/components/quickcapture/QuickCaptureView.tsx');
    const court = read('src/components/aloa/AloaCourtMode.tsx');
    expect(vox).toContain('registerStopAndKeep?.(qc.phase === "recording" ? () => qc.stopRecording() : null)');
    expect(court).toContain('registerStopAndKeep?.(dictation.recording ? () => dictation.stopDictation() : null)');
  });

  it('segment lock while busy: every other segment disables with the reason text', () => {
    expect(panel).toContain("mode === 'court' && courtBusy ? ['chat', 'capture']");
    expect(panel).toContain("mode === 'capture' && captureBusy ? ['chat', 'court']");
    expect(panel).toContain('disabledReason="Finish or discard the dictation first."');
  });
});

describe('ROUND 24 §1.3/§1.4 — honest mobile frame + close semantics', () => {
  const panel = read('src/components/aloa/AloaPanel.tsx');

  it('the visual-only drag handle is deleted', () => {
    expect(panel).not.toContain('Mobile drag handle');
    expect(panel).not.toContain('w-10 h-1');
  });

  it('safe-area insets flow through the ONE pipeline — panel owns the top, panes own their bottoms (APK layout Phases 1-2)', () => {
    // The panel owns the TOP inset exactly once (pt-[var(--safe-top)]); since
    // Phase 2 it no longer pads the bottom — every pane's footer/dock owns the
    // gesture-bar floor so footers sit flush to the edge.
    expect(panel).toContain('pt-[var(--safe-top)]');
    expect(panel).not.toContain('pb-[var(--safe-bottom)]');
    // No raw env() anywhere in the ALOA family — the index.css pipeline
    // (max(env, --native-safe-*)) is the only inset source.
    expect(panel).not.toContain('env(safe-area-inset');
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).not.toContain('env(safe-area-inset');
    // Vox keeps its own insets when standalone (embedded panes defer to the panel).
    const vox = read('src/components/quickcapture/QuickCaptureView.tsx');
    expect(vox).toContain('${embedded ? "" : "pt-[var(--safe-top)]"}');
    expect(vox).toContain('${embedded ? "" : "pb-[calc(0.5rem+var(--safe-bottom))]"}');
    expect(vox).not.toContain('env(safe-area-inset');
  });

  it('Close uses onClick with a 44px target and label ≥sm; dialog semantics + Tab trap', () => {
    expect(panel).not.toContain('onPointerDown');
    expect(panel).toContain('aria-label="Close"');
    expect(panel).toContain('role="dialog"');
    expect(panel).toContain('aria-modal={isMobile ? true : undefined}');
    // The dialog label comes from the naming authority — ARIA for pure
    // Atrium, ALOA for legal workspaces (never a hardcoded product name).
    expect(panel).toContain('aria-label={assistantName}');
    expect(panel).toContain('const assistantName = getAssistantName(isProperty);');
    expect(panel).not.toContain('aria-label="ALOA"');
    expect(panel).toContain('useFocusTrap(panelRef, isPanelOpen)');
  });
});

describe('ROUND 24 §1.5 — FAB states', () => {
  const fab = read('src/components/aloa/AloaFAB.tsx');

  it('one accessible name per state, tooltip and aria-label agree, no ®', () => {
    expect(fab).toContain("let accessibleName = `Open ${assistantName}`;");
    expect(fab).toContain('accessibleName = `Unlock ${assistantName}`;');
    expect(fab).toContain('accessibleName = `Open ${assistantName} — recording in progress`;');
    expect(fab).toContain('accessibleName = `${assistantName}, ${criticalCount} alert');
    // 2026-11-28 long-press contract: tooltip and aria-label still carry the
    // SAME string — now the tap/hold hint rides along in both.
    // PRODUCT BOUNDARY (Atrium): the long-press Vox door never arms on pure
    // Atrium — the hint ends at "tap to open" there; legal keeps both doors.
    expect(fab).toContain("const accessibleHint = isProperty");
    expect(fab).toContain("? ' — tap to open'");
    expect(fab).toContain("        : ' — tap to open, press and hold to record with ALOA Vox';");
    expect(fab).toContain('if (isProperty) return;');
    expect(fab).toContain('<Tooltip text={`${accessibleName}${accessibleHint}`}>');
    expect(fab).toContain('aria-label={`${accessibleName}${accessibleHint}`}');
    expect(fab).not.toContain('®');
  });

  it('tap vs long-press: hold 450ms opens ALOA Vox with auto-record; the trailing click is swallowed', () => {
    // Long-press opens the full-screen Vox view with an auto-start nonce.
    expect(fab).toContain('const LONG_PRESS_MS = 450;');
    expect(fab).toContain("navigateTo('quickCapture', null, { voxAutoStart: Date.now() })");
    // The take starts by itself in QuickCaptureView (guardVox mirrors the
    // locked-tab path via the same VoxUpsellModal).
    const vox = read('src/components/quickcapture/QuickCaptureView.tsx');
    expect(vox).toContain('const autoStartRef = useRef(false);');
    expect(vox).toContain('void qc.startRecording();');
    // Locked tiers land on the dedicated Vox upgrade card, never a dead hold.
    expect(fab).toContain('setShowVoxUpsell(true)');
    expect(fab).toContain('{showVoxUpsell && <VoxUpsellModal onClose={() => setShowVoxUpsell(false)} />}');
    // A completed long-press must not ALSO open the copilot panel.
    expect(fab).toContain('if (longPressedRef.current) {');
    // Android long-press side effects are suppressed on the trigger.
    expect(fab).toContain('onContextMenu={(e) => e.preventDefault()}');
    expect(fab).toContain('select-none touch-manipulation [-webkit-touch-callout:none]');
  });

  it('critical-insight count dot: same query as the chat empty state, red only for critical, hidden at 0', () => {
    expect(fab).toContain('api.proactive.getInsights');
    expect(fab).toContain("i.severity === 'critical'");
    expect(fab).toContain('isAiActive && criticalCount > 0');
    expect(fab).not.toContain("i.severity === 'warning'");
  });

  it('the red recording pulse honours prefers-reduced-motion (static ring instead)', () => {
    expect(fab).toContain('motion-safe:animate-pulse');
    expect(fab).not.toMatch(/(?<!motion-safe:)animate-pulse/);
  });

  it('the three-way handleClick gate and the amber lock badge are unchanged', () => {
    expect(fab).toContain("if (!isAiActive) {");
    expect(fab).toContain("openModal('upgradePlan', null, { featureName:");
    expect(fab).toContain("localStorage.getItem('practicepro_ai_consent') === 'true'");
    expect(fab).toContain('!isAiActive && (');
  });
});

describe('ROUND 24 — DEFERRED quick-note surfaces stay in place', () => {
  it('every DEFERRED(quick-note-removal) marker is present with its surface', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    const markers = chat.match(/DEFERRED\(quick-note-removal\)/g) || [];
    expect(markers.length).toBeGreaterThanOrEqual(4);
    // The surfaces they guard are still functionally intact.
    expect(chat).toContain("activeView === 'form' || activeView === 'details'");
    expect(chat).toContain("<SaveToNoteForm");
    expect(chat).toContain("<NoteDetails");
    expect(chat).toContain('Archived Notes</h3>');
    // The quick-note MODE stays gone (ROUND 23) — only the deferred
    // form/details render branches remain.
    expect(chat).not.toContain("'quickNote'");
  });
});
