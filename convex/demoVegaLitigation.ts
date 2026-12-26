/**
 * demoVegaLitigation — the PHASE 1/9 demo litigation portfolio seeder
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Seeds the authored VEGA litigation portfolio (src/legal/demo/
 * vegaLitigationPortfolio.ts) into the CONFIRMED demo VEGA organisation,
 * through the CANONICAL transaction cores:
 *
 *   • proceedings  → writeProceedingCore          (the jacket + diary + the
 *                                                    next-adjourned field —
 *                                                    ONE transaction)
 *   • applications → writeApplicationCore +
 *                    applyApplicationStatusTransitionCore (append-only chain)
 *   • court orders → writeCourtOrderCore +
 *                    applyOrderStatusTransitionCore       (append-only chain)
 *
 * The demo path preserves the SAME validation, firm-ownership resolution,
 * date validation, event-linking, idempotency and transactional consistency
 * as the authenticated mutations — because it RUNS THE SAME CORES.
 *
 * SAFETY GATE (Phase 0): this module is an INTERNAL mutation invoked ONLY
 * from demoProvisioning.applyProvision for the provisioner's own demo
 * organisations. It is never publicly callable. It writes ONLY rows stamped
 * with stable demo seed keys (VEGA-LIT-…) and never touches a non-demo
 * firm. Rerun-safe: every row is looked up by its seed key / idempotency
 * key first; existing rows are skipped (never duplicated, never reset).
 *
 * Sittings are ALWAYS historical (today-or-past) — the canonical core
 * refuses a future sitting, so the seed cannot fake a hearing that has not
 * happened. Administrative date movements are never faked (no refixes are
 * seeded).
 */

import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import {
  writeProceedingCore,
} from "./proceedings";
import { insertFeeEntryCore } from "./fees";
import {
  writeApplicationCore,
  applyApplicationStatusTransitionCore,
} from "./applications";
import {
  writeCourtOrderCore,
  applyOrderStatusTransitionCore,
} from "./courtOrders";
import {
  VEGA_LITIGATION_PORTFOLIO,
  VEGA_LITIGATION_SEED_VERSION,
  composeEndorsementJacket,
  composeDemoDocument,
  type DemoLitigationMatterSpec,
} from "../src/legal/demo/vegaLitigationPortfolio";

const DAY_MS = 24 * 60 * 60 * 1000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** The demo author of a sitting: the counsel the jacket itself names. */
function authorForSitting(
  sittingAppearances: string[],
  users: { partner: any; associate: any }
): { id: string; name: string } {
  const joined = sittingAppearances.join(" ");
  const u = joined.includes("A. Ogunleye") ? users.partner : users.associate;
  return { id: String(u._id), name: String(u.name || "") };
}

