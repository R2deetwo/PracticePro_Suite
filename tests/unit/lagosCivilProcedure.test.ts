import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FOLDER_TAXONOMY,
  LAGOS_CP_DOMAIN_METADATA,
  resolveFolderMetadata,
  type FolderLike,
} from '../../src/agent-system/folders';
import {
  LAGOS_PRIORITY_SOURCES,
  canBecomeActiveAuthority,
  isSourceApplicableOnDate,
  registerOrUpdateSource,
  transitionSourceState,
  type LegalSourceRecord,
} from '../../src/legal/lagos/sourceRegistry';
import {
  LAGOS_STRUCTURED_RULES,
  resolveActiveRulesForTopic,
  traceRuleToSource,
} from '../../src/legal/lagos/ruleModel';
import {
  computeConcurrentLagosDeadlines,
  computeLagosDeadline,
  evaluateLagosJurisdiction,
  getLagosProcessSpecification,
  planLagosEnforcement,
  planLagosService,
  resolveDraftProLagosGuidance,
  selectLagosProcess,
  validateLagosCompliance,
} from '../../src/legal/lagos/engines';
import { ASSISTANT_ENGINE_ACCESS } from '../../src/constants/loadPrompts';
import { buildToolDeclarations } from '../../src/services/geminiService';

describe('Lagos Civil Procedure Intelligence — Domain & Folders', () => {
  it('registers the LAGOS_CIVIL_PROCEDURE root and all 17 knowledge units in DEFAULT_FOLDER_TAXONOMY', () => {
    const keys = new Set(DEFAULT_FOLDER_TAXONOMY.map((f) => f.key));
    expect(keys.has('lagos-civil-procedure')).toBe(true);
    expect(LAGOS_CP_DOMAIN_METADATA).toHaveLength(17);
    for (const unit of LAGOS_CP_DOMAIN_METADATA) {
      expect(keys.has(unit.folderKey)).toBe(true);
    }
  });

  it('enforces strict inheritance on Lagos child folders', () => {
    const byId = new Map<string, FolderLike>();
    for (const seed of DEFAULT_FOLDER_TAXONOMY) {
      byId.set(seed.key, {
        _id: seed.key,
        key: seed.key,
        name: seed.name,
        folderClass: seed.folderClass,
        parentId: seed.parentKey ?? null,
        product: seed.product,
        jurisdiction: seed.jurisdiction,
        authorityFloor: seed.authorityFloor ?? null,
        inheritanceMode: 'strict',
      });
    }
    const rulesFolder = byId.get('lagos-cp-01-high-court-civil-procedure')!;
    const meta = resolveFolderMetadata(rulesFolder, byId);
    expect(meta.product).toBe('vega');
    expect(meta.jurisdiction).toBe('NG-LA');
    expect(meta.authorityFloor).toBe(4); // clamped to parent floor (4) in strict mode? Wait: parent is 4, child is 2 -> 2 < 4 so strict mode clamps to 4!
    expect(meta.floorClamped).toBe(true);
  });
});

describe('Lagos Legal Source Management (Part 4 & 5)', () => {
  const baseInput = {
    sourceId: 'ng-la-test-pd',
    instrumentTitle: 'Lagos Practice Direction Test',
    instrumentType: 'practice_direction' as const,
    issuingAuthority: 'Chief Judge of Lagos State',
    hierarchyLevel: 2 as const,
    jurisdiction: 'NG-LA' as const,
    applicableCourt: 'lagos-hc',
    effectiveFrom: '2024-01-01',
    repealStatus: 'in_force' as const,
    officialSourceUrl: 'https://lagosjudiciary.gov.ng/pd-test',
    retrievalDate: '2026-12-29',
    fileHash: 'hash-v1',
    domainFolderKey: 'lagos-cp-02-practice-directions',
    relatedInstruments: [],
    bindingInstrument: true,
  };

  it('deduplicates identical URL + hash and versions changed hashes into DETECTED', () => {
    const first = registerOrUpdateSource([], baseInput);
    expect(first.action).toBe('created_initial');
    expect(first.record.approvalStatus).toBe('DETECTED');
    expect(first.record.version).toBe(1);

    const dup = registerOrUpdateSource([first.record], baseInput);
    expect(dup.action).toBe('deduplicated_noop');

    const updated = registerOrUpdateSource([first.record], { ...baseInput, fileHash: 'hash-v2' });
    expect(updated.action).toBe('created_new_version');
    expect(updated.record.version).toBe(2);
    expect(updated.record.approvalStatus).toBe('DETECTED');
    expect(updated.record.supersededSourceId).toBe('ng-la-test-pd');
  });

  it('enforces approval state machine and blocks tier 4-5 commentary from becoming ACTIVE', () => {
    const tier4: LegalSourceRecord = {
      ...LAGOS_PRIORITY_SOURCES[0],
      hierarchyLevel: 4,
      verificationStatus: 'verified_official',
      approvalStatus: 'VERIFIED_PENDING_APPROVAL',
    };
    expect(canBecomeActiveAuthority(tier4).allowed).toBe(false);
    expect(() => transitionSourceState(tier4, 'ACTIVE', 'admin@firm.ng')).toThrow(/cannot become an ACTIVE/i);

    const first = registerOrUpdateSource([], { ...baseInput, verificationStatus: 'verified_official' }).record;
    expect(() => transitionSourceState(first, 'ACTIVE', 'admin@firm.ng')).toThrow(/Invalid source state transition/);

    const underReview = transitionSourceState(first, 'UNDER_REVIEW', 'reviewer@firm.ng');
    const pending = transitionSourceState(underReview, 'VERIFIED_PENDING_APPROVAL', 'reviewer@firm.ng');
    const active = transitionSourceState(pending, 'ACTIVE', 'admin@firm.ng', 'Gazette verified');
    expect(active.approvalStatus).toBe('ACTIVE');

    expect(isSourceApplicableOnDate(active, '2023-12-31').applicable).toBe(false);
    expect(isSourceApplicableOnDate(active, '2024-06-01').applicable).toBe(true);
  });
});

