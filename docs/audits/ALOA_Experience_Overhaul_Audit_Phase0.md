# ALOA EXPERIENCE OVERHAUL — PHASE 0 AUDIT REPORT
**Discovery and audit only. No code, schema, prompt, component or backend function was modified; nothing was deployed.**

Repo: `R2deetwo/PracticePro_Suite` @ `b59c67e6` (branch `documents-workspace-ux` = `origin/main`, the current production commit).
Date: 2026-12-17. Evidence discipline: every **[C]** item is CONFIRMED by reading source at the cited `file:line`; every **[H]** item is a labelled HYPOTHESIS that needs runtime confirmation. Products: Vega (legal) hosts ALOA; Atrium (property) hosts ARIA. All line numbers refer to `b59c67e6`.

---

## 1. CURRENT ARCHITECTURE AND COMPONENT MAP

### 1.1 The three modes share one panel [C]

| Element | Implementation |
|---|---|
| Shell | `AloaPanel.tsx:441-498` renders `AloaChat` \| `QuickCaptureView` (embedded Vox) \| `AloaCourtMode` in ONE fixed drawer; modes `'chat' | 'capture' | 'court'` (`AloaProvider.tsx:25`). One top row: ALOA mark · segmented `Ask | Vox | Court` · settings · Close (`AloaPanel.tsx:282-305`). |
| Entry points | FAB tap → panel (`AloaFAB.tsx:159`); FAB long-press ≥450 ms → `/quick-capture` with `voxAutoStart` (`AloaFAB.tsx:72-116`); header mic → capture pane (`AloaChat.tsx:3845-3856`); Event detail "Open in Court Mode" → `openPanel('court',{matterId})` (`EventDetailModal.tsx:143-149`); matter detail Scales button (`MatterDetailView.tsx:522-537`); Ask empty-state link (`AloaChat.tsx:4184-4191`); consent gate `practicepro_ai_consent` (`AloaFAB.tsx:151-157`). |
| Desktop / mobile | Fixed 520 px right drawer at `Z_CLASS.sidePanel` with veil; <768 px full-screen sheet with `aria-modal` (`AloaPanel.tsx:240-252`, resize listener `56-61`). Docked-modal shift at ≥1280 px (`:106`). |
| Close semantics | Escape / backdrop / Close → `requestClose()`; while a take is live a ConfirmDialog guards the close (`AloaPanel.tsx:126-153`); focus trap + restore (`:227-229`). **[C] The panel has no route and no popstate sentinel** — the browser Back button does not close it (contrast the Documents expanded reader, `DocumentPreviewModal.tsx:82-128`). |

### 1.2 Ask — the conversation pipeline [C]

```
AloaChat.tsx (4,993 lines — the monolith)
  handleSend
    ├ optimistic user bubble + placeholder (id = client uuid "streamMsgId")
    ├ AIRequestQueue.enqueue (GLOBAL singleton, FIFO, 120 s timeout — aiRequestQueue.ts:34)
    │   execute(signal):
    │     ├ createConversationMutation (if new; abortRace shim :2242-2250 — Convex mutations ignore AbortSignals)
    │     ├ saveMessageMutation(user msg)  — FIRE-AND-FORGET (:2274-2280)
    │     ├ retrieval gates (regex): wantsDataSearch (:2285) → brain.search (memories vector, limit 8);
    │     │   wantsLegalLookup (:2312) → searchLegalRepo (instrument_provisions + court_forms, limit 6)
    │     ├ URL fetch of web pages into the user turn (:2407-2445)
    │     ├ model tier pick: AUTO_ANALYTICAL_RE or >420 chars → pro else flash (:2448-2453)
    │     ├ aiService.streamMessage (SSE; direct Google with the user's own key, or POST {convex}/ai/stream with firm key)
    │     │     → AgencyHub.getSystemInstruction builds the system prompt (src/agents/AgencyHub.ts:384-423)
    │     │     → on success: validateAIResponse → trust signals → audit → saveMessageMutation(model msg) fire-and-forget (:2655)
    │     ├ on stream failure: partial streamed text WIPED (:2674) → blocking sendMessage ladder → ONE lean retry (last 6 msgs, 4,000 chars each, :2698-2724)
    │     ├ tool loop: client-side tools, ≤6 iterations (:2745-2847), intentGate backstop (src/utils/intentGate.ts:154-233)
    │     └ empty-response last-resort card (:2991-2999) — rendered, NOT saved
    │   onSuccess / onError:
    │     └ onError builds a classified error card (:3015-3098) — rendered, NOT saved
    └ history load: ONE-SHOT convex.query(getAloaMessages) take(500) asc (:671) — NOT a reactive subscription
Data: aloaConversations (firmId,userId,title,createdAt,updatedAt — schema.ts:1665-1671)
      aloaMessages (conversationId,role,content,toolCalls,modelUsed,isError,errorDetails,id,createdAt — schema.ts:1673-1686)
      ai_output_logs via aiAudit.logAiOutput (chat only)
```

### 1.3 Vox — two capture stacks, one spine [C]

