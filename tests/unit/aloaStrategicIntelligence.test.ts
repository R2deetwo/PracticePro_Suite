import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  NIGERIAN_PRACTICE_MATRIX,
  identifyPracticeArea,
} from '../../src/legal/nigerianPracticeMatrix';
import {
  buildStrategyBrief,
  evaluateStrategicPosition,
} from '../../src/legal/strategicReasoning';
import { classifyAloaIntent } from '../../src/legal/aloaIntent';
import {
  createOperationRecord,
  determineRecoveryAction,
  markOperationAcknowledgement,
  markOperationEditorDelivery,
  markOperationPersisted,
} from '../../src/legal/executionLifecycle';
import { CompactActionSuggestionCard } from '../../src/components/aloa/CompactActionSuggestionCard';
import { ASSISTANT_ENGINE_ACCESS } from '../../src/constants/loadPrompts';
import { buildToolDeclarations } from '../../src/services/geminiService';

describe('ALOA Nigerian Practice Matrix & Strategic Reasoning (Parts II–V)', () => {
  it('covers all 10 Nigerian practice areas with non-litigation options and safeguards', () => {
    expect(NIGERIAN_PRACTICE_MATRIX).toHaveLength(10);
    for (const entry of NIGERIAN_PRACTICE_MATRIX) {
      expect(entry.availableRoutes.length).toBeGreaterThan(1);
      expect(entry.safeguards.length).toBeGreaterThan(0);
      expect(entry.recommendedSkills.length).toBeGreaterThan(0);
    }
  });

  it('Scenario 5.1 (Debt recovery): evaluates supply agreement, balance & non-litigation steps before litigation', () => {
    const ev = evaluateStrategicPosition({
      requestText: 'My client is owed 18 million Naira under a supply agreement. The other party has stopped paying.',
    });
    expect(ev.practiceArea.area).toBe('debt_recovery_financial');
    expect(ev.executionPlan.immediateNextStep.actionType).toBe('review_document');
    expect(ev.availableOptions.some((o) => !o.isLitigationDefault)).toBe(true);
    expect(ev.executionPlan.recommendedSkills).toContain('contract_review');
  });

  it('Scenario 5.2 (Land dispute): distinguishes urgent construction encroachment and missing title proof', () => {
    const ev = evaluateStrategicPosition({
      requestText: 'My client discovered someone is constructing with building materials on land belonging to him in Lekki.',
    });
    expect(ev.practiceArea.area).toBe('land_property_real_estate');
    expect(ev.executionPlan.immediateNextStep.actionType).toBe('gather_evidence');
    expect(ev.factsAndEvidence.evidentialGaps.length).toBeGreaterThan(0);
  });

  it('Scenario 5.3 (Tenancy): clarifies state legislation before generating any notice when state is missing', () => {
    const ev = evaluateStrategicPosition({
      requestText: 'My client wants a tenant removed from a property.',
    });
    expect(ev.practiceArea.area).toBe('tenancy_landlord_tenant');
    expect(ev.executionPlan.immediateNextStep.actionType).toBe('clarify');
    expect(ev.practiceArea.jurisdictionNotes).toContain('state-specific');
  });

  it('generates Strategy Brief without fabricated numerical success probabilities', () => {
    const ev = evaluateStrategicPosition({
      requestText: 'Provide a full strategy brief for this wrongful dismissal claim.',
    });
    expect(ev.practiceArea.area).toBe('employment_labour');
    expect(ev.engagementLevel).toBe('matter_strategy');
    const brief = buildStrategyBrief(ev);
    expect(brief.sections.length).toBeGreaterThanOrEqual(7);
    expect(brief.sections.map((s) => s.content).join('\n')).not.toMatch(/\b\d{1,3}%\s*(?:chance|probability|success)\b/i);
  });
});

