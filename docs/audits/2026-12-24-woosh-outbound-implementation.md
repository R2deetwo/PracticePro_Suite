# Woosh outbound implementation + production verification round (2026-12-24)

Brief: implement the Woosh Workspaces v1 OUTBOUND system end-to-end — fix the
outbound execution path, complete the PracticePro integration
(`convex/wooshMailAdapter.ts` was stale: it still reported the outbound
functionality unavailable), test the ACTUAL production workflow (12-item
matrix), and reconcile the platform-owner configuration only if necessary.
Constraint: real authenticated send → real recipient arrival is the definition
of done; never a fabricated success.

## 1. Root cause (the actual source of truth)

- **Live contract verified**: `https://woosh.dpdns.org/openapi-workspaces-v1.json`
  (OpenAPI 3.1, v1.0.0) — `POST /api/v1/send`, `GET /api/v1/outbound(/{id})`,
  `Idempotency-Key` replay, `X-API-Key: wsk_<keyId>_<secret>` org auth,
  `X-Woosh-Signature: t=<ms>,v1=HMAC-SHA256("<t>.<body>")` webhook scheme,
  `outboundProvider ∈ none|cf|brevo|resend`. Anonymous `POST /api/v1/send` →
  401 (the endpoint is live and auth-enforced). The adapter's
  "contract unavailable" placeholder (v0.1.0) was **obsolete**, not the
  platform.
- **The provider blocker (live-proven, run `51534769934` + `51537325678`)**:
  the shared platform domain `woosh.dpdns.org` sends via the **`cf`**
  provider — Cloudflare's `send_email` binding, which delivers ONLY to
  destination addresses **verified in the platform owner's Cloudflare
  account**. Every send attempt returned
  `422 {"outbound":{"id":"…","status":"failed","provider":"cf","error":
  "Error: destination address is not a verified address"}}` — for an org
  mailbox destination AND for the owner's own operational inbox
  (`practiceprosystems@gmail.com`, the verified-destination probe). The
  platform's Cloudflare account currently has **no verified destination
  addresses**, so the cf lane cannot deliver to ANY destination. This is a
  **platform-owner configuration gap**, not a code defect: the Worker repo is
  not accessible in this workspace (not under `R2deetwo`; no Worker change was
  fabricated or claimed), and no Worker patch is required for this blocker —
  the Worker correctly records the refusal and reports it honestly.
- **Credential state confirmed clean**: production carries the ROTATED r2 org
  key (whoami keyId `cd102e671eaf3329a3c1`, scopes `read|send|write`, org
  `practicepro-systems`, plan `scale`) — the previously chat-exposed admin key
  (`30f79917…`) stays revoked (401 since 2026-12-23). No new key was minted.

## 2. Files changed and commits

