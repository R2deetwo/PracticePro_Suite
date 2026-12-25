/**
 * recoveryCodes — hash-at-rest for portal/staff recovery codes (R1.3).
 *
 * The reset-link round (2026-09-14) already hashed the one-click reset
 * token (resetTokenHash). The typed recovery code ("RCV-123456") was still
 * stored in PLAINTEXT on the user row — anyone with database read access
 * (or a row snapshot) could read a live recovery code and take over the
 * account before the legitimate user used it.
 *
 * This module makes new codes hash-only at rest:
 *   • mints store `recoveryCodeHash = sha256(code)` and CLEAR the legacy
 *     `recoveryCode` column;
 *   • verification accepts EITHER the stored hash (new codes) OR the
 *     legacy plaintext value (codes minted before this change), so a
 *     pending code never breaks across the deploy window;
 *   • plaintext never comes back out of the database.
 *
 * The code itself is still delivered to the account owner by email — that
 * is the recovery channel and is unchanged.
 */
import { sha256Hex } from "./sha256";

export const RECOVERY_CODE_TTL_MS = 60 * 60 * 1000; // 60 minutes
export const MAX_RECOVERY_ATTEMPTS = 5;

/** Trim + uppercase + strip internal whitespace (paste line-wraps). */
export function normalizeResetCode(raw: unknown): string {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Verification rule: the submitted code matches when EITHER
 *   • the stored hash equals sha256(submitted)  (new-format codes), or
 *   • the legacy plaintext column matches        (pre-hash mint, deploy window).
 * An empty stored value never matches.
 */
export function recoveryCodeMatches(
  submitted: unknown,
  legacyPlaintext: unknown,
  storedHash: unknown,
): boolean {
  const submittedNorm = normalizeResetCode(submitted);
  if (!submittedNorm) return false;
  const hash = String(storedHash ?? "").trim().toLowerCase();
  if (hash && sha256Hex(submittedNorm) === hash) return true;
  const legacy = normalizeResetCode(legacyPlaintext);
  return !!legacy && submittedNorm === legacy;
}

/**
 * The write-side patch for minting a code: the plaintext value is hashed
 * and the legacy column is explicitly cleared so no plaintext copy of a
 * NEW code ever rests in the database.
 */
export function recoveryCodeStoragePatch(code: string): {
  recoveryCode: null;
  recoveryCodeHash: string;
  recoveryCodeIssuedAt: number;
  recoveryFailedAttempts: number;
} {
  const normalized = normalizeResetCode(code);
  if (!normalized) throw new Error("A recovery code value is required.");
  return {
    recoveryCode: null,
    recoveryCodeHash: sha256Hex(normalized),
    recoveryCodeIssuedAt: Date.now(),
    recoveryFailedAttempts: 0,
  };
}
