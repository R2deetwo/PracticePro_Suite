# ALOA Pullout First-Screen UX, Live Attention Synchronisation & First-Attempt AI Reliability

**Date:** 2027-01-02  
**Base Commit:** `46826cd` (`main`)  
**Scope:** ALOA pullout initial screen & scroll policy, live task completion synchronisation, and first-attempt AI reliability (no privacy-gateway or unrelated Atrium files modified).

---

## 1. Workstream A — Pullout Initial Screen & Scroll Defect

- **Confirmed Root Cause:**
  1. In `src/components/aloa/AloaChat.tsx`, the empty-state container used `min-h-[50vh] justify-center` with the `buildAloaSuggestions` card list (`askSuggestions`) below the greeting, and `AloaChat.tsx` had a `useLayoutEffect` on `activeConversationId` plus a `ResizeObserver` on `contentWrapperRef` that unconditionally called `pinToBottom('immediate')` / `el.scrollTop = el.scrollHeight` whenever content height changed—pinning an empty/new Ask screen toward the bottom instead of the top.
- **Changes Made (`src/components/aloa/AloaChat.tsx`):**
  1. Added `hasMessagesRef = useRef(displayMessages.length > 0)` and gated both the `activeConversationId` switch `useLayoutEffect` and the `ResizeObserver` `onGrowth` handler so empty/new Ask conversations open and remain at `scrollTop = 0`, while existing conversations still land on the latest message and follow streaming when `isFollowingLatestRef.current` is true.
  2. Removed the `buildAloaSuggestions` import and card grid from the empty state, switched the empty-state wrapper to top-aligned (`items-start text-left pt-2 pb-4`), and preserved the greeting (`"How can I help"`), concise capability line, `Urgent — View`, `Attention — View`, `Briefing Ready`, `Dictate with Vox`, and `Open Court Mode`.

---

## 2. Workstream B — Live Task Completion Synchronisation

- **Confirmed Root Cause:**
  1. `attentionCentre.ts` (`collectInsights`) matched task-linked `proactive_insights` only on `t?.id === entityId` (omitting `t?._id`) and **never checked `isTaskDone(task.status)`**.
  2. `AloaChat.tsx` and `AloaFAB.tsx` rendered `api.proactive.getInsights` directly without filtering out insights whose linked task was already completed.
  3. `convex/myFunctions.ts` (`updateTaskStatus` and `updateTask`) updated the task's `status` and `completedAt` without dismissing open task-linked `proactive_insights` rows.
- **Changes Made:**
  1. Added `filterLiveInsights(insights, tasks)` in `src/utils/attentionCentre.ts` and applied it in `collectInsights`, `AloaChat.tsx` (`proactiveInsights` memo), and `AloaFAB.tsx` (`criticalCount`). Morning briefings (`category === 'briefing'` / non-task entities) remain preserved as point-in-time snapshots.
  2. Updated `updateTaskStatus` and `updateTask` in `convex/myFunctions.ts` to dismiss un-dismissed `proactive_insights` matching `entityType === 'task'` and `task._id` / `task.id` when transitioning to a done status.

---

## 3. Workstream C — First-Attempt AI Failure Mechanisms & Recovery

- **Confirmed Failure Mechanisms:**
  1. **No mid-stream idle timeout:** `streamMessage` in `src/services/geminiService.ts` cleared `stallTimer` on the first token, allowing a stalled/half-open stream to hang until the 120s `AIRequestQueue` deadline.
  2. **Unflushed final SSE buffer:** When `reader.read()` returned `{ done: true }`, any trailing event in `buffer` without a trailing `\n\n` was discarded.
  3. **Model-ladder partial output contamination:** Falling back to the next model in `modelsToTry` appended its `onChunk` output onto the previous failed model's partial text.
  4. **No bounded automatic recovery for transient failures:** Transient 5xx, 429, network, or mid-stream stall failures surfaced directly as error cards requiring manual Retry, whereas permanent errors (401/403, missing API key, 400 validation, content block, user Stop) lacked unified classification.
- **Changes Made:**
  1. Created `src/utils/aiReliability.ts` with `AiStreamError`, `classifyAiError`, `parseSseBuffer` (LF/CRLF/CR, split chunks, `[DONE]`, final flush), `parseRetryAfterMs`, `computeBackoffMs`, and `executeWithTransientRecovery` (max 2 bounded recoveries within the turn's deadline, never retrying permanent errors or user cancellations).
  2. Updated `streamMessage` in `src/services/geminiService.ts` with `parseSseBuffer`, a 45s mid-stream idle timer, `Retry-After` parsing, `onAttemptReset` before subsequent model-ladder attempts, and `finally` cleanup (`reader.cancel()`, `reader.releaseLock()`, timer/listener disposal).
  3. Updated `src/components/aloa/AloaChat.tsx` to wrap both the initial AI turn and post-tool synthesis (`turnHistory` preserved so side-effecting tools never re-run) in `executeWithTransientRecovery`, surfacing `"Connection interrupted — reconnecting…"` while recovering and preserving partial text honestly on terminal failure.

---

## 4. Verification & Limitations

- **Unit Tests:** `tests/unit/aloaPulloutAndReliability.test.ts`, `aloaPhaseRReliability.test.ts`, `aloaSendIntegrity.test.ts`, `attentionCentre.test.ts`, `attentionAssistantTool.test.ts`, `aloaHandoffAndSuggestions.test.ts` — **6 files, 87/87 passed**.
- **TypeScript & Build:** Verified via `tsc -p convex --noEmit`, `tsc --noEmit`, and `vite build`.
- **Limitations:** Live browser/staging E2E and remote `git push` could not run from this local Windows environment because the provided GitHub PATs returned `401` / `403` against `R2deetwo/PracticePro_Suite`.
