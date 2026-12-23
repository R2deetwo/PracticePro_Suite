/**
 * portability — Convex side of the data-portability engine.
 * ===========================================================================
 * Client parsing/validation is a convenience; the server is the authority.
 * Every mutation here re-derives the workspace from the verified session and
 * NEVER trusts a workbook-supplied firmId, role or ownership claim.
 *
 * IMPORT SAFETY MODEL
 *   • One import operation per import identifier (idempotent start).
 *   • Bounded batches (<= 50 rows) applied inside one Convex mutation; each
 *     applied row is journalled with before/after state in the same
 *     transaction, so a failed batch leaves no half-applied rows.
 *   • Row keys are idempotent: re-submitting the same import and row key is a
 *     no-op (checked through import_records.by_import_row).
 *   • Natural keys (contact email/phone, matter reference, property name)
 *     are checked server-side so a duplicate import becomes an update, never a
 *     second record.
 *   • Rollback walks the journal in reverse and refuses to touch a record
 *     whose server revision changed after the import (newer work is kept).
 *
 * FINANCIAL SAFETY
 *   Invoices, ledger rows and fee entries are deliberately absent from the
 *   import allowlist: invoice numbers are issued by an atomic server sequence
 *   and money figures are recomputed by the invoice fence. Importing them
 *   would bypass both.
 */

import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { api } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { resolveRecordForUpdate } from "./myFunctions";

export const SAMPLE_PROVENANCE = "practicepro-sample-generator-v1";
export const MAX_IMPORT_BATCH_ROWS = 50;

/**
 * SERVER-SIDE ALLOWLIST — intentionally independent of the client catalog.
 * The client may send only these fields, and only for these tables. Adding a
 * table here requires the same fields to exist in the client catalog.
 */
const IMPORTABLE: Record<string, { required: string[]; fields: string[] }> = {
  contacts: {
    required: ["name"],
    fields: ["name", "email", "phone", "contactType", "category", "jobTitle", "companyName", "address", "website", "identificationNumber", "taxId", "nextOfKin", "dateOfBirth", "notes", "isArchived"],
  },
  properties: {
    required: ["name"],
    fields: ["name", "address", "category", "status", "propertyType", "ownershipType", "value", "rentCollectionMode", "description", "contactId", "matterId"],
  },
  matters: {
    required: ["referenceNumber", "title"],
    // The proceedings-owned hearing date is deliberately absent: the
    // proceedings transaction is its sole writer (reminders + audit rely on it).
    fields: ["referenceNumber", "suitNumber", "title", "type", "subCategory", "clientId", "court", "judicialDivision", "stage", "status", "presidingJudge", "courtRoom", "opposingCounsel", "assignedUsers", "hourlyRate", "fixedFeeAmount", "billingModel", "createdAt"],
  },
  tasks: {
    required: ["title"],
    fields: ["title", "status", "priority", "dueDate", "assignedUsers", "assigneeType", "matterId", "isSharedWithPortal", "createdAt", "description"],
  },
  events: {
    required: ["title"],
    fields: ["title", "type", "date", "endDate", "status", "matterId", "court", "judicialDivision", "assignedUsers", "description"],
  },
  timeEntries: {
    required: [],
    fields: ["date", "matterId", "user_id", "duration", "rate", "billable", "billedInInvoiceId", "description"],
  },
  expenses: {
    required: [],
    fields: ["date", "matterId", "amount", "isBillable", "billedInInvoiceId", "description"],
  },
};

const SAMPLE_PURGE_TABLES = ["contacts", "properties", "matters", "tasks", "events", "timeEntries", "expenses"];

function sanitizeRecord(entity: string, input: any): Record<string, unknown> {
  const spec = IMPORTABLE[entity];
  if (!spec) throw new Error(`Entity "${entity}" cannot be imported.`);
  const out: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (input && input[field] !== undefined) out[field] = input[field];
  }
  for (const key of Object.keys(out)) {
    if (key.startsWith("_") || key.startsWith("temp")) delete out[key];
  }
  return out;
}

function requireFields(entity: string, data: Record<string, unknown>) {
  for (const field of IMPORTABLE[entity].required) {
    const value = data[field];
    if (value === undefined || value === null || String(value).trim() === "") {
      throw new Error(`Row is missing required field "${field}" for ${entity}.`);
    }
  }
}

