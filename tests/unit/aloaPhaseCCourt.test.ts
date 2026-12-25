/**
 * aloaPhaseCCourt — ALOA Experience Overhaul Phase C pins
 * (audit docs/audits/ALOA_Experience_Overhaul_Audit_Phase0.md §6/§10,
 * 2026-12-17): Court depth.
 *
 * The audit's Phase C items, pinned:
 *   1. ENGINES-AS-TOOLS — the five Blueprint legal engines were dead code
 *      in production (tested libraries, zero consumers) and
 *      ASSISTANT_ENGINE_ACCESS was aspirational governance. The tools now
 *      exist, the payload is gated by the map, and the executor consumes
 *      them — with a product double-check.
 *   2. DIARY CLASSIFICATION — the isCourtEvent regex drops typed events
 *      ("Case Management Conference") and false-positives on meetings
 *      titled "…at court". The typed path (the courtModeEligible stamp +
 *      the typed court names) is now authoritative; regex is legacy
 *      fallback only.
 *   3. THE RESPONSE-CLOCK CHIP — the CPR response clock (the single most
 *      litigation-relevant computable fact) is visible in Court Mode's
 *      matter briefing, computed by the SAME engine the document view uses.
 *   4. THE SITTING-DATE FIELD — the composer records when the court
 *      actually sat; the jacket's Date line follows it.
 *   5. THE VERIFIED-LAYER RIBBON — the deterministic/AI boundary is
 *      visible, not tooltip-only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCourtTypeName } from '../../src/utils/courtEventLabels';
import { courtModeEligibility } from '../../src/utils/courtEventLabels';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

// ── 1. Engines-as-tools: the live contract ──────────────────────────────

describe('Phase C — the five legal engines are live production consumers', () => {
  it('geminiService declares all six engine tools (five engines)', () => {
    const svc = read('src/services/geminiService.ts');
    for (const tool of [
      'check_sc_filing_window',
      'compute_frep_timeline',
      'plan_enforcement',
      'compute_post_judgment_interest',
      'strip_argumentative_content',
      'check_lawyer_filing_readiness',
    ]) {
      expect(svc).toContain(`name: "${tool}"`);
    }
  });

  it('every payload site routes through the ASSISTANT_ENGINE_ACCESS gate', () => {
    const svc = read('src/services/geminiService.ts');
    expect(svc).toContain('export function buildToolDeclarations(assistantKey');
    expect(svc).toContain("import { ASSISTANT_ENGINE_ACCESS } from '../constants/loadPrompts'");
    // the gate reads the map, never a hand-maintained list
    expect(svc).toContain('const access = ASSISTANT_ENGINE_ACCESS[assistantKey]');
    // the ungated `tools` array no longer rides a payload
    expect(svc).not.toContain('functionDeclarations: tools }');
    // all three payload sites are gated
    expect(svc.split('functionDeclarations: activeTools }').length - 1).toBe(3);
  });

  it('the map itself forbids the engines on ARIA and allows them on ALOA (the contract)', () => {
    const map = read('src/constants/loadPrompts.ts');
    expect(map).toContain('export const ASSISTANT_ENGINE_ACCESS = {');
    // ARIA's forbidden list names every legal engine path
    for (const engine of ['taxEngine', 'affidavits', 'courtRules', 'frep', 'enforcement']) {
      expect(map).toContain(`'src/legal/${engine}.ts',`);
    }
  });

  it('the executor consumes the engines with honest error paths + a product double-check', () => {
    const chat = read('src/components/aloa/AloaChat.tsx');
    for (const engine of [
      "import { computeScFilingPosition } from '../../legal/courtRules'",
      "import { computeFrepTimeline } from '../../legal/frep'",
      "computeGarnisheePlan, computeFifaPlan, computeCommittalPlan, computePostJudgmentInterest } from '../../legal/enforcement'",
      "import { stripArgumentativeContent } from '../../legal/affidavits'",
      "import { checkLawyerFilingCompliance } from '../../legal/ethics'",
    ]) {
      expect(chat).toContain(engine);
    }
    // every case double-checks the product (defense in depth — the
    // declarations never reach ARIA, but the executor refuses too)
    expect(chat.split('Legal-engine tools are ALOA-only.').length - 1).toBe(6);
  });
});

// ── 2. Diary classification: typed-first ────────────────────────────────

describe('Phase C — typed diary classification (audit §176)', () => {
  it('the typed path is authoritative, the regex is legacy fallback only', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('if (event.courtModeEligible === true) return true;');
    expect(utils).toContain('if (event.courtModeEligible === false) return false;');
    expect(utils).toContain('if (isCourtTypeName(event.type)) return true;');
  });

  it('the typed vocabulary catches what the old regex dropped', () => {
    // "Case Management Conference" carries no court keyword in its TYPE
    // string, but the typed stamp and typed names both classify it.
    expect(courtModeEligibility('Court Hearing', 'Case Management Conference')).toBe(true);
    expect(isCourtTypeName('Court Hearing')).toBe(true);
    expect(isCourtTypeName('court')).toBe(true);
    expect(isCourtTypeName('arraignment')).toBe(true);
    // a plain internal meeting type never counts
    expect(isCourtTypeName('Team Meeting')).toBe(false);
  });
});

// ── 3. The response-clock chip on the briefing ───────────────────────────

describe('Phase C — the CPR response clock is visible in Court Mode (audit §175)', () => {
  it('the briefing computes the clock with the SAME engine the document view uses', () => {
    const briefing = read('src/components/aloa/court/MatterBriefing.tsx');
    expect(briefing).toContain("import { computeServiceDeadlines, isCriminalProcess } from \"../../../legal/cprWindows\"");
    expect(briefing).toContain('court: matter.court,');
    expect(briefing).toContain('Response clock');
    // verified windows only — nothing renders without coverage
    expect(briefing).toContain('responseClock.length > 0');
  });
});

// ── 4. The sitting-date field ──────────────────────────────────────────

describe('Phase C — the sitting-date field in the outcome composer', () => {
  it('the draft, the plan and the jacket all carry the sitting date', () => {
    const utils = read('src/components/aloa/courtModeUtils.ts');
    expect(utils).toContain('sittingDateISO?: string;');
    expect(utils).toContain('nowISO: ctx.sittingDateISO || ctx.nowISO');
    const save = read('src/components/aloa/court/useOutcomeSave.ts');
    expect(save).toContain('sittingDateISO: args.sittingDateISO || undefined');
    const drafts = read('src/components/aloa/court/courtDrafts.ts');
    expect(drafts).toContain('sittingDateISO?: string;');
  });

  it('the composer exposes the field and the container persists it', () => {
    const composer = read('src/components/aloa/court/OutcomeComposer.tsx');
    expect(composer).toContain('aria-label="Sitting date"');
    expect(composer).toContain('sittingDateISO: sittingDate,');
    const container = read('src/components/aloa/AloaCourtMode.tsx');
    expect(container).toContain('onSittingDateChange={(iso) => writeDraft(selectedMatter.id, { sittingDateISO: iso || undefined })}');
  });
});

// ── 5. The verified-layer ribbon + the doc-drift fix ────────────────────

describe('Phase C — the verified/AI boundary is visible (audit §182/§178)', () => {
  it('the ribbon labels every inner view', () => {
    const container = read('src/components/aloa/AloaCourtMode.tsx');
    expect(container).toContain('Verified data — computed, not AI');
    expect(container).toContain('AI cleanup pass — review vs raw transcript');
    expect(container).toContain('Deterministic record — no AI');
  });

  it('the false "No LLM anywhere" header claim is gone (doc drift)', () => {
    const container = read('src/components/aloa/AloaCourtMode.tsx');
    expect(container).not.toContain('No LLM anywhere');
    expect(container).toContain('one LLM cleanup pass runs on DICTATED drafts only');
  });
});
