/**
 * ROUND 1 — Workstream C4: the sanctioned client family for court orders.
 * ─────────────────────────────────────────────────────────────────────────
 * The single sanctioned client entry points to the order lifecycle (the C1
 * sole-writer family in convex/courtOrders.ts):
 *
 *   useCourtOrders            — the visibility-filtered read (orders + their
 *                               append-only event chains), bearer-authed;
 *   useRecordCourtOrder        — birth an order (status 'active' is the only
 *                               status this path can ever write);
 *   useUpdateCourtOrderStatus  — the ONLY status transition path (mandatory
 *                               reason; the server appends the chain row).
 *
 * Identity always travels as the verified bearer sessionToken (the R16
 * identity rule) — never a caller-supplied email as proof.
 *
 * The deadline the client submits for a 'verbatim' order is computed by the
 * SAME pure engine the server's recompute-verify runs
 * (src/legal/courtOrderDeadlines.ts computeOrderComplianceDeadline) — a
 * mismatch is refused server-side, so the client MUST run the engine, never
 * hand-math (the determinism rule, both sides of the wire).
 */
import { useCallback } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from "../contexts/AuthContext";
import { useOfflineQueue, getPendingQueueSnapshot } from './useOfflineQueue';
import { findPendingCreateDependency } from '../services/offline/syncPolicy';
import { useUI } from '../contexts/UIContext';
import { computeOrderComplianceDeadline } from "../legal/courtOrderDeadlines";

// ─── The read ───────────────────────────────────────────────────────────────