- **Mode A "Quick Dictation"** (`voiceCaptures` table): FAB long-press / BottomNav "ALOA Vox" / chat-header mic → `QuickCaptureView` (speak | pad | session), `useQuickCapture` state machine (idle/recording/processing/queued/triage/error), `VoiceRecorder` (60 s slices, silent-failure watchdog), `micStream.ts` single mic owner, `VoiceSyncManager` offline queue (IndexedDB-before-network, exponential backoff, dead-letter per segment), triage card with dictionary learning and DraftPro blueprint hand-off.
- **Mode B "Session Capture"** (`voxSessions` + `voxTranscriptSegments` + `voxOutputs` + `voxChunks`): Plaud-style full-session capture (`useVoxSession` phases setup|recording|uploading|paused|processing|queued|ready|error), 2-hour upload slicer, diarised transcription (Gemini inline-audio, QUALITY_MODEL), file-note/action-items/issue-map synthesis, timestamped playback, Ask-Vox retrieval over `voxChunks`, retention sweep cron.
- **Transcription chain** [C]: 16 kHz mono WAV on-device → `voiceCapture.uploadSegment` → Whisper (`whisper-1`) → Gemini fallback; Mode B and conversation mode always diarize via Gemini. Nigerian biasing: `LEGAL_STT_VOCABULARY_HINT` + Pidgin-preserving prompts + `en-NG` (`voiceCapture.ts:441-470,1568`). Anti-hallucination: filler-loop collapse, RMS silence gate, echo dedup, `cleanedTurnAcceptable` (60–140 % length, ≥60 % shared words).
- **Responses are text-only** [C] — no TTS anywhere; the Gemini-Live voice mode was deleted 2026-11-19 (`AloaChat.tsx:1874-1887`). No barge-in/VAD-gated turn-taking (capture→process→review, not a voice loop).

### 1.4 Court — a deterministic courtroom scribe, not a chat variant [C]

`AloaCourtMode.tsx` (diary | matter | compose) shares **no pipeline** with AloaChat: `courtModeUtils.ts` (1,261 lines, 16 pure sections) computes the diary, hearing extraction, Nigerian endorsement jackets, date-risk chips, next-date detection and a deterministic write plan; the single server transaction is `recordProceeding` (proceeding + endorsement + diary event + `nextAdjournedDate` + audit, `useOutcomeSave.ts:103-128`). Court dictation uses Vox's engine (`useCourtDictation.ts`) with an LLM cleanup pass (ROUND 25) that preserves the raw transcript.

### 1.5 Conversation storage is three different systems [C]

| Mode | Persistence | Lifecycle vocabulary |
|---|---|---|
| Ask | Convex `aloaConversations`/`aloaMessages` (authed, firm-scoped) | `isLoading` / `aloaStatus` strings — **no persisted states** |
| Vox | On-device `audioQueue` (IndexedDB) + Convex `voiceCaptures`/`voxSessions` | `QuickCapturePhase` enum; session status recording→transcribing→synthesizing→ready|failed |
| Court drafts | **localStorage with a silent 7-day TTL** (`courtDrafts.ts:25,70`) | `EndorsementCleanupPhase` |

---

## 2. CAPABILITIES INVENTORY (what each mode can actually do today)

**Ask** [C]: streaming chat with truthful per-tool status labels ("researching \"X\"…", "reading <host>"); client-side tool suite (query_firm_data, verify_citation, run_legal_compliance_check, start_drafting, plan_document_packet, search/fetch web, form-opening tools); document attachments (20 MB, upload-then-extract); document packet cards; DynamicChatForm; trust chrome (non-dismissible Review-Required header, heuristic confidence chip, model-used/fallback disclosure, unverified-citation ⚠ markers, per-session disclaimer); copy / regenerate (last model msg) / edit-and-resend / save-to-note / draft-in-DraftPro; conversation history (list, switch, delete); Rules & Forms corpus retrieval (regex-gated); firm-memory RAG (regex-gated); nightly conversation-memory summaries (last 5 injected).

**Vox** [C]: permission handling with device-specific denial copy; Whisper/Quiet mode; inline streaming dictation with batch fallback (`useStreamingVox`); offline-first segment queue with idempotent replay; session capture with diarisation, speaker relabel, file-note/action-items/issue-map, follow-up drafts with `[Unverified Fact]` guards, timestamped playback 1–2×, MD/DOCX export, Ask-Vox grounded Q&A ("not in your recordings yet"), retention sweep, Pro-tier gating client+server.

**Court** [C]: 14-day diary (My/Firm, search, needs-new-date, no-date), matter briefing (suit, court/division/room, judge, opposing counsel, court-order deadline chips), appeal-chain navigation, outcome composer (endorsement/case-note intent, dictation + cleanup + raw review, structured task/reminder extraction with one-tap creation, next-date detection + risk chips, order capture with computed deadlines, application capture with return date), one-transaction save, capture bar (camera → multi-page PDF to matter documents, offline park-and-replay), 7/3/1 hearing reminders + order-deadline reminders.

**What does NOT exist** [C]: no explain-vs-research-vs-draft classification stage in Ask; no TTS/barge-in in Vox; no procedural-rule engines inside Court Mode (see §6); no pre-action protocol module; no citation-verification corpus (honest `UNVERIFIABLE`).

