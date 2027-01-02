/**
 * ROUND 2 — Workstream D3: the sanctioned client family for fees.
 * ─────────────────────────────────────────────────────────────────────────
 * The single sanctioned client entry points to the fee lifecycle (the D2
 * pattern applied to the money domain):
 *
 *   useFeeTemplates        — the firm's schedule (active first, name order);
 *   useSaveFeeTemplate     — author/update a template (naira → INTEGER KOBO
 *                          via toKobo BEFORE submit — the client is the only
 *                          place naira exists; the wire carries kobo);
 *   useSetFeeTemplateActive— soft-disable/enable (never a hard delete);
 *   useFeeEntriesForMatter — the matter's fee record (visibility-filtered,
 *                          newest-incurred first, the overflow marker);
 *   useRecordFeeEntry      — record a fee (kobo on the wire, idempotent).
 *
 * MONEY DISCIPLINE: naira NEVER travels. Every amount is converted with
 * toKobo (src/utils/money.ts) on this side of the wire and validated as an
 * integer on the server — a float can never land. Nothing here creates an
 * invoice or touches a ledger: fees are records.
 */
import { useCallback } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from "../contexts/AuthContext";
import { useOfflineQueue, getPendingQueueSnapshot } from './useOfflineQueue';
import { findPendingCreateDependency } from '../services/offline/syncPolicy';
import { useUI } from '../contexts/UIContext';
import { toKobo } from "../utils/money";

export type FeeKind = "professional_fee" | "disbursement";
export type FeeBillingTiming = "standard" | "pre_appearance" | "post_appearance";

// ─── The reads ──────────────────────────────────────────────────────────────

export interface FeeTemplateRow {
  _id: string;
  name?: string | null;
  category?: string | null;
  feeKind?: FeeKind | null;
  billingTiming?: FeeBillingTiming | null;
  amountKobo?: number | null;
  description?: string | null;
  isActive?: boolean | null;
  createdByName?: string | null;
  [key: string]: unknown;
}

export interface FeeEntryRow {
  _id: string;
  matterId?: string | null;
  templateId?: string | null;
  label?: string | null;
  amountKobo?: number | null;
  incurredOn?: string | null;
  paidOn?: string | null;
  notes?: string | null;
  feeKind?: FeeKind | null;
  billingTiming?: FeeBillingTiming | null;
  requiresPreAppearance?: boolean | null;
  recordedByName?: string | null;
  createdAt?: string | null;
  // ── Settlement + portal proof (2026-12-16, owner brief §4.4/4.5) ──
  paidVia?: "manual" | "portal_proof" | null;
  paymentProofStatus?: "submitted" | "validated" | "rejected" | null;
  paymentProofFileName?: string | null;
  paymentProofNote?: string | null;
  paymentProofSubmittedByName?: string | null;
  paymentProofSubmittedAt?: string | null;
  paymentProofValidatedByName?: string | null;
  paymentProofValidatedAt?: string | null;
  lastReminderAt?: string | null;
  reminderCount?: number | null;
  [key: string]: unknown;
}

// ─── The portal read (client-side family, same sanctioned consumer) ─────────

export interface ClientPortalFeeRow {
  _id: string;
  label: string;
  amountKobo: number;
  incurredOn: string | null;
  paidOn: string | null;
  paidVia: string | null;
  feeKind: string | null;
  billingTiming: string | null;
  requiresPreAppearance: boolean;
  matter: { id: string; title: string; stage: string; status: string; nextAdjournedDate: string | null } | null;
  paymentProofStatus: "submitted" | "validated" | "rejected" | null;
  paymentProofFileName: string | null;
  paymentProofNote: string | null;
  paymentProofSubmittedAt: string | null;
  paymentProofValidatedAt: string | null;
}

export function useFeeTemplates() {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const isDemo = currentUser?.email === "demo@demo.invalid";
  const queryable = Boolean(firmId) && !isDemo;

  const data = useQuery(
    api.fees.listFeeTemplates,
    queryable ? { firmId, sessionToken: bearerToken ?? undefined } : "skip"
  ) as { templates: FeeTemplateRow[]; overflow: boolean } | undefined;

  return {
    templates: data?.templates ?? [],
    overflow: data?.overflow ?? false,
    isLoading: data === undefined && queryable,
  };
}

