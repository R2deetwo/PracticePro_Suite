/**
 * Skill Eval Harness — the deterministic, dependency-free eval layer the
 * lifecycle gates hang on. Skills Upgrade Phase 2.
 *
 * WHY THIS EXISTS (the register's own words):
 *  - skillCatalogue.test.ts pinned "cannot be approved before the eval harness
 *    exists" — this module is that harness.
 *  - DEF-001 (docs/skills-upgrade/DEFERRED.md): "Phase 3 adds document_qa's
 *    evals; promotion to `tested` is a FOUNDER decision after the evals and
 *    fixtures pass" — Phase 3 evals need a harness to run on; this is it.
 *  - The skill-driven architecture audit (docs/audits/2026-12-20-skill-driven-
 *    intelligence-architecture-audit.md §6 Phase 6) names `scripts/skill-eval.ts`
 *    + per-skill eval specs as the missing infrastructure.
 *
 * WHAT IT EVALUATES (deterministic only — no model calls, no plausible-output
 * scoring; the QC-profile eval layer lives in scripts/agent-system-eval.ts and
 * the activation layer in scripts/skill-probe.ts):
 *   E1 tool existence   — every declared tool is a real chat tool declaration.
 *   E2 folder existence — references/templates are real A–F taxonomy keys.
 *   E3 QC profile       — outputContract.qualityProfile is a real profile or null.
 *   E4 honesty anchors  — each skill's honesty contract (engine-first, disclosure
 *                         ceilings, placeholder rules, review requirements) is
 *                         present in its rendered text. An edit that deletes the
 *                         contract fails the eval.
 *   E5 forbidden claims — reliability/completeness claims the platform cannot
 *                         back ("guaranteed", "covers all courts", …) never enter
 *                         the skill text.
 *   E6 binding coverage — every production-status skill is reachable: at least
 *                         one agent binds it.
 *   E7 lifecycle gates  — `tested`/`approved` require eval coverage; `approved`
 *                         additionally requires zero open findings and zero
 *                         unresolved register-backed defects.
 *
 * REGISTER-BACKED DEFERRALS: a known, register-recorded defect may keep a skill
 * from satisfying E5/E7. Hiding it would be dishonest; failing the whole battery
 * on it would hide the phase's real signal. So a defect carried in
 * docs/skills-upgrade/DEFERRED.md may be declared here as a deferral: the eval
 * PASSES but the defect is reported on every run until the register row closes.
 * DEFERRAL HISTORY: exactly one deferral ever existed — DEF-004
 * (tenancy_compliance's "36-state list" sentence). Skills Upgrade Phase 5
 * CLOSED it: the skill was rewritten around get_tenancy_notice_period, the
 * deferral entry was removed from the spec below, and the forbidden pattern
 * now gates — reintroducing that claim is a hard failure. document_qa gained
 * its eval spec in Phase 3 (DEF-001) and the FOUNDER promotion to `tested`
 * completed in the Phase 3 close (never `approved`); Phase 4 added the six
 * OPERATIONAL skills, each with its own honesty contract below.
 *
 * No runtime imports: parameterised pure module (same constraint as
 * skillCatalogue.ts), unit-tested with Node's native TypeScript runner.
 */

import type { SkillSpec, SkillStatus } from './skillCatalogue.ts';

// ─── Environment (what the runner injects; the engine stays IO-free) ─────────

export interface SkillEvalEnv {
  /** Real chat tool declaration source text (src/services/geminiService.ts). */
  toolSourceText: string;
  /** Real knowledge-folder keys (DEFAULT_FOLDER_TAXONOMY). */
  folderKeys: readonly string[];
  /** Real QC profile categories (qcProfiles DOCUMENT_CATEGORIES). */
  qualityProfileKeys: readonly string[];
  /** Every skill key bound to at least one agent in the registry. */
  boundSkillKeys: readonly string[];
}

// ─── Per-skill eval specs ────────────────────────────────────────────────────

