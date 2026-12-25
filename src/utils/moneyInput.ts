/**
 * Shared monetary-input helpers (2026-12-23, Part B).
 * ═══════════════════════════════════════════════════════════════════════
 *
 * THE CONTRACT — the display string is NEVER the stored value:
 *   • formatted text: "₦1,250,000.50"  (presentation only)
 *   • parsed value:   1250000.5        (exact JS number, 2dp convention)
 *   • kobo integer:   125000050       (for kobo-backed contracts)
 *
 * No commas, currency symbols or spaces ever reach a stored financial value.
 * The parser works on strings and never runs float arithmetic, so parsing
 * "0.30" or "2500000.50" is exact; arithmetic stays in the existing money
 * helpers (roundMoney / addKobo / toKobo), never in this module.
 *
 * DECIMAL POLICY: the caller decides the precision (decimals=2 for kobo-
 * capable naira fields, decimals=0 for whole-naira pricing such as plan
 * tiers). Precision beyond the field's contract is REJECTED, never silently
 * truncated — the component surfaces an error and keeps the previous value.
 */

export interface MoneyTextOptions {
  /** Maximum decimal places (default 2). 0 = whole amounts only. */
  decimals?: number;
  /** Allow a leading negative sign (refunds / credits / adjustments). */
  allowNegative?: boolean;
}

export interface SanitizedMoney {
  /** Canonical text with thousands separators, '' when blank. */
  text: string;
  /** Exact numeric value, null when blank (never coerced to zero). */
  value: number | null;
  /** Error message when the input exceeds the field's precision contract. */
  error?: string;
}

const DECIMAL_LIMIT_MESSAGE = (decimals: number) =>
  decimals > 0
    ? `Amounts support at most ${decimals} decimal place${decimals === 1 ? '' : 's'}.`
    : 'This field accepts whole amounts only — no decimal places.';

/**
 * Strip every presentation character (₦, NGN, commas, spaces) and keep only
 * the numeric core: one optional leading minus and one decimal point.
 */
export function stripMoneyFormatting(raw: string): string {
  const text = String(raw ?? '');
  const negative = /^\s*-/.test(text) || (/^\s*\(/.test(text) && /\)\s*$/.test(text));
  // Keep digits, one dot and a leading minus; drop the rest.
  let cleaned = text.replace(/[^0-9.-]/g, '');
  // Keep only the first decimal point.
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned =
      cleaned.slice(0, firstDot + 1) +
      cleaned.slice(firstDot + 1).replace(/\./g, '');
  }
  // Keep only a leading minus.
  cleaned = cleaned.replace(/-/g, '');
  if (negative) cleaned = `-${cleaned}`;
  return cleaned;
}

/**
 * Normalise and format a raw string (typed or pasted) into the canonical
 * grouped text + exact value. Rejects more decimals than the field allows
 * instead of truncating them.
 */
export function sanitizeMoneyInput(
  raw: string,
  options: MoneyTextOptions = {}
): SanitizedMoney {
  const decimals = options.decimals ?? 2;
  const allowNegative = options.allowNegative === true;
  let cleaned = stripMoneyFormatting(raw);

  // Negative sign is only valid at the start.
  if (cleaned.includes('-')) {
    if (!allowNegative) {
      cleaned = cleaned.replace(/-/g, '');
    } else {
      const negative = cleaned.startsWith('-');
      cleaned = cleaned.replace(/-/g, '');
      if (negative) cleaned = `-${cleaned}`;
    }
  }

  if (cleaned === '' || cleaned === '-') {
    return { text: cleaned, value: null };
  }

  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [intRaw, decimalRaw] = unsigned.split('.');
  const integer = intRaw.replace(/^0+(?=\d)/, '');

  if (decimalRaw !== undefined && decimalRaw.length > decimals) {
    return { text: '', value: null, error: DECIMAL_LIMIT_MESSAGE(decimals) };
  }
  if (decimals === 0 && decimalRaw !== undefined) {
    return { text: '', value: null, error: DECIMAL_LIMIT_MESSAGE(0) };
  }

  const integerText = integer === '' ? '0' : integer;
  const decimalText =
    decimalRaw === undefined ? '' : decimalRaw.length > 0 ? `.${decimalRaw}` : '.';
  const canonical = `${negative ? '-' : ''}${integerText}${decimalText}`;

  return {
    text: formatMoneyText(canonical),
    value: Number(canonical),
  };
}

/**
 * Format a number or numeric string as grouped text WITHOUT padding the
 * decimals — what the user typed is what they see ("1,250,000.5" stays
 * ".5"; only existing formatters add fixed 2dp).
 */
export function formatMoneyText(
  value: number | string | null | undefined,
  _options: MoneyTextOptions = {}
): string {
  if (value === null || value === undefined || value === '') return '';
  let text = typeof value === 'number' ? String(value) : String(value);
  text = text.replace(/,/g, '').trim();
  if (text === '-' || text === '') return text;

  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [intRaw, decimalRaw] = unsigned.split('.');
  const integer = (intRaw || '0').replace(/^0+(?=\d)/, '');
  const grouped =
    integer === '' ? '0' : integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  let decimalText = '';
  if (decimalRaw !== undefined) {
    decimalText = decimalRaw.length > 0 ? `.${decimalRaw}` : '.';
  }
  return `${negative ? '-' : ''}${grouped}${decimalText}`;
}

/**
 * Parse a formatted string back to a number. Null for blank — never zero.
 * (Kept as a small, explicit API for form state that stores numbers.)
 */
export function parseMoneyValue(
  raw: string | number | null | undefined,
  options: MoneyTextOptions = {}
): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  return sanitizeMoneyInput(raw ?? '', options).value;
}

/**
 * Exact kobo conversion for a formatted monetary string. Uses the decimal
 * string directly (no float multiplication drift) for the integer and
 * fraction parts.
 */
export function moneyTextToKobo(raw: string | number | null | undefined): number | null {
  // Kobo conversion is sign-preserving (refunds / credits are negative).
  const value = sanitizeMoneyInput(String(raw ?? ''), { allowNegative: true }).value;
  if (value === null) return null;
  const text = String(value);
  const [intPart, decPart = ''] = text.split('.');
  const whole = Number(intPart) * 100;
  const fraction = decPart ? Number(decPart.padEnd(2, '0').slice(0, 2)) : 0;
  return (value < 0 ? -1 : 1) * (Math.abs(whole) + fraction);
}

/**
 * The numeric value with exactly `decimals` places, for read-only display
 * alongside an input (uses the same grouping as the input).
 */
export function formatMoneyValue(
  value: number | string | null | undefined,
  decimals = 2
): string {
  if (value === null || value === undefined || value === '') return '';
  const parsed = parseMoneyValue(value);
  if (parsed === null) return '';
  return parsed.toLocaleString('en-NG', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
