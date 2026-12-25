/**
 * taxFiscalizationEngines.test.ts — Master Blueprint CHUNK 3/4/5 engines
 * (2026-12-17): moneyMath, taxEngine (legal VAT/WHT matrix), propertyTax
 * (Atrium rent/service-charge/stamp/LUC), atrsProtocol (FIRS ATRS 2026)
 * and the real Convex handlers for whtLedger + atrs using the V1-A/V1-B
 * fixture-backed ctx harness.
 *
 * Matrix per the house convention: anonymous / wrong-firm / authorised
 * staff, plus the deterministic money identities the engines promise.
 */
import { describe, it, expect, vi } from 'vitest';

import { applyExactRateKobo, sumKobo } from '../../src/legal/moneyMath';
import {
  calculateLegalInvoiceTax,
  classifyLegalInvoiceLine,
  LEGAL_VAT_RATE_BPS,
  LEGAL_WHT_RATE_BPS,
  LEGAL_WHT_NO_TIN_RATE_BPS,
} from '../../src/legal/taxEngine';
import {
  calculateRentTaxSplit,
  calculateServiceChargeVat,
  stampDutyTierForLease,
  computeTenancyStampDuty,
  buildLandUseChargeSchedule,
  RENT_WHT_CORPORATE_BPS,
  SERVICE_CHARGE_VAT_BPS,
} from '../../src/legal/propertyTax';
import {
  buildSidPrehashString,
  buildBillsReportRequest,
  parseAtrsResponse,
  qrDataUrlSource,
  ATRS_ENDPOINTS,
  ATRS_QUEUE_RETRY_LIMIT,
  ATRS_QUEUE_RETRY_DELAY_MS,
} from '../../src/legal/atrsProtocol';
import {
  recordCreditNote,
  reconcileCreditNote,
  disputeCreditNote,
  listCreditNotes,
  reconciliationSummary,
} from '../../convex/whtLedger';
import {
  saveSettings,
  enqueueBill,
  markFailed,
  markSubmitting,
  markFiscalized,
} from '../../convex/atrs';
import { hashSessionToken } from '../../convex/sessions';

// ─── pure money math ────────────────────────────────────────────────────────

describe('moneyMath — exact kobo arithmetic', () => {
  it('rounds half-up at the kobo boundary', () => {
    // 1000 kobo × 7.5% = 75 exactly
    expect(applyExactRateKobo(1000, 750)).toBe(75);
    // 33 kobo × 750bps = 2.475 → 2 (below half)
    expect(applyExactRateKobo(33, 750)).toBe(2);
    // 34 kobo × 750bps = 2.55 → 3 (half-up)
    expect(applyExactRateKobo(34, 750)).toBe(3);
    // 5% of an odd base: 3 kobo × 500bps = 0.15 → 0
    expect(applyExactRateKobo(3, 500)).toBe(0);
    // 6 kobo × 500bps = 0.30 → 0; 10 kobo × 500bps = 0.50 → 1 (half-up)
    expect(applyExactRateKobo(10, 500)).toBe(1);
  });

  it('rejects non-kobo inputs and unsafe rates', () => {
    expect(() => applyExactRateKobo(-1, 500)).toThrow(/non-negative safe integer/);
    expect(() => applyExactRateKobo(1.5, 500)).toThrow(/non-negative safe integer/);
    expect(() => applyExactRateKobo(100, -1)).toThrow(/non-negative integer/);
    expect(() => applyExactRateKobo(100, 750.5)).toThrow(/non-negative integer/);
  });

  it('sumKobo rejects float contamination', () => {
    expect(sumKobo(100, 250, 50)).toBe(400);
    expect(() => sumKobo(100, 0.5)).toThrow(/kobo/);
    expect(() => sumKobo(-5)).toThrow(/kobo/);
  });
});

// ─── CHUNK 3: legal invoice tax matrix ──────────────────────────────────────

