import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireStaffCaller } from './callerAuth';
import {
  assessTaxEntry,
  calculatePropertyDisposalGainKobo,
  type TaxEntryInput,
  type TaxProfile,
  type TaxRule,
} from './taxComplianceEngine';

const sourceTables = {
  invoice: 'invoices',
  receipt: 'invoices',
  payment: 'payment_proofs',
  ledger_entry: 'ledger_entries',
  service_charge: 'service_charges',
  trust_transaction: 'trust_transactions',
  expense: 'expenses',
  credit_note: 'financial_audit_log',
  property: 'properties',
} as const;

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function storedNairaToKobo(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  return Number.isSafeInteger(rounded) && Math.abs(scaled - rounded) < 0.000001 ? rounded : undefined;
}

function sourceDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length < 10) return undefined;
  const date = value.slice(0, 10);
  return isIsoDate(date) ? date : undefined;
}

async function requireAdmin(ctx: any, firmId: string, sessionToken?: string, userEmail?: string) {
  const caller = await requireStaffCaller(ctx, { firmId, sessionToken, userEmail });
  if (caller.role !== 'Admin') {
    throw new Error('Only a firm Admin can change tax profiles or tax rules.');
  }
  return caller;
}

async function verifyEvidence(ctx: any, firmId: string, sourceType: string | undefined, sourceRecordId: string | undefined) {
  if (!sourceRecordId) return;
  if (!sourceType || sourceType === 'manual') {
    throw new Error('A source record ID requires a supported source type.');
  }
  const table = sourceTables[sourceType as keyof typeof sourceTables];
  if (!table) throw new Error('Unsupported evidence source type.');
  const records = await ctx.db
    .query(table as any)
    .withIndex('by_firm', (q: any) => q.eq('firmId', firmId))
    .take(5000);
  const found = records.some((record: any) =>
    String(record._id) === sourceRecordId || String(record.id ?? '') === sourceRecordId
  );
  if (!found) throw new Error('The linked source record was not found in this firm.');
}

