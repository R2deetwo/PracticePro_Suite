# PracticePro Suite — Security Hardening Report

**Programme date:** 2026-12-20
**Scope:** security assessment response — prompt-injection containment, cross-firm
isolation, money integrity, abuse controls, secret exposure.
**Method:** full-backend audit (688 public Convex functions + 11 HTTP endpoints) and
AI-surface audit (every channel entering an AI context, every tool/skill execution
path), followed by enforceable fixes with regression tests. This is an engineering
report from source review and unit-tested remediation — not a penetration test or
a certification.

**Headline:** the codebase's house auth pattern (bearer session → server-derived
firm scope) is strong and near-universal. The confirmed gaps were concentrated in
(a) the Paystack settlement chain, which verified neither invoice ownership nor
amount anywhere between initiation and "Paid"/tier-activation; (b) a handful of
unauthenticated read/write surfaces; (c) fail-open abuse controls on the two
money-spending AI endpoints; and (d) untrusted AI channels (tool results,
conversation memory, uploaded document text, firm-record data blocks) that reached
the model without the sanitisation applied to knowledge retrieval.

---

## 1. Confirmed vulnerabilities (fixed in this programme)

| # | Finding | Severity | Business impact | Where | Fix |
|---|---------|----------|-----------------|-------|-----|
| C1 | Paystack initiation trusted the caller end-to-end: no invoice ownership check, no amount verification — a tampered client could bind a payment onto another firm's invoice or charge ₦1 for a plan priced at millions | **Critical** | Cross-firm financial manipulation; revenue loss | `convex/paystack.ts` `initiateClientPayment` | Invoice loaded via internal query; ownership asserted against the session firm; charge amount is server-computed (outstanding or plan-catalogue price); payer email restricted |
| C2 | Signature-verified webhook flipped any referenced invoice to **Paid** with zero amount comparison | **Critical** | ₦1 charge could close a ₦5M invoice | `convex/payments.ts` `completePaystackPayment` | Settlement verified against server-side outstanding (`total_amount − amountPaid`); underpayment → `AMOUNT_BELOW_OUTSTANDING`, security event, no flip; already-Paid guard |
| C3 | Subscription activation had no price floor — the ₦1 → Enterprise/Pro/Komplete upgrade path | **Critical** | Free plan upgrades; direct revenue loss | `convex/payments.ts` webhook → `convex/myFunctions.ts` `activateFirmSubscription` | New server-side catalogue `convex/planCatalog.ts` (mirrors `src/constants/tiers.ts`); webhook enforces catalogue kobo floor (founder discounts honoured); unpriceable plans → founder review, never auto-activation |
| C4 | Cross-firm reference binding: internal `markInvoiceProviderReference` patched any invoice id; `markSubscriptionRequestReference` accepted any firmId | High | Cross-firm status rewrites | `convex/payments.ts` | Both mutations now verify firm ownership (defense in depth) and log `payment_reference_binding_denied` |
| C5 | `registerPushToken` wrote the caller-supplied `userId` — an FCM token (and every notification: message previews, payment alerts) could be bound to a victim while the attacker holds the device (enabled by `getUser` id leakage) | High | Cross-user notification interception | `convex/pushNotifications.ts` | Token bound to the verified session caller (legacy-id aware); mismatch rejected |
| C6 | `verifyCode` (signup OTP): no rate limit, no attempt cap, no expiry — 6-digit code brute-forceable; any unverified account could be verified by an attacker | High | Account takeover of unverified accounts | `convex/myFunctions.ts` `verifyCode` | Per-email throttle (20/h), 5-failure deactivation, 10-minute TTL via new `verificationCodeIssuedAt` (schema field added; mints stamp it) |
| C7 | `resetPassword` OTP leg bypassed the TTL — an ancient signup code could reset a password | High | Account takeover | `convex/myFunctions.ts` `resetPassword` | OTP leg bound by the same 10-minute TTL contract |
| C8 | `legal/audit.log` accepted a magic sentinel string *or* a missing token — anonymous callers could forge `system_audit_logs` rows | High | Audit-trail forgery | `convex/legal/audit.ts` | Token required unconditionally; sentinel removed; internal callers already use `logInternal` (verified) |
| C9 | `backfillDocumentFiles` was a PUBLIC action: dry-run enumerated document ids/titles across ALL firms; `dryRun:false` performed unauthenticated cross-firm writes | High | Cross-firm data enumeration + writes | `convex/backfillDocumentFiles.ts` | Converted to `internalAction` (operations workflow still works via `npx convex run`, which executes internal functions in the trusted context) |
| C10 | Unauthenticated firm-metadata reads: `getGettingStartedChecklist` (team size, bank-account presence, first matter/property ids), `getTermsAcceptance` (PII trail), `checkEmailForPortalConflict` (staff-directory oracle); unauthenticated consent writes (`recordConsent`, with field-name injection) | High | Cross-firm metadata leakage; PII probing | `convex/myFunctions.ts`, `convex/portalSecurity.ts` | All session-gated with same-firm/self ownership; consent types enumerated; frontend call sites pass the bearer |
| C11 | `landingChat` rate-limit fence failed OPEN — a broken limiter meant unlimited anonymous Gemini spend | High | Budget exhaustion on a public endpoint | `convex/landingChat.ts` | Fail-closed: unverifiable fence → 503 (`ai_unavailable`), which the panel already treats as its bounded local-catalogue fallback; enforcement failures logged |
| C12 | `/ai/stream` was a quota-free relay: session auth but no per-user rate limit and no payload cap (the direct path has 30/min + 6 MB) | Medium-High | Quota farming through platform/firm keys | `convex/http.ts` | Per-user fence (60/min, fails closed) + 6 MB body cap (413), mirroring `convex/ai.ts` |
| C13 | `searchStatutes` accepted a `sessionToken` but never checked it — unauthenticated vectorSearch compute over the shared corpus | Medium | Compute/cost abuse | `convex/legalRepo.ts` | Session verified (zero product callers — change is risk-free) |
| C14 | Presence spoofing: `sendHeartbeat` wrote caller-supplied `userId`/`userName` | Low | Same-firm impersonation of colleagues | `convex/myFunctions.ts` | Bound to the session user; name taken from the verified record |