describe('taxEngine — calculateLegalInvoiceTax (Blueprint CHUNK 3)', () => {
  it('classifies disbursement markers and defaults unresolved lines to professional fees', () => {
    const filing = classifyLegalInvoiceLine({ id: 'l1', description: 'Court filing fee (Suit No. FCT/HC/12/2026)', amountKobo: 50_000 });
    expect(filing.kind).toBe('REIMBURSABLE_DISBURSEMENT');
    expect(filing.needsReceipt).toBe(true); // no receipt attached
    const brief = classifyLegalInvoiceLine({ id: 'l2', description: 'Brief fee — commercial litigation', amountKobo: 2_000_000 });
    expect(brief.kind).toBe('PROFESSIONAL_FEE');
    expect(brief.vatKobo).toBe(150_000); // 7.5%
    const opinion = classifyLegalInvoiceLine({ id: 'l3', description: 'Miscellaneous advisory', amountKobo: 100_000 });
    expect(opinion.kind).toBe('PROFESSIONAL_FEE'); // never silently exempt
  });

  it('applies VAT+WHT to professional fees only and keeps receipted disbursements out of the tax base', () => {
    const res = calculateLegalInvoiceTax({
      lines: [
        { id: 'l1', description: 'Professional fee — trial advocacy', amountKobo: 4_000_000, kind: 'PROFESSIONAL_FEE' },
        { id: 'l2', description: 'Court filing fees', amountKobo: 50_000, kind: 'REIMBURSABLE_DISBURSEMENT', receiptAttached: true },
      ],
      clientHasValidTin: true,
    });
    expect(res.professionalFeesKobo).toBe(4_000_000);
    expect(res.reimbursableDisbursementsKobo).toBe(50_000);
    expect(res.vatKobo).toBe(300_000); // 7.5% of 4m
    expect(res.whtKobo).toBe(200_000); // 5% of 4m
    expect(res.whtRateBps).toBe(LEGAL_WHT_RATE_BPS);
    expect(res.invoiceTotalKobo).toBe(4_350_000); // fees + receipted + VAT
    // Identity: what the client pays + WHT credit = invoice total.
    expect(res.clientPayableKobo + res.whtKobo).toBe(res.firmExpectedKobo);
    expect(res.reviewFlags).toHaveLength(0);
  });

  it('re-rates WHT to 10% when the client has no valid TIN and flags it', () => {
    const res = calculateLegalInvoiceTax({
      lines: [{ id: 'l1', description: 'Retainer — monthly', amountKobo: 1_000_000 }],
      clientHasValidTin: false,
    });
    expect(res.whtRateBps).toBe(LEGAL_WHT_NO_TIN_RATE_BPS);
    expect(res.whtKobo).toBe(100_000);
    expect(res.reviewFlags.some((f) => /10% rate/.test(f))).toBe(true);
  });

  it('surfaces unreceipted disbursements for review without taxing them', () => {
    const res = calculateLegalInvoiceTax({
      lines: [
        { id: 'l1', description: 'Sheriff process fee', amountKobo: 25_000 }, // marker, no receipt
        { id: 'l2', description: 'Appearance fee', amountKobo: 500_000 },
      ],
      clientHasValidTin: true,
    });
    expect(res.unreceiptedDisbursementsKobo).toBe(25_000);
    expect(res.reviewFlags.some((f) => /receipt/i.test(f))).toBe(true);
    // Unreceipted disbursements ride on the invoice total but not the tax base.
    expect(res.invoiceTotalKobo).toBe(25_000 + 500_000 + applyExactRateKobo(500_000, LEGAL_VAT_RATE_BPS));
  });

  it('rejects empty lines and non-boolean TIN flags', () => {
    expect(() => calculateLegalInvoiceTax({ lines: [], clientHasValidTin: true })).toThrow(/at least one/i);
    expect(() => calculateLegalInvoiceTax({ lines: [{ id: 'l', description: 'x', amountKobo: 1 }], clientHasValidTin: 'yes' as any }))
      .toThrow(/boolean/);
  });
});

// ─── CHUNK 4: Atrium property tax ───────────────────────────────────────────