function hash32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic UUID-shaped id from (importId, rowKey) — replays are no-ops. */
function deterministicId(importId: string, rowKey: string): string {
  const seed = `${importId}:${rowKey}`;
  const h1 = hash32(seed);
  const h2 = hash32(`${seed}#2`);
  const h3 = hash32(`${seed}#3`);
  const h4 = hash32(`${seed}#4`);
  const hex = (n: number, width: number) => n.toString(16).padStart(width, "0").slice(-width);
  return `${hex(h1, 8)}-${hex(h2 & 0xffff, 4)}-${hex((h3 & 0x0fff) | 0x4000, 4)}-${hex((h4 & 0x3fff) | 0x8000, 4)}-${hex(h4 ^ h2, 12)}`;
}

async function findByNaturalKey(
  ctx: any,
  entity: string,
  firmId: string,
  data: Record<string, unknown>,
): Promise<any | null> {
  if (entity === "contacts") {
    const email = String(data.email ?? "").trim().toLowerCase();
    const phone = String(data.phone ?? "").replace(/[^\d]/g, "");
    if (!email && !phone) return null;
    const rows = await ctx.db
      .query("contacts")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    return (
      rows.find(
        (row: any) =>
          (email && String(row.email ?? "").trim().toLowerCase() === email) ||
          (phone && String(row.phone ?? "").replace(/[^\d]/g, "") === phone),
      ) ?? null
    );
  }
  if (entity === "properties") {
    const name = String(data.name ?? "").trim().toLowerCase();
    if (!name) return null;
    const rows = await ctx.db
      .query("properties")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    return rows.find((row: any) => String(row.name ?? "").trim().toLowerCase() === name) ?? null;
  }
  if (entity === "matters") {
    const reference = String(data.referenceNumber ?? "").trim();
    if (!reference) return null;
    const rows = await ctx.db
      .query("matters")
      .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
      .collect();
    return rows.find((row: any) => String(row.referenceNumber ?? "").trim() === reference) ?? null;
  }
  return null;
}

async function journalRow(
  ctx: any,
  row: {
    importId: string;
    firmId: string;
    entity: string;
    rowKey: string;
    action: string;
    recordId?: string;
    before?: unknown;
    after?: unknown;
    batch: number;
    error?: string;
  },
) {
  await ctx.db.insert("import_records", { ...row, at: new Date().toISOString() });
}

async function writeAudit(
  ctx: any,
  firmId: string,
  user: any,
  action: string,
  resourceId: string,
  metadata: Record<string, unknown>,
) {
  await ctx.db.insert("audit_logs", {
    firmId,
    actorId: user?._id != null ? String(user._id) : undefined,
    actorName: user?.name ?? undefined,
    actorRole: user?.role ?? undefined,
    action,
    resource: "portability_import",
    resourceId,
    metadata,
    timestamp: Date.now(),
  });
}

export const startImport = mutation({
  args: {
    importId: v.string(),
    source: v.string(),
    plannedRows: v.number(),
    entityCounts: v.optional(v.any()),
    sampleProvenance: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.importId)) {
      throw new Error("Invalid import identifier.");
    }
    const existing = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();

    if (existing) {
      if (existing.firmId !== firmId) {
        throw new Error("This import identifier is already in use by another workspace.");
      }
      // A failed import may be resumed with the same identifier.
      if (existing.status === "failed") {
        await ctx.db.patch(existing._id, { status: "running", error: undefined });
      }
      return { importId: existing.importId, status: existing.status === "failed" ? "running" : existing.status, resumed: true };
    }

    const now = new Date().toISOString();
    await ctx.db.insert("import_operations", {
      importId: args.importId,
      firmId,
      userId: user?._id != null ? String(user._id) : undefined,
      userEmail: user?.email ?? undefined,
      source: args.source,
      status: "running",
      plannedRows: args.plannedRows,
      startedAt: now,
      sampleProvenance: args.sampleProvenance === SAMPLE_PROVENANCE ? SAMPLE_PROVENANCE : undefined,
    });
    await writeAudit(ctx, firmId, user, "import_start", args.importId, {
      source: args.source,
      plannedRows: args.plannedRows,
      entityCounts: args.entityCounts,
    });
    return { importId: args.importId, status: "running", resumed: false };
  },
});