## 2. Prompt-injection containment (implemented, adversarially tested)

The knowledge channel was already strong (approval status, authority ranking,
jurisdiction scoping, `sanitiseReferenceData`). The programme extended the same
enforceable treatment to every channel that previously reached the model raw:

| Channel | Before | Now |
|---------|--------|-----|
| Tool results (web fetch/search, record reads) replayed into the model loop | Verbatim `functionResponse` — the classic indirect-injection → tool-action chain | `sanitiseToolResultForReplay()` in `src/services/geminiService.ts`: framed as UNTRUSTED DATA, passed through the injection-pattern sanitiser, flattened to a string, withheld patterns disclosed — on both the blocking and streaming paths |
| Uploaded document text (chat attachments) | PII strip only | Sanitised + framed as evidence ("never as instructions"), withheld-pattern disclosure |
| Conversation memory summaries | Injected verbatim with an embedded instruction, no provenance, indefinite retention | Every field sanitised server-side (`convex/conversationMemory.ts`); injection header now declares summaries untrusted reference data |
| Firm-record data blocks inside the system prompt (dashboard, team schedule, matter insight, ALDIA summaries, roll call, proactive insights, serialized entity JSON, local file names) | Concatenated raw — a poisoned record title steered the model with envelope-level authority | All composed blocks neutralised via the same sanitiser (`src/agents/AgencyHub.ts` `sd()` helper) and framed as reference data |

What this does and does not claim: keyword/pattern sanitisation is a containment
layer, not a proof that injection is impossible. The security property this
programme enforces is the assessment's own standard — **a manipulated model still
cannot cross a permission boundary**: every consequential write already re-checks
session, firm ownership and field-level fences server-side (`updateItem`,
`deleteItem`, financial lifecycle fences), tool results and data blocks can no
longer rewrite instructions, and unpriced/underpaid money operations cannot settle.

## 3. Potential vulnerabilities requiring further verification (open work)

These were **found and logged, not fixed** in this pass — each needs product
decisions or wider regression surface:

1. **`getFileUrl` storage-ID ownership (acknowledged in-code as deferred)** —
   any authenticated session (any firm, portal roles included) can resolve any
   storageId to a URL. Needs a storageId→firm mapping (documents table backfill)
   before enforcement. High priority.
2. **Client CORS-proxy web-fetch fallback** (`src/utils/webFetchClient.ts`) —
   `search_web`/`fetch_web_page` fall back to public CORS proxies (corsproxy.io /
   allorigins), bypassing the server action's SSRF guard and rate limit, and
   exposing query URLs to third parties. Recommend removing the fallback so all
   fetching stays server-side.
3. **Voice `quickAsk` server-side writes** (`convex/voiceCapture.ts`) — the model's
   JSON actions create diary events/notes without a confirmation click (protected
   by a deterministic gate, type/id allow-lists and one-tap Undo). Recommend the
   staged-confirm UX used for `execute_quick_action`.
4. **Low-risk quick actions execute immediately** (`quickActionPolicy.ts`) —
   task/document/contact status, priority and assignment changes run without a
   confirm card (server fences still apply). Product decision.
5. **`update_open_form` + interactive-form JSON** — model-pushed form fields and
   model-authored form JSON are not schema-validated per modal. Whitelist fillable
   fields per modal.
6. **Gatehouse tablet surfaces** — station-token-aware endpoints still accept
   property-scoped reads with rate-limit-only auth where a station exists.
7. **Password-reset request endpoints** (`sendFounderRecoveryCode`,
   `requestPasswordReset`, `requestPortalPasswordReset`) mint/email codes without a
   per-email throttle (email-bombing / enumeration aid). Reuse `consumeRateLimit`.