describe('propertyTax — calculateRentTaxSplit (Blueprint CHUNK 4)', () => {
  it('splits corporate rent 90/10 with the remittance schedule', () => {
    const res = calculateRentTaxSplit({ rentKobo: 10_000_000, payerType: 'corporate', tenancyReference: 'TNT-041' });
    expect(res.whtApplies).toBe(true);
    expect(res.whtRateBps).toBe(RENT_WHT_CORPORATE_BPS);
    expect(res.whtDeductedKobo).toBe(1_000_000);
    expect(res.netRentToLandlordKobo).toBe(9_000_000);
    expect(res.netRentToLandlordKobo + res.whtDeductedKobo).toBe(res.rentKobo);
    expect(res.remittanceSchedule).toHaveLength(2);
    expect(res.remittanceSchedule[1].dueWithinDays).toBe(21);
    expect(res.remittanceSchedule[0].label).toContain('TNT-041');
  });

  it('never deducts WHT for individual or unknown payers', () => {
    for (const payerType of ['individual', 'unknown'] as const) {
      const res = calculateRentTaxSplit({ rentKobo: 5_000_000, payerType });
      expect(res.whtApplies).toBe(false);
      expect(res.netRentToLandlordKobo).toBe(5_000_000);
      expect(res.reviewFlags.length).toBeGreaterThan(0);
    }
    expect(() => calculateRentTaxSplit({ rentKobo: -1, payerType: 'corporate' })).toThrow(/kobo/);
  });
});

describe('propertyTax — service charge VAT, stamp duty tiers, LUC schedule', () => {
  it('taxes only isVATable lines at 7.5% and flags unreceipted pass-throughs', () => {
    const res = calculateServiceChargeVat([
      { id: 's1', description: 'Facility management', amountKobo: 1_000_000, isVATable: true },
      { id: 's2', description: 'DISCO electricity bill — March', amountKobo: 400_000, isVATable: false, receiptAttached: true },
      { id: 's3', description: 'Water rate', amountKobo: 100_000, isVATable: false },
    ]);
    expect(res.vatableBaseKobo).toBe(1_000_000);
    expect(res.vatKobo).toBe(75_000);
    expect(res.passThroughKobo).toBe(500_000);
    expect(res.totalPayableKobo).toBe(1_000_000 + 75_000 + 500_000);
    expect(res.lines.find((l) => l.id === 's2')!.excludedReason).toMatch(/outside VAT/i);
    expect(res.lines.find((l) => l.id === 's3')!.vatKobo).toBe(0);
    expect(res.reviewFlags.some((f) => /Water rate/.test(f))).toBe(true);
  });

  it('resolves stamp-duty tiers by lease term but refuses to invent rates', () => {
    expect(stampDutyTierForLease(3).tier).toBe('under_7_years');
    expect(stampDutyTierForLease(7).tier).toBe('7_to_21_years');
    expect(stampDutyTierForLease(21).tier).toBe('7_to_21_years');
    expect(stampDutyTierForLease(22).tier).toBe('over_21_years');
    expect(() => stampDutyTierForLease(0)).toThrow(/positive/);

    const unverified = computeTenancyStampDuty({ termYears: 5, totalRentKobo: 12_000_000 });
    expect(unverified.needsVerification).toBe(true);
    expect(unverified.dutyKobo).toBeNull(); // never an invented figure

    const verified = computeTenancyStampDuty({
      termYears: 5,
      totalRentKobo: 12_000_000,
      configuredRateBps: { under_7_years: 100 },
      verified: true,
    });
    expect(verified.dutyKobo).toBe(120_000);
    expect(verified.rateBps).toBe(100);
  });

  it('builds the LUC schedule from configured charges only', () => {
    const res = buildLandUseChargeSchedule([
      { propertyId: 'p1', propertyName: 'Marina Tower', annualChargeKobo: 750_000, billingPeriod: 'Annual' },
      { propertyId: 'p2', propertyName: 'Ikeja Duplex' },
    ]);
    expect(res.items[0].needsVerification).toBe(false);
    expect(res.items[0].annualChargeKobo).toBe(750_000);
    expect(res.items[1].needsVerification).toBe(true);
    expect(res.items[1].annualChargeKobo).toBeNull();
  });
});

// ─── CHUNK 5: ATRS protocol ────────────────────────────────────────────────

