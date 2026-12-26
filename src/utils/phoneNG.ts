/**
 * phoneNG — Nigerian phone validation + normalisation (Atrium remediation §4.3).
 * ─────────────────────────────────────────────────────────────────────────
 * All three common formats normalise to the canonical 11-digit local form
 *   0803 000 0000 → '08030000000'
 *   +234 803 000 0000 → '08030000000'
 *   234 803 000 0000 → '08030000000'
 * Spaces, dashes, dots and parentheses are stripped before validation.
 * Returns null for anything that is not a valid Nigerian mobile number —
 * callers show their own clear feedback.
 *
 * Mirrored server-side in convex/phoneNG.ts (Convex bundles separately);
 * tests pin both copies to the same truth.
 */

/** Networks currently allocated in Nigeria: 070x/080x/081x/090x/091x. */
const LOCAL_RE = /^0(70|80|81|90|91)\d{8}$/;

export function normalizeNigerianPhone(raw: unknown): string | null {
    let s = String(raw ?? '').replace(/[\s().\-–—]/g, '');
    if (!s) return null;
    // +234XXXXXXXXXX / 234XXXXXXXXXX → drop the country code, restore the 0.
    if (s.startsWith('+234')) s = `0${s.slice(4)}`;
    else if (s.startsWith('234') && s.length >= 11) s = `0${s.slice(3)}`;
    if (!LOCAL_RE.test(s)) return null;
    return s;
}

/** The digits-only form used by contact matching (+234 and 0 forms compare equal). */
export function phoneDigits(raw: unknown): string {
    return String(raw ?? '').replace(/\D/g, '');
}