---

## 3. CRITICAL RELIABILITY INVESTIGATION — "messages that never appear"

The reported symptom set — thinking indefinitely with no response; response visible only after navigating away and back; sometimes never — is fully explained by **five independent failure windows** in the lifecycle. Each is [C] unless marked [H].

### 3.1 The lifecycle with its failure windows

| # | Stage | Failure window (file:line) | Consequence |
|---|---|---|---|
| F1 | User message persistence | `saveMessageMutation(...).catch(reportSaveFailure)` — **fire-and-forget, not awaited** (`AloaChat.tsx:2274-2280`). A close/refresh/backgrounding before the mutation lands, or a save rejection, silently loses the user message server-side (the failure toast is debounced 30 s, `:77-94`). | The whole turn disappears from history; the AI may still answer into a conversation that never recorded the question. |
| F2 | Response persistence | The model message is saved **once, after the full stream completes**, also fire-and-forget (`:2655-2661`; blocking path `:2950-2975`). A stream killed mid-flight (network, tab close, 120 s timeout) persists **nothing**; worse, the fallback path **wipes partial streamed text** before retrying (`:2674`). | No partial response survives; the server has an unanswered turn forever. |
| F3 | Failure states | Error cards (`onError`, `:3063-3075`) and the empty-response card (`:2991-2999`) are **never saved** to `aloaMessages`. | After reload the failure record is gone; the user sees a naked unanswered question with no retry affordance. |
| F4 | Rendering of server-side completions | History is a **one-shot `convex.query`** (`:671`), not a reactive `useQuery`; there is **no subscription** on `aloaMessages`. Nothing re-fetches when generation completes — the guard at `:663` even suppresses reload while the queue is busy. | A response that lands in Convex while the conversation is open (slow stream, background completion) is invisible until a remount/conversation switch — precisely "visible after navigating away and returning". |
| F5 | Stream-visual binding | Every visual update is `setMessages(prev => prev.map(...))` captured from the **component instance that started the turn**. That instance can unmount (panel close/reopen, Ask↔Vox↔Court segment switch, auth re-render flicker — the Task 63 comments at `:650-663` and `:2234-2250` document this class of incident). After remount, the fresh instance loads server history that lacks the in-flight response; the old instance's setters are no-ops; the queue task keeps running and the final save still lands server-side. | "Thinks forever then nothing" while watching; the response exists in the DB but never renders — the exact reported defect. The remount-time guard only protects when `messages.length > 0`; on a fresh mount (`messages.length === 0`) server history replaces the optimistic list and the stream placeholder id is orphaned [C for the mechanism; H for how often each trigger occurs in the field]. |
| F6 | Timeout semantics | The global queue aborts any task at **120 s** (`aiRequestQueue.ts:34`). Long generations — deep research rounds, long drafting, slow networks — die at exactly 120 s → AbortError → an unsaved error card (F3). User-facing copy claims "Request timed out after **15 seconds**" (`aiRequestQueue.ts:163`). | The most expensive turns are precisely the ones that never complete; the wrong copy makes the failure look like a 15 s bug. |

### 3.2 Structural root cause [C]

`aloaMessages` (schema.ts:1673-1686) has **no execution-state field**. There is no queued / processing / streaming / completed / failed / cancelled state, so the app cannot (a) show an honest in-flight state that survives remount, (b) detect and resume an orphaned turn, (c) render an honest failure after reload, or (d) prevent duplicate AI executions on retry. Everything in §3.1 is downstream of this missing state machine. A loading animation with no persisted transition is structurally guaranteed to be able to run indefinitely.

### 3.3 Secondary lifecycle defects [C]

- **Conversation switch while the global queue is busy** shows the previous conversation's messages under the new conversation's header until a remount: the reload guard keys on the *global* queue (`isGeneratingRef.current || aiQueueRef.current.isProcessing`) and `messages.length > 0` still holds the old conversation's list (`:662-663`). The stream even continues rendering into the stale list.
- **Retry duplicates the user turn**: the error card's `retryPrompt` re-sends content as a NEW message (`:4339-4363`), while the original user message is already in history → the question appears twice with one answer.
- **`pendingQueueCount` is incremented but never rendered** (`:2150,3013,3019`; sole reference `:471`) — a queued message looks identical to "Thinking…".
- **Delete cascade is a 500-row capped scan** (`myFunctions.ts:8847-8854`) — conversations with >500 messages leave orphaned rows [H for occurrence, C for the cap].
- **`getAloaMessages` take(500) asc** (`myFunctions.ts:8748-8767`): a >500-message conversation silently loses its oldest turns from view — and since the AI payload is built from this local list (`:2154,2225`), from the model's context too.
- `saveAloaMessage` inserts `...message` where `message: v.any()` (`myFunctions.ts:8786-8821`) — no server-side shape validation; the client `id` has no uniqueness/dedupe (schema-wide `schemaValidation: false`).

### 3.4 What recovery should look like (recommendation, not implemented)

