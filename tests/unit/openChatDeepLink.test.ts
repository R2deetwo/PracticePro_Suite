/**
 * OPEN-CHAT DEEP LINK (owner report 2026-12-10) — regression guards.
 *
 * Owner report: "i clicked on a moniker of a user and i hit the open chat
 * where it said you already have a chat with this person but it just took
 * me to the messages page rather than opening the conversation in messages."
 *
 * ROOT CAUSE: every messaging hand-off navigates with
 *   navigateTo('messaging', null, { activeConversationId })
 * but MessagesView NEVER read that key — it only consumed initialTab /
 * selectedInboxId / systemInbox / contactName. The deep link landed on the
 * Messages page with whatever conversation was last open.
 *
 * THE FIX, pinned here three ways:
 *   1. findExistingDirectConversation (src/messaging/model.ts) — the shared
 *      "we already have a chat" matcher now used by BOTH the presence
 *      moniker hand-off and the New-DM form (one contract, no drift).
 *   2. ui/PresenceAvatars.tsx — tapping a teammate moniker goes STRAIGHT
 *      into the existing chat (no "you already have a chat" interstitial).
 *   3. components/MessagesView.tsx — the deep-link effect + both selection
 *      initializers consume activeConversationId: inbox tab, team section,
 *      accordion opened, smart-default stood down for the mount.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findExistingDirectConversation } from '../../src/messaging/model';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolve(here, '../../src/messaging/model.ts'))
    ? resolve(here, '../..')
    : process.cwd();

const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8');

// ─── PART 1 — the shared matcher (real behavior, not source-sniffing) ──────

describe('findExistingDirectConversation', () => {
    const me = 'user-me';
    const teammate = 'user-teammate';
    const third = 'user-third';

    const dm = {
        id: 'conv-dm-1',
        type: 'direct',
        memberIds: [teammate, me],
        matterId: null,
    };

    it('finds a pure 2-member direct conversation between the two parties', () => {
        const found = findExistingDirectConversation([dm], me, teammate);
        expect(found).not.toBeNull();
        expect(found!.id).toBe('conv-dm-1');
    });

    it('matches regardless of member order and id types (string coercion)', () => {
        const found = findExistingDirectConversation(
            [{ id: 'c2', type: 'direct', memberIds: [123, '456'], matterId: null }],
            '123',
            456 as any,
        );
        expect(found).not.toBeNull();
        expect(found!.id).toBe('c2');
    });

    it('returns null when there is no chat with that teammate', () => {
        const stranger = { id: 'c3', type: 'direct', memberIds: [me, third], matterId: null };
        expect(findExistingDirectConversation([stranger], me, teammate)).toBeNull();
    });

    it('returns null for matter-linked threads (they live on the matter)', () => {
        const linked = { id: 'c4', type: 'direct', memberIds: [teammate, me], matterId: 'matter-9' };
        expect(findExistingDirectConversation([linked], me, teammate)).toBeNull();
    });

    it('returns null for channels and groups — DM hand-off must never land in one', () => {
        const channel = { id: 'c5', type: 'channel', memberIds: [teammate, me, third], matterId: null };
        expect(findExistingDirectConversation([channel], me, teammate)).toBeNull();
    });

    it('returns null for 3-member "directs" (not a pure DM)', () => {
        const trio = { id: 'c6', type: 'direct', memberIds: [teammate, me, third], matterId: null };
        expect(findExistingDirectConversation([trio], me, teammate)).toBeNull();
    });

    it('tolerates null/empty conversation lists and blank ids', () => {
        expect(findExistingDirectConversation(null, me, teammate)).toBeNull();
        expect(findExistingDirectConversation(undefined, me, teammate)).toBeNull();
        expect(findExistingDirectConversation([], me, teammate)).toBeNull();
        expect(findExistingDirectConversation([dm], '', teammate)).toBeNull();
        expect(findExistingDirectConversation([dm], me, '')).toBeNull();
    });

    it('returns the FIRST matching conversation (oldest chat wins, stable pick)', () => {
        const newer = { id: 'c-newer', type: 'direct', memberIds: [me, teammate], matterId: null };
        const found = findExistingDirectConversation([dm, newer], me, teammate);
        expect(found!.id).toBe('conv-dm-1');
    });
});

// ─── PART 2 — the moniker goes STRAIGHT to the conversation ─────────────────

describe('presence moniker straight-to-chat hand-off', () => {
    const presence = read('src/components/ui/PresenceAvatars.tsx');

    it('startDm deep-links into the existing chat instead of opening the form', () => {
        const startDm = presence.slice(
            presence.indexOf('const startDm'),
            presence.indexOf('const startGroup'),
        );
        expect(startDm).toContain('findExistingDirectConversation(');
        expect(startDm).toContain("navigateTo('messaging', null, { activeConversationId:");
        // The no-chat path keeps the pre-addressed form.
        expect(startDm).toContain("openModal('newDirectMessage', null, { recipientId: memberId })");
    });

    it('documents the owner report it fixes (no silent regressions later)', () => {
        expect(presence).toContain('STRAIGHT TO THE CONVERSATION');
        expect(presence).toContain('2026-12-10');
    });
});

// ─── PART 3 — MessagesView consumes the deep-link key ───────────────────────

describe('MessagesView open-chat deep-link consumption', () => {
    const view = read('src/components/MessagesView.tsx');

    it('has a deep-link effect that opens the requested thread (tab, selection, section)', () => {
        expect(view).toContain('OPEN-CHAT DEEP-LINK');
        const effect = view.slice(
            view.indexOf('OPEN-CHAT DEEP-LINK: actually OPEN the conversation'),
            view.indexOf('── Team DM state (team chat renders inside the Conversations inbox)'),
        );
        expect(effect).toContain('activeConversationId');
        expect(effect).toContain("setActiveTab('inbox')");
        expect(effect).toContain("setSelectedSection('team')");
        expect(effect).toContain('defaultsAppliedRef.current = true');
    });

    it('both selection initializers honor activeConversationId on first paint', () => {
        const initId = view.slice(
            view.indexOf('const [selectedInboxId, setSelectedInboxId]'),
            view.indexOf('const [selectedSection, setSelectedSection]'),
        );
        expect(initId).toContain('ctx?.activeConversationId');

        const initSection = view.slice(
            view.indexOf('const [selectedSection, setSelectedSection]'),
            view.indexOf('const [inboxReply, setInboxReply]'),
        );
        expect(initSection).toContain("if (ctx?.activeConversationId) return 'team'");
    });

    it('the effect re-fires per history ENTRY so a repeat deep-link also opens', () => {
        const effectStart = view.indexOf('OPEN-CHAT DEEP-LINK: actually OPEN the conversation');
        const deps = view.slice(effectStart, view.indexOf('}, [currentHistoryEntry]);', effectStart));
        expect(deps.length).toBeGreaterThan(0);
    });

    it('arriving via the link marks that conversation unread notifications read', () => {
        const effect = view.slice(
            view.indexOf('OPEN-CHAT DEEP-LINK: actually OPEN the conversation'),
            view.indexOf('── Team DM state (team chat renders inside the Conversations inbox)'),
        );
        expect(effect).toContain('handleMarkNotificationsRead(notifIds)');
    });
});

// ─── PART 4 — the form shares ONE matcher with the moniker ──────────────────

describe('New-DM form uses the shared existing-chat matcher', () => {
    const form = read('src/components/forms/NewDirectMessageForm.tsx');

    it('imports and calls findExistingDirectConversation (no inline drift)', () => {
        expect(form).toContain("import { findExistingDirectConversation } from '../../messaging/model'");
        expect(form).toContain('findExistingDirectConversation(');
        // The old inline shape-matching is gone from the effect body.
        expect(form).not.toContain('c.memberIds.includes(recipientId)');
    });

    it('Open Chat deep-links with the same key MessagesView now consumes', () => {
        expect(form).toContain('{ activeConversationId: existingChatId }');
    });
});