| Commit | Content |
| --- | --- |
| `99e47d1` | **The implementation.** `convex/wooshMailAdapter.ts` 0.1.0 → **1.0.0**: `sendWooshOutbound` (explicit-from primitive; ALWAYS carries an `Idempotency-Key` — caller's or internal UUID — so the bounded `EMAIL_RETRY` transient retry is provably double-send-safe; `AbortSignal.timeout`), `sendViaWoosh` (registry-driven seam entry: resolves the FROM candidate from `WOOSH_MAIL_SENDER_IDENTITY` or the role's alias address and **verifies ownership** against `GET /api/v1/identities` — confirmed not-owned refuses locally as `sender_not_owned`, no spoof attempt; an unreadable pre-flight falls through because the platform is the enforcer), `getWooshOutbound`/`listWooshOutbound` (status retrieval), `classifyWooshSendFailure` (auth/scope/sender/domain/provider_config/recipient/quota/provider_send_failed/provider/network/timeout/unknown), `verifyWooshWebhook` (the PUBLISHED v1 HMAC scheme implemented for real — 5-minute freshness, constant-time compare — still fail-closed without secret/pinned version). HONEST STATES: `queued` = pipeline acceptance, `sent` = provider handoff recorded, **never "delivered"** (v1 has no such status). `convex/emailRegistry.ts`: `wooshOutboundReady` follows the adapter connection (drift-guarded vs `wooshMailConfigured`); obsolete warning replaced. `convex/communications.ts` `sendEmailCore` woosh branch: queued\|sent recorded verbatim with `deliveryState`, ATTACHMENT GUARD (v1 carries no attachment field → PDF-bearing sends FAIL on the woosh lane instead of silently dropping the receipt), idempotency replay treats queued like sent. `convex/emailOps.ts` + `.github/workflows/email-registry-ops.yml`: new internal `wooshOutboundE2E` + `outbound_e2e` mode (the production test rig). `tests/unit/emailRegistry.test.ts`: stale pins replaced — the contract is now pinned as IMPLEMENTED (fetch-stubbed, no network in tests). `docs/WOOSH_INTEGRATION_CONTRACT.md`: status → IMPLEMENTED (PracticePro side). |
| `241b15c` (→ `2ad86d6` on main) | **Evidence-completeness hardening** (from live run #1): a refusal that carries an outbound record now preserves `outboundId/providerStatus/provider` on the failed result (failed sends stay trackable, never hidden); the E2E no longer stops at the send — record retrieval, idempotency replay (proven in BOTH lanes), negatives and regressions always run; `verifiedDestinationProbe` discriminates "cf provider works, destinations must be verified" from "cf provider broken"; `blockedOnPlatformOwner` verdict state with exact unlock steps; workflow gate stays honest (red until arrival) with a warning annotation for the blocked state. |

Pipeline on both commits: Tests ✓, CodeQL ✓, E2E smoke ✓, Deploy to
Staging ✓, **Deploy to Production ✓** (grand-starfish-982; adapter + ops
function live), Build Android APK ✓ (`2ad86d6`).

## 3. Tests executed and results

- `tests/unit/emailRegistry.test.ts` — 51 tests green (new: 201 `{outbound}`
  parsing, queued≠delivered pin, local sender-ownership refusal with NO send
  attempt, send-only-key fall-through, 403-spoof classification, 401-auth no
  retry, transient 429→503→201 retry carrying the SAME `Idempotency-Key`,
  internal-key generation, 400 provider_config/domain split, 422, timeout,
  outbound retrieval + honest 404, bare/wrapped `parseOutbound`, REAL HMAC
  webhook verification (valid/tampered/stale/malformed/fail-closed), refusal-
  record tracking with the LIVE 422 evidence shape, seam readiness drift
  guard vs `wooshMailConfigured`).
- `tests/unit/emailOps.test.ts` — drift pins intact (new `wooshOutboundE2E`
  export satisfies the workflow-invocation pin).
- Full suite: **8,235 passed / 2 pre-existing skips**. `tsc --noEmit` clean.
  Lint 0 errors; design-token ratchet 74/74 and ui-primitives ratchet
  untouched.

## 4. Worker deployment evidence

Not applicable — no Worker change was made or claimed (the Woosh Worker
repository is not accessible in this workspace). The platform's own behaviour
was verified LIVE instead: OpenAPI published, `/api/v1/send` auth-enforced,
outbound records written and retrievable, idempotency enforced server-side,
refusals classified. The Worker does exactly what its contract says; the
delivery hold is its configured provider's destination rule (§1, §5).

## 5. Production send test evidence (run `51537325678`, mode `outbound_e2e`, head `2ad86d6`)

| # | Task item | Result |
| --- | --- | --- |
| 1 | Credential + actual scopes | whoami **200** — org `practicepro-systems` (plan scale), keyId `cd102e671eaf3329a3c1`, scopes `[read, send, write]`, `hasSendScope: true` |
| 2 | Sender identity ownership | identities **200** (3 org mailboxes: atrium/sentry/vega), selection `from=atrium@woosh.dpdns.org → to=sentry@woosh.dpdns.org` (both org-owned) |
| 3 | Controlled outbound send | POST /api/v1/send (marker `PP-WOOSH-OUT-…`, HTML+text, `Idempotency-Key: pp-outbound-e2e-…`) → **422** — refused at the provider handoff, classified `provider_send_failed` |
| 4 | Outbound ID captured | `993079efbe10c8e08574a7cc483b4f34` (from the platform's own refusal record) |
| 5 | Outbound record retrieval | GET /api/v1/outbound/993079ef… → **200**: `{status:"failed", provider:"cf", providerMessageId:null, error:"Error: destination address is not a verified address"}` — record-keeping and retrieval WORK, honestly |
| 6 | Physical arrival | **BLOCKED** at the provider gate (§1) — arrival not attempted (nothing reached the pipeline; recorded as `notAttemptedReason`, never faked) |
| 7 | SPF/DKIM/DMARC headers | Not applicable this run (no arrival); the v1 message read's header exposure stays to be verified after the unlock |
| 8 | Idempotency replay | SAME key → **same outbound id** `993079ef…` (`sameOutboundId: true`) — the platform replays the original result even for a refused send; no duplicate record was created |
| 9 | Negative paths | invalid credentials (bogus key) → **401** `rejected:true`; missing credentials → **`not_configured`** (honest); invalid recipient → **422** `provider_send_failed` (recorded, never a success) |
| 10 | Honest failure states | Every failure classified + visible (`out.send`, `negativePaths`); nothing masked as success |
| 11 | Inbound regression | Legacy receive-only lane: `/api/health` → `{ok:true,domain:woosh.dpdns.org}`; v1 inbound reception not provable this run (no arrival possible pre-unlock); legacy `WOOSH_API_KEY` still dormant by design (`legacyKeySet:false`) |
| 12 | Brevo regression | senders **200** + account event feed **200** → "brevo production route remains functional" — the live production email route is untouched |

Verdict: `success:false` (definition of done requires arrival),
**`blockedOnPlatformOwner: true`** — recorded as an explicit actionable state,
never as success.

## 6. Actual recipient arrival confirmation

NOT YET PROVABLE — and the evidence says exactly why: the shared platform
domain's cf provider refuses every destination ("destination address is not a
verified address"), including the owner's own operational inbox. No message
can physically arrive through this lane until the platform-owner unlock (§5)
lands. The task's own rule was honoured: a provider accepting a message is
not arrival, and here the provider did not even accept — both facts are on
the record with the platform's own error text.

## 7. Inbound regression test result

Legacy receive-only lane healthy (`/api/health` ok). The five provisioned
aliases (billing/legal/dpo/security/noreply) remain on their claims per the
2026-12-23 record (§9.3: name-claim 409s, owner-side unlock + TTL ≈ 2026-12-26
02:37 UTC) — unchanged this round, no interference. The org's three v1
mailboxes read fine with the org key (identities 200; message reads verified
in the 2026-12-23 rounds).

## 8. Remaining owner actions (the ONLY items)

1. **Unlock the outbound delivery lane (the one real blocker)** — either:
   - **Option A (preserves cf)**: in the Cloudflare account that hosts
     `woosh.dpdns.org` email routing, add + verify the destination
     address(es) for the send lane (e.g. `sentry@`/`atrium@woosh.dpdns.org`
     or any intended recipient mailbox). Platform-owner console action.
     DNS/SPF/MX/DKIM/DMARC untouched. Rollback: remove the verified
     destination.
   - **Option B (switch provider)**: platform-owner
     `PATCH /api/v1/domains/{platform-domain-id}` with
     `outboundProvider=brevo` + `outboundConfig.apiKey` (stored server-side,
     never returned; the org key CANNOT touch the shared domain row —
     verified live 2026-12-23). Rollback: PATCH back to `outboundProvider=cf`.
2. **Then re-run** GitHub Actions → **Email Registry Ops → `outbound_e2e`**:
   the run turns green when send → record → ARRIVAL → idempotency all land
   (the rig is permanent; skip-if-done semantics require no further code).
3. Optional (pre-existing, unchanged): release the five legacy alias name
   claims (§9.4 of the 2026-12-23 round) to upgrade them to persistent org
   identities; set `WOOSH_API_KEY` to wake the gatehouse/OTP consumers;
   resolve the `support@` org claim. All previously recorded, all zero-cost.

## Security posture of this round

The org key never left the production Convex env + the encrypted repo secret;
outputs carry addresses, ids, statuses, counts only (keyIds only, which
authenticate nothing); the negative-path key is a fake and was never printed;
no message bodies beyond controlled marker snippets; no provider flip, no DNS
change, no new credential, no scope weakening. The previously chat-exposed
GitHub token was used only for repo/CI access and should be rotated by the
owner (standing reminder).