Persist a turn-level state machine: `aloaMessages.status` (additive field) or a small `aloaTurns` table with states `queued → processing → streaming → completed | failed | cancelled`, written at each transition from the single place that owns generation (a module-level conversation-scoped store, not a component). Render strictly from that state; make the message list a reactive `useQuery` so server completions arrive live; persist error cards with `retryPrompt`; on abort/timeout persist the partial text with `failed` status; make Retry reuse the same turn (idempotent by `turnId`) instead of appending a duplicate user message; add a sweep that finalises turns stuck in `processing/streaming` beyond a deadline into an honest `failed`. This is Phase R of the implementation plan (§10) and every item in it is additive.

---

## 4. ALOA ASK — PROMPT, KNOWLEDGE AND QUALITY FINDINGS

### 4.1 Verification of the knowledge-system claim (the founder's architectural question)

**Claim: "structured knowledge retrieval has been built, but ALOA/ARIA chat still assembles its own prompt and is not connected to it." VERDICT: CONFIRMED — with a sharper, newly-discovered fact: a wiring attempt exists and is inert dead code.** [C]

1. `AloaChat.tsx:253-271` fetches `api.knowledgeSystem.getAgentKnowledge` (agentKey `aloa`/`aria`, maxItems 8) and passes it into `capturedAiContext.knowledgeContext` (`:2209`). `geminiService.ts` builds `systemInstructionWithKnowledge` at `:500-502` (sendMessage) and `:884-886` (streamMessage) — **but all three outgoing payloads send `stripPII(systemInstruction + researchSuffix)` without it** (`geminiService.ts:665, :733, :997`; verified by grep — the variable is never referenced again). At runtime, structured knowledge never reaches the model.
2. Even if the wire were live, **no firm has any knowledge items**: there is no `createKnowledgeItem` caller anywhere in `src/` or `scripts/`; seeding is a manual admin button (`AgentSystemPanel.tsx:68,110-119`) that creates folders + agent-folder assignments but **no items**. `getAgentKnowledge` returns `rendered: null` for every firm in practice.
3. `runDraftingPipeline` (the only consumer of the structured retrieval server-side) is called **only** from the Settings test runner (`AgentSystemPanel.tsx:75`). DraftPro still calls `aiService.streamDraft` directly (`DraftProEditor.tsx:712,1571`; packet pre-draft `AloaChat.tsx:952`) — the Phase 3 "overlay rewire pending" note still stands.
4. Ask's actual grounding today: regex-gated firm-memory RAG (`brainService.ts:103-105` — snippets labelled `[From: title (sourceType)]` only, no authority/jurisdiction/conflict/sanitisation) + the Rules & Forms corpus (well-labelled, verification-status-bearing) + prompt exhortations ("NEVER invent rule numbers").

### 4.2 Confirmed defects and weaknesses (Ask)

| Sev | Finding | Evidence |
|---|---|---|
| Critical | **Structured knowledge injection is dead code** (built, fetched, discarded) | `geminiService.ts:500-502,884-886` vs `:665,:733,:997` |
| Critical | **Prompt-injection surface in live chat**: memory-RAG text, entity JSON, and fetched web content enter the prompt with no sanitiser and no reference-data envelope — the exact surface the (unused) `sanitiseReferenceData`/`KNOWLEDGE_DIRECTIVE` was built to close | `brainService.ts:103-105`, `AgencyHub.ts:284-306`, `AloaChat.tsx:2407-2445` |
| High | **Entire conversation history (≤500 msgs) sent untruncated on every turn**; truncation exists only on the failure path (last 6 msgs) | `AloaChat.tsx:2154,2225`, `:2698-2712` |
| High | **Citation trust is advisory**: `verify_citation` runs a harness with no corpus backend (honest `UNVERIFIABLE`), tool use is model-discretionary; invented citations are only flagged post-hoc by heuristics | `verificationHarness.ts` header, `AloaChat.tsx:1268-1290`, `:2620-2650` |
| High | **BYO key still browser-resident, with a legacy localStorage fallback** (XSS-exfiltratable); browser-direct Google calls remain the primary path for own-key users | `aiUtils.ts:405-432`, `aiTransport.ts:51-63` |
| High | **No intent classification stage** — explain/research/draft discrimination is regexes + tool descriptions; the real classifier exists only inside the unreachable pipeline | `AloaChat.tsx:2448-2453`, `intentGate.ts:154-233`, `draftingPipeline.ts` |
| High | **Knowledge corpus has no population path** (see 4.1.2) | repo-wide grep |
| Medium | **`stripPII()` applied to the whole system instruction** — mutates emails/phones inside reference data and onboarding copy instead of only user content | `geminiService.ts:665,:733,:997` |
| Medium | **Dual model registries**: server `convex/aiModels.ts` (QUALITY/BACKGROUND) vs frontend `AI_CONFIG` with a `gemini-4-hydrogen` pro tier and a 5-model fallback ladder — "KEEP THE TWO IN SYNC" is a comment, not a mechanism; chat also ignores the agent directory's per-firm disable | `aiModels.ts:25,:32`, `aiUtils.ts:31-77`, `aiProvider.ts:104-121`, `agentExecution.ts:73-92` |
| Medium | **Orphaned/duplicated prompt assets**: editing `ai/prompts/05-precision-protocol.md` or `03-identity-guardrail.md` changes nothing (live text lives in `aloaPrompts.ts`) | `loadPrompts.ts:14-27`, `registry.ts:50` |
| Medium | **Retrieval gates are regexes**: a procedural question phrased without the keyword list silently skips grounding and the model answers from parameters [H for real-world frequency] | `AloaChat.tsx:2285,2312` |
| Low | The dead `getAgentKnowledge` useQuery re-runs on every render of every chat view — recurring cost for a discarded value | `AloaChat.tsx:253-271` |