export function useFeeEntriesForMatter(matterId: string | null | undefined) {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const isDemo = currentUser?.email === "demo@demo.invalid";
  const queryable = Boolean(firmId && matterId) && !isDemo;

  const data = useQuery(
    api.fees.getFeeEntriesForMatter,
    queryable ? { firmId, matterId: String(matterId), sessionToken: bearerToken ?? undefined } : "skip"
  ) as { entries: FeeEntryRow[]; overflow: boolean } | undefined;

  return {
    entries: data?.entries ?? [],
    overflow: data?.overflow ?? false,
    isLoading: data === undefined && queryable,
  };
}

// ─── The writes ─────────────────────────────────────────────────────────────

export type SaveFeeTemplateInput = {
  /** When given, the EXISTING template is updated (firm-owned only). */
  templateId?: string;
  name: string;
  category?: string;
  feeKind?: FeeKind;
  billingTiming?: FeeBillingTiming;
  /** NAIRA — converted to integer kobo with toKobo BEFORE submit. */
  amountNaira: number;
  description?: string;
};

export function useSaveFeeTemplate() {
  const saveFeeTemplateMutation = useMutation(api.fees.saveFeeTemplate);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: SaveFeeTemplateInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to manage your firm's fee templates.");
      }
      return saveFeeTemplateMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        templateId: args.templateId,
        name: args.name,
        category: args.category,
        feeKind: args.feeKind,
        billingTiming: args.billingTiming,
        // The kobo discipline, client side: naira never travels.
        amountKobo: toKobo(args.amountNaira),
        description: args.description,
      } as any);
    },
    [saveFeeTemplateMutation, currentUser, bearerToken]
  );
}

export function useSetFeeTemplateActive() {
  const setFeeTemplateActiveMutation = useMutation(api.fees.setFeeTemplateActive);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: { templateId: string; isActive: boolean }) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to manage your firm's fee templates.");
      }
      return setFeeTemplateActiveMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        templateId: args.templateId,
        isActive: args.isActive,
      } as any);
    },
    [setFeeTemplateActiveMutation, currentUser, bearerToken]
  );
}

export type RecordFeeEntryInput = {
  matterId: string;
  /** The template this entry came from (same firm). */
  templateId?: string;
  /** What the fee was — required. */
  label: string;
  /** NAIRA — converted to integer kobo with toKobo BEFORE submit. */
  amountNaira: number;
  /** YYYY-MM-DD — the day the fee was incurred (today-or-past). */
  incurredOn: string;
  /** YYYY-MM-DD — the day it was paid (today-or-past, ≥ incurredOn). */
  paidOn?: string;
  notes?: string;
  feeKind?: FeeKind;
  billingTiming?: FeeBillingTiming;
  idempotencyKey?: string;
};

export function useRecordFeeEntry() {
  const recordFeeEntryMutation = useMutation(api.fees.recordFeeEntry);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: RecordFeeEntryInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to record fees for your firm.");
      }
      // OFFLINE (Offline-First Part D3/D4): a fee recorded in the field is
      // queued with ONE idempotency key reused across retries (the server dedupes
      // creates on it, so a replay can never double-book); naira → kobo here, as
      // online. It waits for the matter's own create if that is still pending.
      if (!isOnline) {
        const idempotencyKey = args.idempotencyKey ?? crypto.randomUUID();
        queueMutation({
          mutationName: 'recordFeeEntry',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, matterId: args.matterId, templateId: args.templateId,
            label: args.label, amountKobo: toKobo(args.amountNaira), incurredOn: args.incurredOn, paidOn: args.paidOn, notes: args.notes,
            feeKind: args.feeKind, billingTiming: args.billingTiming, idempotencyKey },
          label: `Fee — ${args.label}`,
          idempotencyKey,
          dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table: 'matters', recordId: args.matterId }),
        });
        addToast('Fee saved offline — it will be recorded when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true, idempotencyKey } as any;
      }
      return recordFeeEntryMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        matterId: args.matterId,
        templateId: args.templateId,
        label: args.label,
        // The kobo discipline, client side: naira never travels.
        amountKobo: toKobo(args.amountNaira),
        incurredOn: args.incurredOn,
        paidOn: args.paidOn,
        notes: args.notes,
        feeKind: args.feeKind,
        billingTiming: args.billingTiming,
        idempotencyKey: args.idempotencyKey ?? crypto.randomUUID(),
      } as any);
    },
    [recordFeeEntryMutation, currentUser, bearerToken]
  );
}

