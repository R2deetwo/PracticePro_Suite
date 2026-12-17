/**
 * assistantEngineAccess.test.ts — Master Blueprint CHUNK 1 governance in
 * code (2026-12-17): ALOA receives ONLY Vega legal-rule context, ARIA
 * receives ONLY Atrium property-tax context. These pins make the context
 * isolation contract executable: if someone adds an engine and forgets
 * to register it, or lets a rule file leak across products, CI fails.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ASSISTANT_ENGINE_ACCESS } from '../../src/constants/loadPrompts';

const repoRoot = resolve(__dirname, '../..');

describe('ASSISTANT_ENGINE_ACCESS — the ALOA/ARIA context-isolation contract', () => {
  it('ALOA is Vega-only and ARIA is Atrium-only', () => {
    expect(ASSISTANT_ENGINE_ACCESS.aloa.product).toBe('vega');
    expect(ASSISTANT_ENGINE_ACCESS.aria.product).toBe('atrium');
  });

  it('every registered engine file actually exists (no drifting paths)', () => {
    for (const engine of [...ASSISTANT_ENGINE_ACCESS.aloa.engines, ...ASSISTANT_ENGINE_ACCESS.aria.engines]) {
      expect(existsSync(resolve(repoRoot, engine)), `missing engine file: ${engine}`).toBe(true);
    }
  });

  it('the shared money module is the ONLY overlap between the two assistants', () => {
    const shared = ASSISTANT_ENGINE_ACCESS.aloa.engines.filter((e) =>
      (ASSISTANT_ENGINE_ACCESS.aria.engines as readonly string[]).includes(e),
    );
    expect(shared).toEqual(['src/legal/moneyMath.ts']);
  });

  it('property tax NEVER reaches ALOA, and no legal engine reaches ARIA', () => {
    expect(ASSISTANT_ENGINE_ACCESS.aloa.forbidden).toContain('src/legal/propertyTax.ts');
    for (const legal of ['src/legal/taxEngine.ts', 'src/legal/affidavits.ts', 'src/legal/courtRules.ts', 'src/legal/frep.ts', 'src/legal/enforcement.ts']) {
      expect(ASSISTANT_ENGINE_ACCESS.aria.forbidden).toContain(legal);
    }
  });

  it('an assistant may never read a file it also forbids', () => {
    for (const key of ['aloa', 'aria'] as const) {
      const access = ASSISTANT_ENGINE_ACCESS[key];
      const overlap = access.engines.filter((e) => (access.forbidden as readonly string[]).includes(e));
      expect(overlap).toEqual([]);
    }
  });
});
