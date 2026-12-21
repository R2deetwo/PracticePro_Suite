/**
 * productSurfaceErrors — stable, user-safe diagnostic codes for the
 * product-scoped PWA surfaces (product-scoped PWA round, Phase 5,
 * 2026-12-22). Registry: docs/ERROR_CODES.md (the PWA_* section).
 *
 * THE RULES (same discipline as backendErrors.ts):
 *   - Messages NEVER expose raw Convex errors, internal function names,
 *     deployment URLs, database ids, stack traces or subscription
 *     implementation details. Each code carries ONE fixed user message.
 *   - Codes are STABLE identifiers — support asks for the code, the
 *     registry pinpoints the emitting surface.
 *   - These codes cover SURFACE admission (which installation may open
 *     which workspace). Transport/auth failures keep the ERR-* registry
 *     (src/utils/backendErrors.ts) — this module does not compete with
 *     the sanitiser; it complements it.
 */

export type ProductSurfaceErrorCode =
    | 'PWA_PRODUCT_MISMATCH'
    | 'PWA_PRODUCT_UNRESOLVED'
    | 'PWA_ENTITLEMENT_UNAVAILABLE'
    | 'PWA_SESSION_INVALID'
    | 'PWA_ROLE_NOT_ALLOWED'
    | 'PWA_SENTRY_ACCESS_REQUIRED';

export interface ProductSurfaceErrorCopy {
    code: ProductSurfaceErrorCode;
    title: string;
    message: string;
    /** The diagnostic code suffix appended to the message (stable). */
}

export const PWA_SURFACE_ERRORS: Record<ProductSurfaceErrorCode, ProductSurfaceErrorCopy> = {
    PWA_PRODUCT_MISMATCH: {
        code: 'PWA_PRODUCT_MISMATCH',
        title: 'Different workspace',
        message:
            "Your account belongs to a different PracticePro workspace. Open the correct workspace or switch accounts. (PWA_PRODUCT_MISMATCH)",
    },
    PWA_PRODUCT_UNRESOLVED: {
        code: 'PWA_PRODUCT_UNRESOLVED',
        title: 'Workspace unavailable',
        message:
            "We couldn't confirm which workspace this account belongs to. Sign in again to continue. (PWA_PRODUCT_UNRESOLVED)",
    },
    PWA_ENTITLEMENT_UNAVAILABLE: {
        code: 'PWA_ENTITLEMENT_UNAVAILABLE',
        title: "Couldn't verify access",
        message:
            "We couldn't verify access to this workspace. Please reconnect and try again. (PWA_ENTITLEMENT_UNAVAILABLE)",
    },
    PWA_SESSION_INVALID: {
        code: 'PWA_SESSION_INVALID',
        title: 'Session expired',
        message: 'Your session has expired. Please sign in again. (PWA_SESSION_INVALID)',
    },
    PWA_ROLE_NOT_ALLOWED: {
        code: 'PWA_ROLE_NOT_ALLOWED',
        title: 'Not available for this account',
        message:
            'This application is not available for your account type. Please use your own workspace. (PWA_ROLE_NOT_ALLOWED)',
    },
    PWA_SENTRY_ACCESS_REQUIRED: {
        code: 'PWA_SENTRY_ACCESS_REQUIRED',
        title: 'Sentry access required',
        message:
            'This organisation does not currently have Sentry access enabled. Contact your organisation administrator. (PWA_SENTRY_ACCESS_REQUIRED)',
    },
};

/** The fixed copy for a code (never throws — unknown falls back to the
 *  generic unavailable copy so a screen can always render something safe). */
export function surfaceErrorCopy(code: ProductSurfaceErrorCode): ProductSurfaceErrorCopy {
    return PWA_SURFACE_ERRORS[code] ?? PWA_SURFACE_ERRORS.PWA_ENTITLEMENT_UNAVAILABLE;
}