export const seedVegaLitigationPortfolio = internalMutation({
  args: {
    firmId: v.string(),
    userIds: v.object({
      partner: v.string(),
      associate: v.string(),
      paralegal: v.string(),
    }),
  },
  handler: async (ctx, args) => {
    const firmId = String(args.firmId);
    const nowMs = Date.now();
    const now = iso(nowMs);

    // ── Demo identities (real user rows — authorship is never anonymous) ──
    const users = {
      partner: await ctx.db.get(args.userIds.partner as any),
      associate: await ctx.db.get(args.userIds.associate as any),
      paralegal: await ctx.db.get(args.userIds.paralegal as any),
    };
    if (!users.partner || !users.associate || !users.paralegal) {
      throw new Error(
        "The demo VEGA staff identities are missing — provision the demo firm's users before seeding the litigation portfolio."
      );
    }
    const userByRole = {
      partner: users.partner,
      associate: users.associate,
      paralegal: users.paralegal,
    };

    // ── Demo clients (create-or-get by email — same pattern as the base
    //    provisioner, so the matters always carry real client linkage) ──
    const findClientByEmail = async (email: string): Promise<any> =>
      await ctx.db
        .query("contacts")
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .filter((q: any) => q.eq(q.field("email"), email))
        .first();
    const clientIds: Record<string, string> = {};
    for (const spec of VEGA_LITIGATION_PORTFOLIO) {
      const email = spec.client.email;
      if (clientIds[email]) continue;
      const existing = await findClientByEmail(email);
      if (existing) {
        clientIds[email] = String(existing._id);
      } else {
        clientIds[email] = String(
          await ctx.db.insert("contacts", {
            firmId,
            name: spec.client.name,
            category: "Client",
            email,
            phone: spec.client.phone,
            whatsappNumber: spec.client.phone,
            isArchived: false,
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
    }

    // ── Seed-identity lookups (stable keys; never fuzzy title matching) ──
    const findMatterBySeedKey = async (seedKey: string): Promise<any> =>
      await ctx.db
        .query("matters")
        .withIndex("by_firm_demo_seed", (q: any) => q.eq("firmId", firmId).eq("demoSeedKey", seedKey))
        .first();
    const findNoteBySeedKey = async (seedKey: string): Promise<any> =>
      await ctx.db
        .query("notePages")
        .withIndex("by_firm_demo_seed", (q: any) => q.eq("firmId", firmId).eq("demoSeedKey", seedKey))
        .first();
    const findEventBySeedKey = async (seedKey: string): Promise<any> =>
      await ctx.db
        .query("events")
        .withIndex("by_firm_demo_seed", (q: any) => q.eq("firmId", firmId).eq("demoSeedKey", seedKey))
        .first();
    const findDocumentBySeedKey = async (seedKey: string): Promise<any> =>
      await ctx.db
        .query("documents")
        .withIndex("by_firm_demo_seed", (q: any) => q.eq("firmId", firmId).eq("demoSeedKey", seedKey))
        .first();
    const findByIdempotency = async (table: string, key: string): Promise<any> =>
      await ctx.db
        .query(table as any)
        .withIndex("by_firm_idempotency", (q: any) => q.eq("firmId", firmId).eq("idempotencyKey", key))
        .first();
    // trust_transactions indexes idempotency WITHOUT the firm prefix — this
    // lookup re-verifies firm ownership on the row (fail-closed for keys).
    const findTrustByIdempotency = async (key: string): Promise<any> => {
      const row = await ctx.db
        .query("trust_transactions")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", key))
        .first();
      return row && String(row.firmId) === firmId ? row : null;
    };
    const findTaskByIdempotency = async (key: string): Promise<any> => {
      const row = await ctx.db
        .query("tasks")
        .withIndex("by_idempotency", (q: any) => q.eq("idempotencyKey", key))
        .first();
      return row && String(row.firmId) === firmId ? row : null;
    };

    const createdMatters: Record<string, any> = {};

    // ── Per-matter seeding (the array order guarantees the appeal's parent
    //    (15T) exists before the appellate matter (15) links to it) ──
    let seededSittings = 0;
    let seededApplications = 0;
    let seededOrders = 0;
    let seededNotes = 0;
    let seededTasks = 0;
    let seededEvents = 0;
    let seededDocuments = 0;
    let seededFees = 0;
    let seededTrust = 0;

    for (const spec of VEGA_LITIGATION_PORTFOLIO as DemoLitigationMatterSpec[]) {
      // 1. The matter record itself (create-or-skip by seed key).
      let matter = await findMatterBySeedKey(spec.seedKey);
      if (!matter) {
        const matterId = String(
          await ctx.db.insert("matters", {
            firmId,
            id: crypto.randomUUID(),
            title: spec.title,
            suitNumber: spec.suitNumber,
            court: spec.court,
            judicialDivision: spec.judicialDivision,
            practiceArea: spec.practiceArea,
            type: spec.type,
            stage: spec.stage,
            status: "Active",
            description: spec.description,
            clientId: clientIds[spec.client.email],
            assignedUsers: spec.assigned.map((role) => String(userByRole[role]._id)),
            ...(spec.isPrivate ? { isPrivate: true } : {}),
            ...(spec.presidingJudge ? { presidingJudge: spec.presidingJudge } : {}),
            ...(spec.opposingCounsel ? { opposingCounsel: spec.opposingCounsel } : {}),
            ...(spec.appeal
              ? {
                  appealNumber: spec.appeal.appealNumber,
                  appealType: spec.appeal.appealType,
                  whoAppealed: spec.appeal.whoAppealed,
                }
              : {}),
            demoSeedKey: spec.seedKey,
            demoSeedVersion: VEGA_LITIGATION_SEED_VERSION,
            demoSeededAt: now,
            createdAt: now,
            updatedAt: now,
          } as any),
        );
        matter = await ctx.db.get(matterId as any);
      }
      if (!matter) continue;
      createdMatters[spec.seedKey] = matter;

      // The appellate PARENT's appeal-state marker (additive repair, Phase
      // 1.2: the originating matter's appeal state flips when its appellate
      // matter exists).
      if (spec.marksOnAppeal) {
        const child = VEGA_LITIGATION_PORTFOLIO.find(
          (m) => m.appeal?.parentSeedKey === spec.seedKey
        );
        const childMatter = child ? await findMatterBySeedKey(child.seedKey) : null;
        const patch: Record<string, unknown> = { updatedAt: now };
        if (childMatter && !matter.onAppeal) patch.onAppeal = true;
        if (childMatter && !matter.appealNumber && childMatter.appealNumber) {
          patch.appealNumber = String(childMatter.appealNumber);
        }
        if (Object.keys(patch).length > 1) {
          await ctx.db.patch(matter._id, patch);
        }
      }

      // 2. The appellate link (parentMatterId = the parent's LEGACY custom id
      //    — the same convention the appeal-chain UI resolves).
      if (spec.appeal && !matter.parentMatterId) {
        const parent = await findMatterBySeedKey(spec.appeal.parentSeedKey);
        if (parent) {
          await ctx.db.patch(matter._id, {
            parentMatterId: String((parent as any).id || parent._id),
            updatedAt: now,
          });
        }
      }

      // 3. Sittings — the canonical proceedings transaction (jacket verbatim,
      //    diary row linked, next-adjourned field written; historical only).
      for (const sitting of spec.sittings) {
        const existing = await findByIdempotency("proceedings", sitting.seedKey);
        if (existing) continue;
        const jacket = composeEndorsementJacket({
          sittingDate: sitting.sittingDate,
          court: spec.court,
          suitNumber: spec.suitNumber,
          appearances: sitting.appearances,
          transpired: sitting.transpired,
          ordered: sitting.ordered,
          costs: sitting.costs,
          nextAdjourned: sitting.nextAdjourned,
        });
        await writeProceedingCore(ctx, {
          firmId,
          matterId: String(matter._id),
          matter,
          actor: authorForSitting(sitting.appearances, userByRole),
          kind: "sitting",
          sittingDate: sitting.sittingDate,
          endorsementText: jacket,
          noteType: "endorsement",
          nextAdjournedDate: sitting.nextAdjourned?.date ?? "",
          purpose: sitting.purpose,
          appearances: sitting.appearances.join("; "),
          addToDiary: Boolean(sitting.nextAdjourned),
          eventType: "Court Hearing",
          eventTitle: `${spec.title} — ${sitting.nextAdjourned?.purpose ?? sitting.purpose} (demo)`,
          source: "demo_seed",
          idempotencyKey: sitting.seedKey,
          category: sitting.category,
          demoSeedKey: sitting.seedKey,
          demoSeedVersion: VEGA_LITIGATION_SEED_VERSION,
        });
        seededSittings++;
      }

      // 4. Applications — the canonical birth transaction + the sanctioned
      //    status transition for decided rows (append-only chain).
      for (const app of spec.applications) {
        let application = await findByIdempotency("matter_applications", app.seedKey);
        if (!application) {
          const linkedProceeding = app.linkedSittingSeedKey
            ? await findByIdempotency("proceedings", app.linkedSittingSeedKey)
            : null;
          const result = await writeApplicationCore(ctx, {
            firmId,
            matterId: String(matter._id),
            matter,
            actor: authorForSitting([app.party === "ours" ? "A. Ogunleye" : "opposing"], userByRole),
            proceedingId: linkedProceeding ? String(linkedProceeding._id) : undefined,
            party: app.party,
            applicationType: app.applicationType,
            description: app.description,
            filedOn: app.filedOn,
            returnDate: app.returnDate,
            source: "demo_seed",
            note: app.note,
            idempotencyKey: app.seedKey,
          });
          if (!result.duplicate) seededApplications++;
          application = await ctx.db.get(result.applicationId as any);
        }
        // Decided rows go through the SANCTIONED transition path (never a
        // direct status overwrite) — the chain stays append-only.
        if (app.decided && application && String(application.status) === "pending") {
          await applyApplicationStatusTransitionCore(ctx, {
            firmId,
            matterId: String(matter._id),
            matter,
            actor: authorForSitting(["A. Ogunleye"], userByRole),
            applicationId: String(application._id),
            fromStatus: "pending",
            toStatus: "decided",
            reason: app.decided.outcome || "Decision recorded per the demo case history.",
            decidedOn: app.decided.on,
            outcome: app.decided.outcome,
          });
        }
      }

      // 5. Court orders — the canonical birth transaction + the sanctioned
      //    complied transition where the demo history records it.
      for (const order of spec.orders) {
        let orderRow = await findByIdempotency("court_orders", order.seedKey);
        if (!orderRow) {
          const linkedProceeding = order.linkedSittingSeedKey
            ? await findByIdempotency("proceedings", order.linkedSittingSeedKey)
            : null;
          const result = await writeCourtOrderCore(ctx, {
            firmId,
            matterId: String(matter._id),
            matter,
            actor: authorForSitting(["A. Ogunleye"], userByRole),
            proceedingId: linkedProceeding ? String(linkedProceeding._id) : undefined,
            orderType: order.orderType,
            description: order.description,
            madeOn: order.madeOn,
            complianceDeadline: order.deadline?.date,
            deadlineSource: order.deadline?.source,
            windowDays: order.deadline?.windowDays,
            counting: order.deadline?.counting,
            source: "demo_seed",
            note: order.note,
            idempotencyKey: order.seedKey,
          });
          if (!result.duplicate) seededOrders++;
          orderRow = await ctx.db.get(result.orderId as any);
        }
        if (order.compliedOn && orderRow && String(orderRow.status) === "active") {
          await applyOrderStatusTransitionCore(ctx, {
            firmId,
            matterId: String(matter._id),
            matter,
            actor: authorForSitting(["A. Ogunleye"], userByRole),
            orderId: String(orderRow._id),
            fromStatus: "active",
            toStatus: "complied",
            reason: order.note || "Compliance recorded per the demo case history.",
            compliedOn: order.compliedOn,
          });
        }
      }

      // 6. Substantive counsel notes (type 'user' — never mixed into the
      //    formal endorsement timeline).
      for (const note of spec.notes) {
        if (await findNoteBySeedKey(note.seedKey)) continue;
        const author = userByRole[note.author];
        await ctx.db.insert("notePages", {
          firmId,
          matterId: String(matter._id),
          title: note.title,
          content: note.content,
          type: "user",
          authorId: String(author._id),
          userId: String(author._id),
          demoSeedKey: note.seedKey,
          createdAt: iso(new Date(note.date).getTime()),
          updatedAt: iso(new Date(note.date).getTime()),
        } as any);
        seededNotes++;
      }

      // 7. Tasks (internal legal work — isSharedWithPortal stays false).
      for (const task of spec.tasks) {
        if (await findTaskByIdempotency(task.seedKey)) continue;
        const assignee = userByRole[task.assignee];
        await ctx.db.insert("tasks", {
          firmId,
          id: crypto.randomUUID(),
          title: task.title,
          description: task.description,
          status: task.status === "done" ? "done" : task.status === "in-progress" ? "in_progress" : "todo",
          dueDate: task.dueDate,
          assignedUsers: [String(assignee._id)],
          assigneeType: "team",
          isSharedWithPortal: false,
          matterId: String(matter._id),
          creatorId: String(users.partner._id),
          priority: task.priority === "high" ? "High" : task.priority === "low" ? "Low" : "Medium",
          checklist: task.checklist
            ? {
                id: `${task.seedKey}:CHECKLIST`,
                items: task.checklist.map((text, i) => ({
                  id: `${task.seedKey}:C${i + 1}`,
                  text,
                  completed: task.status === "done",
                })),
              }
            : undefined,
          idempotencyKey: task.seedKey,
          completedAt: task.doneAt ? iso(new Date(task.doneAt).getTime()) : undefined,
          createdAt: iso(new Date(task.dueDate).getTime() - 7 * DAY_MS),
          updatedAt: task.doneAt ? iso(new Date(task.doneAt).getTime()) : now,
        } as any);
        seededTasks++;
      }

      // 8. Non-proceeding diary rows (filing deadlines, registry follow-ups).
      for (const event of spec.extraEvents) {
        if (await findEventBySeedKey(event.seedKey)) continue;
        await ctx.db.insert("events", {
          firmId,
          title: event.title,
          description: event.description || "Demo diary entry for the matter's operational history.",
          matterTitle: spec.title,
          type: event.type,
          date: event.date,
          status: "Active",
          court: event.court || spec.court,
          judicialDivision: spec.judicialDivision,
          matterId: String(matter._id),
          assignedUsers: spec.assigned.map((role) => String(userByRole[role]._id)),
          demoSeedKey: event.seedKey,
          createdAt: now,
          updatedAt: now,
        } as any);
        seededEvents++;
      }

      // 9. Documents — structured preview content, DEMO-labelled, no fake
      //    binaries (content-only documents the preview surfaces can render).
      for (const doc of spec.documents) {
        if (await findDocumentBySeedKey(doc.seedKey)) continue;
        await ctx.db.insert("documents", {
          firmId,
          title: doc.title,
          matterId: String(matter._id),
          content: composeDemoDocument({
            doc: doc.doc,
            matterTitle: spec.title,
            suitNumber: spec.suitNumber,
            court: spec.court,
            judicialDivision: spec.judicialDivision,
            docTitle: doc.title,
            filingPosture: doc.courtProcess ? "filed process — demo" : "counsel work product — demo",
          }),
          dateFiled: doc.dateFiled,
          documentType: doc.documentType,
          isCourtProcess: doc.courtProcess ? true : undefined,
          assignedUsers: spec.assigned.map((role) => String(userByRole[role]._id)),
          source: "demo_seed",
          demoSeedKey: doc.seedKey,
          createdAt: iso(new Date(doc.dateFiled).getTime()),
          updatedAt: iso(new Date(doc.dateFiled).getTime()),
        } as any);
        seededDocuments++;
      }

      // 10. Fees — INTEGER KOBO per the money rule (₦50,000.00 = 5,000,000).
      //     Routed through the fees.ts insert CORE (the sole-writer
      //     guarantee): the demo path never becomes a second writer.
      for (const fee of spec.fees) {
        if (await findByIdempotency("fee_entries", fee.seedKey)) continue;
        const nowIso = iso(Date.now());
        await insertFeeEntryCore(ctx, {
          firmId,
          matterId: String(matter._id),
          label: fee.label,
          feeKind: fee.feeKind,
          amountKobo: Math.round(fee.amountNaira * 100),
          incurredOn: fee.incurredOn,
          paidOn: fee.paidOn,
          notes: fee.notes,
          idempotencyKey: fee.seedKey,
          recordedById: String(users.associate._id),
          recordedByName: String((users.associate as any).name || ""),
          createdAt: iso(new Date(fee.incurredOn).getTime()),
          updatedAt: iso(new Date(fee.incurredOn).getTime()),
        } as any);
        seededFees++;
      }

      // 11. Trust ledger — idempotent, matter-attributed, running balance
      //     recomputed in the seed order so balanceAfter is coherent.
      for (const tx of spec.trust) {
        if (await findTrustByIdempotency(tx.seedKey)) continue;
        const matterTxs = (await ctx.db
          .query("trust_transactions")
          .withIndex("by_matter", (q: any) => q.eq("matterId", String(matter._id)))
          .collect()) as any[];
        let running = 0;
        for (const row of matterTxs) {
          const amt = Math.round((Number(row.amount) || 0) * 100);
          if (row.type === "deposit") running += amt;
          else if (row.type === "reversal") continue;
          else running -= amt;
        }
        const amountKobo = Math.round(tx.amountNaira * 100);
        running += tx.type === "deposit" ? amountKobo : -amountKobo;
        await ctx.db.insert("trust_transactions", {
          firmId,
          matterId: String(matter._id),
          clientName: spec.client.name,
          type: tx.type,
          amount: tx.amountNaira,
          description: tx.description,
          reference: tx.reference,
          recordedBy: String(users.associate._id),
          recordedByName: String((users.associate as any).name || ""),
          balanceAfter: Math.round(running / 100) / 100,
          idempotencyKey: tx.seedKey,
          createdAt: new Date(tx.date).getTime(),
          updatedAt: new Date(tx.date).getTime(),
        } as any);
        seededTrust++;
      }
    }

    return {
      success: true,
      seedVersion: VEGA_LITIGATION_SEED_VERSION,
      matters: Object.keys(createdMatters).length,
      sittings: seededSittings,
      applications: seededApplications,
      orders: seededOrders,
      notes: seededNotes,
      tasks: seededTasks,
      events: seededEvents,
      documents: seededDocuments,
      fees: seededFees,
      trustTransactions: seededTrust,
    };
  },
});

// Convex function files export only their registered functions — no default
// export (codegen validates every export as a Convex function).