export const getTaxWorkspace = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    const firmId = caller.firmId as string;
    const [profiles, rules, entries, disposals, invoices, expenses, paymentProofs, propertyLedger, trustTransactions, obligations, properties] = await Promise.all([
      ctx.db.query('tax_profiles').withIndex('by_firm', (q) => q.eq('firmId', firmId)).take(2),
      ctx.db.query('tax_rules').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('tax_entries').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(2000),
      ctx.db.query('tax_disposals').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('invoices').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('expenses').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('payment_proofs').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('ledger_entries').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('trust_transactions').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      // 2026-12-17 (owner brief §6): the guided compliance-workflow records.
      ctx.db.query('tax_obligations').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      // 2026-12-17 (owner brief §5.2): property names so the source-record
      // list can GROUP ledger entries by property instead of a flat
      // unit-by-unit scroll.
      ctx.db.query('properties').withIndex('by_firm', (q) => q.eq('firmId', firmId)).take(2000),
    ]);
    const propertyById = new Map<string, { name: string; address?: string }>();
    for (const p of properties as any[]) {
      propertyById.set(String(p._id), {
        name: String(p.name || p.address || 'Property'),
        address: p.address ? String(p.address) : undefined,
      });
      if (p.id && String(p.id) !== String(p._id)) {
        propertyById.set(String(p.id), {
          name: String(p.name || p.address || 'Property'),
          address: p.address ? String(p.address) : undefined,
        });
      }
    }
    const propertyName = (id: string | undefined): string | undefined => {
      if (!id) return undefined;
      const hit = propertyById.get(String(id));
      if (!hit) return undefined;
      return hit.address ? `${hit.name} · ${hit.address.split(',')[0]}` : hit.name;
    };
    const profile = (profiles[0] ?? null) as TaxProfile | null;
    const currentRules = rules.map((rule) => ({
      id: String(rule._id),
      key: rule.ruleKey,
      rateBasisPoints: rule.rateBasisPoints,
      thresholdKobo: rule.thresholdKobo,
      sourceName: rule.sourceName,
      sourceReference: rule.sourceReference,
      effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo,
      verificationStatus: rule.verificationStatus as 'needs_verification' | 'verified',
      verifiedBy: rule.verifiedBy,
      verifiedAt: rule.verifiedAt,
    }));
    const ruleById = new Map(currentRules.map((rule) => [rule.id, rule]));
    const assessedEntries = entries
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((row) => {
        const entry = {
          ...row,
          id: String(row._id),
        } as unknown as TaxEntryInput;
        const assessment = assessTaxEntry(entry, profile, row.ruleId ? ruleById.get(row.ruleId) : undefined);
        return { ...row, id: String(row._id), assessment };
      });
    const sourceCandidates = [
      ...invoices
        .filter((row) => row.recordStatus !== 'voided' && row.recordStatus !== 'test')
        .map((row) => ({
          sourceType: 'invoice',
          sourceRecordId: String(row._id),
          product: row.product === 'property' ? 'property' : 'legal',
          productNeedsReview: row.product !== 'property' && row.product !== 'legal',
          kind: 'gross_inflow',
          amountKobo: storedNairaToKobo(row.total_amount ?? row.subTotal),
          transactionDate: sourceDate(row.issueDate),
          description: `Invoice ${row.invoiceNumber ?? row.id ?? row._id}`,
          externalReference: row.providerReference ?? undefined,
          recordedVatKobo: storedNairaToKobo(row.taxAmount),
          recordedWhtKobo: storedNairaToKobo(row.withholdingAmount),
          status: row.status ?? 'unknown',
          evidenceStatus: 'Invoice source — reconcile VAT/WHT flags and line classification.',
        })),
      ...expenses.map((row) => ({
        sourceType: 'expense',
        sourceRecordId: String(row._id),
        product: 'legal',
        productNeedsReview: true,
        kind: 'deductible_expense',
        amountKobo: storedNairaToKobo(row.amount),
        transactionDate: sourceDate(row.date),
        description: row.description ?? `Expense ${row.id ?? row._id}`,
        externalReference: undefined,
        recordedVatKobo: undefined,
        recordedWhtKobo: undefined,
        status: 'recorded',
        evidenceStatus: 'Expense record — deductibility is not determined.',
      })),
      ...paymentProofs.map((row) => ({
        sourceType: 'payment',
        sourceRecordId: String(row._id),
        product: 'property',
        productNeedsReview: false,
        kind: 'gross_inflow',
        amountKobo: storedNairaToKobo(row.amount),
        transactionDate: undefined,
        description: row.description ?? `Payment proof ${row._id}`,
        externalReference: row.paystackReference ?? undefined,
        recordedVatKobo: undefined,
        recordedWhtKobo: undefined,
        status: row.status ?? 'unknown',
        evidenceStatus: row.status === 'approved' || row.status === 'verified'
          ? 'Payment proof approved — classify against underlying obligation.'
          : 'Payment proof is not approved/verified; do not treat as collected revenue.',
      })),
      ...propertyLedger.map((row) => ({
        sourceType: 'ledger_entry',
        sourceRecordId: String(row._id),
        product: 'property',
        productNeedsReview: false,
        kind: 'gross_inflow',
        amountKobo: storedNairaToKobo(row.amount),
        transactionDate: row.timestamp ? new Date(row.timestamp).toISOString().slice(0, 10) : undefined,
        description: row.description ?? `${row.type} ledger entry`,
        externalReference: row.paymentRef ?? row.txHash ?? undefined,
        recordedVatKobo: undefined,
        recordedWhtKobo: undefined,
        status: row.status ?? 'unknown',
        evidenceStatus: 'Property ledger entry — owner/manager role and rent/service-charge classification need review.',
        // 2026-12-17 (owner brief §5.2): grouping keys so the console can
        // render these nested by property → unit instead of one flat list.
        propertyId: row.propertyId ? String(row.propertyId) : undefined,
        propertyName: propertyName(row.propertyId ? String(row.propertyId) : undefined),
        unitId: row.unitId ? String(row.unitId) : undefined,
        chargeType: row.type ? String(row.type) : undefined,
      })),
      ...trustTransactions.map((row) => ({
        sourceType: 'trust_transaction',
        sourceRecordId: String(row._id),
        product: 'legal',
        productNeedsReview: false,
        kind: row.type === 'transfer' ? 'gross_inflow' : 'pass_through',
        amountKobo: storedNairaToKobo(row.amount),
        transactionDate: row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : undefined,
        description: row.description ?? `Trust ${row.type}`,
        externalReference: row.reference ?? undefined,
        recordedVatKobo: undefined,
        recordedWhtKobo: undefined,
        status: row.type ?? 'unknown',
        evidenceStatus: row.type === 'transfer'
          ? 'Trust transfer — earning/recognition into firm revenue needs evidence and review.'
          : 'Trust transaction — client funds are not automatically earned firm revenue.',
      })),
    ];

    return {
      profile,
      rules: currentRules,
      entries: assessedEntries,
      disposals,
      sourceCandidates,
      obligations: (obligations as any[]).map((row) => ({ ...row, id: String(row._id) })),
      audit: await ctx.db.query('tax_audit_log')
        .withIndex('by_firm', (q) => q.eq('firmId', firmId))
        .order('desc')
        .take(500),
    };
  },
});

