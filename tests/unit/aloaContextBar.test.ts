/**
 * PHASE 4 (composer context bar and touch targets, 2026-12-29) — static pins
 * for the wiring. Add-only: nothing here weakens an existing pin.
 *
 * Source-level pins in the style of tests/unit/aloaMatterThreads.test.ts. The
 * behaviour under test is "the code says this", which is what must hold for the
 * guarantees the prompt names:
 *   1. The context bar carries the Phase 3 strip slot and never imports
 *      TrustSignals — it hides nothing the trust chrome shows.
 *   2. The chat surface mounts the bar between the messages and the composer and
 *      no longer carries the inline strip or the unavailable-matter chip (one
 *      place for everything about which matter a thread is on).
 *   3. The retrieval gate edit is the gate condition only: corpusGateOpen is
 *      called with the bound-matter fact, and the corpus is scoped to the
 *      matter's jurisdiction for a bound thread.
 *   4. The message chrome has no px-1.5 py-0.5 chip left; the error-card Retry
 *      and every message action are 44 px touch targets; Edit, Save and
 *      Research move to an overflow menu on narrow screens.
 *   5. New files carry no raw slate/zinc class (the acceptance grep, pinned).
 *   6. The "What ALOA can see" popover is a dialog on the shared overlay
 *      contract (escape stack + focus trap), and the attach path binds through
 *      the Phase 1 mutation.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const CHAT = read('src/components/aloa/AloaChat.tsx');
const BAR = read('src/components/aloa/ComposerContextBar.tsx');
const ROW = read('src/components/aloa/MessageActionRow.tsx');
const NOTICE = read('src/components/aloa/ThreadNoticeBar.tsx');
const GATE = read('src/components/aloa/retrievalGate.ts');
const SOURCES = read('src/components/aloa/contextSources.ts');

const RAW_COLOR = /\b(slate|zinc|gray)-\d{2,3}\b/;
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('PHASE 4.2 — ComposerContextBar', () => {
    it('renders the Phase 3 NextActionsStrip in its slot', () => {
        expect(BAR).toContain("import { NextActionsStrip } from './NextActionsStrip'");
        expect(BAR).toContain('<NextActionsStrip matterId={matter.id}');
    });

    it('never imports TrustSignals — the trust chrome is not replaced or hidden', () => {
        // the header comment NAMES the chrome it must not replace — pin the imports, not the prose
        expect(BAR).not.toContain("from './TrustSignals'");
        expect(BAR).not.toMatch(/import[^;]*\b(ReviewRequiredHeader|ConfidenceChip|AiDisclaimerBanner|UnverifiedCitationLegend)\b/);
    });

    it('lists describeContextSources and derives every line from props (no hard-coded claims)', () => {
        expect(BAR).toContain('describeContextSources({');
        expect(BAR).not.toMatch(/label:\s*['"`]/); // no literal line authored in the component
    });

    it('the popover is a dialog on the shared overlay contract: escape stack + focus trap, no body scroll lock', () => {
        expect(BAR).toContain("import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior'");
        expect(BAR).toContain('useOverlayBehavior({ isOpen: popover !== null, onClose: () => setPopover(null), panelRef, lockScroll: false })');
        expect(BAR).toContain('role="dialog"');
        expect(BAR).toContain('aria-label={popover === \'sources\' ? \'What ALOA can see\' : \'Attach to a matter\'}');
        // useOverlayBehavior registers on the shared escape stack (pushEscapeHandler) — never a private window listener.
        expect(BAR).not.toMatch(/window\.addEventListener\(\s*['"]keydown/);
    });

    it('shows the muted unavailable chip and never offers attach for it', () => {
        expect(BAR).toContain('Matter unavailable to you');
        expect(BAR).toContain('data-testid="context-bar-unavailable"');
        expect(BAR).toContain('data-testid="context-bar-general"');
        expect(BAR).toContain('data-testid="context-bar-attach"');
        expect(BAR).toContain('General thread');
        expect(BAR).toContain('Attach to a matter');
    });

    it('the attach picker is searchable over the visible matters and binds through the caller', () => {
        expect(BAR).toContain('<Input');
        expect(BAR).toContain('aria-label="Search matters"');
        expect(BAR).toContain('filteredMatters');
        expect(BAR).toContain('setPopover(null); onAttachMatter(m.id);');
        expect(BAR).toContain('No matters match');
    });

    it('every interactive element in the bar is a 44 px Button primitive (minTouchTarget), never a raw button/input', () => {
        expect(BAR).not.toMatch(/<button\b|<input\b/);
        expect(count(BAR, 'minTouchTarget')).toBeGreaterThanOrEqual(4);
        expect(BAR).not.toMatch(/rounded-xl/);
        expect(BAR).not.toMatch(/z-\[/);
        expect(BAR).not.toMatch(RAW_COLOR);
    });

    it('is compact: one chips row capped at 96 px with no horizontal scroll', () => {
        expect(BAR).toContain('min-h-[44px] max-h-24 overflow-hidden');
        expect(BAR).toContain('motion-safe:');
        expect(BAR).not.toMatch(/overflow-x-auto/);
    });

    it('active skills render as small text chips inside the popover only', () => {
        expect(BAR).toContain("line.id === 'skills'");
        expect(BAR).toContain('rounded-full border border-hairline text-body bg-surface-2');
    });
});

describe('PHASE 4.2 — the chat surface mounts the bar and keeps the trust chrome', () => {
    it('mounts ComposerContextBar inside the footer (between the messages and the composer)', () => {
        expect(CHAT).toContain("import { ComposerContextBar } from './ComposerContextBar'");
        const footer = CHAT.indexOf('<footer className="flex-shrink-0 p-4 sm:p-6 chat-input-dock');
        const bar = CHAT.indexOf('<ComposerContextBar');
        const form = CHAT.indexOf('<form', footer);
        expect(footer).toBeGreaterThan(0);
        expect(bar).toBeGreaterThan(footer);
        expect(bar).toBeLessThan(form);
    });

    it('the inline Phase 3 strip mount is gone — the strip now lives in the bar slot', () => {
        expect(CHAT).not.toContain("import { NextActionsStrip }");
        expect(CHAT).not.toContain('<NextActionsStrip');
        expect(CHAT).toContain('onOpenBundle={setWorkflowBundleId}');
    });

    it('passes the live matter (never a stored title), the unavailable title, attachments, firm memory, corpus jurisdiction and last-turn skills', () => {
        expect(CHAT).toContain('unavailableMatterTitle={unavailableMatterTitle}');
        expect(CHAT).toContain('attachments={pendingAttachments}');
        expect(CHAT).toContain('firmMemoryOn={isFirmSearchEnabled}');
        expect(CHAT).toContain('corpusJurisdiction={injectedContext?.entityType === \'matter\' ? matterJurisdiction(');
        expect(CHAT).toContain('activeSkills={lastTurnSkills}');
        expect(CHAT).toContain("onOpenMatter={(id) => navigateTo('matterDetail', id)}");
    });

    it('the unavailable-matter chip has ONE home: the bar, not ThreadNoticeBar', () => {
        expect(NOTICE).not.toContain('Matter unavailable to you');
        expect(NOTICE).not.toContain('unavailableMatterTitle');
        expect(CHAT).toContain('<ThreadNoticeBar pendingSwitchId={pendingSwitchId}');
    });

    it('the trust chrome, PII badge and model menu are still mounted exactly as before', () => {
        expect(CHAT).toContain("import { ReviewRequiredHeader, ConfidenceChip, AiDisclaimerBanner, UnverifiedCitationLegend } from './TrustSignals'");
        expect(CHAT).toContain('<ReviewRequiredHeader');
        expect(CHAT).toContain('<ConfidenceChip');
        expect(CHAT).toContain('<AiDisclaimerBanner');
    });

    it('"Attach to a matter" binds an open thread through the Phase 1 mutation and rebuilds context from the live row; a thread that does not exist yet starts bound', () => {
        expect(CHAT).toContain('useMutation(api.myFunctions.bindAloaConversationToMatter)');
        const start = CHAT.indexOf('const handleAttachMatter = (matterId: string) => {');
        const body = CHAT.slice(start, CHAT.indexOf('const handleRegenerate =', start));
        expect(body).toContain('(matterState.matters || []).find((m) => m.id === matterId)');
        expect(body).toContain('bindAloaConversationToMatterMutation({');
        expect(body).toContain('setInjectedContext(buildMatterChatContext(matter)); setInjectedContextSource(\'thread\')');
        expect(body).toContain('threadActions.startForMatter(matterId)');
        expect(body).not.toContain('matterTitle'); // never the stored title as context
    });
});

describe('PHASE 4.3 — retrieval grounding for bound threads (the gate condition only)', () => {
    it('the chat surface decides through corpusGateOpen with the bound-matter fact, the message and the keyword gate', () => {
        expect(CHAT).toContain("import { corpusGateOpen } from './retrievalGate'");
        expect(CHAT).toContain('const boundMatterForRetrieval = injectedContext?.entityType === \'matter\'');
        expect(CHAT).toContain('if (!corpusGateOpen({ boundToMatter: Boolean(boundMatterForRetrieval), content, wantsLegalLookup })) return { text: \'\', hitCount: 0 };');
        expect(CHAT).not.toMatch(/if \(!wantsLegalLookup\) return/); // the keyword gate is no longer the sole gate
    });

    it('a bound thread scopes the corpus to the matter’s court or state; unbound threads keep the firm state', () => {
        expect(CHAT).toContain('const searchLegalCorpus = async (query: string, jurisdictionKey?: string | null)');
        expect(CHAT).toContain('searchLegalCorpus(query, boundMatterForRetrieval ? matterJurisdiction(boundMatterForRetrieval, (coreState.firmDetails as any)?.defaultStateOfPractice) : undefined)');
        expect(CHAT).toContain('...((jurisdictionKey || firmState) ? { jurisdictionKey: jurisdictionKey || firmState } : {})');
    });

    it('the keyword gate itself is untouched (the same regex, still computed)', () => {
        expect(CHAT).toContain('const wantsLegalLookup = /\\b(rule|rules|order|form|forms|court|courts|file|filing|procedure|jurisdiction|limitation|service|appeal|');
    });

    it('the gate module is pure: the existing intentGate trivial check, no model call, no React', () => {
        expect(GATE).toContain("import { isSmallTalkMessage } from '../../utils/intentGate'");
        expect(GATE).toContain('if (input.boundToMatter) return !isSmallTalkMessage(input.content || \'\');');
        expect(GATE).toContain('return input.wantsLegalLookup;');
        expect(GATE).not.toMatch(/from 'react'|convex|gemini|fetch\(/);
    });

    it('the disclosure block and confidence caps still read what the retrieval reports (unchanged wiring)', () => {
        expect(CHAT).toContain("turnRetrievalRef.current.corpus = {");
        expect(CHAT).toContain("state: structured.unavailable ? 'unavailable' : structured.timedOut ? 'timeout' : structured.hitCount > 0 ? 'results' : 'empty'");
    });

    it('the describer is pure (no React, no Convex) and derives the corpus line only from a passed jurisdiction', () => {
        expect(SOURCES).not.toMatch(/from 'react'|convex/);
        expect(SOURCES).toContain('if (state.corpusJurisdiction) {');
        expect(SOURCES).toContain("import { JURISDICTION_REGISTRY } from '../../utils/jurisdictionConfig'");
    });
});

describe('PHASE 4.4 — 44 px touch targets on the message chrome', () => {
    it('the acceptance grep: no px-1.5 py-0.5 chip is left in AloaChat.tsx', () => {
        expect(count(CHAT, 'px-1.5 py-0.5')).toBe(0);
    });

    it('the chat surface renders MessageActionRow with the unchanged visibility rules', () => {
        expect(CHAT).toContain("import { MessageActionRow } from './MessageActionRow'");
        expect(CHAT).toContain('<MessageActionRow');
        expect(CHAT).toContain('canCopy={!msg.toolAction}');
        expect(CHAT).toContain('canRegenerate={msg.role === \'model\' && !msg.isError && !msg.toolAction && idx === displayMessages.length - 1 && !isLoading');
        expect(CHAT).toContain('canSave={msg.role === \'model\' && !msg.isError && !msg.toolAction}');
        expect(CHAT).toContain('canEdit={msg.role === \'user\'}');
        expect(CHAT).toContain('canResearch={msg.role === \'user\'}');
        expect(CHAT).toContain('onEdit={() => handleEditMessage(msg)}');
    });

    it('the Edit action still truncates the superseded turn durably (Phase R) and refocuses the composer', () => {
        const start = CHAT.indexOf('const handleEditMessage = (msg: AloaMessage) => {');
        const body = CHAT.slice(start, CHAT.indexOf('const handleAttachMatter =', start));
        expect(body).toContain('setTextInput(msg.content || \'\')');
        expect(body).toContain('truncateAloaMessagesMutation({');
        expect(body).toContain('messageIds: truncatedIds');
        expect(body).toContain('setMessages(prev => prev.slice(0, msgIdx))');
        expect(body).toContain('input?.focus()');
    });

    it('every action is a Button primitive at 44 px with icon + label and semantic tokens only', () => {
        expect(ROW).not.toMatch(/<button\b/);
        expect(ROW).toContain("const PILL_CLASS = 'touch-target rounded-full border border-hairline bg-surface text-body");
        expect(count(ROW, 'minTouchTarget')).toBeGreaterThanOrEqual(7);
        // every label is visible text (never an icon-only hint); Copy reads "Copied" after a copy
        expect(ROW).toContain("{copied ? 'Copied' : 'Copy'}");
        for (const label of ['Regenerate', 'Draft in DraftPro', 'Edit', 'Save', 'Research']) {
            expect(ROW).toMatch(new RegExp(`^\\s+${label}\\s*$\\n\\s*</Button>`, 'm'));
        }
        expect(ROW).not.toMatch(/rounded-xl|z-\[|text-\[\d+px\]/);
        expect(ROW).not.toMatch(RAW_COLOR);
    });

    it('on narrow screens Copy, Regenerate and Draft stay visible; Edit, Save and Research move into the overflow menu', () => {
        expect(ROW).toContain("const hiddenOnDesktop = 'hidden lg:inline-flex'");
        expect(count(ROW, '${hiddenOnDesktop}')).toBe(3); // Edit, Save, Research
        expect(ROW).toContain('className="inline-flex lg:hidden"'); // the More button, narrow screens only
        expect(ROW).toContain('<Menu anchorRef={moreRef} open={moreOpen} onClose={() => setMoreOpen(false)} align="end" ariaLabel="More message actions">');
        expect(ROW).toContain('Edit & resend</MenuItem>');
        expect(ROW).toContain('Save to Notes</MenuItem>');
        expect(ROW).toContain('Send to Research Studio</MenuItem>');
        expect(ROW).toContain('aria-haspopup="menu"');
    });

    it('the overflow menu renders only when a hidden action applies', () => {
        expect(ROW).toContain('const hasOverflow = canEdit || canSave || canResearch;');
        expect(ROW).toContain('{hasOverflow ? (');
    });

    it('the error-card Retry is a 44 px pill on semantic tokens (always visible — recovery never hides behind hover)', () => {
        const start = CHAT.indexOf('{msg.isError && (msg as any).retryPrompt && !isLoading && (');
        const block = CHAT.slice(start, CHAT.indexOf('</Button>', start));
        expect(block).toContain('className="mt-2 touch-target rounded-full border border-danger/40 bg-surface text-danger text-xs font-semibold hover:bg-surface-2 motion-safe:transition-colors"');
        expect(block).not.toMatch(/bg-zinc|border-red|px-2\.5/);
        expect(block).toContain('handleSend(promptToRetry, { isRetry: true, retryOfMessageId: msg.id })');
    });

    it('the model-used badge (the sixth px-1.5 py-0.5 occurrence) moved to semantic tokens', () => {
        expect(CHAT).toContain("className={`text-2xs font-bold px-2 py-1 rounded-full border ${");
        expect(CHAT).toContain("? 'bg-warning/10 text-warning border-warning/40'");
        expect(CHAT).toContain(": 'bg-surface-2 text-muted border-hairline'");
    });
});

describe('PHASE 4 — size discipline and token ratchets', () => {
    it('AloaChat.tsx stays within the 150-line budget measured from Phase 0 (6743)', () => {
        const lines = CHAT.split('\n').length - (CHAT.endsWith('\n') ? 1 : 0);
        expect(lines).toBeLessThanOrEqual(6743 + 150);
        expect(lines).toBeLessThan(6875); // Phase 3 tip: this phase net-REMOVED lines from the file
    });

    it('new files carry no raw slate/zinc/gray class', () => {
        for (const src of [BAR, ROW, SOURCES, GATE, NOTICE]) {
            expect(src).not.toMatch(RAW_COLOR);
        }
    });

    it('the strip’s own confirm-first contract is untouched (Phase 3 pins still hold)', () => {
        const STRIP = read('src/components/aloa/NextActionsStrip.tsx');
        expect(STRIP).not.toMatch(/convex\.mutation/);
        // the ONLY write is the status flip after an action resolves — never a create
        expect(count(STRIP, 'useMutation(')).toBe(1);
        expect(STRIP).toContain('useMutation(api.aloaNextActions.setNextActionStatus)');
    });
});
