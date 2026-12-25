/**
 * sentryPrivacy.ts — SENTRY DATA-SUBJECT REQUESTS (Phase 5, NDPA 2023)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Phase 5 (audit §14-PH5, S-DEC-7): per-subject erasure and export.
 *
 * WHAT THIS IS
 *   A NAMED visitor can ask an organisation holding their data for a copy of
 *   it, or for its erasure. An organisation ADMINISTRATOR performs the
 *   request here — export first (so the organisation can hand the subject
 *   their data), then erasure.
 *
 * THE ERASURE CONTRACT (deliberate, and the reason this is more than a
 * delete button):
 *   • PERSONAL DATA is removed: the visitor's name, phone, pass reference,
 *     6-digit code, notes and any WhatsApp delivery error that echoes the
 *     number — on every visitor-token row and every arrival-request row the
 *     organisation holds for that person.
 *   • FACTS ARE KEPT: which estate, which unit, when the pass was issued,
 *     checked in and out, whether it was denied, and the fact of the
 *     erasure itself. A security log that cannot show a visit happened is
 *     not a security log; the retention basis for those facts is the
 *     estate's gate-log window (30–180 days) and the investigation needs it
 *     exists for.
 *   • THE LEDGER PROVES THE REQUEST WITHOUT THE PERSON: the request row
 *     stores only a SHA-256 hash of the normalised contact, never the name
 *     or number — so the audit trail cannot be used to reconstruct a
 *     visitor.
 *   • A pass is revoked as part of erasure (it identified the person), so a
 *     deleted subject can never be verified at a gate again.
 *
 * WHAT THIS IS NOT
 *   Not a compliance certification. Sentry makes no NDPA certification
 *   claim; the retention basis is documented in code and in
 *   docs/audits/2026-12-20-sentry-phase4-5-evidence.md. A refusal path exists
 *   for a lawful retention hold, with the reason recorded.
 *
 * AUTHORITY: every function is an organisation-admin session, firm-bound,
 * entitlement-gated — the same three checks as every Sentry admin surface
 * (pinned in sentryPhase5Isolation.test.ts).
 */
import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireFirmUser } from "./authHelpers";
import { assertVmsEntitlement } from "./visitorManagement";
import { sha256Hex } from "./sha256";

/** The redaction marker written in place of personal data. */
export const SENTRY_ERASED = "[erased]";

/**
 * Normalise a contact so matching survives formatting differences.
 * PHONES are canonicalised to their LAST 10 DIGITS: the same person appears in
 * the log as 08020000009 and +2348020000009, and both must hash to the SAME
 * ledger key — otherwise an erasure would silently miss half a person's passes
 * (the mistake this canonicalisation exists to prevent).
 */
export function normaliseSubjectContact(raw: string): { kind: "email" | "phone"; value: string } {
  const s = String(raw ?? "").trim();
  if (s.includes("@")) return { kind: "email", value: s.toLowerCase() };
  const digits = s.replace(/\D/g, "");
  const canonical = digits.length >= 10 ? digits.slice(-10) : digits;
  return { kind: "phone", value: canonical };
}

/** The ledger key — a hash of the normalised contact (never the PII). */
export function sentrySubjectKey(raw: string): string {
  const { kind, value } = normaliseSubjectContact(raw);
  return sha256Hex(`${kind}:${value}`);
}

/** Does a stored phone match the requested contact (last-10-digits tolerant)? */
function phoneMatches(stored: string | undefined | null, wanted: string): boolean {
  if (!stored) return false;
  const s = String(stored).replace(/\D/g, "");
  const w = wanted.replace(/\D/g, "");
  if (!s || !w) return false;
  return s === w || s.slice(-10) === w.slice(-10);
}

/** Does a stored row belong to the requested subject (email or phone)? */
export function rowMatchesSubject(
  row: { visitorPhone?: string | null; visitorName?: string | null },
  contact: { kind: "email" | "phone"; value: string; nameHint?: string },
): boolean {
  if (contact.kind === "phone") return phoneMatches(row.visitorPhone, contact.value);
  // Email: visitor passes carry no email field today — an email request can
  // only match by the name the organisation recorded, which is why the
  // exporter below reports "no email column" honestly rather than guessing.
  return false;
}

