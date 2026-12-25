/**
 * aloaPhaseAKnowledge — ALOA Experience Overhaul Phase A core pins
 * (audit docs/audits/ALOA_Experience_Overhaul_Audit_Phase0.md §8/§10,
 * 2026-12-17).
 *
 * The Phase 0 audit CONFIRMED (file:line) that the structured knowledge
 * system was inert dead code: AloaChat fetched getAgentKnowledge and
 * geminiService built systemInstructionWithKnowledge — but all THREE
 * outgoing payloads sent the base instruction without it, and NO surface
 * could create a knowledge item (zero createKnowledgeItem callers), so no
 * firm could have knowledge items at all.
 *
 * The audit's ship-together rule: "Knowledge wiring changes model behaviour
 * for every firm the moment it goes live — ship together with population
 * path to avoid a silent no-op." This suite pins that the two shipped
 * TOGETHER: the payload wiring AND the population UI, plus the Phase R
 * residual (paginated reactive history).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('Phase A — the knowledge injection is live in EVERY payload path', () => {
  it('all three outgoing payloads send the WITH-knowledge instruction', () => {
    const src = read('src/services/geminiService.ts');
    const wired = src.split('stripPII(systemInstructionWithKnowledge + researchSuffix)').length - 1;
    expect(wired).toBe(3); // direct + convex proxy (sendMessage) + stream path
    // the audit's dead-code finding is gone: no payload sends the bare base
    expect(src).not.toContain('stripPII(systemInstruction + researchSuffix)');
  });

  it('the built instruction includes the knowledge block and the chat still supplies it', () => {
    const svc = read('src/services/geminiService.ts');
    expect(svc).toContain('context.knowledgeContext');
    // SKILL-DRIVEN ARCHITECTURE (Phase 3): the knowledge block now rides
    // OUTSIDE the instruction envelope; the per-turn skill references take
    // precedence over the static block, which remains the fallback (the
    // Phase A guarantee — knowledge in every payload — is preserved).
    expect(svc).toContain('const knowledgeBlock = context.skillContext?.references ?? context.knowledgeContext ?? null;');
    expect(svc).toContain('`${envelopedInstruction}\\n\\n${knowledgeBlock}`');
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toContain('api.knowledgeSystem.getAgentKnowledge');
    expect(chat).toContain('knowledgeContext,');
  });

  it('wiring shipped TOGETHER with the population path (no silent no-op)', () => {
    const panel = read('src/components/settings/AgentSystemPanel.tsx');
    // the audit's "zero createKnowledgeItem callers repo-wide" is now false
    expect(panel).toContain('api.knowledgeSystem.createKnowledgeItem');
    expect(panel).toContain('api.knowledgeSystem.createFolder');
    expect(panel).toContain('api.knowledgeSystem.listFolders');
    // the item form carries the server's required fields
    expect(panel).toContain('authority: itemAuthority');
    expect(panel).toContain('sourceType: \'manual\'');
    // folder-class + authority vocabularies come from the ONE source modules
    expect(panel).toContain("from '../../agent-system/authority'");
    expect(panel).toContain("from '../../agent-system/folders'");
  });

  it('the population path respects the server contract (draft unless admin)', () => {
    const panel = read('src/components/settings/AgentSystemPanel.tsx');
    expect(panel).toContain("isAdmin ? itemApproveNow : undefined");
    expect(panel).toContain("Non-admin saves create a draft for admin approval.");
    // folder creation validates client-side shape: key + name required
    expect(panel).toContain("!folderKey.trim() || !folderName.trim()");
  });
});

describe('Phase A — the privacy redaction contract covers the knowledge block', () => {
  it('roundV1DPrivacy pins the WITH-knowledge redaction (both paths)', () => {
    const privacy = read('tests/unit/roundV1DPrivacy.test.ts');
    expect(privacy).toContain('stripPII(systemInstructionWithKnowledge + researchSuffix)');
    expect(privacy).not.toContain('stripPII(systemInstruction + researchSuffix)');
  });
});

describe('Phase R residual — paginated reactive history (audit §12)', () => {
  it('getAloaMessages takes the newest window (limit arg, clamped 20–500, desc→reverse)', () => {
    const backend = read('convex/myFunctions.ts');
    expect(backend).toContain('limit: v.optional(v.number())');
    expect(backend).toContain('Math.max(20, Math.min(500, Math.round(args.limit ?? 80)))');
    expect(backend).toContain('.order("desc")');
    expect(backend).toContain('newestFirst.reverse()');
  });

  it('AloaChat pages history: newest window + Load earlier + reset on switch', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    expect(chat).toContain('limit: historyLimit');
    expect(chat).toContain('setHistoryLimit(80); }, [activeConversationId]');
    expect(chat).toContain('aria-label="Load earlier messages"');
    expect(chat).toContain('Math.min(500, l + 120)');
    // the affordance only appears when the window came back full
    expect(chat).toContain('mayHaveOlderMessages');
  });
});