describe('Structured Legal Rule Model (Part 6)', () => {
  it('traces procedural rules back to their governing source and authority relationships', () => {
    const traced = traceRuleToSource('lagos-hcls-2019-o17-r1-2');
    expect(traced.rule).not.toBeNull();
    expect(traced.rule?.sourceReference).toContain('Order 17 Rule 1(2)');
    expect(traced.relatedAuthorities.some((r) => r.relation === 'QUALIFIES' || r.relation === 'SUPPLEMENTS')).toBe(true);
  });

  it('filters out unapproved or out-of-court rules', () => {
    const activeLagos = resolveActiveRulesForTopic(LAGOS_STRUCTURED_RULES, { courtId: 'lagos-hc' });
    expect(activeLagos.some((r) => r.provisionId === 'lagos-hcls-2019-o17-r1-2')).toBe(true);
    expect(activeLagos.some((r) => r.provisionId === 'cfrn-1999-s251-1')).toBe(false);
  });
});

describe('Six Deterministic Procedural Engines (Part 7 & 11)', () => {
  it('Engine 1: distinguishes FHC, NICN, Lagos HC divisions, Magistrates Court, and INSUFFICIENT_INFORMATION', () => {
    expect(evaluateLagosJurisdiction({}).status).toBe('INSUFFICIENT_INFORMATION');
    expect(evaluateLagosJurisdiction({ text: 'Shareholder dispute under CAMA and company winding up' }).courtId).toBe('federal-hc');
    expect(evaluateLagosJurisdiction({ text: 'Wrongful termination of employment by employer' }).courtId).toBe('nicn');
    const land = evaluateLagosJurisdiction({ text: 'Dispute over land title in Lekki Phase 1', involvesLandTitle: true });
    expect(land.courtId).toBe('lagos-hc');
    expect(land.division).toBe('Land Division');
    expect(evaluateLagosJurisdiction({ text: 'Debt recovery for breach of contract', claimValueNaira: 4_000_000 }).courtId).toBe('lagos-mc');
  });

  it('Engine 2: selects Writ vs Originating Summons vs Originating Motion vs Motion on Notice vs Ex Parte', () => {
    expect(selectLagosProcess({}).status).toBe('INSUFFICIENT_INFORMATION');
    const writ = selectLagosProcess({ disputeNature: 'Land trespass and competing title', materialFactsDisputed: true });
    expect(writ.recommendedProcess).toBe('writ_of_summons');
    expect(writ.alternatives[0]?.process).toBe('originating_summons');

    const os = selectLagosProcess({ disputeNature: 'Construction of lease covenant', isConstructionOfInstrumentOnly: true, materialFactsDisputed: false });
    expect(os.recommendedProcess).toBe('originating_summons');

    const motion = selectLagosProcess({ isInterlocutory: true, isUrgentExParte: false });
    expect(motion.recommendedProcess).toBe('motion_on_notice');
  });

  it('Engine 3 & DraftPro: returns structured process specification and keeps statutory rules above firm preferences', () => {
    const guidance = resolveDraftProLagosGuidance({
      processRoute: 'writ_of_summons',
      courtId: 'lagos-hc',
      firmStylePreference: 'Use firm serif letterhead',
    });
    expect(guidance.statutoryOverridesFirmPreference).toBe(true);
    expect(guidance.specification.prescribedForm).toContain('Form 1');
    expect(guidance.specification.supportingDocuments.length).toBeGreaterThan(0);
    expect(getLagosProcessSpecification('motion_on_notice', 'lagos-hc').writtenAddressRequired).toBe(true);
  });

  it('Engine 4: computes verified Lagos deadlines deterministically and flags missing rules NEEDS_LEGAL_REVIEW', () => {
    const defence = computeLagosDeadline({
      triggerEvent: 'Service of Writ of Summons',
      triggerKind: 'service_date',
      triggerDateISO: '2026-03-02',
      ruleId: 'lagos-hc-defence-42',
    });
    expect(defence.status).toBe('COMPUTED');
    expect(defence.finalDeadlineISO).toBe('2026-04-13'); // 42 days from 2026-03-02 (Monday) -> Monday 2026-04-13
    expect(defence.governingAuthority).toContain('Order 17 Rule 1(2)');

    const unknown = computeLagosDeadline({
      triggerEvent: 'Unverified custom step',
      triggerKind: 'order_date',
      triggerDateISO: '2026-03-02',
      ruleId: 'non-existent-rule',
    });
    expect(unknown.status).toBe('NEEDS_LEGAL_REVIEW');
    expect(unknown.finalDeadlineISO).toBeNull();

    const concurrent = computeConcurrentLagosDeadlines([
      { triggerEvent: 'Service of Writ', triggerKind: 'service_date', triggerDateISO: '2026-03-02', ruleId: 'lagos-hc-defence-42' },
      { triggerEvent: 'Service of Garnishee Nisi', triggerKind: 'service_date', triggerDateISO: '2026-03-02', ruleId: 'scpa-garnishee-14d' },
    ]);
    expect(concurrent).toHaveLength(2);
    expect(concurrent[1].finalDeadlineISO).toBe('2026-03-16');
  });

  it('Engine 5: separates service authority from execution authority and plans SCPA enforcement', () => {
    const interstate = planLagosService({ mode: 'outside_lagos_interstate', processType: 'writ_of_summons', targetState: 'Ogun' });
    expect(interstate.prerequisites.some((p) => p.includes('SCPA s. 97'))).toBe(true);
    expect(interstate.authorityToServe).not.toEqual(interstate.authorityToExecute);

    const garnishee = planLagosEnforcement({ mechanism: 'garnishee', referenceDateISO: '2026-03-01', judgmentAmountKobo: 1_000_000, daysElapsed: 365 });
    expect(garnishee.mechanism).toBe('garnishee');
    expect((garnishee.plan as any).earliestAbsoluteHearingOn).toBe('2026-03-15');
    expect(garnishee.interest?.interestKobo).toBe(100_000);
  });

  it('Engine 6: validates 14 compliance dimensions and returns PASS / REVIEW / BLOCK with authorities', () => {
    const blocked = validateLagosCompliance({
      subjectMatter: 'commercial_contract',
      courtId: 'lagos-hc',
      processRoute: 'writ_of_summons',
      leaveRequired: true,
      leaveObtained: false,
      originatingProcess: 'writ_of_summons',
      documentTitles: ['Writ of Summons'], // missing frontloaded Statement of Claim etc.
    });
    expect(blocked.verdict).toBe('BLOCK');
    expect(blocked.checks.some((c) => c.dimension === 'required_leave' && c.status === 'BLOCK')).toBe(true);

    const passed = validateLagosCompliance({
      subjectMatter: 'land_dispute',
      courtId: 'lagos-hc',
      processRoute: 'writ_of_summons',
      sourceId: 'ng-fed-scpa-2004',
      asOfDateISO: '2026-05-01',
    });
    expect(passed.verdict).toBe('PASS');
    expect(passed.checks.every((c) => c.authority.length > 0)).toBe(true);
  });
});