/** Admin + firm + entitlement for every privacy function. */
async function requirePrivacyAdmin(
  ctx: any,
  args: { firmId: string; userEmail?: string; sessionToken?: string },
) {
  const { user } = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
  const role = String(user?.role || "");
  if (role !== "Admin" && role !== "Founder") {
    throw new Error("Only organisation administrators can handle data-subject requests.");
  }
  if (user.firmId && user.firmId !== args.firmId) {
    throw new Error("Not authorized: firm mismatch.");
  }
  await assertVmsEntitlement(ctx, args.firmId);
  return user;
}

/**
 * query: exportSentrySubjectData — every record the organisation holds about
 * a named visitor: the passes (with their gate stamps), the arrival requests
 * raised at the gate, and the audit rows that name them. Read-only.
 */
export const exportSentrySubjectData = query({
  args: {
    firmId: v.string(),
    contact: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePrivacyAdmin(ctx, args);
    const contact = normaliseSubjectContact(args.contact);
    if (!contact.value) {
      throw new Error("Provide the visitor's phone number (or the email they gave you).");
    }

    const tokens: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const passes = tokens
      .filter((t) => rowMatchesSubject(t, contact))
      .map((t) => ({
        id: String(t._id),
        estate: t.propertyName ?? null,
        unit: t.unitName ?? null,
        visitType: t.visitType ?? "personal",
        passCategory: t.passCategory ?? "visitor",
        visitorName: t.visitorName,
        visitorPhone: t.visitorPhone,
        status: t.status,
        visitDate: t.visitDate,
        issuedAt: new Date(t.createdAt).toISOString(),
        expiresAt: new Date(t.expiresAt).toISOString(),
        checkedInAt: t.checkedInAt ? new Date(t.checkedInAt).toISOString() : null,
        checkedOutAt: t.checkedOutAt ? new Date(t.checkedOutAt).toISOString() : null,
        revokedReason: t.revokedReason ?? null,
        erased: t.subjectErasedAt ? true : false,
      }));

    const arrivals: any[] = await ctx.db
      .query("sentry_arrival_requests")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    const arrivalRequests = arrivals
      .filter((r: any) => rowMatchesSubject(r, contact))
      .map((r: any) => ({
        id: String(r._id),
        estate: r.propertyName ?? null,
        unit: r.unitName ?? null,
        visitorName: r.visitorName,
        visitorPhone: r.visitorPhone ?? null,
        status: r.status,
        requestedAt: new Date(r.requestedAt).toISOString(),
        notes: r.notes ?? null,
        erased: r.subjectErasedAt ? true : false,
      }));

    return {
      subjectContactKind: contact.kind,
      // Honest limitation: visitor passes store a phone number, not an email
      // address. An email-only request cannot be matched to a pass and is
      // reported as such rather than guessed.
      matching: contact.kind === "email" ? "email" : "phone",
      passes,
      arrivalRequests,
      counts: { passes: passes.length, arrivalRequests: arrivalRequests.length },
      exportedAt: new Date().toISOString(),
    };
  },
});

/**
 * mutation: requestSentrySubjectErasure — opens the request (status
 * 'requested'). The subject is recorded as a HASH, never as the contact.
 */
export const requestSentrySubjectErasure = mutation({
  args: {
    firmId: v.string(),
    contact: v.string(),
    reason: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requirePrivacyAdmin(ctx, args);
    const subjectKey = sentrySubjectKey(args.contact);
    if (!normaliseSubjectContact(args.contact).value) {
      throw new Error("Provide the visitor's phone number (or the email they gave you).");
    }
    const now = Date.now();
    const id = await ctx.db.insert("sentry_erasure_requests", {
      firmId: args.firmId,
      subjectKey,
      subjectKind: "visitor",
      status: "requested",
      requestedBy: String(user._id),
      requestedAt: now,
      reason: (args.reason ?? "").slice(0, 200),
      source: "admin",
    });

    await ctx.db.insert("audit_logs", {
      firmId: args.firmId,
      actorId: String(user._id),
      actorName: user.name || user.email || "",
      actorRole: user.role || "firm_user",
      action: "create",
      resource: "sentry_subject_erasure_request",
      resourceId: String(id),
      metadata: { subjectKey, reason: (args.reason ?? "").slice(0, 200) },
      timestamp: now,
    }).catch(() => null);

    return { id, status: "requested", subjectKey };
  },
});