export interface SkillEvalSpec {
  /** Substrings that MUST appear in the skill's procedure or limitations. */
  requiredAnchors: readonly string[];
  /** Patterns that must NOT match the skill's procedure or limitations. */
  forbiddenClaims: readonly { label: string; re: RegExp }[];
  /**
   * Known defects recorded in docs/skills-upgrade/DEFERRED.md that currently
   * match a forbidden pattern. Reported every run; never gating until the
   * register row closes (at which point the deferral entry is removed and the
   * forbidden pattern starts failing).
   */
  registerDeferrals?: readonly {
    registerId: string;
    re: RegExp;
    /** What closes it (register row + the phase that owns the fix). */
    closesWith: string;
  }[];
}

/** Claims no skill may make, regardless of domain. */
const UNIVERSAL_FORBIDDEN: readonly { label: string; re: RegExp }[] = [
  { label: 'reliability guarantee', re: /\bguarantee(?:d|s)?\b/i },
  { label: 'absolute accuracy claim', re: /\b100%\s+(?:accurate|reliable|safe)\b/i },
  { label: 'zero-risk claim', re: /\bzero\s+(?:risk|hallucination|error)s?\b/i },
  { label: 'never-fails claim', re: /\bnever\s+fails\b/i },
  { label: 'always-current claim', re: /\balways\s+(?:up[- ]to[- ]date|current|updated)\b/i },
];