### 4.3 What already works well (retain) [C]

Truthful tool-status labels (§1.2); the Rules & Forms retrieval labels with verification/currency vocab and honest empty-corpus disclosure (`AloaChat.tsx:2341-2402`); trust chrome incl. fallback disclosure (`:4252-4284`); the lean-retry degradation ladder; R16/SEC-4 server-side identity and firm checks on conversation reads/writes (`myFunctions.ts:8715-8833`); `convex/ai.ts` proxy hygiene (session auth, 30/min rate limit, 6 MB cap, key in header, `ai.ts:94-235`) and its streaming twin (`http.ts:99-255`).

---

## 5. ALOA VOX — FINDINGS

| Sev | Finding | Evidence |
|---|---|---|
| High | **Orphaned captures/sessions are never finalised.** If the browser/WebView dies mid-recording (lock screen, call, battery — the normal courtroom condition), audio segments keep uploading on next launch but nothing ever finalises: the row is stuck `recording` forever, `loadSession` mislabels it "Offline — saved on this device…", and there is no UI or cron path to recover the transcript from the stored audio. The finalize condition requires a `segmentCount` only `closeCapture` sets. | `audioQueue.ts:551-557`, `useVoxSession.ts:198-231`, `useQuickCapture.ts:589-595` |
| High | **visibilitychange conflict**: `micStream.forceRelease()` fires exactly when `useVoxSession` tries to auto-pause on hide; resume can restart on an ended track. Court-session recording into a locked phone is a core use case. | `micStream.ts:200-207` vs `useVoxSession.ts:160-173` |
| High | **Upload slicer allocates the whole file in memory** (full-length Float32 + 16 kHz copy; 2 h cap ≈ up to ~1.9 GB before slicing) — a 30–60 min phone recording can OOM the Android WebView. | `audioSlicer.ts:69-109` |
| Medium | **Ask Vox retrieval is keyword full-text only** (punctuation-stripped 12-word search, no semantic fallback) — paraphrased questions miss; contrast the embeddings infrastructure that already exists in the repo. | `voxSessions.ts:1063-1068`, `voiceCapture.ts` search internals |
| Medium | **Stale entitlement copy**: server message says "Growth plan and above" while the gate is Pro; the upsell modal (correct) contradicts the toast. | `voiceCapture.ts:1731-1732` vs `tierLimits.ts:92-96`, `BottomNav.tsx:190` |
| Medium | Session-readiness poll has no miss cap (quick capture caps at 3); permanent finalize failures can tick forever. | `useVoxSession.ts:216-230` |
| Medium | Elapsed timer silently caps at 600 s ("9:59" frozen); VoxTrigger exposes no cancel although the hook has one. | `useStreamingVox.ts:523-525`, `VoxTrigger.tsx:105-114` |
| Low | Personal Dictionary never reaches Whisper/Gemini transcription prompts (only the LLM cleanup passes) — the "recognition stabilises" promise is half-true. | `voiceCapture.ts:2043-2045` vs `:1568` |
| Low | `captureSource: "system_audio"` enum with no producer (no `getDisplayMedia` anywhere); duplicated hardcoded Convex URL fallbacks; four pre-`useStreamingVox` batch-dictation engines duplicate its batch half. | `voxSessions.ts:568`, `voiceCaptureService.ts:27-31`, `NoteEditor.tsx:160-455` et al. |
| Note | **No PII redaction in the voice pipeline** — verbatim transcription is an evidentiary-integrity design decision; flag for NDPA review in Phase V, not a bug. | `voiceCapture.ts` prompts |

**Keep and improve (not duplicate)** [C]: the offline-first segment pipeline (IndexedDB-before-network, idempotent replay, dead-lettering); the Nigerian STT biasing + anti-hallucination stack; Mode B synthesis + grounded Ask Vox; the `useStreamingVox` two-stage engine (consolidate the four older engines onto it); the Court⇄Vox bridge and provenance fields.

---

## 6. ALOA COURT — FINDINGS

Court Mode is genuinely specialised as a **courtroom scribe** — but the litigation intelligence the codebase advertises is **dead code**, and the litigation data a lawyer most needs is on a different screen. [C]

