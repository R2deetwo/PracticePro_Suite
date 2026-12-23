/**
 * MoneyInput — the ONE monetary input primitive (2026-12-23, Part B).
 * ══════════════════════════════════════════════════════════════════════
 *
 * Banking-style entry used everywhere a monetary amount is typed:
 *   • thousands separators appear while typing ("1250000" → "1,250,000");
 *   • decimals stay exactly as typed up to the field's precision (no forced
 *     .00 — whole-naira workflows keep whole naira);
 *   • blank stays blank (null), zero stays zero, negative is opt-in;
 *   • currency symbol is presentation only and never enters the value;
 *   • paste handles "₦1,250,000.50", "NGN 1,250,000.50" and
 *     space-grouped input (currency symbols and commas stripped);
 *   • caret stays on the digit being edited (digit-count mapping, not raw
 *     string offset), Backspace over a grouping comma deletes the digit
 *     before it instead of fighting the formatter;
 *   • the stored value is a clean number (or null) — the formatted string
 *     never reaches Convex or any calculation.
 *
 * Field precision: `decimals` defaults to 2 (kobo-capable naira). Pass 0 for
 * whole-naira pricing (Sentry tiers, rent whole amounts). Extra precision is
 * rejected with an error — never silently rounded or truncated.
 */
import React, { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { inputClassic, inputLarge, inputModern, inputSettings } from '../../utils/formStyles';
import {
  formatMoneyText,
  formatMoneyValue,
  moneyTextToKobo,
  parseMoneyValue,
  sanitizeMoneyInput,
} from '../../utils/moneyInput';

export type MoneyInputStyle = 'modern' | 'classic' | 'large' | 'settings' | 'bare';

const VARIANT_CLASSES: Record<MoneyInputStyle, string> = {
  modern: inputModern,
  classic: inputClassic,
  large: inputLarge,
  settings: inputSettings,
  bare: '',
};

export interface MoneyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'id' | 'type' | 'inputMode'> {
  /** Current value — number, numeric string, or null/undefined for blank. */
  value?: number | string | null;
  /** Exact numeric value (null for blank) and the formatted text. */
  onChange?: (value: number | null, text: string) => void;
  /** Decimal places (default 2). 0 = whole amounts only. */
  decimals?: number;
  /** Allow a leading minus (refunds, credits, adjustments). Default false. */
  allowNegative?: boolean;
  /** Optional inclusive range, enforced on blur with an accessible error. */
  min?: number;
  max?: number;
  /** Currency symbol rendered inside the field. '' hides it. Default ₦. */
  currency?: string;
  /** Human label; renders a <label> wired to the input. */
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  id?: string;
  styleVariant?: MoneyInputStyle;
  containerClassName?: string;
  inputClassName?: string;
  labelClassName?: string;
  /** Select the whole amount on focus (banking-style rapid replace). */
  selectOnFocus?: boolean;
  /** Also expose the exact kobo value (125000.50 → 12500050). */
  onKoboChange?: (kobo: number | null) => void;
}

const countDigits = (text: string): number => {
  let count = 0;
  for (const ch of text) if (ch >= '0' && ch <= '9') count += 1;
  return count;
};

/** Index in `formatted` immediately after `digitCount` digits. */
const positionAfterDigits = (formatted: string, digitCount: number): number => {
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    const ch = formatted[i];
    if (ch >= '0' && ch <= '9') {
      seen += 1;
      if (seen === digitCount) return i + 1;
    }
  }
  return formatted.length;
};

const firstDiffIndex = (a: string, b: string): number => {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) if (a[i] !== b[i]) return i;
  return length;
};