describe('ALOA Conversational Intent & Compact Drafting Card (Parts VI–VII)', () => {
  it('distinguishes informational/procedural questions from explicit drafting instructions', () => {
    const info = classifyAloaIntent('What documents are normally required for this application?');
    expect(info.intent).toBe('procedural_explanation');
    expect(info.shouldAutoDraft).toBe(false);
    expect(info.shouldOfferSuggestionCard).toBe(true);

    const explicit = classifyAloaIntent('Prepare the application and supporting affidavit for this matter.');
    expect(explicit.intent).toBe('multi_document_packet');
    expect(explicit.shouldAutoDraft).toBe(true);

    const followup = classifyAloaIntent('Yes', { hasPendingSuggestion: true });
    expect(followup.intent).toBe('followup_continuation');
    expect(followup.shouldAutoDraft).toBe(true);
  });

  it('renders CompactActionSuggestionCard collapsed by default with primary CTA and Details toggle', () => {
    const html = renderToStaticMarkup(
      React.createElement(CompactActionSuggestionCard, {
        summary: 'Prepare a formal demand letter based on the supply agreement and outstanding payment records.',
        primaryLabel: 'Draft demand letter',
        onPrimaryAction: () => {},
        details: {
          draftingObjective: 'Demand payment of NGN 18,000,000 within 14 days.',
          strategicRationale: 'Establishes formal default before considering summary proceedings.',
        },
      }),
    );
    expect(html).toContain('Recommended next step');
    expect(html).toContain('Draft demand letter');
    expect(html).toContain('Details');
    // Expanded details are hidden in collapsed default
    expect(html).not.toContain('Establishes formal default');
  });
});

describe('ALOA Execution Reliability & False-Failure Prevention (Part X)', () => {
  it('prevents false failure when draft is already persisted and opened, even if chat acknowledgement drops', () => {
    let op = createOperationRecord({
      operationId: 'op_1',
      firmId: 'firm_1',
      conversationId: 'conv_1',
      requestedTitle: 'Demand Letter',
    });
    op = markOperationPersisted(op, { draftKey: 'draft_abc', draftUrl: '/editor?draftKey=draft_abc' });
    op = markOperationEditorDelivery(op, 'opened');
    op = markOperationAcknowledgement(op, 'interrupted', 'Stream timeout');

    const decision = determineRecoveryAction(op);
    expect(decision.isFalseFailurePrevented).toBe(true);
    expect(decision.action).toBe('recover_acknowledgement');
    expect(decision.allowRegenerate).toBe(false);
  });

  it('offers reopen_editor (no regeneration) when persistence succeeded but popup was blocked', () => {
    let op = createOperationRecord({
      operationId: 'op_2',
      firmId: 'firm_1',
      requestedTitle: 'Statement of Claim',
    });
    op = markOperationPersisted(op, { draftKey: 'draft_xyz' });
    op = markOperationEditorDelivery(op, 'blocked_popup');

    const decision = determineRecoveryAction(op);
    expect(decision.isFalseFailurePrevented).toBe(true);
    expect(decision.action).toBe('reopen_editor');
    expect(decision.allowRegenerate).toBe(false);
  });

  it('allows regenerate only when generation itself never persisted a draft', () => {
    const op = createOperationRecord({
      operationId: 'op_3',
      firmId: 'firm_1',
      requestedTitle: 'Written Address',
    });
    const decision = determineRecoveryAction(op);
    expect(decision.isFalseFailurePrevented).toBe(false);
    expect(decision.action).toBe('regenerate');
    expect(decision.allowRegenerate).toBe(true);
  });

  it('gates evaluate_legal_strategy strictly to ALOA and forbids it on ARIA', () => {
    expect(ASSISTANT_ENGINE_ACCESS.aloa.engines).toContain('src/legal/strategicReasoning.ts');
    expect(ASSISTANT_ENGINE_ACCESS.aria.forbidden).toContain('src/legal/strategicReasoning.ts');
    expect(buildToolDeclarations('aloa').map((t) => t.name)).toContain('evaluate_legal_strategy');
    expect(buildToolDeclarations('aria').map((t) => t.name)).not.toContain('evaluate_legal_strategy');
    expect(identifyPracticeArea('CAMA shareholder winding up').area).toBe('corporate_company_law');
  });
});
