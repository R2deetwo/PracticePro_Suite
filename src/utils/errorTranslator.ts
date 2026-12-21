/**
 * Centralized Error Translation — thin adapter over utils/backendErrors.ts.
 * ─────────────────────────────────────────────────────────────────────────────
 * 2026-12-21 error-sanitisation round: this module's ORIGINAL hand-rolled
 * pattern table had three defects the outage exposed:
 *
 *   1. It mapped "exceeded"/"quota" errors to "Upgrade your subscription" —
 *      so the disabled-Convex-deployment outage told end users to upgrade a
 *      PLAN. Infrastructure failures are now ERR-SVC-503 calm copy and never
 *      carry upgrade pressure (owner directive: upgrading is a business
 *      decision, not a user-facing error message).
 *   2. Its short-message pass-through could hand raw fragments
 *      ("Request ID: …") straight to the screen.
 *   3. It had no diagnostic codes, so administrators could not correlate a
 *      user report to protected internal logs.
 *
 * Classification, redaction and codes now live in ONE place
 * (src/utils/backendErrors.ts + docs/ERROR_CODES.md); translateError keeps
 * its signature so its existing callers gain sanitisation without any
 * component change.
 *
 * End users should NEVER see technical error strings like
 * "Function 'myFunctions:createFirm' threw an exception" or
 * "Unauthenticated. Please log in to continue."
 */

import { sanitiseBackendError, sanitiseUserText, withErrorCode } from './backendErrors';

/**
 * Translates a raw error into a user-friendly message.
 * Falls back to a generic message if the error doesn't match any known pattern.
 */
export function translateError(err: any, context?: string): string {
    if (!err) return 'Something went wrong. Please try again.';

    // Strings may be pre-interpolated app copy ("Upload failed: …") — run the
    // text choke point; objects/errors go through the full sanitiser.
    if (typeof err === 'string') return sanitiseUserText(err);

    const sanitised = sanitiseBackendError(err, { context: 'general' });
    const base = context && sanitised.kind === 'system'
        ? `Could not ${context}. Please try again.`
        : sanitised.userMessage;
    return withErrorCode(base, sanitised.code);
}

/**
 * Wraps an async function and returns a user-friendly error message
 * instead of throwing. Useful for fire-and-forget operations where you
 * just need a toast message.
 *
 * Usage:
 *   const msg = await safeAsync(() => createFirmMutation(args), 'create workspace');
 *   if (msg) addToast(msg, { type: 'error' });
 *
 * Returns null on success, error string on failure.
 */
export async function safeAsync<T>(
    fn: () => Promise<T>,
    context?: string
): Promise<string | null> {
    try {
        await fn();
        return null;
    } catch (err) {
        return translateError(err, context);
    }
}