export const getTaxPreflightSummary = query({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireStaffCaller(ctx, {
      firmId: args.firmId,
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
    });
    const firmId = caller.firmId as string;
    const [profiles, rules, entries, invoices, expenses, proofs, ledgerRows, trustRows] = await Promise.all([
      ctx.db.query('tax_profiles').withIndex('by_firm', (q) => q.eq('firmId', firmId)).take(1),
      ctx.db.query('tax_rules').withIndex('by_firm', (q) => q.eq('firmId', firmId)).take(500),
      ctx.db.query('tax_entries').withIndex('by_firm', (q) => q.eq('firmId', firmId)).take(2000),
      ctx.db.query('invoices').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('expenses').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('payment_proofs').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('ledger_entries').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
      ctx.db.query('trust_transactions').withIndex('by_firm', (q) => q.eq('firmId', firmId)).order('desc').take(500),
    ]);
    const profile = profiles[0];
    const missingProfileFields = [
      !profile?.tin?.trim() ? 'TIN' : null,
      !profile?.entityType ? 'entity type' : null,
      !Number.isSafeInteger(profile?.annualTurnoverKobo) ? 'annual turnover' : null,
      !profile?.fixedAssetsIndicator || profile.fixedAssetsIndicator === 'unknown' ? 'fixed-asset indicator' : null,
      !profile?.vatRegistrationStatus || profile.vatRegistrationStatus === 'unknown' ? 'VAT registration status' : null,
      !profile?.taxAuthority || profile.taxAuthority === 'UNSPECIFIED' ? 'tax authority' : null,
    ].filter((field): field is string => field !== null);
    const needsReviewEntries = entries.filter((entry) => entry.status !== 'ready').length;
    const unverifiedRules = rules.filter((rule) => rule.verificationStatus !== 'verified').length;
    return {
      product: 'Vega and Atrium',
      status: missingProfileFields.length || needsReviewEntries || unverifiedRules ? 'needs_verification' : 'preflight_complete',
      missingProfileFields,
      unverifiedRuleCount: unverifiedRules,
      ledgerEntriesNeedingReview: needsReviewEntries,
      recordedTaxEntryCount: entries.length,
      sourceRecordCounts: {
        invoices: invoices.length,
        expenses: expenses.length,
        paymentProofs: proofs.length,
        propertyLedgerEntries: ledgerRows.length,
        trustTransactions: trustRows.length,
      },
      note: 'Completeness findings only. This preflight does not calculate tax, determine legal treatment, approve a credit, or confirm statutory liability.',
    };
  },
});

export const saveTaxProfile = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    tin: v.optional(v.string()),
    entityType: v.optional(v.union(
      v.literal('incorporated_company'),
      v.literal('partnership'),
      v.literal('sole_practitioner'),
      v.literal('individual_landlord'),
    )),
    annualTurnoverKobo: v.optional(v.number()),
    fixedAssetsIndicator: v.optional(v.union(v.literal('yes'), v.literal('no'), v.literal('unknown'))),
    vatRegistrationStatus: v.optional(v.union(v.literal('registered'), v.literal('not_registered'), v.literal('unknown'))),
    taxAuthority: v.optional(v.union(v.literal('NRS'), v.literal('STATE_IRS'), v.literal('BOTH'), v.literal('UNSPECIFIED'))),
    stateOfTaxRegistration: v.optional(v.string()),
    propertyRole: v.optional(v.union(v.literal('manager'), v.literal('owner'), v.literal('hybrid'), v.literal('not_applicable'), v.literal('unknown'))),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    if (args.annualTurnoverKobo !== undefined &&
      (!Number.isSafeInteger(args.annualTurnoverKobo) || args.annualTurnoverKobo < 0)) {
      throw new Error('Annual turnover must be a non-negative integer number of kobo.');
    }
    const existing = await ctx.db.query('tax_profiles')
      .withIndex('by_firm', (q) => q.eq('firmId', caller.firmId as string))
      .first();
    const beforeState = existing ?? null;
    const now = Date.now();
    const actorId = String(caller._id);
    const values = {
      firmId: caller.firmId as string,
      ...(args.tin !== undefined ? { tin: args.tin.trim() } : {}),
      ...(args.entityType !== undefined ? { entityType: args.entityType } : {}),
      ...(args.annualTurnoverKobo !== undefined ? { annualTurnoverKobo: args.annualTurnoverKobo } : {}),
      ...(args.fixedAssetsIndicator !== undefined ? { fixedAssetsIndicator: args.fixedAssetsIndicator } : {}),
      ...(args.vatRegistrationStatus !== undefined ? { vatRegistrationStatus: args.vatRegistrationStatus } : {}),
      ...(args.taxAuthority !== undefined ? { taxAuthority: args.taxAuthority } : {}),
      ...(args.stateOfTaxRegistration !== undefined ? { stateOfTaxRegistration: args.stateOfTaxRegistration.trim() } : {}),
      ...(args.propertyRole !== undefined ? { propertyRole: args.propertyRole } : {}),
      updatedAt: now,
      updatedBy: actorId,
    };
    const recordId = existing
      ? String(existing._id)
      : String(await ctx.db.insert('tax_profiles', values));
    if (existing) await ctx.db.patch(existing._id, values);
    await ctx.db.insert('tax_audit_log', {
      firmId: caller.firmId as string,
      action: existing ? 'profile_updated' : 'profile_created',
      recordType: 'tax_profile',
      recordId,
      actorId,
      actorEmail: caller.email ?? undefined,
      reason: 'Tax profile saved by firm Admin.',
      beforeState: beforeState ?? undefined,
      afterState: values,
      createdAt: now,
    });
    return { success: true, recordId };
  },
});

