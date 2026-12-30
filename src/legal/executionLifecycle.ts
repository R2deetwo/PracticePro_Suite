/**
 * src/legal/executionLifecycle.ts — Stage-Separated Execution & Recovery
 * Ledger for ALOA™ (Part X).
 *
 * Solves the false-failure / duplicate-retry defect by separating the 5
 * independent stages of every drafting/packet operation:
 *   1. generation      (pending | running | succeeded | failed)
 *   2. validation      (pending | passed | review | blocked | skipped)
 *   3. persistence     (pending | saved | failed)
 *   4. editorDelivery  (pending | opened | blocked_popup | failed)
 *   5. acknowledgement (pending | delivered | interrupted)
 *
 * Crucially:
 *   - Once `persistence === 'saved'` with a `draftKey`, a subsequent chat
 *     stream timeout, network blip, or popup block NEVER turns into a
 *     false "generation failed" error card or triggers duplicate generation.
 *   - Retrying an operation inspects `determineRecoveryAction(op)` and
 *     resumes ONLY the failed/incomplete stage (e.g., `reopen_editor` or
 *     `recover_saved_acknowledgement`).
 *
 * Pure TypeScript — zero Convex/React imports; persists safely in
 * localStorage under `pp:aloa:ops:v1`.
 */

export type GenerationStage = 'pending' | 'running' | 'succeeded' | 'failed';
export type ValidationStage = 'pending' | 'passed' | 'review' | 'blocked' | 'skipped';
export type PersistenceStage = 'pending' | 'saved' | 'failed';
export type EditorDeliveryStage = 'pending' | 'opened' | 'blocked_popup' | 'failed';
export type AcknowledgementStage = 'pending' | 'delivered' | 'interrupted';

export interface AloaOperationRecord {
  operationId: string;
  firmId: string;
  userId?: string;
  conversationId?: string | null;
  matterId?: string | null;
  requestedTitle: string;
  draftKey?: string | null;
  draftUrl?: string | null;
  documentId?: string | null;
  packetJobId?: string | null;
  generation: GenerationStage;
  validation: ValidationStage;
  persistence: PersistenceStage;
  editorDelivery: EditorDeliveryStage;
  acknowledgement: AcknowledgementStage;
  lastError?: string | null;
  startedAt: number;
  updatedAt: number;
  completedAt?: number | null;
}

export type RecoveryActionKind =
  | 'already_complete'
  | 'reopen_editor'
  | 'recover_acknowledgement'
  | 'retry_persistence'
  | 'regenerate';

export interface RecoveryDecision {
  action: RecoveryActionKind;
  isFalseFailurePrevented: boolean;
  userMessage: string;
  allowRegenerate: boolean;
}

export function createOperationRecord(input: {
  operationId: string;
  firmId: string;
  userId?: string;
  conversationId?: string | null;
  matterId?: string | null;
  requestedTitle: string;
}): AloaOperationRecord {
  const now = Date.now();
  return {
    operationId: input.operationId,
    firmId: input.firmId,
    userId: input.userId,
    conversationId: input.conversationId ?? null,
    matterId: input.matterId ?? null,
    requestedTitle: input.requestedTitle,
    generation: 'running',
    validation: 'pending',
    persistence: 'pending',
    editorDelivery: 'pending',
    acknowledgement: 'pending',
    startedAt: now,
    updatedAt: now,
    completedAt: null,
  };
}

export function markOperationPersisted(
  op: AloaOperationRecord,
  data: { draftKey: string; draftUrl?: string | null; documentId?: string | null; validation?: ValidationStage },
): AloaOperationRecord {
  const now = Date.now();
  return {
    ...op,
    generation: 'succeeded',
    validation: data.validation ?? (op.validation === 'pending' ? 'passed' : op.validation),
    persistence: 'saved',
    draftKey: data.draftKey,
    draftUrl: data.draftUrl ?? op.draftUrl ?? null,
    documentId: data.documentId ?? op.documentId ?? null,
    updatedAt: now,
  };
}

/**
 * PHASE F (lifecycle correction): a drafting session that carries only a
 * PROMPT is not a generated document.
 *
 * `start_drafting` used to call `markOperationPersisted`, which sets
 * `generation: 'succeeded'` and defaults `validation: 'passed'` — so opening an
 * empty editor tab was recorded as a generated, validated document. The two
 * events are now separate:
 *
 *   • this function  — the SESSION exists and the prompt is saved; generation
 *     has NOT run and validation has NOT passed;
 *   • `markOperationPersisted` — reserved for a real generated draft that was
 *     saved, which is the only thing that may claim generation succeeded.
 *
 * Recovery reads `generation` to decide whether to regenerate: a prompt-only
 * session stays `'pending'`, so it is re-run rather than treated as done.
 */