| Sev | Finding | Evidence |
|---|---|---|
| High | **Blueprint legal engines are dead code in production**: `courtRules.ts` (SC O.4 R.15 filing ladder), `frep.ts`, `enforcement.ts` (garnishee/FiFa/committal), `affidavits.ts`, `ethics.ts` have zero production consumers — only tests. `ASSISTANT_ENGINE_ACCESS` registers them for ALOA but no prompt/tool/UI reads the map — governance is aspirational, not a live contract. | grep; `loadPrompts.ts:103-128`; `legalRuleEngines.test.ts:14` |
| High | **Specialisation is fragmented across four surfaces**: the respondent's CPR response clock (computed in `DocumentDetailView.tsx:329-494` after a service event) is invisible in the Court pane; "my court dates" is computed twice with different rules (Ask dashboard context vs Court diary). A lawyer in Court Mode cannot see the single most litigation-relevant fact the app can compute. | `DocumentDetailView.tsx:329-494`, `AgencyHub.ts:113-118` vs `courtModeUtils.ts:390-454` |
| Medium | **`isCourtEvent` regex classifier** drops events whose titles lack court keywords (e.g. "Case Management Conference") and false-positives on meetings titled "…at court"; the typed event canonicalisation already used on the write path exists. | `courtModeUtils.ts:50-54,1015-1036` |
| Medium | **No sitting-date field in the outcome composer** — recording yesterday's outcome a day late stamps the wrong jacket date and order `madeOn`. | `useOutcomeSave.ts:101,153` |
| Medium | **"No LLM anywhere" header is now false** (ROUND 25 cleanup pass) — doc drift that misleads AI-surface audits. | `AloaCourtMode.tsx:3-6` vs `useCourtDictation.ts:108-113` |
| Medium | `assessNextDate` clash math mixes Lagos day-keys with device-local times [H — needs a runtime TZ check]. | `courtModeUtils.ts:550-567` |
| Low | `onOpenInVox` sets `courtHandoff` twice (first call dead); SC filing windows absent from `CPR_WINDOWS`; reserved diary badge renders nothing. | `AloaPanel.tsx:467-468`, `cprWindows.ts:79-170`, `DiaryView.tsx:57-62` |

**Verified-vs-AI separation** [C] is strong in both directions: Court's deterministic layer never asserts beyond the record ("representation unrecorded", "never claims a court will not sit"), and Ask's generative layer carries non-dismissible Review-Required chrome — but neither pane *labels the boundary* visibly to the user; the boundary is only legible by reading tooltips.

---

## 7. UI/UX DEFICIENCIES (cross-mode)

| Sev | Finding | Evidence |
|---|---|---|
| Critical | Message action chips (Copy/Regenerate/Save/Edit/Research/Draft) are ~20 px tall — far under the repo's own 44 px `.touch-target` standard; unusable on touch. | `AloaChat.tsx:4484-4586`, `index.css:1535-1536` |
| Critical | No `aria-live`/`aria-busy` on the processing pill, streaming cursor or thread — screen readers get zero feedback during generation. | `AloaChat.tsx:4684-4711` |
| Critical | Timeout copy says 15 s; reality is 120 s (see F6). | `aiRequestQueue.ts:163` vs `:34` |
| High | Edit-and-resend focuses a selector that matches the composer's *input* attribute but the composer is a `<textarea>` — focus restore silently fails. | `AloaChat.tsx:4553-4554` |
| High | Offline banner promises "sends when you're back online" but send is hard-disabled — there is no outbox. | `AloaChat.tsx:4905-4908,4976` |
| High | **Court dictation drafts live in localStorage with a silent 7-day expiry** — legal work product vanishes without warning. | `courtDrafts.ts:25,70` |
| High | History has no search / rename / archive; list caps at 100; mobile switching cost is a full-screen overlay; demo user never sees history. | `ConversationList.tsx:1-48`, `myFunctions.ts:8715-8736` |
| High | Enter-to-send contract diverges (Ask: desktop-only; Research: always). | `AloaChat.tsx:4978` vs `ResearchChat.tsx:401` |
| Medium | No fenced-code handling in the markdown pipeline; raw `<`/`>` deliberately pass through — code/JSON answers render mangled. | `markdownUtils.ts:3-183` |
| Medium | Rogue Google-palette hex values in legal-task rows bypass the accent-skin/OLED system; AloaChat is raw-pair heavy (70 `bg-slate-*` literals vs 10 token classes). | `markdownUtils.ts:84-107` |
| Medium | No timestamps on AI-variant messages (chronology matters in legal advice). | `MessageThread.tsx:555` |
| Medium | History-load shows no indicator (greeting flashes); insight detail panel lacks trap/Escape; `errorDetails` UI is dead code; attachment grid duplicated because AloaChat strips it from the unified payload; no paste-image support; no composer mic (by design, but the affordance asymmetry is felt). | `AloaChat.tsx:643-693,4723-4865,322,3106-3113,4364-4388` |
| Low | `isShifted` reads `window.innerWidth` non-reactively; `useFocusTrap` auto-focus timer cleanup dead; Vox prefs exported from a component file; armed-draft-tab no-op branch kept for compatibility. | `AloaPanel.tsx:106`, `useFocusTrap.ts:43-49`, `AloaPanel.tsx:30`, `AloaChat.tsx:2935-2966` |

**Positive** [C]: z-index governance fully compliant; focus trap/restore on panel close; Escape busy-guard; one accessible name per FAB state; Court moves focus to the view heading on navigation; reduced-motion honoured; rounded/text ratchets respected.

---

## 8. SECURITY, PRIVACY AND TENANT-ISOLATION CONSIDERATIONS