export const saveTaxRule = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    ruleKey: v.string(),
    label: v.string(),
    rateBasisPoints: v.optional(v.number()),
    thresholdKobo: v.optional(v.number()),
    sourceName: v.string(),
    sourceReference: v.string(),
    effectiveFrom: v.string(),
    effectiveTo: v.optional(v.string()),
    markVerified: v.boolean(),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    if (args.rateBasisPoints !== undefined &&
      (!Number.isSafeInteger(args.rateBasisPoints) || args.rateBasisPoints < 0)) {
      throw new Error('Rate must be configured as a non-negative integer number of basis points.');
    }
    if (args.thresholdKobo !== undefined &&
      (!Number.isSafeInteger(args.thresholdKobo) || args.thresholdKobo < 0)) {
      throw new Error('Threshold must be a non-negative integer number of kobo.');
    }
    const sourceName = args.sourceName.trim();
    const sourceReference = args.sourceReference.trim();
    const effectiveFrom = args.effectiveFrom.trim();
    const effectiveTo = args.effectiveTo?.trim();
    const label = args.label.trim();
    const ruleKey = args.ruleKey.trim();
    if (!sourceName || !sourceReference || !effectiveFrom || !label || !ruleKey) {
      throw new Error('Rule name, source, source reference and effective date are required.');
    }
    if (!isIsoDate(effectiveFrom) ||
      (effectiveTo && (!isIsoDate(effectiveTo) || effectiveTo < effectiveFrom))) {
      throw new Error('Rule effective dates must be valid ISO dates, with the end date on or after the start date.');
    }
    if (args.markVerified && (!args.rateBasisPoints && args.rateBasisPoints !== 0)) {
      throw new Error('A verified tax rule needs an explicitly configured rate.');
    }
    const existingVersions = await ctx.db.query('tax_rules')
      .withIndex('by_firm_key', (q) => q.eq('firmId', caller.firmId as string).eq('ruleKey', ruleKey))
      .take(500);
    if (existingVersions.some((rule) => rule.effectiveFrom === effectiveFrom)) {
      throw new Error('A rule version for this key and effective date already exists. Choose a new effective date to preserve version history.');
    }
    const now = Date.now();
    const actorId = String(caller._id);
    const values = {
      firmId: caller.firmId as string,
      ruleKey,
      label,
      ...(args.rateBasisPoints !== undefined ? { rateBasisPoints: args.rateBasisPoints } : {}),
      ...(args.thresholdKobo !== undefined ? { thresholdKobo: args.thresholdKobo } : {}),
      sourceName,
      sourceReference,
      effectiveFrom,
      ...(effectiveTo ? { effectiveTo } : {}),
      verificationStatus: args.markVerified ? 'verified' : 'needs_verification',
      ...(args.markVerified ? { verifiedBy: String(caller.name ?? caller.email ?? actorId), verifiedAt: now } : {}),
      createdAt: now,
      createdBy: actorId,
      updatedAt: now,
      updatedBy: actorId,
    };
    const recordId = String(await ctx.db.insert('tax_rules', values));
    await ctx.db.insert('tax_audit_log', {
      firmId: caller.firmId as string,
      action: args.markVerified ? 'rule_version_saved_and_verified' : 'rule_version_saved_unverified',
      recordType: 'tax_rule',
      recordId,
      actorId,
      actorEmail: caller.email ?? undefined,
      reason: args.markVerified ? `Rule source reviewed: ${sourceName} (${sourceReference}).` : 'Rule saved with verification required.',
      afterState: values,
      createdAt: now,
    });
    return { success: true, recordId, verificationStatus: values.verificationStatus };
  },
});