export const commitImportBatch = mutation({
  args: {
    importId: v.string(),
    entity: v.string(),
    rows: v.array(
      v.object({
        rowKey: v.string(),
        action: v.string(),
        recordId: v.optional(v.string()),
        data: v.any(),
        expectedUpdatedAt: v.optional(v.number()),
      }),
    ),
    batch: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const op = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();
    if (!op || op.firmId !== firmId) {
      throw new Error("Import operation not found in this workspace.");
    }
    if (op.status !== "running") {
      throw new Error(`Import is not running (status: ${op.status}).`);
    }
    if (!IMPORTABLE[args.entity]) {
      throw new Error(`Entity "${args.entity}" cannot be imported.`);
    }
    if (args.rows.length === 0) return { importId: args.importId, created: 0, updated: 0, skipped: 0 };
    if (args.rows.length > MAX_IMPORT_BATCH_ROWS) {
      throw new Error(`A batch may contain at most ${MAX_IMPORT_BATCH_ROWS} rows.`);
    }

    const batch = args.batch ?? 0;
    const isSampleImport = op.sampleProvenance === SAMPLE_PROVENANCE;
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const row of args.rows) {
      // Idempotency: this import + row key was already journalled.
      const prior = await ctx.db
        .query("import_records")
        .withIndex("by_import_row", (q) => q.eq("importId", args.importId).eq("rowKey", row.rowKey))
        .first();
      if (prior) {
        skipped += 1;
        continue;
      }

      const data = sanitizeRecord(args.entity, row.data);
      requireFields(args.entity, data);
      if (isSampleImport && row.action !== "update") {
        data.isSampleData = true;
        data.sampleProvenance = SAMPLE_PROVENANCE;
      }

      let action = row.action === "update" ? "update" : "create";
      let recordId = "";
      let before: any = null;

      if (action === "update") {
        if (!row.recordId) throw new Error("An update row needs a Record ID.");
        const resolved = await resolveRecordForUpdate(ctx, args.entity, row.recordId, firmId);
        recordId = String(resolved.docId);
        before = await ctx.db.get(resolved.docId as any);
        if (
          typeof row.expectedUpdatedAt === "number" &&
          before?.updatedAt &&
          Date.parse(String(before.updatedAt)) !== row.expectedUpdatedAt
        ) {
          throw new Error(
            `CONFLICT: record ${row.recordId} changed on the server after this import was prepared. Re-run the preview.`
          );
        }
      } else {
        // Duplicate import must never create a second record.
        const natural = await findByNaturalKey(ctx, args.entity, firmId, data);
        if (natural) {
          action = "update";
          recordId = String(natural._id);
          before = natural;
        }
      }

      if (action === "create") {
        const clientRecordId = deterministicId(args.importId, row.rowKey);
        const newId = await ctx.runMutation(api.myFunctions.createItem, {
          table: args.entity,
          data: { ...data, id: clientRecordId },
          sessionToken: args.sessionToken,
        });
        recordId = String(newId);
      } else {
        await ctx.runMutation(api.myFunctions.updateItem, {
          table: args.entity,
          id: recordId,
          data,
          sessionToken: args.sessionToken,
          ...(typeof row.expectedUpdatedAt === "number" ? { expectedUpdatedAt: row.expectedUpdatedAt } : {}),
        });
      }

      const after = await ctx.db.get(recordId as any);
      await journalRow(ctx, {
        importId: args.importId,
        firmId,
        entity: args.entity,
        rowKey: row.rowKey,
        action,
        recordId,
        before: before ?? undefined,
        after: after ?? undefined,
        batch,
      });
      if (action === "create") created += 1;
      else updated += 1;
    }

    await ctx.db.patch(op._id, {
      createdRows: (op.createdRows ?? 0) + created,
      updatedRows: (op.updatedRows ?? 0) + updated,
      skippedRows: (op.skippedRows ?? 0) + skipped,
    });

    return { importId: args.importId, created, updated, skipped };
  },
});

export const completeImport = mutation({
  args: { importId: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const op = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();
    if (!op || op.firmId !== firmId) throw new Error("Import operation not found in this workspace.");
    if (op.status === "rolled_back") throw new Error("This import was already rolled back.");
    await ctx.db.patch(op._id, { status: "completed", completedAt: new Date().toISOString(), error: undefined });
    await writeAudit(ctx, firmId, user, "import_complete", args.importId, {
      createdRows: op.createdRows ?? 0,
      updatedRows: op.updatedRows ?? 0,
      skippedRows: op.skippedRows ?? 0,
    });
    return { importId: args.importId, status: "completed" };
  },
});

