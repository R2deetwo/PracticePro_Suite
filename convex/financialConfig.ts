/**
 * convex/financialConfig.ts — ORGANISATION FINANCIAL CONFIGURATION
 * (Atrium Financials programme, master spec Phase Nine, 2026-12-26).
 *
 * The configuration area for: reporting framework label, accounting basis,
 * financial-year start month, tax price-mode default and financial approval
 * thresholds. Server-enforced (Admin/Founder only), audited, and honest:
 * `reportingFramework` is a PREPARATION LABEL for the accountant — the
 * software never asserts that a firm is IFRS/FRC compliant (master spec
 * non-negotiable principle 12).
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireStaffCaller } from "./callerAuth";
import { Id } from "./_generated/dataModel";

export const getFinancialConfig = query({
  args: {
    firmId: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    if (!firm) throw new Error("Firm not found.");
    return {
      financialYearStartMonth: typeof firm.financialYearStartMonth === "number" ? firm.financialYearStartMonth : 1,
      accountingBasis: firm.accountingBasis ?? "accrual",
      reportingFramework: firm.reportingFramework ?? "ifrs_sme",
      functionalCurrency: "NGN",
      vatPriceMode: firm.taxSettings?.vatPriceMode ?? "exclusive",
      financialApprovalSettings: {
        creditNotesRequired: firm.financialApprovalSettings?.creditNotesRequired === true,
        periodReopenRequired: firm.financialApprovalSettings?.periodReopenRequired !== false, // default ON
        journalReversalRequired: firm.financialApprovalSettings?.journalReversalRequired === true,
        requireApprovalAboveKobo: firm.financialApprovalSettings?.requireApprovalAboveKobo ?? null,
        approverRoles: firm.financialApprovalSettings?.approverRoles ?? ["Admin", "Founder"],
      },
    };
  },
});

export const updateFinancialConfig = mutation({
  args: {
    firmId: v.string(),
    financialYearStartMonth: v.optional(v.number()),
    accountingBasis: v.optional(v.union(v.literal("accrual"), v.literal("cash"))),
    reportingFramework: v.optional(v.union(v.literal("ifrs"), v.literal("ifrs_sme"), v.literal("other"))),
    vatPriceMode: v.optional(v.union(v.literal("inclusive"), v.literal("exclusive"))),
    creditNotesRequired: v.optional(v.boolean()),
    periodReopenRequired: v.optional(v.boolean()),
    journalReversalRequired: v.optional(v.boolean()),
    reason: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    if (!["Admin", "Founder"].includes(String(user.role || ""))) {
      throw new Error("Only Admin/Founder roles can change the financial configuration.");
    }
    if (args.reason.trim().length < 5) {
      throw new Error("A reason is required — financial configuration changes are audit-trailed.");
    }
    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    if (!firm) throw new Error("Firm not found.");

    const patch: Record<string, any> = {};
    if (args.financialYearStartMonth !== undefined) {
      const m = Math.round(args.financialYearStartMonth);
      if (!(m >= 1 && m <= 12)) throw new Error("Financial-year start month must be 1–12.");
      patch.financialYearStartMonth = m;
    }
    if (args.accountingBasis !== undefined) patch.accountingBasis = args.accountingBasis;
    if (args.reportingFramework !== undefined) patch.reportingFramework = args.reportingFramework;

    const settings: any = { ...(firm.financialApprovalSettings ?? {}) };
    let settingsTouched = false;
    if (args.creditNotesRequired !== undefined) { settings.creditNotesRequired = args.creditNotesRequired; settingsTouched = true; }
    if (args.periodReopenRequired !== undefined) { settings.periodReopenRequired = args.periodReopenRequired; settingsTouched = true; }
    if (args.journalReversalRequired !== undefined) { settings.journalReversalRequired = args.journalReversalRequired; settingsTouched = true; }

    let taxSettings = firm.taxSettings ?? {};
    let taxTouched = false;
    if (args.vatPriceMode !== undefined) { taxSettings = { ...taxSettings, vatPriceMode: args.vatPriceMode }; taxTouched = true; }

    const before = {
      financialYearStartMonth: firm.financialYearStartMonth ?? null,
      accountingBasis: firm.accountingBasis ?? null,
      reportingFramework: firm.reportingFramework ?? null,
      vatPriceMode: firm.taxSettings?.vatPriceMode ?? "exclusive",
      financialApprovalSettings: firm.financialApprovalSettings ?? null,
    };

    if (Object.keys(patch).length > 0) await ctx.db.patch(firm._id, patch);
    if (settingsTouched) await ctx.db.patch(firm._id, { financialApprovalSettings: settings });
    if (taxTouched) await ctx.db.patch(firm._id, { taxSettings });

    const after = {
      financialYearStartMonth: patch.financialYearStartMonth ?? before.financialYearStartMonth,
      accountingBasis: patch.accountingBasis ?? before.accountingBasis,
      reportingFramework: patch.reportingFramework ?? before.reportingFramework,
      vatPriceMode: taxTouched ? args.vatPriceMode : before.vatPriceMode,
      financialApprovalSettings: settingsTouched ? settings : before.financialApprovalSettings,
    };
    await (ctx.db as any).insert("financial_audit_log", {
      firmId: args.firmId,
      tableName: "firms",
      recordId: String(firm._id),
      action: "update_financial_config",
      actorEmail: user.email ?? null,
      reason: args.reason.trim(),
      beforeState: before,
      afterState: after,
      createdAt: Date.now(),
    });
    return true;
  },
});

/** Server-side guard used by reports to resolve the firm's FY window. */
export const getFinancialYearWindow = query({
  args: {
    firmId: v.string(),
    year: v.optional(v.number()), // calendar year of interest; default = today's FY
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireStaffCaller(ctx, { userEmail: args.userEmail, sessionToken: args.sessionToken, firmId: args.firmId });
    const firm: any = await ctx.db.get(args.firmId as Id<"firms">);
    const startMonth = typeof firm?.financialYearStartMonth === "number" ? firm.financialYearStartMonth : 1;
    const now = new Date();
    const todayISO = now.toISOString().slice(0, 10);
    // Local mirror of generalLedger.fiscalYearForDate (kept in lockstep).
    const [y, mo] = todayISO.split("-").map(Number);
    const refYear = args.year ?? (mo < startMonth ? y - 1 : y);
    const pad = (n: number) => String(n).padStart(2, "0");
    const startISO = `${refYear}-${pad(startMonth)}-01`;
    const endYear = startMonth === 1 ? refYear : refYear + 1;
    const endMonth = startMonth === 1 ? 12 : startMonth - 1;
    const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    return {
      fiscalYear: `FY${refYear}`,
      startMonth,
      startISO,
      endISO: `${endYear}-${pad(endMonth)}-${pad(lastDay)}`,
      priorFiscalYear: `FY${refYear - 1}`,
    };
  },
});