export const recordTaxEntry = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    product: v.union(v.literal('legal'), v.literal('property')),
    kind: v.union(
      v.literal('gross_inflow'),
      v.literal('pass_through'),
      v.literal('taxable_fee'),
      v.literal('output_vat'),
      v.literal('input_vat_credit'),
      v.literal('wht_credit'),
      v.literal('wht_payable'),
      v.literal('deductible_expense'),
      v.literal('property_disposal'),
      v.literal('tax_payment'),
    ),
    amountKobo: v.number(),
    taxBaseKobo: v.optional(v.number()),
    transactionDate: v.optional(v.string()),
    treatment: v.union(v.literal('taxable'), v.literal('exempt'), v.literal('zero_rated'), v.literal('pass_through'), v.literal('mixed'), v.literal('unknown')),
    propertyRole: v.optional(v.union(v.literal('manager'), v.literal('owner'), v.literal('hybrid'), v.literal('not_applicable'), v.literal('unknown'))),
    sourceType: v.optional(v.union(v.literal('invoice'), v.literal('receipt'), v.literal('payment'), v.literal('ledger_entry'), v.literal('service_charge'), v.literal('trust_transaction'), v.literal('expense'), v.literal('credit_note'), v.literal('property'), v.literal('manual'))),
    sourceRecordId: v.optional(v.string()),
    externalReference: v.optional(v.string()),
    evidenceReferences: v.array(v.object({
      sourceType: v.union(v.literal('invoice'), v.literal('receipt'), v.literal('payment'), v.literal('ledger_entry'), v.literal('service_charge'), v.literal('trust_transaction'), v.literal('expense'), v.literal('credit_note'), v.literal('property'), v.literal('manual')),
      sourceRecordId: v.optional(v.string()),
      reference: v.optional(v.string()),
      description: v.optional(v.string()),
    })),
    tinPresent: v.optional(v.boolean()),
    creditDocumentationPresent: v.optional(v.boolean()),
    mixedLinesSeparated: v.optional(v.boolean()),
    trustNature: v.optional(v.union(v.literal('client_funds'), v.literal('earned_firm_revenue'), v.literal('not_applicable'), v.literal('unknown'))),
    boundaryOrClassificationNeedsReview: v.optional(v.boolean()),
    ruleId: v.optional(v.string()),
    description: v.string(),
    reversalOfId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    const firmId = caller.firmId as string;
    const description = args.description.trim();
    if (!description) throw new Error('A description is required for every tax ledger entry.');
    if (args.transactionDate && !isIsoDate(args.transactionDate)) {
      throw new Error('Transaction date must be a valid ISO calendar date.');
    }
    if (!Number.isSafeInteger(args.amountKobo) || args.amountKobo < 0) {
      throw new Error('Amount must be a non-negative integer number of kobo.');
    }
    if (args.taxBaseKobo !== undefined && (!Number.isSafeInteger(args.taxBaseKobo) || args.taxBaseKobo < 0)) {
      throw new Error('Tax base must be a non-negative integer number of kobo.');
    }
    await verifyEvidence(ctx, firmId, args.sourceType, args.sourceRecordId);
    for (const reference of args.evidenceReferences) {
      await verifyEvidence(ctx, firmId, reference.sourceType, reference.sourceRecordId);
    }
    const profiles = await ctx.db.query('tax_profiles')
      .withIndex('by_firm', (q) => q.eq('firmId', firmId))
      .take(1);
    const profile = (profiles[0] ?? null) as TaxProfile | null;
    let rule: TaxRule | undefined;
    const selectedRuleId = args.ruleId ? ctx.db.normalizeId('tax_rules', args.ruleId) : null;
    if (args.ruleId && !selectedRuleId) {
      throw new Error('Selected tax rule ID is invalid.');
    }
    if (selectedRuleId) {
      const ruleRow = await ctx.db.get(selectedRuleId);
      if (!ruleRow || ruleRow.firmId !== firmId) {
        throw new Error('Selected tax rule was not found in this firm.');
      }
      rule = {
        id: String(ruleRow._id),
        key: ruleRow.ruleKey,
        rateBasisPoints: ruleRow.rateBasisPoints,
        thresholdKobo: ruleRow.thresholdKobo,
        sourceName: ruleRow.sourceName,
        sourceReference: ruleRow.sourceReference,
        effectiveFrom: ruleRow.effectiveFrom,
        effectiveTo: ruleRow.effectiveTo,
        verificationStatus: ruleRow.verificationStatus as 'needs_verification' | 'verified',
        verifiedBy: ruleRow.verifiedBy,
        verifiedAt: ruleRow.verifiedAt,
      };
    }
    const draft: TaxEntryInput = {
      id: 'pending',
      product: args.product,
      kind: args.kind,
      amountKobo: args.amountKobo,
      ...(args.taxBaseKobo !== undefined ? { taxBaseKobo: args.taxBaseKobo } : {}),
      ...(args.transactionDate ? { transactionDate: args.transactionDate } : {}),
      treatment: args.treatment,
      ...(args.propertyRole ? { propertyRole: args.propertyRole } : {}),
      ...(args.sourceType ? { sourceType: args.sourceType } : {}),
      ...(args.sourceRecordId ? { sourceRecordId: args.sourceRecordId } : {}),
      ...(args.externalReference ? { externalReference: args.externalReference.trim() } : {}),
      evidenceReferences: args.evidenceReferences,
      ...(args.tinPresent !== undefined ? { tinPresent: args.tinPresent } : {}),
      ...(args.creditDocumentationPresent !== undefined ? { creditDocumentationPresent: args.creditDocumentationPresent } : {}),
      ...(args.mixedLinesSeparated !== undefined ? { mixedLinesSeparated: args.mixedLinesSeparated } : {}),
      ...(args.trustNature ? { trustNature: args.trustNature } : {}),
      ...(args.boundaryOrClassificationNeedsReview ? { boundaryOrClassificationNeedsReview: true } : {}),
      ...(selectedRuleId ? { ruleId: String(selectedRuleId) } : {}),
      createdAt: Date.now(),
    };
    const assessment = assessTaxEntry(draft, profile, rule);
    const now = Date.now();
    const actorId = String(caller._id);
    const values = {
      firmId,
      product: args.product,
      kind: args.kind,
      amountKobo: args.amountKobo,
      ...(args.taxBaseKobo !== undefined ? { taxBaseKobo: args.taxBaseKobo } : {}),
      ...(args.transactionDate ? { transactionDate: args.transactionDate } : {}),
      ...(assessment.taxAmountKobo !== null ? { taxAmountKobo: assessment.taxAmountKobo } : {}),
      treatment: args.treatment,
      ...(args.propertyRole ? { propertyRole: args.propertyRole } : {}),
      ...(args.sourceType ? { sourceType: args.sourceType } : {}),
      ...(args.sourceRecordId ? { sourceRecordId: args.sourceRecordId } : {}),
      ...(args.externalReference ? { externalReference: args.externalReference.trim() } : {}),
      evidenceReferences: args.evidenceReferences,
      ...(args.tinPresent !== undefined ? { tinPresent: args.tinPresent } : {}),
      ...(args.creditDocumentationPresent !== undefined ? { creditDocumentationPresent: args.creditDocumentationPresent } : {}),
      ...(args.mixedLinesSeparated !== undefined ? { mixedLinesSeparated: args.mixedLinesSeparated } : {}),
      ...(args.trustNature ? { trustNature: args.trustNature } : {}),
      ...(args.boundaryOrClassificationNeedsReview ? { boundaryOrClassificationNeedsReview: true } : {}),
      ...(selectedRuleId ? { ruleId: selectedRuleId } : {}),
      description,
      reviewFlags: assessment.reviewFlags,
      status: assessment.status,
      createdAt: now,
      createdBy: actorId,
      ...(args.reversalOfId ? { reversalOfId: args.reversalOfId } : {}),
    };
    if (args.sourceRecordId) {
      const duplicates = await ctx.db.query('tax_entries')
        .withIndex('by_firm_source', (q) => q.eq('firmId', firmId).eq('sourceRecordId', args.sourceRecordId))
        .take(100);
      if (duplicates.some((row) => row.kind === args.kind && row.status !== 'voided')) {
        throw new Error('A tax ledger entry for this source and category already exists; use a distinct source or record a documented reversal.');
      }
    }
    const recordId = String(await ctx.db.insert('tax_entries', values));
    await ctx.db.insert('tax_audit_log', {
      firmId,
      action: 'entry_recorded',
      recordType: 'tax_entry',
      recordId,
      actorId,
      actorEmail: caller.email ?? undefined,
      reason: description,
      afterState: values,
      createdAt: now,
    });
    return { success: true, recordId, assessment };
  },
});

    export const recordPropertyDisposalWorksheet = mutation({
      args: {
        firmId: v.string(),
        sessionToken: v.optional(v.string()),
        userEmail: v.optional(v.string()),
        propertyRole: v.union(v.literal('manager'), v.literal('owner'), v.literal('hybrid'), v.literal('not_applicable'), v.literal('unknown')),
        sourceRecordId: v.string(),
        externalReference: v.string(),
        proceedsKobo: v.number(),
        acquisitionCostKobo: v.number(),
        improvementCostsKobo: v.number(),
        disposalCostsKobo: v.number(),
        description: v.string(),
      },
      handler: async (ctx, args) => {
        const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
        const firmId = caller.firmId as string;
        const description = args.description.trim();
        if (!description) throw new Error('Describe the property disposal and its supporting evidence.');
        if (!args.sourceRecordId.trim()) throw new Error('A property record ID is required for a disposal worksheet.');
        const externalReference = args.externalReference.trim();
        if (!externalReference) throw new Error('A unique disposal or supporting-document reference is required.');
        await verifyEvidence(ctx, firmId, 'property', args.sourceRecordId);
        const amounts = {
          proceedsKobo: args.proceedsKobo,
          acquisitionCostKobo: args.acquisitionCostKobo,
          improvementCostsKobo: args.improvementCostsKobo,
          disposalCostsKobo: args.disposalCostsKobo,
        };
        const result = calculatePropertyDisposalGainKobo(amounts);
        const duplicates = await ctx.db.query('tax_disposals')
          .withIndex('by_firm_reference', (q) => q.eq('firmId', firmId).eq('externalReference', externalReference))
          .take(100);
        if (duplicates.length > 0) {
          throw new Error('A disposal worksheet already uses this supporting reference. Use a distinct document or transaction reference.');
        }
        const now = Date.now();
        const actorId = String(caller._id);
        const values = {
          firmId,
          product: 'property' as const,
          propertyRole: args.propertyRole,
          sourceRecordId: args.sourceRecordId,
          externalReference,
          ...amounts,
          gainKobo: result.gainKobo,
          reviewRequired: true as const,
          description,
          createdAt: now,
          createdBy: actorId,
        };
        const recordId = String(await ctx.db.insert('tax_disposals', values));
        await ctx.db.insert('tax_audit_log', {
          firmId,
          action: 'property_disposal_worksheet_recorded',
          recordType: 'tax_disposal',
          recordId,
          actorId,
          actorEmail: caller.email ?? undefined,
          reason: `${description} Reliefs and exemptions remain subject to independent review.`,
          afterState: values,
          createdAt: now,
        });
        return { success: true, recordId, gainKobo: result.gainKobo, reviewRequired: result.reviewRequired };
      },
    });