export const failImport = mutation({
  args: { importId: v.string(), error: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const op = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();
    if (!op || op.firmId !== firmId) throw new Error("Import operation not found in this workspace.");
    if (op.status === "rolled_back") return { importId: args.importId, status: op.status };
    await ctx.db.patch(op._id, { status: "failed", error: args.error.slice(0, 500) });
    return { importId: args.importId, status: "failed" };
  },
});

export const rollbackImport = mutation({
  args: { importId: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const op = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();
    if (!op || op.firmId !== firmId) throw new Error("Import operation not found in this workspace.");
    if (op.status === "rolled_back") {
      return { importId: args.importId, rolledBack: 0, protected: 0, missing: 0 };
    }

    const journal = await ctx.db
      .query("import_records")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .collect();
    const applied = journal
      .filter((row: any) => !row.error && row.recordId)
      .sort((a: any, b: any) => (a.at < b.at ? 1 : a.at > b.at ? -1 : (b.batch ?? 0) - (a.batch ?? 0)));

    let rolledBack = 0;
    let protectedCount = 0;
    let missing = 0;

    for (const row of applied) {
      const doc = await ctx.db.get(row.recordId as any);
      if (!doc) {
        missing += 1;
        continue;
      }
      const currentMs = (doc as any).updatedAt ? Date.parse(String((doc as any).updatedAt)) : NaN;
      const afterMs = row.after?.updatedAt ? Date.parse(String(row.after.updatedAt)) : NaN;
      if (Number.isFinite(currentMs) && Number.isFinite(afterMs) && currentMs !== afterMs) {
        // Someone changed this record after the import — keep the newer work.
        protectedCount += 1;
        continue;
      }
      if (row.action === "create") {
        await ctx.db.delete(doc._id);
      } else {
        const restore: Record<string, unknown> = {};
        for (const key of Object.keys(row.after ?? {})) {
          if (key.startsWith("_")) continue;
          restore[key] = row.before ? row.before[key] : undefined;
        }
        await ctx.db.patch(doc._id, restore);
      }
      rolledBack += 1;
    }

    await ctx.db.patch(op._id, {
      status: "rolled_back",
      rolledBackAt: new Date().toISOString(),
    });
    await writeAudit(ctx, firmId, user, "import_rollback", args.importId, {
      rolledBack,
      protected: protectedCount,
      missing,
    });
    return { importId: args.importId, rolledBack, protected: protectedCount, missing };
  },
});

export const purgeSampleData = mutation({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const counts: Record<string, number> = {};
    let total = 0;
    for (const table of SAMPLE_PURGE_TABLES) {
      const rows = await ctx.db
        .query(table as any)
        .withIndex("by_firm", (q: any) => q.eq("firmId", firmId))
        .collect();
      const marked = rows.filter(
        (row: any) => row.isSampleData === true && row.sampleProvenance === SAMPLE_PROVENANCE,
      );
      for (const row of marked) {
        await ctx.db.delete(row._id);
      }
      if (marked.length > 0) counts[table] = marked.length;
      total += marked.length;
    }
    await writeAudit(ctx, firmId, user, "sample_purge", "sample", { total, counts });
    return { total, counts };
  },
});

export const recordExportAudit = mutation({
  args: {
    format: v.string(),
    mode: v.optional(v.string()),
    entities: v.optional(v.array(v.string())),
    rows: v.optional(v.number()),
    containsPii: v.optional(v.boolean()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { firmId, user } = await requireFirmUser(ctx, undefined, args.sessionToken);
    // No exported personal information is copied into the audit log.
    await ctx.db.insert("audit_logs", {
      firmId,
      actorId: user?._id != null ? String(user._id) : undefined,
      actorName: user?.name ?? undefined,
      actorRole: user?.role ?? undefined,
      action: "export",
      resource: "portability_export",
      metadata: {
        format: args.format,
        mode: args.mode,
        entities: args.entities ?? [],
        rows: args.rows,
        containsPii: args.containsPii ?? false,
      },
      timestamp: Date.now(),
    });
    return { ok: true };
  },
});

export const getImportOperation = query({
  args: { importId: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { firmId } = await requireFirmUser(ctx, undefined, args.sessionToken);
    const op = await ctx.db
      .query("import_operations")
      .withIndex("by_import", (q) => q.eq("importId", args.importId))
      .first();
    if (!op || op.firmId !== firmId) return null;
    return op;
  },
});
