/**
 * src/legal/moneyMath.ts — exact kobo arithmetic for deterministic legal
 * and tax engines (house rule: money is kobo integers, floats never).
 *
 * The half-up rounding contract mirrors convex/taxComplianceEngine.ts
 * (calculateTaxKobo) so the UI preview and the server assessment can never
 * disagree by a single kobo.
 */

const moneyIsKobo = (value: number): value is number =>
  Number.isSafeInteger(value) && value >= 0;

/**
 * Apply a basis-point rate to a kobo base with exact half-up rounding.
 * Throws (never silently clamps) on negative/unsafe input or overflow.
 */
export function applyExactRateKobo(baseKobo: number, rateBps: number): number {
  if (!moneyIsKobo(baseKobo)) {
    throw new Error('Base must be a non-negative safe integer number of kobo.');
  }
  if (!Number.isSafeInteger(rateBps) || rateBps < 0) {
    throw new Error('Rate must be a non-negative integer number of basis points.');
  }
  const out = (BigInt(baseKobo) * BigInt(rateBps) + 5_000n) / 10_000n;
  if (out > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Calculated amount exceeds the safe integer range.');
  }
  return Number(out);
}

/** Sum kobo amounts, rejecting non-kobo inputs (no float contamination). */
export function sumKobo(...amounts: number[]): number {
  let total = 0;
  for (const a of amounts) {
    if (!moneyIsKobo(a)) throw new Error('All amounts must be non-negative safe integers in kobo.');
    total += a;
  }
  return total;
}
