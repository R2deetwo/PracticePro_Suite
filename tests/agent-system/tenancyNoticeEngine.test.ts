/**
 * Tenancy notice engine — the honest-return pins (Skills Upgrade Phase 5).
 *
 * DEF-004 founder decision: Lagos is the initial encoded jurisdiction.
 * getTenancyNoticePeriod (the engine behind the get_tenancy_notice_period
 * chat tool) returns the encoded result WITH its legal source; EVERY other
 * state and the FCT explicitly return "not encoded — requires verification".
 * The engine NEVER manufactures a period or provision. These pins make that
 * contract executable — an edit that starts filling unencoded states from
 * memory fails here.
 *
 * The gate pins (DEF-003) are source-text assertions over
 * src/services/geminiService.ts + src/constants/loadPrompts.ts: the chat
 * tool is gated through the EXISTING ASSISTANT_ENGINE_ACCESS map (ARIA
 * allows the tenancy engine path, ALOA forbids it) — no parallel permission
 * system exists.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  getTenancyNoticePeriod,
  noticeToQuitPeriod,
  TENANCY_NOT_ENCODED_MESSAGE,
  ENCODED_TENANCY_STATUTES,
  type TenancyPeriod,
} from '../../src/utils/tenancyNoticePeriods.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ─── Encoded jurisdiction: Lagos ─────────────────────────────────────────────

test('Lagos (the encoded jurisdiction) returns the period WITH its legal source', () => {
  const monthly = getTenancyNoticePeriod('Lagos', 'monthly');
  assert.equal(monthly.encoded, true);
  assert.equal(monthly.status, 'encoded');
  assert.equal(monthly.days, 30);
  assert.equal(monthly.label, 'one (1) month\u2019s notice');
  assert.ok(monthly.legalSource, 'legal source present');
  assert.ok(monthly.legalSource!.includes('Tenancy Law of Lagos State 2011'));
  assert.ok(monthly.legalSource!.includes('lagos_tenancy_law_2011'), 'the corpus key rides with the source');
  assert.ok(monthly.note.includes('Tenancy Law of Lagos State 2011'));

  const yearly = getTenancyNoticePeriod('lagos', 'yearly');
  assert.equal(yearly.days, 182);
  assert.equal(yearly.label, 'six (6) months\u2019 notice');
  assert.equal(yearly.legalSource, monthly.legalSource, 'the same encoded source, case-insensitive lookup');
});

test('at-will in the encoded state: the engine instructs on the interval, never picks a number', () => {
  const atWill = getTenancyNoticePeriod('Lagos', 'at-will');
  assert.equal(atWill.encoded, true);
  assert.equal(atWill.days, null, 'no number is manufactured for at-will tenancies');
  assert.ok(atWill.label.includes('payment interval'));
  assert.ok(atWill.legalSource!.includes('Tenancy Law of Lagos State 2011'));
});

// ─── Unencoded jurisdictions: the honest refusal ─────────────────────────────

const UNENCODED: [string, TenancyPeriod][] = [
  ['Ogun', 'monthly'],
  ['FCT', 'yearly'],
  ['Federal Capital Territory', 'yearly'],
  ['Rivers', 'weekly'],
  ['Kano', 'quarterly'],
  ['', 'monthly'],
];

for (const [state, period] of UNENCODED) {
  test(`not encoded: ${state || '(empty state)'} / ${period} returns the explicit refusal — never a period`, () => {
    const result = getTenancyNoticePeriod(state, period);
    assert.equal(result.encoded, false);
    assert.equal(result.status, 'not_encoded');
    assert.equal(result.days, null, 'no days are manufactured');
    assert.equal(result.legalSource, null, 'no source is manufactured');
    assert.ok(result.label.startsWith('not encoded'), `the label is the refusal sentence, got "${result.label}"`);
    assert.ok(result.note.includes('requires verification'));
    assert.ok(result.note.includes('Do not state, estimate or draft on a period for this jurisdiction from memory'));
    // the refusal never smuggles a number in
    assert.equal(/\b\d+\s*(?:day|week|month|year)/.test(result.label), false, 'the label carries no numeric period');
    assert.equal(/\b\d+\s*(?:day|week|month|year)s\b/.test(result.note), false, 'the note carries no numeric period');
  });
}

test('the refusal sentence is the shared constant (the tool tier and the register quote the same words)', () => {
  assert.ok(TENANCY_NOT_ENCODED_MESSAGE.startsWith('not encoded — requires verification'));
  const result = getTenancyNoticePeriod('Ogun', 'yearly');
  assert.ok(result.label.includes(TENANCY_NOT_ENCODED_MESSAGE));
});

test('the tenancy_compliance skill text quotes the engine refusal verbatim', () => {
  // (source-text pins: the catalogue lives in a no-import module; the rendered
  // SKILL.md copy is what the parity test pins, comments excluded)
  const src = readFileSync(resolve(repoRoot, 'src/agent-system/skillCatalogue.ts'), 'utf8');
  assert.ok(src.includes('not encoded — requires verification'), 'the skill text must report the refusal exactly');
  const rendered = readFileSync(resolve(repoRoot, 'ai/skills/tenancy_compliance/SKILL.md'), 'utf8');
  assert.ok(rendered.includes('not encoded — requires verification'), 'the rendered skill copy reports the refusal exactly');
  assert.ok(rendered.includes('get_tenancy_notice_period'));
  assert.ok(!rendered.includes('36-state list'), 'the closed DEF-004 claim must never re-enter the rendered skill text');
});

// ─── Extensibility: one row encodes a jurisdiction ───────────────────────────

test('the engine is extensible: adding a state row flips it to encoded, removing it back', () => {
  assert.equal(getTenancyNoticePeriod('Ogun', 'monthly').encoded, false);
  ENCODED_TENANCY_STATUTES['ogun'] = 'Ogun State Recovery of Premises Law (test row)';
  try {
    const ogun = getTenancyNoticePeriod('Ogun', 'monthly');
    assert.equal(ogun.encoded, true);
    assert.equal(ogun.status, 'encoded');
    assert.equal(ogun.days, 30, 'the general framework period applies until a per-state override is encoded');
    assert.ok(ogun.legalSource!.includes('Ogun State Recovery of Premises Law'));
  } finally {
    delete ENCODED_TENANCY_STATUTES['ogun'];
  }
  assert.equal(getTenancyNoticePeriod('Ogun', 'monthly').encoded, false, 'cleaned up — the map is the single registry');
});

// ─── The drafting-aid tier is untouched (countdown consumers keep behaviour) ──

test('noticeToQuitPeriod keeps the general-framework behaviour with its verify flag', () => {
  // pinned by tests/unit/roundR3TruthAlignment.test.ts + scaleAndTenancy.test.ts
  const ogun = noticeToQuitPeriod('Ogun', 'monthly');
  assert.equal(ogun.days, 30);
  assert.equal(ogun.verifyStateStatute, true, 'outside the encoded statutes the framework says VERIFY');
  const lagos = noticeToQuitPeriod('Lagos', 'monthly');
  assert.equal(lagos.days, 30);
  assert.equal(lagos.verifyStateStatute, false);
});

// ─── DEF-003: the tool gate — the map is the one permission system ───────────

test('get_tenancy_notice_period is a declared chat tool keyed to the tenancy engine path', () => {
  const svc = readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8');
  assert.ok(svc.includes('name: "get_tenancy_notice_period"'), 'the declaration exists in geminiService');
  assert.ok(svc.includes("get_tenancy_notice_period: 'src/utils/tenancyNoticePeriods.ts'"), 'the engine map keys the tool to its engine path');
  // the declaration is inside the gated array, not the shared ungated one
  const gatedStart = svc.indexOf('export const legalEngineToolDeclarations');
  const gatedEnd = svc.indexOf('export const LEGAL_ENGINE_TOOL_ENGINES');
  const gated = svc.slice(gatedStart, gatedEnd);
  assert.ok(gated.includes('name: "get_tenancy_notice_period"'), 'the tool rides the GATED declaration array');
});

test('the map grants the tenancy engine to ARIA and forbids it on ALOA (no parallel gate)', () => {
  const map = readFileSync(resolve(repoRoot, 'src/constants/loadPrompts.ts'), 'utf8');
  const ariaBlock = map.slice(map.indexOf('aria: {'), map.lastIndexOf('} as const;'));
  const aloaBlock = map.slice(map.indexOf('aloa: {'), map.indexOf('aria: {'));
  assert.ok(ariaBlock.includes("'src/utils/tenancyNoticePeriods.ts'"), 'ARIA engines allow the tenancy notice engine');
  assert.ok(!ariaBlock.includes("forbidden: ['src/legal/taxEngine.ts', 'src/legal/affidavits.ts', 'src/legal/courtRules.ts', 'src/legal/frep.ts', 'src/legal/enforcement.ts', 'src/utils/tenancyNoticePeriods.ts'"), 'the ARIA forbidden list does not contradict its own engines');
  assert.ok(aloaBlock.includes("forbidden: ['src/legal/propertyTax.ts', 'src/utils/tenancyNoticePeriods.ts']"), 'ALOA explicitly forbids the tenancy notice engine');
  assert.ok(!aloaBlock.includes("'src/utils/tenancyNoticePeriods.ts',      // legal"), 'ALOA engines list never grants the tenancy path');
});

test('buildToolDeclarations gates BOTH assistants through the map (aria branch reads the filter too)', () => {
  const svc = readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8');
  const fn = svc.slice(svc.indexOf('export function buildToolDeclarations'), svc.indexOf('// PHASE C (ALOA audit'));
  assert.ok(fn.includes('const access = ASSISTANT_ENGINE_ACCESS[assistantKey]'), 'the gate reads the map');
  assert.ok(fn.includes('return [...tools, ...allowed];'), 'both branches return the map-filtered tool set — no aria bypass');
  assert.ok(!fn.includes("assistantKey === 'aloa'"), 'the old aloa-only branch is gone');
});

test('the tenancy tool exists exactly once and the gated legal tools are untouched', () => {
  const svc = readFileSync(resolve(repoRoot, 'src/services/geminiService.ts'), 'utf8');
  assert.equal(svc.split('name: "get_tenancy_notice_period"').length - 1, 1);
  for (const tool of ['check_sc_filing_window', 'compute_frep_timeline', 'plan_enforcement', 'compute_post_judgment_interest', 'strip_argumentative_content', 'check_lawyer_filing_readiness']) {
    assert.ok(svc.includes(`name: "${tool}"`), `${tool} untouched`);
  }
});

// ─── DEF-005: the chat executor wiring (orchestrator commit) ─────────────────

test('AloaChat executes get_tenancy_notice_period through the engine — ARIA-only, verbatim result', () => {
  const chat = readFileSync(resolve(repoRoot, 'src/components/aloa/AloaChat.tsx'), 'utf8');
  assert.ok(chat.includes("name === 'get_tenancy_notice_period'"), 'the executor case exists in the tool dispatch chain');
  assert.ok(chat.includes('getTenancyNoticePeriod'), 'the executor imports and calls the tenancy engine');
  assert.ok(chat.includes("import { getTenancyNoticePeriod, type TenancyPeriod } from '../../utils/tenancyNoticePeriods';"), 'the engine import mirrors the legal-engine import pattern');
  // Defence in depth mirroring the legal-engine cases: ALOA surfaces refuse.
  assert.ok(chat.includes("if (!isAtrium) { toolOutput = { error: 'Tenancy notice tools are ARIA-only.' }; }"), 'the ARIA-only guard mirrors the legal-engine guard style');
  // The result rides VERBATIM — the refusal shape (not_encoded / days null /
  // legalSource null) reaches the model unchanged; nothing is unwrapped,
  // re-shaped or softened.
  assert.ok(chat.includes('toolOutput = getTenancyNoticePeriod('), 'the engine result is returned verbatim as toolOutput');
  assert.ok(chat.includes("toolOutput.status === 'encoded'"), 'the feedback branches on the honest encoded/not_encoded status');
  // The case sits in the dispatch chain BEFORE the generic modal mapper.
  const executor = chat.indexOf("name === 'get_tenancy_notice_period'");
  const mapper = chat.indexOf('const mappedAction = mapToolToModal');
  assert.ok(executor > -1 && mapper > -1 && executor < mapper, 'the executor case precedes the generic mapper fall-through');
});