describe('atrsProtocol — FIRS ATRS 2026 (Blueprint CHUNK 5)', () => {
  it('pins the SID prehash concatenation order and rejects missing inputs', () => {
    expect(buildSidPrehashString({ clientSecret: 'sec', vatNumber: 'VAT1', businessPlace: 'BP', businessDevice: 'BD' }))
      .toBe('secVAT1BPBD');
    expect(() => buildSidPrehashString({ clientSecret: '', vatNumber: 'VAT1', businessPlace: 'BP', businessDevice: 'BD' }))
      .toThrow(/client_secret/);
  });

  it('routes production to atrs-api.firs.gov.ng and sandbox to the dev host', () => {
    expect(ATRS_ENDPOINTS.production).toBe('https://atrs-api.firs.gov.ng');
    expect(ATRS_ENDPOINTS.sandbox).toBe('https://api-dev.i-fis.com');
    expect(ATRS_QUEUE_RETRY_LIMIT).toBe(3);
    expect(ATRS_QUEUE_RETRY_DELAY_MS).toBe(1000);
  });

  it('builds the /v1/bills/report body in major units with a server-side SID placeholder', () => {
    const req = buildBillsReportRequest(
      {
        appContext: 'vega_legal_fee_note',
        sourceId: 'fn_1',
        sourceNumber: 'FN-2026-001',
        buyerName: 'Acme Ltd',
        buyerTin: 'TIN123',
        lines: [
          { id: 'l1', description: 'Brief fee', subtotalKobo: 1_000_000, vatKobo: 75_000, appContext: 'vega_legal_fee_note' },
          { id: 'l2', description: 'Filing fee', subtotalKobo: 50_000, vatKobo: 0, appContext: 'vega_legal_fee_note' },
        ],
        totalSubtotalKobo: 1_050_000,
        totalVatKobo: 75_000,
        issuedAt: '2026-12-17',
      },
      { clientSecret: 'sec', vatNumber: 'VAT1', businessPlace: 'IKJ', businessDevice: 'DEV1' },
    );
    expect(req.vat_number).toBe('VAT1');
    expect(req.sid).toBe('MD5_HASH_COMPUTED_SERVER_SIDE');
    expect(req.bill.total_subtotal).toBe(10500); // kobo → major units
    expect(req.bill.total_vat).toBe(750);
    expect(req.bill.buyer_tin).toBe('TIN123');
    expect(req.bill.lines[0].subtotal).toBe(10000);
  });

  it('refuses to fiscalize a bill whose totals do not match its lines', () => {
    expect(() => buildBillsReportRequest(
      {
        appContext: 'atrium_rent_demand',
        sourceId: 'rn_1',
        sourceNumber: 'RN-1',
        buyerName: 'Tenant',
        lines: [{ id: 'l1', description: 'Rent', subtotalKobo: 1_000_000, vatKobo: 0, appContext: 'atrium_rent_demand' }],
        totalSubtotalKobo: 2_000_000,
        totalVatKobo: 0,
        issuedAt: '2026-12-17',
      },
      { clientSecret: 's', vatNumber: 'v', businessPlace: 'b', businessDevice: 'd' },
    )).toThrow(/mismatch/);
  });

  it('parses IRN/QR from both flat and data-wrapped responses', () => {
    expect(parseAtrsResponse({ irn: 'IRN-9', qr_code: 'qr-1' }).irn).toBe('IRN-9');
    expect(parseAtrsResponse({ data: { invoice_id: 'INV-5' } }).irn).toBe('INV-5');
    const fallback = parseAtrsResponse({ data: { irn: 'IRN-7' } });
    expect(fallback.qrPayload).toBe('firs://verify/IRN-7');
    expect(qrDataUrlSource('abc123')).toBe('firs://verify/abc123');
    expect(qrDataUrlSource('https://firs.gov.ng/verify/1')).toBe('https://firs.gov.ng/verify/1');
  });
});

// ─── Convex handlers: whtLedger (fixture harness) ───────────────────────────

type Row = Record<string, any>;