// ─── Settlement & portal-proof hooks (2026-12-16, owner brief §4.4/4.5) ─────
// Same sanctioned-family rule: these wrap api.fees and pass the bearer
// session — nothing else in src touches the fee tables directly.

/** The "Mark as paid" action beside "Send payment reminder" on unpaid fees. */
export function useMarkFeeEntryPaid() {
  const markPaidMutation = useMutation(api.fees.markFeeEntryPaid);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: { entryId: string; paidOn?: string; note?: string }) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to manage your firm's fees.");
      }
      // OFFLINE: queued — the server still refuses an already-paid entry at
      // replay, so a reconnect can never settle the same fee twice.
      if (!isOnline) {
        queueMutation({
          mutationName: 'markFeeEntryPaid',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, entryId: args.entryId, paidOn: args.paidOn, note: args.note },
          label: 'Fee marked as paid',
        });
        addToast('Marked as paid — saved offline; it will sync when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true } as any;
      }
      return markPaidMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        entryId: args.entryId,
        paidOn: args.paidOn,
        note: args.note,
      } as any);
    },
    [markPaidMutation, currentUser, bearerToken]
  );
}

export interface FeeReminderOutcome {
  success: boolean;
  deliveredVia: "portal+email" | "email";
  portalMessageSent: boolean;
  portalConversationId?: string | null;
  emailScheduled: boolean;
  hasPortalAccount: boolean;
}

/**
 * useSendFeePaymentReminder — the server-composed reminder. Active-portal
 * clients receive an in-app portal message + push + a light email alert
 * pointing at the portal; everyone else gets the full courteous email.
 */
export function useSendFeePaymentReminder() {
  const reminderMutation = useMutation(api.fees.sendFeePaymentReminder);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: { entryId: string }): Promise<FeeReminderOutcome> => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to send payment reminders.");
      }
      return reminderMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        entryId: args.entryId,
      } as any);
    },
    [reminderMutation, currentUser, bearerToken]
  );
}

/** The lawyer/admin review of a client-submitted payment proof. */
export function useValidateFeePaymentProof() {
  const validateMutation = useMutation(api.fees.validateFeePaymentProof);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: { entryId: string; approve: boolean; note?: string }) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to review payment proofs.");
      }
      return validateMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        entryId: args.entryId,
        approve: args.approve,
        note: args.note,
      } as any);
    },
    [validateMutation, currentUser, bearerToken]
  );
}

/** Signed URL for a client-submitted proof file (firm-side review). */
export function useFeeProofUrl(entryId: string | null | undefined) {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const data = useQuery(
    api.fees.getFeeProofUrl,
    firmId && entryId
      ? { firmId, entryId: String(entryId), sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email }
      : "skip"
  ) as { url: string | null } | undefined;
  return data?.url ?? null;
}

/**
 * useClientPortalFees — the portal client's fees (Due fees + Paid records)
 * recorded on their own matters. Must be called with the client's CONTACT id
 * (the portal queries key on it); returns [] until it resolves.
 */
export function useClientPortalFees(contactId: string | null | undefined) {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const queryable = Boolean(firmId && contactId);

  const data = useQuery(
    api.fees.getClientFeesForPortal,
    queryable
      ? { firmId, contactId: String(contactId), sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email }
      : "skip"
  ) as ClientPortalFeeRow[] | undefined;

  return {
    fees: data ?? [],
    isLoading: data === undefined && queryable,
  };
}

/**
 * useSubmitFeePaymentProof — the CLIENT's proof upload against a due fee.
 * The FILE upload itself rides the portal-scoped storage pipeline
 * (generatePortalUploadUrl + uploadBlobToConvex, same as document upload);
 * this hook lands the storage id + context on the fee row.
 */
export function useSubmitFeePaymentProof() {
  const submitMutation = useMutation(api.fees.submitFeePaymentProof);
  const { currentUser, bearerToken } = useAuth();

  return useCallback(
    async (args: { entryId: string; storageId: string; fileName: string; note?: string }) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to submit payment proofs.");
      }
      return submitMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        entryId: args.entryId,
        storageId: args.storageId,
        fileName: args.fileName,
        note: args.note,
      } as any);
    },
    [submitMutation, currentUser, bearerToken]
  );
}
