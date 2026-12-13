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
  [key: string]: unknown;
}

export function useFeeTemplates() {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const isDemo = currentUser?.email === "demo@practicepro.ng";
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
  const isDemo = currentUser?.email === "demo@practicepro.ng";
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

  return useCallback(
    async (args: RecordFeeEntryInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to record fees for your firm.");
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
