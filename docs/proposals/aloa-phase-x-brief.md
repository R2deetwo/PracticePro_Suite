# ALOA Experience Overhaul — Phase X Implementation Brief (cross-mode consistency)

**Status:** implementation brief (the Phase 0 audit's §12 pre-coding step — "draft implementation briefs
against §10 before coding"). Not yet implemented.
**Source:** `docs/audits/ALOA_Experience_Overhaul_Audit_Phase0.md` §8 (three persistence systems / three
lifecycle vocabularies / aiAudit chat-only) + §10 Phase X + §12 risks.
**Auditor-confirmed facts** carry the `[C]` mark with their audit evidence; everything else is a design
decision this brief proposes for owner review.

## 0. Why this brief exists

Phases R (shipped), A (core shipped), V (core shipped) and C (shipped) each hardened ONE mode. Phase X
pays down the structural debt they all leaned on: Ask, Vox and Court still carry three separate
persistence systems, three phase vocabularies, three error taxonomies, and an audit trail that only
covers the chat path. The audit calls this "the riskiest refactor — do it last, per-mode" — hence this
brief, so the owner can approve scope before code moves.

## 1. Target architecture: `src/assistant/core`

One package, five exports, zero React (pure modules the modes import):

| Module | Owns | Replaces (audit evidence, all `[C]`) |
| --- | --- | --- |
| `persistence.ts` | ONE adapter interface (`beginTurn / persistTransition / finalize / retryTurn`) with TWO backends: Convex (chat, the Phase R lifecycle) and the IndexedDB queue (Vox segments). localStorage-TTL (court drafts) is NOT migrated — it gets a TTL warning instead (see §5). | AloaChat's saveAloaMessage/updateAloaMessage path; audioQueue's capture-row writes; courtDrafts' silent 7-day expiry. |
| `phases.ts` | ONE phase vocabulary: `queued → streaming/processing → completed | failed` (+ `cancelled`), with the per-mode DISPLAY strings mapped at the edge (Ask: generating…/ready/error card; Vox: recording/processing/queued/ready; Court: draft/saving). | Ask's `aloaMessages.status` (Phase R), Vox's `VoxSessionPhase` (8 values), Court's `EndorsementCleanupPhase` (5 values). |
| `errors.ts` | ONE taxonomy: `{ kind: 'network' \| 'provider' \| 'auth' \| 'timeout' \| 'cancelled' \| 'server', retryable, userCopy }` — every surfaced error constructs it; modes only format. | Ask's error cards + retryPrompt; Vox's VoiceRecorderError + finalizeError; Court's dictation errors. |
| `audit.ts` | ONE `auditAIOutput(mode, …)` hook → `convex/aiAudit.ts`, called from EVERY AI-output path. | The audit `[C]`: aiAudit covers chat only — Vox cleanup passes and Research outputs write nothing. |
| `openDraftSession.ts` | ONE `openDraftSession(documentId)` helper with the Deep-Link contract. | The DRAFTPRO-NEW-TAB blocks duplicated across `PropertyDetailView.tsx` (:576, :626, :627, :669, :670), `MatterDetailView.tsx` (:415), `ProceduralComplianceReport.tsx` (:104) — seven copies of the same TODO. |

`sendOnEnter` policy: one shared hook (`useSendOnEnter({ enabled, disabledHint })`) with the documented
app-wide decision (Enter sends on desktop, Shift+Enter newlines; textareas without an explicit policy
adopt the shared one). The audit `[C]` recorded Enter-to-send divergence across the three modes.

## 2. Sequencing (per-mode, reversible, each step independently shippable)

The audit's rule: do it LAST and PER-MODE — never a big-bang swap.

1. **X-0 (prep, no behaviour change):** create `src/assistant/core` with the four pure modules +
   `openDraftSession`; migrate NOTHING. Add the two gates (§4). Zero call-site changes.
2. **X-A (Ask):** AloaChat's persistence calls route through `persistence.ts`'s Convex backend (a thin
   delegation to the existing Phase R mutations — no schema change); error cards construct `errors.ts`.
   Ship; run the full battery + an authenticated preview pass.
3. **X-R (Research):** `audit.ts` wires the Research output path into aiAudit (the first
   previously-unaudited surface goes live).
4. **X-V (Vox):** audioQueue's capture-row writes route through the IndexedDB backend of
   `persistence.ts`; VoiceRecorderError maps into `errors.ts`; the cleanup pass writes aiAudit.
   The orphan sweep + hold-on-hide (shipped in Phase V) must keep their tests green untouched.
5. **X-C (Court):** `EndorsementCleanupPhase` maps onto `phases.ts` at the display edge only (the
   deterministic layer never adopts an AI phase vocabulary); `openDraftSession` replaces the seven
   duplicated blocks; the dictation cleanup pass writes aiAudit.
6. **X-T (cleanup):** delete the now-dead `errorDetails` UI and the `pendingQueueCount` orphan (audit
   Medium list) once no mode references them.

## 3. What Phase X deliberately does NOT do

- **No migration of court drafts to Convex** in this phase — that is the audit's separate §13 High
  ("move Court dictation drafts to Convex OR warn + extend TTL"). The cheap half ships INSTEAD in X-C:
  a visible "drafts expire after 7 days" notice + a 7→30-day TTL extension, so legal work product
  stops vanishing silently while the full Convex persistence is designed.
- **No LLM behaviour changes** — X is plumbing only; prompts and payloads are untouched.
- **No new schema** — `persistence.ts` delegates to the existing Phase R mutation surface.

## 4. Tests + gates (the audit's prescribed pair)

1. **audit-coverage test:** for every exported AI-output path (chat send/stream, Vox cleanup, Court
   cleanup, Research render), assert the source wires `auditAIOutput` — the repo's sole-writer-guard
   style (string-pinned, like the Phase C tool pins).
2. **duplication gate (grep-based):** zero remaining `DRAFTPRO-NEW-TAB` markers; at most ONE
   `openDraftSession` definition; `sendOnEnter` decisions live in the one hook file.
3. The full standing battery after each step: root tsc, convex tsc, eslint, both ratchets,
   identity audit, full vitest, production build, plus the authenticated preview pass the
   workspace-rounds discipline requires before promote.

## 5. Rollback

Each step is a revert of one commit (the adapter delegates, it does not own data — the Phase R
mutations, the queue row shapes and the draft store are unchanged by design). X-V rolls back to the
Phase V state; X-A to the Phase R state; X-0 is inert.

## 6. Open questions for the owner

1. Voice-PII stance (audit Note): verbatim transcription with no redaction is currently an
   evidentiary-integrity design decision — confirm it stays (it gates whether `audit.ts` stores
   transcripts or hashes).
2. Draft TTL: accept the 30-day warning stopgap (§3) or fund the Convex migration now?
3. Court drafts: confirm the deterministic layer stays phase-free (X-C only maps at the edge).
