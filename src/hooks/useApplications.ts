/**
 * ROUND 2 — Workstream D2: the sanctioned client family for matter
 * applications.
 * ─────────────────────────────────────────────────────────────────────────
 * The single sanctioned client entry points to the application lifecycle
 * (the D2 sole-writer family in convex/applications.ts — the C4 pattern
 * applied to applications):
 *
 *   useApplications            — the visibility-filtered read (applications +
 *                              their append-only event chains), bearer-authed;
 *   useRecordApplication       — birth an application (status 'pending' is
 *                              the only status this path can ever write);
 *   useUpdateApplicationStatus — the ONLY status transition path (mandatory
 *                              reason; the server appends the chain row).
 *
 * Identity always travels as the verified bearer sessionToken (the R16
 * identity rule) — never a caller-supplied email as proof.
 *
 * There is NO client-side deadline computation here on purpose: a return
 * date is the court's own date, recorded as given — never computed, never
 * guessed (the determinism rule; the audit's D2 verdict).
 */
import { useCallback } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuth } from "../contexts/AuthContext";
import { useOfflineQueue, getPendingQueueSnapshot } from './useOfflineQueue';
import { findPendingCreateDependency } from '../services/offline/syncPolicy';
import { useUI } from '../contexts/UIContext';

// ─── The read ───────────────────────────────────────────────────────────────

/** One application as the read model surfaces it (the D2 row shape). */
export interface ApplicationRow {
  _id: string;
  matterId?: string | null;
  proceedingId?: string | null;
  /** WHO filed it — 'ours' | 'opposing' | null (unspecified/legacy). */
  party?: string | null;
  applicationType?: string | null;
  description?: string | null;
  filedOn?: string | null;
  returnDate?: string | null;
  status?: string | null;
  decidedOn?: string | null;
  outcome?: string | null;
  source?: string | null;
  recordedByName?: string | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

/** One append-only chain row. */
export interface ApplicationEventRow {
  _id: string;
  applicationId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  reason?: string | null;
  decidedOn?: string | null;
  actorName?: string | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

/**
 * The visibility-filtered read for a matter: the applications (newest-filed
 * first, server-ordered) + their event chains + the non-silent overflow
 * marker. Demo sessions have no verified bearer — skipped (no read).
 */
export function useApplications(matterId: string | null | undefined) {
  const { currentUser, bearerToken } = useAuth();
  const firmId = currentUser?.firmId || "";
  const isDemo = currentUser?.email === "demo@demo.invalid";
  const queryable = Boolean(firmId && matterId) && !isDemo;

  const data = useQuery(
    api.applications.getApplicationsForMatter,
    queryable ? { firmId, matterId: String(matterId), sessionToken: bearerToken ?? undefined } : "skip"
  ) as { applications: ApplicationRow[]; events: ApplicationEventRow[]; overflow: boolean } | undefined;

  return {
    applications: data?.applications ?? [],
    events: data?.events ?? [],
    /** True when the server capped the read at 500 rows — surfaced, never silent. */
    overflow: data?.overflow ?? false,
    isLoading: data === undefined && queryable,
  };
}

// ─── The births and the transitions (mutations) ────────────────────────────

/** The client-side record shape (auth fields are filled by the hook). */
export type RecordApplicationInput = {
  matterId: string;
  /** The sitting's proceeding row (proceedings._id) — the linkage. */
  proceedingId?: string;
  /** WHO filed it — 'ours' | 'opposing' (the Applications & Orders brief,
   * 2026-12-12): the opposing party's applications are the ones that
   * require a response. undefined = unspecified. */
  party?: "ours" | "opposing";
  /** Free label ('Motion on Notice', 'Ex Parte', …). */
  applicationType?: string;
  /** The application VERBATIM — what was moved and on what grounds. */
  description: string;
  /** YYYY-MM-DD — the day the application was filed (today-or-past). */
  filedOn: string;
  /** YYYY-MM-DD — the return date the court gave ('' / undefined = none). */
  returnDate?: string;
  source?: string;
  note?: string;
  idempotencyKey?: string;
};

export function useRecordApplication() {
  const recordApplicationMutation = useMutation(api.applications.recordApplication);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: RecordApplicationInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to record applications for your firm.");
      }
      // OFFLINE (Offline-First Part D3/D4): a court application recorded in the
      // field is queued — the idempotency key is generated ONCE here and reused
      // across every retry, so the server's dedupe can never double-record it.
      // It waits for the matter's own create if that is still in the outbox.
      if (!isOnline) {
        const idempotencyKey = args.idempotencyKey ?? crypto.randomUUID();
        queueMutation({
          mutationName: 'recordApplication',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, matterId: args.matterId, proceedingId: args.proceedingId,
            party: args.party, applicationType: args.applicationType, description: args.description, filedOn: args.filedOn,
            returnDate: args.returnDate ?? '', source: args.source, note: args.note, idempotencyKey },
          label: `Application — ${args.applicationType || args.description.slice(0, 40)}`,
          idempotencyKey,
          dependsOn: findPendingCreateDependency(getPendingQueueSnapshot(), { table: 'matters', recordId: args.matterId }),
        });
        addToast('Application saved offline — it will be recorded when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true, idempotencyKey } as any;
      }
      return recordApplicationMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        matterId: args.matterId,
        proceedingId: args.proceedingId,
        party: args.party,
        applicationType: args.applicationType,
        description: args.description,
        filedOn: args.filedOn,
        returnDate: args.returnDate ?? "",
        source: args.source,
        note: args.note,
        idempotencyKey: args.idempotencyKey ?? crypto.randomUUID(),
      } as any);
    },
    [recordApplicationMutation, currentUser, bearerToken]
  );
}