export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(function MoneyInput(
  {
    value,
    onChange,
    decimals = 2,
    allowNegative = false,
    min,
    max,
    currency = '₦',
    label,
    hint,
    error,
    required,
    id: explicitId,
    styleVariant = 'modern',
    containerClassName = '',
    inputClassName = '',
    labelClassName = '',
    selectOnFocus = false,
    onKoboChange,
    className,
    placeholder = '0.00',
    disabled,
    name,
    autoComplete = 'off',
    onBlur,
    onFocus,
    onKeyDown,
    ...rest
  },
  ref
) {
  const autoId = useId();
  const id = explicitId || autoId;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [display, setDisplay] = useState(() => formatMoneyText(value));
  const displayRef = useRef(display);
  displayRef.current = display;
  const [localError, setLocalError] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);

  const setRefs = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = node;
  };

  // Sync from the parent when the field is not being edited (form load,
  // record reset, external recalculation). While focused, the keystroke
  // handler is authoritative so caret and text never fight the parent.
  useEffect(() => {
    if (inputRef.current && document.activeElement === inputRef.current) return;
    setDisplay(formatMoneyText(value));
    setLocalError(null);
  }, [value, decimals]);

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && inputRef.current) {
      const pos = Math.max(0, Math.min(inputRef.current.value.length, pendingCaret.current));
      inputRef.current.setSelectionRange(pos, pos);
      pendingCaret.current = null;
    }
  }, [display]);

  const commit = useCallback(
    (nextText: string, caret: number) => {
      const sanitized = sanitizeMoneyInput(nextText, { decimals, allowNegative });
      if (sanitized.error) {
        setLocalError(sanitized.error);
        return;
      }
      setLocalError(null);
      setDisplay(sanitized.text);
      pendingCaret.current = caret;
      onChange?.(sanitized.value, sanitized.text);
      onKoboChange?.(moneyTextToKobo(sanitized.value));
    },
    [allowNegative, decimals, onChange, onKoboChange]
  );

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const el = event.target;
    const raw = el.value;
    const previous = displayRef.current;

    const sanitized = sanitizeMoneyInput(raw, { decimals, allowNegative });
    if (sanitized.error) {
      setLocalError(sanitized.error);
      return;
    }
    setLocalError(null);

    // Map the caret through the formatter by counting digits, so grouping
    // commas inserted before the caret never move it.
    const diff = firstDiffIndex(previous, raw);
    const inserted = raw.length > previous.length ? raw[diff] : null;
    let digitsBefore: number;
    if (inserted !== null) {
      digitsBefore = countDigits(raw.slice(0, diff + 1));
    } else {
      digitsBefore = countDigits(raw.slice(0, diff));
    }
    let nextCaret = positionAfterDigits(sanitized.text, digitsBefore);
    // A freshly typed decimal point or minus sign sits before the digits;
    // place the caret after it so the next keystroke lands after the point.
    if (inserted === '.' || inserted === '-') {
      nextCaret = Math.min(sanitized.text.length, nextCaret + 1);
    }

    setDisplay(sanitized.text);
    pendingCaret.current = nextCaret;
    onChange?.(sanitized.value, sanitized.text);
    onKoboChange?.(moneyTextToKobo(sanitized.value));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const el = event.currentTarget;
    const selectionStart = el.selectionStart ?? 0;
    const selectionEnd = el.selectionEnd ?? 0;
    const current = el.value;

    if (event.key === 'Backspace' && selectionStart === selectionEnd && current[selectionStart - 1] === ',') {
      event.preventDefault();
      const next = current.slice(0, selectionStart - 2) + current.slice(selectionStart);
      commit(next, selectionStart - 2);
      return;
    }
    if (event.key === 'Delete' && selectionStart === selectionEnd && current[selectionStart] === ',') {
      event.preventDefault();
      const next = current.slice(0, selectionStart) + current.slice(selectionStart + 2);
      commit(next, selectionStart);
      return;
    }
    if (event.key === '-') {
      if (!allowNegative || selectionStart !== 0 || current.includes('-')) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === '.' || event.key === ',') {
      if (decimals === 0) {
        event.preventDefault();
        setLocalError('This field accepts whole amounts only — no decimal places.');
        return;
      }
      if (current.includes('.')) {
        event.preventDefault();
        return;
      }
    }
    if (/^[0-9]$/.test(event.key) && current.includes('.')) {
      const decimalStart = current.indexOf('.') + 1;
      if (selectionStart >= decimalStart) {
        const typedDecimals = countDigits(current.slice(decimalStart));
        if (typedDecimals >= decimals) event.preventDefault();
      }
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    if (!text || !/[0-9]/.test(text)) return;
    event.preventDefault();
    const el = event.currentTarget;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + text + el.value.slice(end);
    commit(next, next.length);
  };

  const rangeError = (amount: number | null): string | null => {
    if (amount === null) return null;
    if (min !== undefined && amount < min) {
      return `Amount cannot be less than ${formatMoneyValue(min, decimals) || '0'}.`;
    }
    if (max !== undefined && amount > max) {
      return `Amount cannot be more than ${formatMoneyValue(max, decimals) || '0'}.`;
    }
    return null;
  };

  const shownError = error || localError;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = shownError ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const hasCurrency = typeof currency === 'string' && currency.length > 0;

  const input = (
    <div className="relative">
      {hasCurrency && (
        <span
          aria-hidden="true"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 dark:text-zinc-400 pointer-events-none"
        >
          {currency}
        </span>
      )}
      <input
        {...rest}
        ref={setRefs}
        id={id}
        name={name}
        type="text"
        inputMode={decimals === 0 ? 'numeric' : 'decimal'}
        autoComplete={autoComplete}
        value={display}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        disabled={disabled}
        required={required}
        placeholder={placeholder}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={describedBy}
        min={min}
        max={max}
        onFocus={event => {
          if (selectOnFocus) event.currentTarget.select();
          onFocus?.(event);
        }}
        onBlur={event => {
          const parsed = parseMoneyValue(event.currentTarget.value);
          setLocalError(rangeError(parsed));
          onBlur?.(event);
        }}
        className={`${VARIANT_CLASSES[styleVariant]} ${hasCurrency ? 'pl-8' : ''} ${shownError ? 'border-rose-400 dark:border-rose-600 focus:ring-rose-500' : ''} ${inputClassName} ${className || ''}`}
      />
    </div>
  );

  return (
    <div className={`w-full ${containerClassName}`}>
      {label && (
        <label
          htmlFor={id}
          className={`block text-sm font-medium text-slate-700 dark:text-zinc-300 mb-1 ${labelClassName}`.trim()}
        >
          {label}
          {required && <span className="text-rose-500 ml-0.5" aria-hidden="true">*</span>}
        </label>
      )}
      {input}
      {hint && !shownError && (
        <p id={hintId} className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
          {hint}
        </p>
      )}
      {shownError && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
          {shownError}
        </p>
      )}
    </div>
  );
});

MoneyInput.displayName = 'MoneyInput';
