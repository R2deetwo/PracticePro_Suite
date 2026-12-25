/**
 * src/legal/atrsProtocol.ts — FIRS ATRS 2026 e-invoicing protocol model
 * (Master Blueprint CHUNK 5, 2026-12-17). PURE layer: payload shapes,
 * environment routing and hashing inputs. Network calls and secret
 * handling live in convex/atrs.ts (server-side only) — the browser never
 * sees the client_secret, and the SID hash is computed on the server.
 *
 * Encoded framework (owner-grounded ATRS brief, 2026-12):
 *   - Production base URL: https://atrs-api.firs.gov.ng
 *   - Sandbox base URL:   https://api-dev.i-fis.com
 *   - OAuth2: POST /oauth2/token with client_id, client_secret,
 *     grant_type=password, username, password → Bearer token (cached,
 *     refreshed in the background before expiry).
 *   - Request signing: SID = MD5(client_secret + vat_number +
 *     business_place + business_device) sent alongside vat_number,
 *     business_place, business_device and the itemised bill.
 *   - Submission: POST /v1/bills/report with itemised subtotals → the
 *     response carries the unique IRN/QR payload rendered on fee notes,
 *     demand notices and receipts.
 *   - Statutory penalty exposure for non-compliance: ₦200,000 first
 *     offence + 100% of tax due + CBN interest — the compliance guard
 *     surfaces this when fiscalization fails or queues stall.
 */

export type AtrsEnvironment = 'production' | 'sandbox';

export const ATRS_ENDPOINTS: Record<AtrsEnvironment, string> = {
  production: 'https://atrs-api.firs.gov.ng',
  sandbox: 'https://api-dev.i-fis.com',
};

/** Non-compliance penalty banner (encoded from the ATRS brief). */
export const ATRS_PENALTY_NOTICE =
  'FIRS e-invoicing: failing to fiscalize exposes the firm to a ₦200,000 first-offence penalty, 100% of tax due and CBN-interest charges. Keep the queue healthy.';

export const ATRS_QUEUE_RETRY_LIMIT = 3;
export const ATRS_QUEUE_RETRY_DELAY_MS = 1000;

export interface AtrsBillLine {
  id: string;
  description: string;
  /** Line subtotal in kobo (net of VAT for the line where applicable). */
  subtotalKobo: number;
  vatKobo: number;
  /** Which app surface produced the bill — routes the payload shape. */
  appContext: 'vega_legal_fee_note' | 'atrium_rent_demand' | 'atrium_service_charge_receipt';
}

export interface AtrsBillPayload {
  appContext: AtrsBillLine['appContext'];
  /** Invoice / demand-notice / receipt this fiscalization belongs to. */
  sourceId: string;
  sourceNumber: string;
  buyerName: string;
  buyerTin?: string;
  lines: AtrsBillLine[];
  totalSubtotalKobo: number;
  totalVatKobo: number;
  issuedAt: string; // ISO date
}

export interface AtrsSigningInputs {
  clientSecret: string;
  vatNumber: string;
  businessPlace: string;
  businessDevice: string;
}

/** The exact string the server hashes with MD5 — test-pinned order. */
export function buildSidPrehashString(inputs: AtrsSigningInputs): string {
  if (!inputs.clientSecret || !inputs.vatNumber || !inputs.businessPlace || !inputs.businessDevice) {
    throw new Error('ATRS signing requires client_secret, vat_number, business_place and business_device.');
  }
  return inputs.clientSecret + inputs.vatNumber + inputs.businessPlace + inputs.businessDevice;
}

/** Kobo → naira major units, rounded to the exact 2dp JSON transport form. */
function koboToMajorUnits(kobo: number): number {
  return Number((kobo / 100).toFixed(2));
}

/** Build the /v1/bills/report request body (amounts in kobo → major units). */
export function buildBillsReportRequest(payload: AtrsBillPayload, signing: AtrsSigningInputs) {
  if (payload.lines.length === 0) throw new Error('ATRS bill must carry at least one line.');
  const subtotal = payload.lines.reduce((a, l) => a + l.subtotalKobo, 0);
  const vat = payload.lines.reduce((a, l) => a + l.vatKobo, 0);
  if (subtotal !== payload.totalSubtotalKobo || vat !== payload.totalVatKobo) {
    throw new Error('ATRS bill totals do not match the itemised lines — refusing to fiscalize a mismatched bill.');
  }
  return {
    vat_number: signing.vatNumber,
    business_place: signing.businessPlace,
    business_device: signing.businessDevice,
    sid: 'MD5_HASH_COMPUTED_SERVER_SIDE',
    bill: {
      reference: payload.sourceNumber,
      issued_at: payload.issuedAt,
      buyer_name: payload.buyerName,
      buyer_tin: payload.buyerTin || null,
      app_context: payload.appContext,
      lines: payload.lines.map((l) => ({
        id: l.id,
        description: l.description,
        subtotal: koboToMajorUnits(l.subtotalKobo),
        vat: koboToMajorUnits(l.vatKobo),
      })),
      total_subtotal: koboToMajorUnits(subtotal),
      total_vat: koboToMajorUnits(vat),
    },
  };
}

/** Parse the ATRS response down to what the UI and QR renderer need. */
export function parseAtrsResponse(body: unknown): { irn: string | null; qrPayload: string | null; raw: unknown } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, any>;
  const data = (b.data && typeof b.data === 'object' ? b.data : {}) as Record<string, any>;
  const irn: string | null = (data.irn || b.irn || data.invoice_id || b.invoice_id || null) ?? null;
  const qrPayload: string | null = (data.qr_code || b.qr_code || data.qr_payload || b.qr_payload || (irn ? `firs://verify/${irn}` : null)) ?? null;
  return { irn, qrPayload, raw: body };
}

/** Convert an ATRS QR payload into the data the PDF renderer embeds. */
export function qrDataUrlSource(qrPayload: string): string {
  return qrPayload.startsWith('http') || qrPayload.startsWith('firs://') ? qrPayload : `firs://verify/${qrPayload}`;
}
