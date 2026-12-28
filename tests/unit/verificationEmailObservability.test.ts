/**
 * Verification-email observability (2026-12-27 signup-email outage round)
 * ===========================================================================
 * User-reported: signup verification emails stopped arriving on the live
 * Vega app. Diagnosis (docs/audits/2026-12-27-signup-email-outage-diagnosis.md):
 * the live frontend was switched to the NEW marketplace Convex deployment
 * (convex-pink-kite / curious-warthog-757.eu-west-1) which carries no email
 * credentials — sendEmailCore honestly recorded "Brevo API key missing on
 * deployment" in email_deliveries and returned failure, but the scheduled
 * sendVerificationEmail action DISCARDED that result, so the failure was
 * invisible outside the delivery row and signup looked healthy.
 *
 * This file pins the repair:
 *  §1 the scheduled action consumes the send result — provider failures are
 *     raised into error_events (verificationEmail:sendFailed), never silent.
 *  §2 scheduling failures are recorded too (verificationEmail:scheduleFailed)
 *     while signup stays fail-open (code persisted, resend available).
 *  §3 the signup verify screen states the truth (a code was ISSUED — not
 *     "we've sent" —) and offers an explicit Resend code affordance.
 *  §4 the pre-existing honest-failure guarantees of sendEmailCore survive
 *     unchanged, and no verification code/secret ever reaches the new logs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const repoRoot = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

describe('§1 — sendVerificationEmail consumes the provider result', () => {
  const island = read('convex/myFunctions.ts');

  it('the send result is captured, not discarded', () => {
    expect(island).toContain('const sendResult = await sendBrevoEmail(ctx, {');
  });

  it('a provider failure is raised into error_events (verificationEmail:sendFailed)', () => {
    expect(island).toContain('name: "verificationEmail:sendFailed"');
    expect(island).toContain('!sendResult.success');
    expect(island).toContain('scope: "auth"');
  });

  it('the failure log carries purpose only — NEVER the verification code or a secret', () => {
    // The context payload is exactly the purpose — no code, no key, no body.
    expect(island).toContain('context: { purpose: args.purpose || "signup" }');
    // Belt and braces: the sendVerificationEmail handler must not interpolate
    // args.code anywhere into the logError context.
    const handler = island.slice(island.indexOf('export const sendVerificationEmail'));
    const contextBlock = handler.slice(handler.indexOf('name: "verificationEmail:sendFailed"'), handler.indexOf('severity', handler.indexOf('name: "verificationEmail:sendFailed"')));
    expect(contextBlock).not.toContain('args.code');
    expect(contextBlock).not.toContain('code:');
  });
});

describe('§2 — scheduling failures are recorded, signup stays fail-open', () => {
  const island = read('convex/myFunctions.ts');

  it('the scheduling catch records verificationEmail:scheduleFailed', () => {
    expect(island).toContain('name: "verificationEmail:scheduleFailed"');
  });

  it('the catch is fail-open and cannot break the signup response', () => {
    expect(island).toContain('/* the record must never break the signup response */');
  });

  it('the verification code is still safely persisted with its mint stamp', () => {
    // The outage round must not weaken the code-persistence contract.
    expect(island).toContain('verificationCodeIssuedAt: Date.now()');
    expect(island).toContain('verificationFailedAttempts: 0');
  });
});

describe('§3 — the signup verify screen is honest and offers a resend', () => {
  const signup = read('src/components/auth/Signup.tsx');

  it('no longer claims "We\u2019ve sent" — a code was ISSUED (delivery is asynchronous)', () => {
    expect(signup).toContain('A 6-digit code was issued for');
    expect(signup).not.toContain("We've sent a 6-digit code");
  });

  it('offers an explicit Resend code affordance wired to resendConfirmation', () => {
    expect(signup).toContain('Resend code');
    expect(signup).toContain('resendConfirmation(email)');
    expect(signup).toContain('const { signup, verifyEmail, resendConfirmation } = useAuth()');
  });

  it('the resend result is surfaced honestly, including rate-limit failures', () => {
    expect(signup).toContain('result.message || "Could not resend the code. Please try again in a minute."');
  });
});

describe('§4 — the pre-existing honest-failure guarantees survive', () => {
  it('sendEmailCore still records the missing-key failure verbatim (never a fabricated success)', () => {
    const comms = read('convex/communications.ts');
    expect(comms).toContain('recordFailure("Brevo API key missing on deployment", 0)');
    expect(comms).toContain('Email is not configured on this deployment (Brevo API key missing)');
  });

  it('the delivery record still carries provider + error + attempts (§7 meaningful errors)', () => {
    const schema = read('convex/schema.ts');
    const block = schema.slice(schema.indexOf('email_deliveries: defineTable({'));
    expect(block).toContain("provider: v.string()");
    expect(block).toContain('error: v.optional(v.string())');
    expect(block).toContain('attempts: v.optional(v.number())');
  });
});

describe('§5 — post-acceptance bounce reconciliation (2026-12-28 Gmail 550-5.7.1 round)', () => {
  const island = read('convex/myFunctions.ts');

  it('the send helper passes the provider messageId through to the verification action', () => {
    // sendEmailCore returns { messageId } — sendBrevoEmail used to DROP it,
    // making post-acceptance bounce reconciliation impossible.
    expect(island).toContain('messageId: (result as { messageId?: unknown }).messageId');
  });

  it('an accepted send whose receiver bounced is raised into error_events (never silent)', () => {
    expect(island).toContain('name: "verificationEmail:bouncedAfterAccept"');
    expect(island).toContain('provider accepted the send but the receiver rejected it');
  });

  it('the reconciliation polls the provider per-message event feed with the one shared implementation', () => {
    expect(island).toContain('import { fetchBrevoEvents, VERDICT_FROM_EVENTS } from "./emailE2ETest"');
    expect(island).toContain('fetchBrevoEvents(brevoKey, String(sendResult.messageId), 20)');
  });

  it('the poll is strictly bounded and fail-open — observability never breaks the send path', () => {
    expect(island).toContain('/* observability must never break the send path */');
    // Bounded: 20 seconds, not unbounded — the scheduled action must not hang.
    expect(island).toContain('String(sendResult.messageId), 20)');
  });

  it('the bounce record carries purpose + verdict only — NEVER the code, a secret, or the recipient', () => {
    const handler = island.slice(island.indexOf('export const sendVerificationEmail'));
    const block = handler.slice(
      handler.indexOf('name: "verificationEmail:bouncedAfterAccept"'),
      handler.indexOf('/* observability must never break the send path */'),
    );
    expect(block).toContain('context: { purpose: args.purpose || "signup", verdict }');
    expect(block).not.toContain('args.code');
    expect(block).not.toContain('args.email');
    expect(block).not.toContain('PracticePro_Vega_Mailer || process.env.BREVO_API_KEY'); // key never logged
  });
});