**Confirmed good** [C]: conversation reads/writes are session-authenticated and firm-checked with fail-closed ownership (`myFunctions.ts:8715-8833`, the SEC-4/Round-8 retrofits); `convex/ai.ts` + `/ai/stream` never expose the firm key (server-side resolution, key in header, rate limits, payload caps); voice endpoints re-check entitlement per action and rate-limit per user; `aloaMessages` no longer echo into the admin feedback inbox (privacy fix recorded at `myFunctions.ts:8826-8829`); voice audio has a retention sweep and tombstoned deletion.

**Confirmed gaps** [C]: BYO key with legacy localStorage persistence (`aiUtils.ts:405-432`) — XSS-exfiltratable key material on the primary chat path for own-key users; `saveAloaMessage` accepts `message: v.any()` (no server-side shape validation; repo-wide `schemaValidation: false`); the `/ai/stream` + `ai.generateContent` still accept caller-supplied `apiKey` (documented BYO-only, but it is an accepted input on an authed route); `aiAudit` covers chat only — Vox's LLM cleanup and Research outputs are unaudited AI output contrary to `aiAudit.ts`'s own stated scope; voice transcripts/audio leave to third-party providers verbatim (evidentiary-integrity design, but an NDPA storage-limitation item for Phase V review).

**Hypotheses** [H]: legacy localStorage key migration path may silently re-persist keys deleted by users; fetched web content (CORS proxies) could be an SSRF-ish exfil channel for prompt content (needs a policy decision, not just code).

---

## 9. RECOMMENDED IMPROVEMENTS, RANKED

**Critical (fix first — reliability)**
1. Persist a turn-level lifecycle (`queued/processing/streaming/completed/failed/cancelled`) and make every visual state derive from it (§3.2, §3.4).
2. Make the message list reactive (`useQuery` on `aloaMessages` by conversation) and refetch on generation completion.
3. Persist error cards, empty-response cards and partial text on abort — never leave an unanswered turn without an honest record.
4. Stop wiping partial streamed text on fallback; keep and mark it.
5. Await (or make atomic) the user-message save before generation starts; save user+assistant turns idempotently (same `turnId` on retry).

**High (Ask intelligence and consistency)**
6. Send the already-built `systemInstructionWithKnowledge` (or fold `knowledgeContext` into the instruction argument) — two-line class of fix, largest single quality lever.
7. Give the knowledge corpus a population path (createKnowledgeItem UI/import + admin approve flow already exists) and a topicHint from the current turn.
8. Introduce an explicit intent router (chat / research / draft) that drives retrieval gates AND event-driven progress labels (extend the existing truthful tool-label pattern to retrieval stages); kill the regex gates as the only mechanism.
9. Budget the conversation payload (cap + summarise overflow) instead of sending up to 500 untruncated messages.
10. Unify the model registries; respect the agent directory's per-firm disable in chat.

**High (mode-specific)**
11. Vox: orphan-finalize sweep (cron or drain-condition fix) + resume UX; fix the visibilitychange/pause conflict; stream-slice uploads instead of whole-file arrays.
12. Court: surface the CPR response clock + order deadlines inside the matter briefing; expose the five dead legal engines as deterministic tools beside `run_legal_compliance_check` (ASSISTANT_ENGINE_ACCESS becomes the live contract).
13. Move Court dictation drafts to Convex (or warn + extend TTL) — legal work product must not 7-day-expire silently.
14. a11y + touch: aria-live on processing, 44 px action targets, fix edit-resend focus, fix the 15 s/120 s copy, render pendingQueueCount.

**Medium / Low**: markdown fenced-code handler + token palette; history search/rename/archive + remove the 500/100 caps; timestamps on AI messages; dictionary → STT prompts; Ask Vox semantic fallback; consolidate the four dictation engines onto `useStreamingVox`; stale copy fixes (Growth→Pro, "No LLM anywhere"); sitting-date field in Court composer; typed event classification for the diary; dead-code removal (`errorDetails` UI, `pendingQueueCount` orphan, vestigial speechSynthesis paths).

---

## 10. PROPOSED IMPLEMENTATION PHASES

Matching the founder's sequencing — reliability first, then Ask intelligence, then Vox, then Court, then cross-mode consistency. Each phase is independently shippable and reversible.

- **Phase R — Conversation reliability (highest value; additive only).**
  - DB: `aloaMessages` + optional `status`, `statusUpdatedAt`, `turnId` (additive; no migration needed with `schemaValidation:false`, but a one-time backfill internal function for old rows → `completed`).
  - Code: a conversation-scoped message store (module singleton) that owns optimistic state + generation; reactive `useQuery` for history; persist-on-transition; persist failures/partials; idempotent retry; render `pendingQueueCount`; timeout copy templated from the real value; conversation-switch reload fix.
  - Tests: lifecycle unit tests (each state transition), a remount-during-stream test (simulate unmount + remount → response must appear without manual navigation), save-failure test (mutation rejects → honest failed state, no silent loss), >500-message truncation test, retry idempotency test, conversation-switch-while-busy test.
  - Rollback: revert the store; the additive schema fields can remain.