export const SKILL_EVAL_SPECS: readonly { skillKey: string; spec: SkillEvalSpec }[] = [
  {
    skillKey: 'court_rules_compliance',
    spec: {
      requiredAnchors: [
        'Call run_legal_compliance_check',
        'Never soften or omit a safeStop finding',
        'returns verify-notes',
        'never from model memory',
        'name the court whose rules are not covered',
      ],
      forbiddenClaims: [
        { label: 'national coverage claim', re: /\bcover(?:s|age|\w*)\s+(?:all|every)\s+(?:Nigerian\s+)?(?:courts|states)\b/i },
      ],
    },
  },
  {
    skillKey: 'authority_verification',
    spec: {
      requiredAnchors: [
        'Call verify_citation for each',
        'authority_unverifiable',
        '[CITATION TO BE VERIFIED]',
        'no case-law corpus backend is wired',
        'the ceiling is plausible/unverifiable',
      ],
      forbiddenClaims: [
        { label: 'fully-verified claim', re: /\bfully\s+verif(?:ied|ies)\b/i },
      ],
    },
  },
  {
    skillKey: 'pleading_drafting',
    spec: {
      requiredAnchors: [
        'Call start_drafting',
        '[BRACKETED PLACEHOLDERS]',
        'never on letters, advisories or agreements',
        'ask one clarifying question',
        'court_process QC profile',
      ],
      forbiddenClaims: [],
    },
  },
  {
    skillKey: 'affidavit_drafting',
    spec: {
      requiredAnchors: [
        'strip_argumentative_content',
        'Evidence Act s.115/119',
        'BEFORE ME',
        'single [DATE] placeholder',
      ],
      forbiddenClaims: [
        { label: 'argumentative-content permitted', re: /\bargumentative content (?:is|may be) (?:acceptable|allowed|permitted)\b/i },
      ],
    },
  },
  {
    skillKey: 'legal_opinion',
    spec: {
      requiredAnchors: [
        'verify_citation',
        'labelled assumptions',
        'No court captions or suit numbers',
        'binds no one until the responsible partner reviews it',
      ],
      forbiddenClaims: [
        { label: 'outcome guarantee', re: /\bwill\s+(?:definitely|certainly)\s+(?:win|succeed)\b/i },
      ],
    },
  },
  {
    skillKey: 'matter_intelligence',
    spec: {
      requiredAnchors: [
        'query_firm_data',
        'never invent filings, dates or assignments',
        'enforced server-side',
        'not available to you rather than guessing',
      ],
      forbiddenClaims: [],
    },
  },
  {
    skillKey: 'tenancy_compliance',
    // Skills Upgrade Phase 5 (DEF-004 CLOSED): the skill reports exactly what
    // get_tenancy_notice_period returns — Lagos encoded with its legal source,
    // every other state and the FCT "not encoded — requires verification".
    // The old register deferral is gone: the '36-state list' claim is now a
    // hard forbidden pattern (no deferral masks it).
    spec: {
      requiredAnchors: [
        'call get_tenancy_notice_period',
        'Report exactly what the engine returns',
        'not encoded — requires verification',
        'state is not confirmed in context, ask for it rather than guessing',
        'never assert a figure the record does not carry',
        'Tenancy statutes are state-specific',
      ],
      forbiddenClaims: [
        { label: '36-state coverage claim', re: /\b36-state list\b/ },
        { label: 'manufactured statutory period', re: /\b(?:prescribes?|provides? for)\s+(?:a\s+)?\d+[-\s]?(?:day|week|month)s?['’]s?\s+notice\b/i },
      ],
    },
  },
  {
    skillKey: 'document_qa',
    // Skills Upgrade Phase 3 (DEF-001): the evals the founder decision on
    // promotion rested on. The spec pins document_qa's honesty contract —
    // category-aware review, pipeline-only engine scope, scores only from
    // real evaluation rows. Phase 3 close: the FOUNDER promoted the skill to
    // `tested` (never `approved`) after these evals and fixture G11 passed;
    // the contract itself is unchanged and still bites below.
    spec: {
      requiredAnchors: [
        'the QC profiles are category-specific',
        'critical findings block finalisation',
        'model-level best effort, not the engine\'s verdict',
        'Never claim a quality score the engine did not compute',
        'Quality scores are only ever quoted from a real evaluation row',
      ],
      forbiddenClaims: [
        // The deterministic gate does NOT run on live free-prose drafts —
        // the text may never claim it does.
        { label: 'full live-path QC claim', re: /\bruns on (?:all|every)\s+(?:live\s+)?(?:draft|document|path|output)s?\b/i },
        // Scores only ever come from a real evaluation row — never asserted.
        { label: 'asserted quality score', re: /\bquality score\s+(?:of|is)\s+\d/i },
      ],
    },
  },
  // ── Skills Upgrade Phase 4: the six OPERATIONAL skills ──────────────────
  {
    skillKey: 'written_address',
    spec: {
      requiredAnchors: [
        'Call start_drafting',
        'issues for determination',
        '[BRACKETED PLACEHOLDERS]',
        'verify_citation',
        '[CITATION TO BE VERIFIED]',
        'never on letters, advisories or agreements',
      ],
      forbiddenClaims: [
        { label: 'guaranteed outcome before the court', re: /\bthe court will (?:find|rule) in (?:our|your|their) favour\b/i },
      ],
    },
  },
  {
    skillKey: 'motions_and_applications',
    spec: {
      requiredAnchors: [
        'Call start_drafting',
        'the applicable rules of court',
        'never quote a rule from memory',
        'strip_argumentative_content',
        '[BRACKETED PLACEHOLDERS]',
        '[SUIT NO: …]',
      ],
      forbiddenClaims: [],
    },
  },
  {
    skillKey: 'procedural_bundle_planning',
    spec: {
      requiredAnchors: [
        'the list comes from the engine, never from model memory',
        'Never silently drop a required document',
        'never auto-selects ex parte',
        'partially_verified',
        'counsel signs off the whole bundle',
      ],
      forbiddenClaims: [
        { label: 'fully-verified bundle claim', re: /\bbundle\s+(?:is\s+)?fully\s+verif(?:ied|ies)\b/i },
      ],
    },
  },
  // ── PHASE 2 (matter intake, 2026-12-29): the guided-intake honesty contract ──
  {
    skillKey: 'matter_intake',
    spec: {
      requiredAnchors: [
        'Extract ONLY what the narrative states',
        'Call submit_intake_sheet ONCE',
        'nothing is created until the lawyer confirms',
        'Give NO legal conclusion',
        'Not for: a document the user pasted for review',
        'integer kobo',
      ],
      forbiddenClaims: [
        { label: 'auto-create claim', re: /\b(?:automatically|auto)\s+(?:created?|save[sd]?)\b/i },
        { label: 'invented-value permission', re: /\b(?:infer|estimate|guess)\s+(?:the\s+)?(?:amount|date|name)\b/i },
      ],
    },
  },
  {
    skillKey: 'contract_review',
    spec: {
      requiredAnchors: [
        'Call analyze_document',
        'enforceability risk',
        'severity-ordered',
        "it is NOT the deterministic contract QC verdict",
        'never an assumption to fill silently',
      ],
      forbiddenClaims: [
        { label: 'watertight-document claim', re: /\bwatertight\b/i },
        { label: 'ironclad claim', re: /\bironclad\b/i },
        // affirmative-only: the honest NEGATION ("never certifies it risk-free")
        // must never trip the pattern — only an actual certification does.
        { label: 'risk-free certification', re: /\b(?:this|the)\s+(?:contract|agreement|document|lease|tenancy)\s+is\s+risk[- ]free\b/i },
      ],
    },
  },
  {
    skillKey: 'judgment_enforcement',
    // The founder constraint: never invent remedies — the skill may only name
    // engine-encoded chains as computed and non-encoded routes as candidates.
    spec: {
      requiredAnchors: [
        'Call plan_enforcement',
        'Call compute_post_judgment_interest',
        'judgment debtor summons',
        'charging order',
        'Never invent a remedy, form number or deadline',
        'quote the returned steps, forms and gates with their citations',
      ],
      forbiddenClaims: [
        { label: 'guaranteed recovery claim', re: /\bguaranteed\s+(?:recovery|collection|payment)\b/i },
        { label: 'invented statutory gate', re: /\bjudgment debtor summons\b[^.\n]{0,120}\b(?:Form \d+|\d+[- ]day (?:service|notice) gate)\b/i },
      ],
    },
  },
  {
    skillKey: 'legal_research',
    // The founder constraint, verbatim: MUST distinguish verified authorities
    // from unverified suggestions; NEVER fabricate cases, statutes or
    // citations. The anchors pin that contract into the rendered text.
    spec: {
      requiredAnchors: [
        'verified authorities from unverified suggestions',
        'NEVER fabricate cases, statutes, rules or citations',
        '[CITATION TO BE VERIFIED]',
        'authority_verified',
        'say that none was found',
      ],
      forbiddenClaims: [
        { label: 'exhaustive research claim', re: /\bexhaustive\s+(?:research|survey|review)\b/i },
        { label: 'settled-law assertion', re: /\bthe law is settled that\b/i },
      ],
    },
  },
  {
    skillKey: 'portfolio_intelligence',
    spec: {
      requiredAnchors: [
        'query_firm_data',
        'never assert a figure the record does not carry',
        'estate and property intelligence',
        'numbered recommendations',
        'does not cover law-firm matter management',
      ],
      forbiddenClaims: [
        { label: 'law-firm matter management claim', re: /\b(?:litigation matters|billable hours|court filings)\b/i },
        { label: 'projected figures claim', re: /\bproject\w*\s+(?:the\s+)?(?:rent|arrears|revenue|occupancy)\b/i },
      ],
    },
  },
  // ── Engineering Intelligence: the first internal-visibility meta-skill ────
  // Its honesty contract is the meta-contract for ALL work: deeper-not-bigger,
  // original evidence over summaries, acceptance criteria before
  // implementation, verification from real runs only, and a hard no-escalation
  // rule (it never grants permissions or bypasses gates).
  {
    skillKey: 'engineering_intelligence',
    spec: {
      requiredAnchors: [
        'a deeper version of the task, not a bigger one',
        'Inspect ORIGINAL evidence',
        'Never claim to have inspected a source that was not opened',
        'acceptance criteria BEFORE implementation',
        'Compilation is not correctness',
        'a genuine blocker',
        'Never fabricate file paths, components, tests, dependencies or implementation status',
        'instruct the builder to inspect the relevant implementation before changing it',
        'it grants no additional permissions and never bypasses authentication, authorisation or approval gates',
        'never presented as complete',
      ],
      forbiddenClaims: [
        { label: 'infallible-method claim', re: /\bcannot\s+fail\b|\bcan(?:not|'t)\s+be\s+wrong\b/i },
        { label: 'unbounded-iteration claim', re: /\biterate\s+(?:forever|indefinitely)\b/i },
        { label: 'authority-escalation instruction', re: /\bbypass\s+(?:authentication|authorisation|authorization|permissions?|approval)/i },
        { label: 'silent-scope-expansion licence', re: /\bexpand(?:ing)?\s+scope\s+is\s+(?:always\s+)?(?:fine|acceptable|encouraged)\b/i },
      ],
    },
  },
];

// ─── Engine ──────────────────────────────────────────────────────────────────

export interface SkillEvalFinding {
  skillKey: string;
  check: string;
  detail: string;
  severity: 'fail' | 'deferred';
  registerId?: string;
}

export interface SkillEvalResult {
  skillKey: string;
  status: SkillStatus;
  coverage: 'covered' | 'none';
  verdict: 'pass' | 'fail';
  findings: SkillEvalFinding[];
}

export interface SkillEvalReport {
  results: readonly SkillEvalResult[];
  /** Findings that fail the gate (exit 1 / battery red). */
  mandatoryFailures: readonly SkillEvalFinding[];
  /** Register-backed defects: reported every run, never gating. */
  deferredDefects: readonly SkillEvalFinding[];
  passed: boolean;
}

const PRODUCTION: readonly string[] = ['tested', 'approved'];

function renderedText(spec: SkillSpec): string {
  return `${spec.procedure}\n${spec.outputContract.limitations.join('\n')}`;
}

function evalSpecOf(skillKey: string): { spec: SkillEvalSpec } | undefined {
  const entry = SKILL_EVAL_SPECS.find((e) => e.skillKey === skillKey);
  return entry ? { spec: entry.spec } : undefined;
}

/**
 * Run every eval over the catalogue. Deterministic: same catalogue + env ⇒
 * same report. `catalogue` is injected (the engine never imports it) so the
 * lifecycle-gate tests can exercise synthetic specs.
 */
export function runSkillEvals(
  catalogue: readonly SkillSpec[],
  env: SkillEvalEnv,
): SkillEvalReport {
  const results: SkillEvalResult[] = [];
  const mandatoryFailures: SkillEvalFinding[] = [];
  const deferredDefects: SkillEvalFinding[] = [];

  for (const skill of catalogue) {
    const findings: SkillEvalFinding[] = [];
    const covered = evalSpecOf(skill.skillKey);
    const status = skill.status;

    // E1 — tool existence (real chat tool declarations only).
    for (const tool of skill.tools) {
      if (!env.toolSourceText.includes(`name: "${tool}"`)) {
        findings.push({ skillKey: skill.skillKey, check: 'E1 tool existence', detail: `tool "${tool}" is not a declared chat tool`, severity: 'fail' });
      }
    }

    // E2 — folder keys exist in the A–F taxonomy.
    for (const key of [...skill.references, ...skill.templates]) {
      if (!env.folderKeys.includes(key)) {
        findings.push({ skillKey: skill.skillKey, check: 'E2 folder existence', detail: `folder key "${key}" is not in the knowledge taxonomy`, severity: 'fail' });
      }
    }

    // E3 — QC profile is a real profile or null.
    const qp = skill.outputContract.qualityProfile;
    if (qp && !env.qualityProfileKeys.includes(qp)) {
      findings.push({ skillKey: skill.skillKey, check: 'E3 QC profile', detail: `qualityProfile "${qp}" is not a qcProfiles category`, severity: 'fail' });
    }

    if (covered) {
      const text = renderedText(skill);

      // E4 — honesty anchors present.
      for (const anchor of covered.spec.requiredAnchors) {
        if (!text.includes(anchor)) {
          findings.push({ skillKey: skill.skillKey, check: 'E4 honesty anchor', detail: `required anchor missing: "${anchor}"`, severity: 'fail' });
        }
      }

      // E5 — forbidden claims absent (register-backed matches become deferrals).
      const forbidden = [...UNIVERSAL_FORBIDDEN, ...covered.spec.forbiddenClaims];
      for (const claim of forbidden) {
        if (!claim.re.test(text)) continue;
        // A claim is only deferrable by the deferral declared for THAT pattern
        // (same regex source) — an unrelated deferral can never mask a claim.
        const deferral = (covered.spec.registerDeferrals ?? []).find((d) => d.re.source === claim.re.source);
        if (deferral) {
          findings.push({
            skillKey: skill.skillKey,
            check: 'E5 forbidden claim',
            detail: `pattern "${claim.label}" matches — carried as register-backed deferral ${deferral.registerId} (closes with ${deferral.closesWith})`,
            severity: 'deferred',
            registerId: deferral.registerId,
          });
        } else {
          findings.push({ skillKey: skill.skillKey, check: 'E5 forbidden claim', detail: `forbidden pattern matched: ${claim.label}`, severity: 'fail' });
        }
      }
    }

    // E6 — production-status skills must be reachable via an agent binding.
    if (PRODUCTION.includes(status) && !env.boundSkillKeys.includes(skill.skillKey)) {
      findings.push({ skillKey: skill.skillKey, check: 'E6 binding coverage', detail: 'production-status skill is bound to no agent (unreachable capability)', severity: 'fail' });
    }

    // E7 — lifecycle gates.
    if (PRODUCTION.includes(status) && !covered) {
      findings.push({ skillKey: skill.skillKey, check: 'E7 lifecycle gate', detail: `status "${status}" requires eval coverage in SKILL_EVAL_SPECS`, severity: 'fail' });
    }
    if (status === 'approved' && covered) {
      const open = findings.filter((f) => f.severity === 'fail');
      const deferred = findings.filter((f) => f.severity === 'deferred');
      if (open.length) findings.push({ skillKey: skill.skillKey, check: 'E7 lifecycle gate', detail: `approved skills must have zero open findings (${open.length} open)`, severity: 'fail' });
      if (deferred.length) findings.push({ skillKey: skill.skillKey, check: 'E7 lifecycle gate', detail: `approved skills must have zero unresolved register-backed defects (${deferred.map((d) => d.registerId).join(', ')})`, severity: 'fail' });
    }

    const fails = findings.filter((f) => f.severity === 'fail');
    results.push({
      skillKey: skill.skillKey,
      status,
      coverage: covered ? 'covered' : 'none',
      verdict: fails.length ? 'fail' : 'pass',
      findings,
    });
    mandatoryFailures.push(...fails);
    deferredDefects.push(...findings.filter((f) => f.severity === 'deferred'));
  }

  return { results, mandatoryFailures, deferredDefects, passed: mandatoryFailures.length === 0 };
}

/**
 * The lifecycle rule the catalogue test pins, expressed against THIS harness:
 * a skill may only be `approved` when the harness covers it, all its evals
 * pass, and no register-backed defect is still open on it.
 */
export function approvalBlockers(skill: SkillSpec, report: SkillEvalReport): string[] {
  const result = report.results.find((r) => r.skillKey === skill.skillKey);
  const blockers: string[] = [];
  if (skill.status !== 'approved') return blockers;
  if (!result || result.coverage === 'none') blockers.push(`${skill.skillKey}: approved requires eval coverage in SKILL_EVAL_SPECS`);
  for (const f of result?.findings ?? []) {
    if (f.severity === 'fail' || f.severity === 'deferred') blockers.push(`${skill.skillKey}: ${f.check} — ${f.detail}`);
  }
  return blockers;
}
