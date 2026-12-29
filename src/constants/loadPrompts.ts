/**
 * src/constants/loadPrompts.ts — ICM (Interpretable Context Methodology) loader.
 *
 * This module implements Jake Van Clief's ICM pattern: markdown files are the
 * source of truth for AI prompts, and this loader reads them at build time via
 * Vite's `?raw` import suffix. Editing the .md files and rebuilding is
 * sufficient; no code changes are needed for routine prompt edits.
 *
 * Wired up (ICM-complete):
 *   - 03a-aloa-identity-guardrail.md → ALOA_IDENTITY_GUARDRAIL (Vega)
 *   - 03b-aria-identity-guardrail.md → ARIA_IDENTITY_GUARDRAIL (Atrium)
 *   - 04-interactive-form-protocol.md → getInteractiveFormDelegationProtocol()
 *
 * Pending migration (per Van Clief ICM Audit Report):
 *   - 01-aloa-legal-identity.md (has runtime interpolation — needs render layer)
 *   - 02-aria-property-identity.md (has runtime interpolation — needs render layer)
 *   - 05-precision-protocol.md (will be split into 05a/05b/05c — 3 variants)
 *
 * The loader is ~20 lines of TypeScript. No plugins required.
 */

// Vite ?raw imports — markdown files are bundled as strings at build time.
import aloaIdentity from '../../ai/prompts/01-aloa-legal-identity.md?raw';
import ariaIdentity from '../../ai/prompts/02-aria-property-identity.md?raw';
import aloaGuardrail from '../../ai/prompts/03a-aloa-identity-guardrail.md?raw';
import ariaGuardrail from '../../ai/prompts/03b-aria-identity-guardrail.md?raw';
import formProtocol from '../../ai/prompts/04-interactive-form-protocol.md?raw';

export const PROMPTS = {
  aloaIdentity,
  ariaIdentity,
  aloaGuardrail,
  ariaGuardrail,
  formProtocol,
} as const;

/**
 * Render the interactive form protocol with the appropriate slider examples
 * for the current product mode.
 */
export function renderFormProtocol(isAtriumMode: boolean): string {
  const sliderExamples = isAtriumMode
    ? 'agency fee %, commission %'
    : 'legal fee %, agency fee %';
  return PROMPTS.formProtocol.replace('{{sliderExamples}}', sliderExamples);
}

/**
 * Get the identity guardrail for the current product mode.
 */
export function renderIdentityGuardrail(isProperty: boolean): string {
  return isProperty ? PROMPTS.ariaGuardrail : PROMPTS.aloaGuardrail;
}

/**
 * Render the ALOA (Vega legal) system instruction with runtime placeholders.
 * Replaces the inline 70-line string in AgencyHub.ts:260-328.
 */
export function renderAloaIdentity(params: {
  userName: string;
  userRole: string;
  currentView: string;
  selectedId: string;
  currentTime: string;
}): string {
  return PROMPTS.aloaIdentity
    .replace(/{{assistantName}}/g, 'ALOA')
    .replace(/{{userName}}/g, params.userName)
    .replace(/{{userRole}}/g, params.userRole)
    .replace(/{{currentView}}/g, params.currentView)
    .replace(/{{selectedId}}/g, params.selectedId)
    .replace(/{{currentTime}}/g, params.currentTime);
}

/**
 * Render the ARIA (Atrium property) system instruction with runtime placeholders.
 * Replaces the inline string in PropertyManagementAgent.ts:19-84.
 */
export function renderAriaIdentity(params: {
  userName: string;
  userRole: string;
  currentView: string;
  selectedId: string;
  currentTime: string;
  propertySummary: string;
}): string {
  return PROMPTS.ariaIdentity
    .replace(/{{userName}}/g, params.userName)
    .replace(/{{userRole}}/g, params.userRole)
    .replace(/{{currentView}}/g, params.currentView)
    .replace(/{{selectedId}}/g, params.selectedId)
    .replace(/{{currentTime}}/g, params.currentTime)
    .replace(/{{propertySummary}}/g, params.propertySummary);
}

/**
 * 2026-12-17 (Master Blueprint CHUNK 1 + 2.5 — assistant↔engine access
 * map): the folder-style governance contract, in code. ALOA (Vega's
 * assistant) may read the LEGAL rule engines only; ARIA (Atrium's
 * assistant) may read the PROPERTY tax engine only. Atrium surfaces must
 * never receive Evidence Act / Supreme Court rules context, and Vega
 * surfaces must never receive property tax context — this map is the
 * single place that contract lives, so tests can pin it and prompts can
 * reference it by name.
 *
 * Skills Upgrade Phase 5 (DEF-003 founder decision — extend the EXISTING
 * mapping, never invent a parallel permission system): the tenancy notice
 * engine joins the map as an ARIA-ONLY path. ARIA's engines gain
 * 'src/utils/tenancyNoticePeriods.ts' (the get_tenancy_notice_period chat
 * tool is gated through it); ALOA's forbidden list names the same path so
 * the exclusion is explicit. The money module stays the ONLY shared engine.
 */
export const ASSISTANT_ENGINE_ACCESS = {
  aloa: {
    product: 'vega',
    engines: [
      'src/legal/taxEngine.ts',      // legal VAT/WHT matrix (CHUNK 3)
      'src/legal/affidavits.ts',     // Evidence Act affidavit builder (CHUNK 2.1)
      'src/legal/courtRules.ts',     // SC 2024 Order 4 Rule 15 (CHUNK 2.2)
      'src/legal/frep.ts',           // FREP 2009 (CHUNK 2.3)
      'src/legal/enforcement.ts',    // SCPA chains (CHUNK 2.4)
      'src/legal/ethics.ts',         // filing-readiness gate (CHUNK 2.5)
      'src/legal/lagos/engines.ts',  // Lagos Civil Procedure 6 deterministic engines (ALOA X)
      'src/legal/matterFacts.ts',    // Matter Facts Ledger & progressive extraction (P4)
      'src/legal/strategicReasoning.ts', // Nigerian Practice Matrix & 10-dim strategic reasoning (ALOA)
      'src/legal/moneyMath.ts',      // shared exact-kobo arithmetic
    ],
    forbidden: ['src/legal/propertyTax.ts', 'src/utils/tenancyNoticePeriods.ts'],  // property engines — ALOA never
  },
  aria: {
    product: 'atrium',
    engines: [
      'src/legal/propertyTax.ts',    // rent WHT, service-charge VAT, stamp duty, LUC (CHUNK 4)
      'src/legal/moneyMath.ts',      // shared exact-kobo arithmetic
      'src/utils/tenancyNoticePeriods.ts',  // encoded notice-to-quit engine — get_tenancy_notice_period (Phase 5, DEF-003: ARIA-only)
    ],
    forbidden: ['src/legal/taxEngine.ts', 'src/legal/affidavits.ts', 'src/legal/courtRules.ts', 'src/legal/frep.ts', 'src/legal/enforcement.ts', 'src/legal/lagos/engines.ts', 'src/legal/matterFacts.ts', 'src/legal/strategicReasoning.ts'],
  },
} as const;