// ─── Guided compliance workflows (2026-12-17, owner brief §6) ────────────────
// Obligations are workflow items, not statutory determinations. A firm Admin
// activates a starter TEMPLATE (title + checklist steps; NO rates, thresholds
// or statutory deadlines are ever seeded server-side), then works it through
// statuses with every transition landed in tax_audit_log. Overdue is derived
// client-side from the firm-entered due date — never computed here, so no
// statutory filing deadline is ever implied by the backend.

const TAX_OBLIGATION_STATUSES = [
  'not_started',
  'in_progress',
  'awaiting_information',
  'ready_for_review',
  'completed',
] as const;

export const activateTaxObligationTemplate = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    product: v.union(v.literal('legal'), v.literal('property')),
    templateKey: v.optional(v.string()),
    title: v.string(),
    category: v.string(),
    description: v.optional(v.string()),
    periodLabel: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    responsiblePerson: v.optional(v.string()),
    checklistLabels: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    const firmId = caller.firmId as string;
    const title = args.title.trim();
    if (title.length < 3) throw new Error('Give the obligation a title (3+ characters).');
    if (args.dueDate !== undefined && !isIsoDate(args.dueDate)) {
      throw new Error('The due date must be a valid calendar date (yyyy-mm-dd).');
    }
    if (args.checklistLabels.length === 0) {
      throw new Error('A compliance workflow needs at least one checklist step.');
    }
    const now = Date.now();
    const actorId = String(caller._id);
    const checklist = args.checklistLabels.map((label, index) => ({
      id: `step-${index + 1}`,
      label,
      done: false,
    }));
    const values = {
      firmId,
      product: args.product,
      templateKey: args.templateKey?.trim() || undefined,
      title,
      category: args.category,
      description: args.description?.trim() || undefined,
      periodLabel: args.periodLabel?.trim() || undefined,
      dueDate: args.dueDate || undefined,
      responsiblePerson: args.responsiblePerson?.trim() || undefined,
      status: 'not_started',
      verificationBasis: 'template_unverified',
      checklist,
      notes: undefined,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    };
    const recordId = String(await ctx.db.insert('tax_obligations', values));
    await ctx.db.insert('tax_audit_log', {
      firmId,
      action: 'obligation_created',
      recordType: 'tax_obligation',
      recordId,
      actorId,
      actorEmail: caller.email ?? undefined,
      reason: `Compliance workflow "${title}" activated from a starter template. Applicability is NOT confirmed — verify with the firm's tax adviser before relying on it.`,
      afterState: values,
      createdAt: now,
    });
    return { success: true, recordId };
  },
});