- **Phase A — Ask intelligence and interaction.** Wire knowledgeContext (dead-code fix) → population path (folder/item management UI in the existing Settings panel) → intent router + event-driven progress → payload budgeting → citation-verification backend decision → registry unification → sanitise reference data / scope stripPII to user content → markdown + a11y + history search. Tests: golden-set eval run (`npm run eval:agent-system`), injection-red-team unit tests, retrieval-gate regression tests, renderer snapshot tests.
- **Phase V — Vox reliability.** Orphan-finalize sweep + resume; visibilitychange pause fix; streaming slicer; dictionary→STT; Ask Vox semantic fallback; stale copy; consolidate dictation engines. Tests: queue-drain finalize matrix, slicer memory benchmark, resume-after-hide integration test.
- **Phase C — Court depth.** Briefing response-clock chip (read-only, reuses computed deadlines); engines-as-tools via ASSISTANT_ENGINE_ACCESS; typed diary classification; sitting-date field; verified-layer ribbon. Tests: extend `legalRuleEngines` consumer pins; tool-registration test asserting the map is actually consumed; diary-classification matrix test.
- **Phase X — Cross-mode consistency.** Extract `assistant/core` (one persistence adapter, one phase vocabulary, one error taxonomy, one audit hook wired into Vox cleanup + Research); one `openDraftSession()` helper (5 duplicated sites); shared `sendOnEnter` policy. Tests: audit-coverage test (every AI output path writes aiAudit), duplication-gate (grep-based, mirroring the repo's sole-writer guard style).

---

## 11. FILES, FUNCTIONS AND DB CHANGES LIKELY INVOLVED

- **Frontend**: `src/components/aloa/AloaChat.tsx` (the monolith — Phase R/A centre of gravity), `AloaPanel.tsx`, `AloaFAB.tsx`, `ConversationList.tsx`, `TrustSignals.tsx`, `utils/markdownUtils.ts`, `services/geminiService.ts`, `services/aiProvider.ts`/`aiTransport.ts`, `utils/aiUtils.ts`, `utils/intentGate.ts`, `services/brainService.ts`, `ui/AutoExpandingChatInput.tsx`, `messaging/MessageThread.tsx`.
- **Vox**: `src/services/voice/audioQueue.ts`, `audioRecorder.ts`, `micStream.ts`, `audioSlicer.ts`, `webmToWav.ts`, `src/hooks/useQuickCapture.ts`, `useVoxSession.ts`, `useStreamingVox.ts`, `useCourtDictation.ts`, `src/components/quickcapture/*`.
- **Court**: `src/components/aloa/AloaCourtMode.tsx`, `court/*`, `courtModeUtils.ts`, `useOutcomeSave.ts`, `src/legal/{courtRules,frep,enforcement,affidavits,ethics,complianceGate,cprWindows}.ts`, `src/constants/loadPrompts.ts`.
- **Backend**: `convex/myFunctions.ts` (conversation functions), `convex/ai.ts`, `convex/http.ts` (/ai/stream), `convex/aiModels.ts`, `convex/knowledgeSystem.ts`, `convex/agentExecution.ts`, `convex/voiceCapture.ts`, `convex/voxSessions.ts`, `convex/aiAudit.ts`, `convex/crons.ts` (new sweep), `convex/schema.ts` (additive fields only).
- **New shared module (Phase X)**: `src/assistant/core/*` (persistence adapter, lifecycle states, error taxonomy, audit hook) — extraction, not rewrite; `MessageThread`, `AutoExpandingChatInput`, `Z_CLASS`, `AccentThemeContext`, `assistantIdentity` stay as-is (they are the healthy spine).

---

## 12. RISKS, DEPENDENCIES AND ROLLBACK

- **Phase R touches the live conversation path.** Mitigation: the state machine is additive (old rows backfilled to `completed`); the reactive subscription and the store land behind the existing remount guards; ship behind a single feature constant so the legacy one-shot path can be restored by revert. Biggest risk is a new render-loop through `useQuery` on a 500-row list — mitigate with pagination in the same phase.
- **Knowledge wiring (two-line fix) changes model behaviour for every firm the moment it goes live — but no firm has items yet**, so the effective change is zero until the population path ships; ship both together to avoid a silent no-op.
- **Intent router** must not become a new silent failure surface: default to the current behaviour when classification is unsure, and never block a send on a classification miss.
- **Vox orphan sweep** writes to sessions possibly being actively uploaded from another device — the sweep must respect the existing purge guard and idempotency keys.
- **Engines-as-tools (Court)** are deterministic and already tested; risk is tool-overload of the model's tool list — register lazily via the intent router rather than always-on.
- **Cross-mode consolidation** is the riskiest refactor (three persistence systems); do it last, per-mode, with the audit hook as the first shared piece.
- **Compliance**: no data leaves the tenant boundary in any phase; the NDPA items (voice PII policy, audit coverage) are decision points for the founder, not silent code changes.

---

## COMPLIANCE WITH THE PHASE-0 GATES

No code, schema, prompt, component or backend function was modified. No migration was run. No infrastructure was installed. No functionality was removed. Nothing was deployed. This report is the only artefact; the implementation briefs for Ask, Vox and Court should be drafted against §10 after review and approval.