export function markOperationSessionPrepared(
  op: AloaOperationRecord,
  data: { draftKey: string; draftUrl?: string | null },
): AloaOperationRecord {
  return {
    ...op,
    // The document does not exist yet — neither of these may claim otherwise.
    generation: 'pending',
    validation: 'pending',
    persistence: 'saved',
    draftKey: data.draftKey,
    draftUrl: data.draftUrl ?? op.draftUrl ?? null,
    updatedAt: Date.now(),
  };
}

export function markOperationEditorDelivery(
  op: AloaOperationRecord,
  status: EditorDeliveryStage,
  error?: string | null,
): AloaOperationRecord {
  const now = Date.now();
  return {
    ...op,
    editorDelivery: status,
    lastError: error ?? op.lastError ?? null,
    updatedAt: now,
    completedAt: status === 'opened' && op.persistence === 'saved' ? now : op.completedAt ?? null,
  };
}

export function markOperationAcknowledgement(
  op: AloaOperationRecord,
  status: AcknowledgementStage,
  error?: string | null,
): AloaOperationRecord {
  const now = Date.now();
  return {
    ...op,
    acknowledgement: status,
    lastError: error ?? op.lastError ?? null,
    updatedAt: now,
    completedAt: status === 'delivered' && op.persistence === 'saved' ? now : op.completedAt ?? null,
  };
}

/**
 * Determines the honest status and safe recovery route when an error,
 * timeout, popup block, or page refresh interrupts a turn.
 */
export function determineRecoveryAction(op: AloaOperationRecord): RecoveryDecision {
  if (op.persistence === 'saved' && op.draftKey) {
    if (op.editorDelivery === 'opened' && op.acknowledgement === 'delivered') {
      return {
        action: 'already_complete',
        isFalseFailurePrevented: true,
        userMessage: `"${op.requestedTitle}" was already saved and opened in DraftPro.`,
        allowRegenerate: false,
      };
    }
    if (op.editorDelivery === 'blocked_popup' || op.editorDelivery === 'failed' || op.editorDelivery === 'pending') {
      return {
        action: 'reopen_editor',
        isFalseFailurePrevented: true,
        userMessage: `"${op.requestedTitle}" is safely saved, but DraftPro did not open automatically. Click Open DraftPro to open it without regenerating.`,
        allowRegenerate: false,
      };
    }
    return {
      action: 'recover_acknowledgement',
      isFalseFailurePrevented: true,
      userMessage: `"${op.requestedTitle}" was saved and opened in DraftPro (only the chat reply was interrupted).`,
      allowRegenerate: false,
    };
  }

  if (op.generation === 'succeeded' && op.persistence === 'failed') {
    return {
      action: 'retry_persistence',
      isFalseFailurePrevented: false,
      userMessage: `"${op.requestedTitle}" was generated, but saving failed and is not yet safely persisted. Retry saving.`,
      allowRegenerate: false,
    };
  }

  return {
    action: 'regenerate',
    isFalseFailurePrevented: false,
    userMessage: `Generation for "${op.requestedTitle}" did not complete. Retry to generate it cleanly.`,
    allowRegenerate: true,
  };
}

const OPS_STORAGE_KEY = 'pp:aloa:ops:v1';

export function saveOperationToStore(op: AloaOperationRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(OPS_STORAGE_KEY);
    const list: AloaOperationRecord[] = raw ? JSON.parse(raw) : [];
    const filtered = Array.isArray(list) ? list.filter((item) => item.operationId !== op.operationId) : [];
    filtered.unshift(op);
    localStorage.setItem(OPS_STORAGE_KEY, JSON.stringify(filtered.slice(0, 40)));
  } catch {
    /* ignore storage quota errors */
  }
}

export function listOperationsForConversation(
  conversationId: string | null | undefined,
  firmId: string,
): AloaOperationRecord[] {
  if (!conversationId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OPS_STORAGE_KEY);
    const list: AloaOperationRecord[] = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter((op) => op.firmId === firmId && op.conversationId === conversationId)
      : [];
  } catch {
    return [];
  }
}