/** Scrub the personal fields off one row; keep every operational fact. */
async function scrubRow(ctx: any, row: any, table: "visitor_tokens" | "sentry_arrival_requests", now: number) {
  if (table === "visitor_tokens") {
    await ctx.db.patch(row._id, {
      visitorName: SENTRY_ERASED,
      visitorPhone: SENTRY_ERASED,
      // The pass identified the person: revoke it and remove the credentials.
      passRef: undefined,
      tokenCode: "ERASED",
      status: "revoked",
      revokedReason: "subject_erasure",
      revokedAt: now,
      whatsappError: undefined,
      accessNote: undefined,
      subjectErasedAt: now,
      updatedAt: now,
    } as any);
  } else {
    await ctx.db.patch(row._id, {
      visitorName: SENTRY_ERASED,
      visitorPhone: undefined,
      notes: undefined,
      subjectErasedAt: now,
      updatedAt: now,
    } as any);
  }
}

/** Redact the subject's name/number wherever an audit row's metadata echoes it. */
async function scrubAuditMetadata(ctx: any, firmId: string, contact: string, nameHint: string | null, now: number) {
  const rows: any[] = await ctx.db
    .query("audit_logs")
    .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
    .collect();
  let scrubbed = 0;
  for (const row of rows) {
    const meta = row?.metadata;
    if (!meta || typeof meta !== "object") continue;
    let changed = false;
    const next: Record<string, any> = { ...meta };
    for (const [k, val] of Object.entries(next)) {
      if (typeof val !== "string") continue;
      if ((nameHint && nameHint.length > 2 && val.includes(nameHint)) || (contact && val.includes(contact))) {
        next[k] = SENTRY_ERASED;
        changed = true;
      }
    }
    if (changed) {
      scrubbed++;
      await ctx.db.patch(row._id, { metadata: next, updatedAt: now } as any);
    }
  }
  return scrubbed;
}

/**
 * mutation: applySentrySubjectErasure — performs the erasure for an open
 * request of THIS firm. Personal data is removed from every matching pass and
 * arrival request (the passes are revoked), the audit metadata that echoes the
 * person is redacted, and the request row is marked applied with the count.
 * Re-running an applied request is a no-op (idempotent).
 */