/** One court order as the read model surfaces it (the C1 row shape). */
export interface CourtOrderRow {
  _id: string;
  matterId?: string | null;
  proceedingId?: string | null;
  orderType?: string | null;
  description?: string | null;
  madeOn?: string | null;
  complianceDeadline?: string | null;
  deadlineSource?: string | null;
  windowDays?: number | null;
  counting?: string | null;
  status?: string | null;
  compliedOn?: string | null;
  source?: string | null;
  recordedByName?: string | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

/** One append-only chain row. */
export interface CourtOrderEventRow {
  _id: string;
  orderId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  reason?: string | null;
  compliedOn?: string | null;
  actorName?: string | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

/**
 * The visibility-filtered read for a matter: the orders (newest-madeOn
 * first, server-ordered) + their event chains + the non-silent overflow
 * marker. Demo sessions have no verified bearer — skipped (no read).
 */
export function useCourtOrders(matterId: string | null | undefined) {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const isDemo = currentUser?.email === "demo@demo.invalid";
  const queryable = Boolean(firmId && matterId) && !isDemo;

  const data = useQuery(
    api.courtOrders.getOrdersForMatter,
    queryable ? { firmId, matterId: String(matterId), sessionToken: bearerToken ?? undefined } : "skip"
  ) as { orders: CourtOrderRow[]; events: CourtOrderEventRow[]; overflow: boolean } | undefined;

  return {
    orders: data?.orders ?? [],
    events: data?.events ?? [],
    /** True when the server capped the read at 500 rows — surfaced, never silent. */
    overflow: data?.overflow ?? false,
    isLoading: data === undefined && queryable,
  };
}

// ─── The births and the transitions (mutations) ────────────────────────────

/** The client-side record shape (auth fields are filled by the hook). */
export type RecordCourtOrderInput = {
  matterId: string;
  /** The sitting's proceeding row (proceedings._id) — the linkage. */
  proceedingId?: string;
  orderType?: string;
  /** The order VERBATIM — the lawyer's dictated/typed text. Required. */
  description: string;
  /** YYYY-MM-DD — the day the court made the order (today-or-past). */
  madeOn: string;
  /**
   * The order's own window as recorded verbatim. When given, the client
   * computes the deadline with the SAME engine the server verifies with
   * (never hand-math); when absent the deadline is 'manual' (counsel's own)
   * or empty (nothing tracked).
   */
  windowDays?: number | null;
  counting?: "days" | "months" | null;
  /** Counsel's own deadline (deadlineSource 'manual') — skips the recompute. */
  manualDeadline?: string;
  source?: string;
  note?: string;
  idempotencyKey?: string;
};

/** The computed submission shape for a verbatim-window order. */
function verbatimDeadlineFor(input: {
  madeOn: string;
  windowDays: number;
  counting: "days" | "months";
}): string {
  const result = computeOrderComplianceDeadline(input);
  if (result.status !== "computed") {
    throw new Error("A recorded window must compute to a deadline — re-run the computation.");
  }
  return result.deadlineDayKey;
}

/**
 * The deadline composition — the determinism rule, client side: a verbatim
 * window is computed by the SAME engine the server verifies with; a manual
 * deadline is counsel's own; neither is ever guessed. Shared by the online
 * path AND the offline queue so both submit the identical composed shape.
 */
function composeDeadline(args: RecordCourtOrderInput) {
  let complianceDeadline: string | undefined;
  let deadlineSource: string | undefined;
  let windowDays: number | null | undefined;
  let counting: "days" | "months" | null | undefined;
  if (args.windowDays != null && args.windowDays > 0 && args.counting) {
    complianceDeadline = verbatimDeadlineFor({
      madeOn: args.madeOn,
      windowDays: args.windowDays,
      counting: args.counting,
    });
    deadlineSource = "verbatim";
    windowDays = args.windowDays;
    counting = args.counting;
  } else if (args.manualDeadline) {
    complianceDeadline = args.manualDeadline.slice(0, 10);
    deadlineSource = "manual";
  }
  return {
    complianceDeadline: complianceDeadline ?? "",
    deadlineSource,
    windowDays: windowDays ?? null,
    counting: counting ?? null,
  };
}

export function useRecordCourtOrder() {
  const recordCourtOrderMutation = useMutation(api.courtOrders.recordCourtOrder);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: RecordCourtOrderInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to record court orders for your firm.");
      }
      // OFFLINE (Offline-First Part D3/D4): the composed deadline is computed by
      // the SAME verbatim engine the server verifies with, the idempotency key is
      // generated ONCE and reused across retries, and the order waits for its
      // matter's own create if that is still in the outbox.
      if (!isOnline) {
        const idempotencyKey = args.idempotencyKey ?? crypto.randomUUID();
        const composed = composeDeadline(args);
        queueMutation({
          mutationName: 'recordCourtOrder',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, matterId: args.matterId, proceedingId: args.proceedingId,
            orderType: args.orderType, description: args.description, madeOn: args.madeOn, source: args.source, note: args.note,
            idempotencyKey, ...composed },
          label: `Court order — ${args.orderType || args.description.slice(0, 40)}`,
          idempotencyKey,
          dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table: 'matters', recordId: args.matterId }),
        });
        addToast('Court order saved offline — it will be recorded when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true, idempotencyKey } as any;
      }
      const composed = composeDeadline(args);
      return recordCourtOrderMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        matterId: args.matterId,
        proceedingId: args.proceedingId,
        orderType: args.orderType,
        description: args.description,
        madeOn: args.madeOn,
        ...composed,
        source: args.source,
        note: args.note,
        idempotencyKey: args.idempotencyKey ?? crypto.randomUUID(),
      } as any);
    },
    [recordCourtOrderMutation, currentUser, bearerToken]
  );
}

/** The client-side transition shape (auth fields are filled by the hook). */
export type UpdateOrderStatusInput = {
  matterId: string;
  orderId: string;
  /** The status the caller believes the order is in (stale-state guard). */
  fromStatus: string;
  toStatus: "complied" | "vacated" | "active";
  /** MANDATORY — why the status changed; refused when blank. */
  reason: string;
  compliedOn?: string;
};

export function useUpdateCourtOrderStatus() {
  const updateOrderStatusMutation = useMutation(api.courtOrders.updateOrderStatus);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: UpdateOrderStatusInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to update court orders for your firm.");
      }
      // OFFLINE: queued; the server's fromStatus stale-state guard still applies
      // at replay, so a concurrent transition can never be overwritten.
      if (!isOnline) {
        queueMutation({
          mutationName: 'updateOrderStatus',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, matterId: args.matterId, orderId: args.orderId,
            fromStatus: args.fromStatus, toStatus: args.toStatus, reason: args.reason, compliedOn: args.compliedOn },
          label: `Order status → ${args.toStatus}`,
        });
        addToast('Status change saved offline — it will sync when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true } as any;
      }
      return updateOrderStatusMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        matterId: args.matterId,
        orderId: args.orderId,
        fromStatus: args.fromStatus,
        toStatus: args.toStatus,
        reason: args.reason,
        compliedOn: args.compliedOn,
      } as any);
    },
    [updateOrderStatusMutation, currentUser, bearerToken]
  );
}