export const updateTaxObligation = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    obligationId: v.string(),
    status: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    responsiblePerson: v.optional(v.string()),
    notes: v.optional(v.string()),
    periodLabel: v.optional(v.string()),
    checklistToggle: v.optional(v.object({ stepId: v.string(), done: v.boolean() })),
    confirmApplicability: v.optional(v.boolean()),
    addChecklistStep: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const caller = await requireAdmin(ctx, args.firmId, args.sessionToken, args.userEmail);
    const firmId = caller.firmId as string;
    if (args.status !== undefined && !(TAX_OBLIGATION_STATUSES as readonly string[]).includes(args.status)) {
      throw new Error('Unknown obligation status.');
    }
    if (args.dueDate !== undefined && args.dueDate !== '' && !isIsoDate(args.dueDate)) {
      throw new Error('The due date must be a valid calendar date (yyyy-mm-dd).');
    }
    const obligations = await ctx.db.query('tax_obligations')
      .withIndex('by_firm', (q) => q.eq('firmId', firmId))
      .collect();
    const obligation = (obligations as any[]).find((row) => String(row._id) === args.obligationId);
    if (!obligation) throw new Error('The compliance workflow was not found in this firm.');
    const now = Date.now();
    const actorId = String(caller._id);
    const beforeState = { ...obligation };
    const changes: Record<string, unknown> = { updatedAt: now };

    if (args.status !== undefined && args.status !== obligation.status) {
      changes.status = args.status;
      if (args.status === 'completed') changes.completedAt = now;
      else changes.completedAt = undefined;
    }
    if (args.dueDate !== undefined) changes.dueDate = args.dueDate || undefined;
    if (args.responsiblePerson !== undefined) changes.responsiblePerson = args.responsiblePerson.trim() || undefined;
    if (args.notes !== undefined) changes.notes = args.notes.trim() || undefined;
    if (args.periodLabel !== undefined) changes.periodLabel = args.periodLabel.trim() || undefined;
    if (args.confirmApplicability === true && obligation.verificationBasis !== 'firm_confirmed') {
      changes.verificationBasis = 'firm_confirmed';
    }
    if (args.checklistToggle) {
      const checklist = (obligation.checklist ?? []).map((step: any) =>
        step.id === args.checklistToggle!.stepId
          ? { ...step, done: args.checklistToggle!.done, doneAt: args.checklistToggle!.done ? now : undefined, doneBy: args.checklistToggle!.done ? actorId : undefined }
          : step,
      );
      changes.checklist = checklist;
    }
    if (args.addChecklistStep && args.addChecklistStep.trim()) {
      const label = args.addChecklistStep.trim();
      const checklist = [
        ...(obligation.checklist ?? []),
        { id: `step-${(obligation.checklist?.length ?? 0) + 1}-${now}`, label, done: false },
      ];
      changes.checklist = checklist;
    }

    await ctx.db.patch(obligation._id, changes);
    const summaryBits: string[] = [];
    if (typeof changes.status === 'string') summaryBits.push(`status → ${changes.status}`);
    if (args.checklistToggle) summaryBits.push(`checklist step ${args.checklistToggle.stepId} ${args.checklistToggle.done ? 'done' : 'reopened'}`);
    if (args.confirmApplicability === true) summaryBits.push('applicability confirmed by the firm');
    if (args.dueDate !== undefined) summaryBits.push(`due date ${args.dueDate || 'cleared'}`);
    await ctx.db.insert('tax_audit_log', {
      firmId,
      action: 'obligation_updated',
      recordType: 'tax_obligation',
      recordId: String(obligation._id),
      actorId,
      actorEmail: caller.email ?? undefined,
      reason: summaryBits.length > 0
        ? `"${obligation.title}" — ${summaryBits.join('; ')}.`
        : `"${obligation.title}" updated.`,
      beforeState,
      afterState: { ...beforeState, ...changes },
      createdAt: now,
    });
    return { success: true };
  },
});