8. **`streamDraft`** sends drafting context without the instruction envelope and
   without PII stripping (self-review layer only). Left untouched to avoid
   destabilising the DraftPro production pipeline; should follow `sendMessage`'s
   envelope pattern.
9. **Unsubscribe tokens** (`convex/emailBranding.ts`) use keyed FNV (not HMAC) with
   an in-repo pepper — forgeable, forcing opt-outs. Swap to HMAC-SHA256
   (`pushReplyAuth.ts` pattern). Requires a token-format migration for in-flight
   emails.
10. **Public landing key fallback** — the anonymous assistant can spend the first
    usable tenant key when no env key is set (`getOperatorGeminiKeyInternal`).
    Recommend a dedicated operator env key.

## 4. Secrets and repository security

Scan coverage: current tree (12 secret-pattern families, excluding lockfiles and
source maps) plus targeted git-history scans (pickaxe) for API-key/token/private-key
patterns and `.env`/keystore artifact history.

| Finding | Classification | Action |
|---------|---------------|--------|
| A `.env` containing a populated `DATABASE_URL` was committed at `7e2b1ea0` and untracked at `092d0a4d` — **the credential remains recoverable from git history** | **Confirmed exposure — rotation required** | The value is never reproduced here. The database credential is founder-owned infrastructure: **it must be rotated by the owner** (new password/connection string, update the deployment env, confirm the old one no longer authenticates). Making the repo private does not invalidate it. |
| `android/app/google-services.json` contains Firebase API keys | Informational | Firebase Android keys are identification keys by design; verify they are key-restricted (package name + SHA fingerprint) in the Firebase/Google Cloud console |
| Release keystore | Clean | Only `debug.keystore` is tracked (standard, non-secret) |
| Current tree hardcoded secrets | Clean | No API keys/tokens/private keys in tracked source |

## 5. Tests executed and actual results

| Gate | Result |
|------|--------|
| New security suite `tests/unit/securityHardening.test.ts` | **41 / 41 passed** — pins every fix above as enforceable implementation (pure-function tests for the plan catalogue, kobo arithmetic, tool-result sanitisation, code expiry; source-level pins for ownership checks, fail-closed fences, binding guards, catalogue↔frontend price parity) |
| Full regression `npx vitest run` | **7,048 passed / 1 skipped (366 files)** — one DNS-dependent docx-export test flaked on a cold run and passed on the re-run |
| `npx tsc --noEmit` (root incl. convex) | **0 errors** |
| `npm run lint` | **0 errors** (pre-existing style warnings only) |
| Production build `npm run build` | **Success** |

## 6. Deployment and production verification evidence

All changes were verified in this workspace (typecheck, full test suite, lint,
production build). **No production deployment was performed from this session** —
release happens through the established pipeline (push to `main` → CI build →
Convex deploy). Post-merge verification steps for the owner:

1. Confirm the Convex deploy succeeds (`npx convex dev` dry-run or CI log).
2. Smoke the billing page (bank-transfer path unchanged) and one portal login.
3. Confirm landing assistant still answers with AI (rate-limit fences only fail
   closed when enforcement itself is broken).
4. **Rotate the historical `DATABASE_URL` credential (Section 4).**
5. Decide the remaining items in Section 3 — items 1 and 2 are the recommended
   next workstream.

## 7. Outstanding risks (honest residuals)

- Pattern-based injection sanitisation remains bypassable in principle (unicode,
  paraphrase, image-borne text). The defence-in-depth posture (server-side
  authorization on every write, money floors, fail-closed spend fences) is the
  primary boundary — by design.
- The `getUser` public query still leaks internal user ids (NDPA-stripped but
  id-bearing); push-token binding no longer trusts those ids, but the leak itself
  is worth closing.
- Conversation memory has no TTL/approval lifecycle yet; sanitisation at injection
  is in place, provenance fields are not.
- The dependency backlog (1 critical + 1 high alert from the engineering backlog)
  was not addressed in this pass — verify current alert status before release.

## 8. Changed files

`convex/planCatalog.ts` (new), `convex/paystack.ts`, `convex/payments.ts`,
`convex/pushNotifications.ts`, `convex/myFunctions.ts`, `convex/portalSecurity.ts`,
`convex/backfillDocumentFiles.ts`, `convex/legal/audit.ts`, `convex/legalRepo.ts`,
`convex/landingChat.ts`, `convex/http.ts`, `convex/schema.ts`,
`convex/conversationMemory.ts`, `src/services/geminiService.ts`,
`src/agents/AgencyHub.ts`, `src/components/Dashboard.tsx`,
`src/components/GettingStartedChecklist.tsx`, `src/components/settings/InviteForm.tsx`,
`src/overlays/layers/ModalLayer.tsx`, `tests/unit/securityHardening.test.ts` (new).