describe('ALOA X Engine Access & Tenant Isolation (Part 8 & 10)', () => {
  it('exposes Lagos procedural tools exclusively to ALOA and forbids them on ARIA', () => {
    expect(ASSISTANT_ENGINE_ACCESS.aloa.engines).toContain('src/legal/lagos/engines.ts');
    expect(ASSISTANT_ENGINE_ACCESS.aria.forbidden).toContain('src/legal/lagos/engines.ts');

    const aloaTools = buildToolDeclarations('aloa').map((t) => t.name);
    const ariaTools = buildToolDeclarations('aria').map((t) => t.name);

    expect(aloaTools).toContain('evaluate_lagos_jurisdiction');
    expect(aloaTools).toContain('select_lagos_process');
    expect(aloaTools).toContain('compute_lagos_deadline');
    expect(aloaTools).toContain('plan_lagos_service');
    expect(aloaTools).toContain('validate_lagos_compliance');

    expect(ariaTools).not.toContain('evaluate_lagos_jurisdiction');
    expect(ariaTools).not.toContain('select_lagos_process');
    expect(ariaTools).not.toContain('compute_lagos_deadline');
    expect(ariaTools).not.toContain('plan_lagos_service');
    expect(ariaTools).not.toContain('validate_lagos_compliance');
  });
});