function makeCtx(fix: { tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    sessions: [],
    users: [],
    firms: [],
    wht_credit_notes: [],
    atrs_settings: [],
    atrs_bills: [],
    ...(fix.tables ?? {}),
  };
  const findRows = (table: string, conds: Array<[string, any]>) =>
    (tables[table] ?? []).filter((r) => conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
  const chainFor = (rows: Row[]) => {
    const chain: any = {
      first: async () => (rows[0] ?? null),
      unique: async () => (rows[0] ?? null),
      collect: async () => rows,
      take: async (n: number) => rows.slice(0, n),
      order: (_d: string) => chain,
      filter: (_fn: any) => chain,
    };
    return chain;
  };
  const db: any = {
    query: (table: string) => ({
      withIndex: (_name: string, fn: (q: any) => any) => {
        const conds: Array<[string, any]> = [];
        const q: any = { eq: (field: string, value: any) => { conds.push([field, value]); return q; } };
        fn(q);
        return chainFor(findRows(table, conds));
      },
      filter: (fn: (q: any) => any) => {
        const conds: Array<[string, any]> = [];
        const q: any = { field: (f: string) => f, eq: (f: any, v: any) => { conds.push([String(f), v]); return q; } };
        try { fn(q); } catch { /* no conditions */ }
        const rows = (tables[table] ?? []).filter((r) =>
          conds.every(([f, v]) => r[f] !== undefined && String(r[f]) === String(v)));
        return chainFor(rows);
      },
      order: (_d: string) => chainFor(tables[table] ?? []),
      collect: async () => (tables[table] ?? []),
      take: async (n: number) => (tables[table] ?? []).slice(0, n),
      first: async () => (tables[table] ?? [])[0] ?? null,
    }),
    get: async (id: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === idStr);
        if (hit) return hit;
      }
      return null;
    },
    insert: async (table: string, value: any) => {
      for (const key of Object.keys(value ?? {})) {
        if (key.startsWith('_')) throw new Error(`[CONVEX-RULE] ${table}: "${key}" is reserved for system fields`);
      }
      const _id = `${table}_${tables[table]?.length ?? 0}_${Math.floor(Math.random() * 1e6)}`;
      (tables[table] = tables[table] ?? []).push({ _id, _creationTime: Date.now(), ...value });
      return _id as any;
    },
    patch: async (id: any, value: any) => {
      for (const key of Object.keys(value ?? {})) {
        if (key.startsWith('_')) throw new Error(`[CONVEX-RULE] patch: "${key}" is reserved for system fields`);
      }
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => String(r._id) === idStr);
        if (hit) Object.assign(hit, value);
      }
      return null;
    },
    delete: async (id: any) => {
      const idStr = String(id);
      for (const rows of Object.values(tables)) {
        const idx = rows.findIndex((r) => String(r._id) === idStr);
        if (idx >= 0) rows.splice(idx, 1);
      }
      return null;
    },
  };
  const ctx: any = {
    db,
    runMutation: vi.fn(async () => ({ success: true })),
    runAction: vi.fn(async () => ({ success: true })),
    runQuery: vi.fn(async () => null),
    scheduler: { runAfter: vi.fn(async () => null) },
    auth: { getUserIdentity: async () => null },
  };
  return { ctx, tables };
}

function registerUser(w: ReturnType<typeof makeCtx>, user: Row, token: string) {
  w.tables.users.push(user);
  w.tables.sessions.push({
    tokenHash: hashSessionToken(token),
    userId: user._id,
    userEmail: user.email,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  });
}

function makeWorld() {
  const w = makeCtx();
  w.tables.firms.push({ _id: 'firm-1', name: 'Ade & Partners', inviteCode: 'INV-AAA111' });
  w.tables.firms.push({ _id: 'firm-2', name: 'Beta Chambers', inviteCode: 'INV-BBB222' });
  const ADMIN = { _id: 'u-admin', id: 'u-admin', email: 'admin@firm1.com', tokenIdentifier: 'admin@firm1.com', name: 'Ada Admin', role: 'Admin', firmId: 'firm-1' };
  const LAWYER = { _id: 'u-lawyer', id: 'u-lawyer', email: 'lawyer@firm1.com', tokenIdentifier: 'lawyer@firm1.com', name: 'Lola Lawyer', role: 'Lawyer', firmId: 'firm-1' };
  registerUser(w, ADMIN, 'tok-admin');
  registerUser(w, LAWYER, 'tok-lawyer');
  return { w, ADMIN, LAWYER };
}

const call = (fn: any, ctx: any, args: any) => (fn as any)._handler(ctx, args);

const NOTE_ARGS = {
  firmId: 'firm-1',
  invoiceId: 'FN-2026-010',
  clientId: 'client-acme',
  clientName: 'Acme Ltd',
  amountKobo: 200_000,
  creditNoteNumber: 'WHT-CN-0001',
  taxAuthority: 'FIRS' as const,
  product: 'legal' as const,
};