/** The client-side transition shape (auth fields are filled by the hook). */
export type UpdateApplicationStatusInput = {
  matterId: string;
  applicationId: string;
  /** The status the caller believes the application is in (stale-state guard). */
  fromStatus: string;
  toStatus: "decided" | "withdrawn" | "pending";
  /** MANDATORY — why the status changed; refused when blank. */
  reason: string;
  /** When the court decided (YYYY-MM-DD), 'decided' transitions only. */
  decidedOn?: string;
  /** What the court ruled — verbatim, 'decided' transitions only. */
  outcome?: string;
};

export function useUpdateApplicationStatus() {
  const updateApplicationStatusMutation = useMutation(api.applications.updateApplicationStatus);
  const { currentUser, bearerToken } = useAuth();
  const { queueMutation, isOnline } = useOfflineQueue();
  const { addToast } = useUI();

  return useCallback(
    async (args: UpdateApplicationStatusInput) => {
      if (!currentUser?.firmId) {
        throw new Error("Sign in to update applications for your firm.");
      }
      // OFFLINE: queued; the server's fromStatus stale-state guard still applies
      // at replay, so a concurrent transition can never be overwritten.
      if (!isOnline) {
        queueMutation({
          mutationName: 'updateApplicationStatus',
          args: { userEmail: currentUser?.email, firmId: currentUser.firmId, matterId: args.matterId, applicationId: args.applicationId,
            fromStatus: args.fromStatus, toStatus: args.toStatus, reason: args.reason, decidedOn: args.decidedOn, outcome: args.outcome },
          label: `Application status → ${args.toStatus}`,
        });
        addToast('Status change saved offline — it will sync when you reconnect.', { type: 'info', duration: 5000 });
        return { success: true, offline: true, queued: true } as any;
      }
      return updateApplicationStatusMutation({
        sessionToken: bearerToken ?? undefined,
        userEmail: currentUser?.email,
        firmId: currentUser.firmId,
        matterId: args.matterId,
        applicationId: args.applicationId,
        fromStatus: args.fromStatus,
        toStatus: args.toStatus,
        reason: args.reason,
        decidedOn: args.decidedOn,
        outcome: args.outcome,
      } as any);
    },
    [updateApplicationStatusMutation, currentUser, bearerToken]
  );
}