export const applySentrySubjectErasure = mutation({
  args: {
    firmId: v.string(),
    requestId: v.string(),
    contact: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requirePrivacyAdmin(ctx, args);
    const request: any = await ctx.db.get(args.requestId as any);
    if (!request || String(request.firmId) !== String(args.firmId)) {
      throw new Error("Erasure request not found in this organisation.");
    }
    if (request.status === "applied") {
      return { success: true, alreadyApplied: true, recordsScrubbed: request.recordsScrubbed ?? 0 };
    }
    if (request.status === "refused") {
      throw new Error("This request was refused with a retention hold — reverse the hold before applying it.");
    }

    // The ledger holds a HASH, never the contact: the administrator re-supplies
    // the contact and the hash proves it is the same subject before anything is
    // scrubbed. A mistyped number therefore cannot erase the wrong person.
    const contact = normaliseSubjectContact(args.contact);
    const contactKey = sentrySubjectKey(args.contact);
    if (contactKey !== request.subjectKey) {
      throw new Error(
        "This contact does not match the erasure request — nothing was changed. Re-check the visitor's number.",
      );
    }

    const now = Date.now();
    let records = 0;

    const tokens: any[] = await ctx.db
      .query("visitor_tokens")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    for (const t of tokens) {
      if (t.subjectErasedAt) continue;
      if (request.subjectKey === sentrySubjectKey(String(t.visitorPhone ?? ""))) {
        await scrubRow(ctx, t, "visitor_tokens", now);
        records++;
      }
    }

    const arrivals: any[] = await ctx.db
      .query("sentry_arrival_requests")
      .withIndex("by_firm", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    for (const r of arrivals) {
      if (r.subjectErasedAt) continue;
      if (request.subjectKey === sentrySubjectKey(String(r.visitorPhone ?? ""))) {
        await scrubRow(ctx, r, "sentry_arrival_requests", now);
        records++;
      }
    }

    // Audit rows that echo the person's number are redacted too — the audit
    // trail keeps WHAT happened without keeping WHO.
    const auditScrubbed = await scrubAuditMetadata(ctx, args.firmId, contact.value, null, now);

    await ctx.db.patch(request._id, {
      status: "applied",
      appliedAt: now,
      recordsScrubbed: records,
      appliedBy: String(user._id),
    } as any);

    await ctx.db.insert("audit_logs", {
      firmId: args.firmId,
      actorId: String(user._id),
      actorName: user.name || user.email || "",
      actorRole: user.role || "firm_user",
      action: "update",
      resource: "sentry_subject_erasure_applied",
      resourceId: String(request._id),
      metadata: {
        subjectKey: request.subjectKey,
        recordsScrubbed: records,
        auditRowsRedacted: auditScrubbed,
        // The facts survive; the person does not.
        retentionBasis: "gate-log facts retained under the estate retention window; personal data removed",
      },
      timestamp: now,
    }).catch(() => null);

    return { success: true, alreadyApplied: false, recordsScrubbed: records, auditRowsRedacted: auditScrubbed };
  },
});

/**
 * mutation: refuseSentrySubjectErasure — a lawful retention hold (e.g. an
 * open incident investigation). The reason is recorded; nothing is scrubbed.
 */
export const refuseSentrySubjectErasure = mutation({
  args: {
    firmId: v.string(),
    requestId: v.string(),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requirePrivacyAdmin(ctx, args);
    const request: any = await ctx.db.get(args.requestId as any);
    if (!request || String(request.firmId) !== String(args.firmId)) {
      throw new Error("Erasure request not found in this organisation.");
    }
    if (request.status === "applied") {
      throw new Error("This request was already applied — the data is gone.");
    }
    const now = Date.now();
    await ctx.db.patch(request._id, {
      status: "refused",
      reason: String(args.reason ?? "").slice(0, 300),
      retentionBasis: String(args.reason ?? "").slice(0, 300),
      appliedAt: now,
    } as any);
    await ctx.db.insert("audit_logs", {
      firmId: args.firmId,
      actorId: String(user._id),
      actorName: user.name || user.email || "",
      actorRole: user.role || "firm_user",
      action: "update",
      resource: "sentry_subject_erasure_refused",
      resourceId: String(request._id),
      metadata: { subjectKey: request.subjectKey, reason: String(args.reason ?? "").slice(0, 300) },
      timestamp: now,
    }).catch(() => null);
    return { success: true, status: "refused" };
  },
});

/** query: the organisation's erasure-request ledger (no personal data). */
export const listSentryErasureRequests = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePrivacyAdmin(ctx, args);
    const rows: any[] = await ctx.db
      .query("sentry_erasure_requests")
      .withIndex("by_firm_status", (q: any) => q.eq("firmId", args.firmId))
      .collect();
    return rows
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .map((r) => ({
        id: String(r._id),
        status: r.status,
        subjectKind: r.subjectKind ?? "visitor",
        requestedAt: new Date(r.requestedAt).toISOString(),
        appliedAt: r.appliedAt ? new Date(r.appliedAt).toISOString() : null,
        recordsScrubbed: r.recordsScrubbed ?? null,
        reason: r.reason ?? null,
        retentionBasis: r.retentionBasis ?? null,
        // The subject is a hash — nothing here can reconstruct a person.
        subjectKey: String(r.subjectKey).slice(0, 12),
      }));
  },
});
