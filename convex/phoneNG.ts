/**
 * phoneNG — server mirror of src/utils/phoneNG.ts (Convex bundles
 * separately from the client; the two copies are pinned to the same truth
 * by tests/unit/atriumUnitsTypology.test.ts — the same convention as
 * tenancyLifecycle's rentDecision twin).
 *
 * Nigerian phone validation + normalisation (Atrium remediation §4.3):
 *   080XXXXXXXX | +23480XXXXXXXX | 23480XXXXXXXX → '080XXXXXXXX'
 * Returns null for anything that is not a valid Nigerian mobile number.
 */

/** Networks currently allocated in Nigeria: 070x/080x/081x/090x/091x. */
const LOCAL_RE = /^0(70|80|81|90|91)\d{8}$/;

export function normalizeNigerianPhone(raw: unknown): string | null {
    let s = String(raw ?? '').replace(/[\s().\-–—]/g, '');
    if (!s) return null;
    if (s.startsWith('+234')) s = `0${s.slice(4)}`;
    else if (s.startsWith('234') && s.length >= 11) s = `0${s.slice(3)}`;
    if (!LOCAL_RE.test(s)) return null;
    return s;
}

export function phoneDigits(raw: unknown): string {
    return String(raw ?? '').replace(/\D/g, '');
}