describe('whtLedger — WHT credit note ledger (Blueprint CHUNK 3 handlers)', () => {
  it('rejects anonymous and wrong-firm callers', async () => {
    const { w } = makeWorld();
    await expect(call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: undefined }))
      .rejects.toThrow(/session|Unauthenticated|sign in/i);
    await expect(call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-admin', firmId: 'firm-2' }))
      .rejects.toThrow(/firm/i);
  });

  it('records a credit note with strict validation and a per-firm unique number', async () => {
    const { w } = makeWorld();
    const res = await call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-lawyer' });
    expect(res.creditNoteId).toBeTruthy();
    const row = w.tables.wht_credit_notes[0];
    expect(row.status).toBe('recorded');
    expect(row.amountKobo).toBe(200_000);
    expect(row.createdBy).toBe('u-lawyer');
    // duplicate number
    await expect(call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-lawyer' }))
      .rejects.toThrow(/already recorded/);
    // bad kobo + bad period
    await expect(call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-lawyer', amountKobo: -5, creditNoteNumber: 'WHT-CN-0002' }))
      .rejects.toThrow(/kobo/);
    await expect(call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-lawyer', creditNoteNumber: 'WHT-CN-0003', period: '2026/03' }))
      .rejects.toThrow(/YYYY-MM/);
  });

  it('walks recorded → reconciled (one-way) and supports dispute', async () => {
    const { w } = makeWorld();
    const { creditNoteId } = await call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-admin' });
    const rec = await call(reconcileCreditNote, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin', creditNoteId: String(creditNoteId), note: 'Matched to VAT remittance' });
    expect(rec.ok).toBe(true);
    const row = w.tables.wht_credit_notes[0];
    expect(row.status).toBe('reconciled');
    expect(row.reconciledBy).toBe('u-admin');
    // one-way transition
    await expect(call(reconcileCreditNote, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin', creditNoteId: String(creditNoteId) }))
      .rejects.toThrow(/Only a recorded credit note/);
    await expect(call(disputeCreditNote, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin', creditNoteId: String(creditNoteId), reason: 'x' }))
      .rejects.toThrow(/Only a recorded credit note/);
  });

  it('dispute records the reason; summary aggregates per status and client', async () => {
    const { w } = makeWorld();
    const a = await call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-admin' });
    await call(recordCreditNote, w.ctx, { ...NOTE_ARGS, sessionToken: 'tok-admin', creditNoteNumber: 'WHT-CN-0002', amountKobo: 500_000 });
    await call(disputeCreditNote, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin', creditNoteId: String(a.creditNoteId), reason: 'Client deducted but did not remit' });
    expect(w.tables.wht_credit_notes[0].note).toMatch(/DISPUTED: Client deducted/);

    const summary = await call(reconciliationSummary, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin' });
    expect(summary.totalDisputedKobo).toBe(200_000);
    expect(summary.totalRecordedKobo).toBe(500_000);
    expect(summary.count).toBe(2);
    expect(summary.byClient).toHaveLength(1);
    expect(summary.byClient[0].clientName).toBe('Acme Ltd');

    const list = await call(listCreditNotes, w.ctx, { firmId: 'firm-1', sessionToken: 'tok-admin' });
    expect(list).toHaveLength(2);
    expect(list[0].createdAt >= list[1].createdAt).toBe(true);
  });
});

// ─── Convex handlers: atrs (Blueprint CHUNK 5 handlers) ─────────────────────

const SETTINGS_ARGS = {
  firmId: 'firm-1',
  environment: 'production' as const,
  vatNumber: '12345678-0001',
  businessPlace: 'IKJ',
  businessDevice: 'DEV-001',
};

describe('atrs — fiscalization state machine (Blueprint CHUNK 5 handlers)', () => {
  it('restricts settings saves to firm Admins and upserts one row per firm', async () => {
    const { w } = makeWorld();
    await expect(call(saveSettings, w.ctx, { ...SETTINGS_ARGS, sessionToken: 'tok-lawyer' }))
      .rejects.toThrow(/Only a firm Admin/);
    const first = await call(saveSettings, w.ctx, { ...SETTINGS_ARGS, sessionToken: 'tok-admin' });
    expect(first.settingsId).toBeTruthy();
    const second = await call(saveSettings, w.ctx, { ...SETTINGS_ARGS, sessionToken: 'tok-admin', vatNumber: '87654321-0002' });
    expect(String(second.settingsId)).toBe(String(first.settingsId));
    expect(w.tables.atrs_settings).toHaveLength(1);
    expect(w.tables.atrs_settings[0].vatNumber).toBe('87654321-0002');
    await expect(call(saveSettings, w.ctx, { ...SETTINGS_ARGS, sessionToken: 'tok-admin', vatNumber: '  ' }))
      .rejects.toThrow(/all required/);
  });

  it('queues a bill once per source (idempotent) and validates kobo lines', async () => {
    const { w } = makeWorld();
    const args = {
      firmId: 'firm-1',
      appContext: 'vega_legal_fee_note' as const,
      sourceId: 'fn_1',
      sourceNumber: 'FN-2026-001',
      buyerName: 'Acme Ltd',
      lines: [{ id: 'l1', description: 'Brief fee', subtotalKobo: 1_000_000, vatKobo: 75_000 }],
      issuedAt: '2026-12-17',
    };
    const first = await call(enqueueBill, w.ctx, { ...args, sessionToken: 'tok-admin' });
    expect(first.alreadyQueued).toBe(false);
    const again = await call(enqueueBill, w.ctx, { ...args, sessionToken: 'tok-admin' });
    expect(again.alreadyQueued).toBe(true);
    expect(String(again.billId)).toBe(String(first.billId));
    expect(w.tables.atrs_bills).toHaveLength(1);
    expect(w.tables.atrs_bills[0].totalSubtotalKobo).toBe(1_000_000);
    expect(w.tables.atrs_bills[0].createdBy).toBe('u-admin');

    await expect(call(enqueueBill, w.ctx, { ...args, sessionToken: 'tok-admin', lines: [], sourceId: 'fn_2' }))
      .rejects.toThrow(/at least one line/);
    await expect(call(enqueueBill, w.ctx, { ...args, sessionToken: 'tok-admin', sourceId: 'fn_3', lines: [{ id: 'l1', description: 'x', subtotalKobo: 1.5, vatKobo: 0 }] }))
      .rejects.toThrow(/kobo/);
  });

  it('parks a bill as failed after 3 attempts and clears the error on fiscalization', async () => {
    const { w } = makeWorld();
    const args = {
      firmId: 'firm-1',
      appContext: 'atrium_rent_demand' as const,
      sourceId: 'rn_9',
      sourceNumber: 'RN-9',
      buyerName: 'Tenant Ltd',
      lines: [{ id: 'l1', description: 'Rent — Q1', subtotalKobo: 10_000_000, vatKobo: 0 }],
      issuedAt: '2026-12-17',
    };
    const { billId } = await call(enqueueBill, w.ctx, { ...args, sessionToken: 'tok-admin' });
    const id = String(billId);

    // Real drain cycle: markSubmitting (attempts++) then markFailed per try.
    await call(markSubmitting, w.ctx, { billId: id });
    expect(w.tables.atrs_bills[0].attempts).toBe(1);
    await call(markFailed, w.ctx, { billId: id, error: 'network down' });
    expect(w.tables.atrs_bills[0].status).toBe('queued');
    await call(markSubmitting, w.ctx, { billId: id });
    await call(markFailed, w.ctx, { billId: id, error: 'attempt 2' });
    await call(markSubmitting, w.ctx, { billId: id });
    await call(markFailed, w.ctx, { billId: id, error: 'attempt 3' });
    expect(w.tables.atrs_bills[0].attempts).toBe(3);
    expect(w.tables.atrs_bills[0].status).toBe('failed'); // parked after 3

    await call(markFiscalized, w.ctx, { billId: id, irn: 'IRN-1', qrPayload: 'qr', responseJson: '{}' });
    expect(w.tables.atrs_bills[0].status).toBe('fiscalized');
    expect(w.tables.atrs_bills[0].irn).toBe('IRN-1');
    expect(w.tables.atrs_bills[0].lastError).toBeUndefined();
  });
});
