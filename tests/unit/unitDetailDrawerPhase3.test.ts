/**
 * unitDetailDrawerPhase3.test.ts — Atrium brief Phase 3 contract pins
 * (§9 "Unit detail drawer reorganization + billing-timeline labelling").
 *
 * Source-contract style, like the neighbouring pins (unitsConsoleHealth,
 * roundEWave1): the files are READ and their structure asserted, plus a few
 * behavioural checks against the pure engine where a pin can be exact.
 *
 *   (3a) UnitDetailBand is four named sections IN ORDER — Tenancy & Occupancy /
 *        Financial Overview / Billing & Payment History / Actions-by-risk —
 *        Outstanding balance promoted above the one-off/refundable group,
 *        destructive Remove separated at the end (still confirm-gated through
 *        actions.onRemoveUnit), every existing handler + gating preserved.
 *   (3b) ServiceChargeBars spells "Service Charge (SC)" / "Minimum Vend (MV)"
 *        out loud while the chips stay compact.
 *   (3c) MISSING ≠ OVERDUE: a period with no demand record is neutral "No
 *        record" — never red; only a demand past due is red; the band's
 *        outstanding line falls back to the stored balance when no SC demand
 *        is recorded; rent stays time-derived.
 *   (3d) the period drawer surfaces the source record fields.
 *
 * A missing "sections in this order" or "unrecorded is never red" case
 * means Phase 3 is NOT in.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceChargeTimeline, summarizeTimeline, hasRecordedDemand, buildRentTimeline } from '../../src/utils/leaseTimeline';
import { SC_BADGE_CLASS, SC_BADGE_LABEL } from '../../src/components/details/units/statusClasses';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = existsSync(resolvePath(here, '../../convex/myFunctions.ts')) ? resolvePath(here, '../..') : process.cwd();
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

const BAND = 'src/components/details/units/UnitDetailBand.tsx';
const BARS = 'src/components/details/ServiceChargeBars.tsx';
const ENGINE = 'src/utils/leaseTimeline.ts';
const HEALTH = 'src/components/details/units/useUnitHealth.ts';

// ─── (3a) UnitDetailBand — four sections, in order ───────────────────────────
describe('(3a) UnitDetailBand — four named sections in the brief\'s order', () => {
    const band = read(BAND);
    const titles = Array.from(band.matchAll(/<Section[^>]*?title=(?:\{'([^'}]+)'\}|"([^"]+)")/g))
        .map(m => m[1] ?? m[2]);

    it('mounts exactly four sections, in order: Tenancy & Occupancy · Financial Overview · Billing & Payment History · Actions', () => {
        expect(titles).toEqual(['Tenancy & Occupancy', 'Financial Overview', 'Billing & Payment History', 'Actions']);
    });

    it('each section is a labelled landmark (aria-label), the band keeps role=region + its aria-label', () => {
        // one <section> per mount, each carrying its accessible name
        expect(band).toContain('<section aria-label={label}');
        expect(band.match(/label="(?:Tenancy and occupancy|Financial overview|Billing and payment history|Actions by risk)"/g)?.length).toBe(4);
        expect(band).toContain('role="region"');
        expect(band).toContain('aria-label={`${d.name} details`}');
    });

    it('Financial Overview: Outstanding comes first, before the service charge and the one-off/refundable group', () => {
        const financial = band.indexOf('title="Financial Overview"');
        const outstanding = band.indexOf('label="Outstanding"');
        const sc = band.indexOf('label="Service Charge"');
        const oneOff = band.indexOf('>One-off / refundable</p>');
        const legal = band.indexOf('label="Legal Fee"');
        const agency = band.indexOf('label="Agency Fee"');
        const caution = band.indexOf('label="Caution Deposit"');
        expect(financial).toBeGreaterThan(-1);
        expect(outstanding).toBeGreaterThan(financial);
        expect(outstanding).toBeLessThan(sc);
        expect(sc).toBeLessThan(oneOff);
        // the three one-off amounts are grouped INSIDE the one-off/refundable block
        expect(oneOff).toBeLessThan(legal);
        expect(legal).toBeLessThan(agency);
        expect(agency).toBeLessThan(caution);
        expect(band.indexOf("title={'Billing & Payment History'}")).toBeGreaterThan(caution);
    });

    it('the one-off/refundable group is labelled and the amounts are shown as given (never computed)', () => {
        const band = read(BAND);
        expect(band).toContain('aria-label="One-off and refundable amounts"');
        expect(band).toContain("subText=\"one-off\"");
        expect(band).toContain("subText=\"refundable\"");
        expect(band).toContain('formatNaira(legalFee)');
        expect(band).toContain('formatNaira(agencyFee)');
        expect(band).toContain('formatNaira(cautionDeposit)');
        // no arithmetic on the one-off amounts
        expect(band).not.toMatch(/legalFee\s*[+\-*\/]/);
        expect(band).not.toMatch(/cautionDeposit\s*[+\-*\/]/);
    });

    it('Tenancy & Occupancy carries the detail grid AND the existing UnitTenancySection ledger (exactly once)', () => {
        const band = read(BAND);
        expect(band.match(/<UnitTenancySection/g)?.length).toBe(1);
        const tenancy = band.indexOf("title={'Tenancy & Occupancy'}");
        const ledger = band.indexOf('<UnitTenancySection');
        const financial = band.indexOf('title="Financial Overview"');
        expect(tenancy).toBeLessThan(ledger);
        expect(ledger).toBeLessThan(financial);
        expect(band).toContain('variant="card"');
        expect(band).toContain('statusMap={tenancyStatus}');
        expect(band).toContain('contacts={contacts}');
    });

    it('Billing & Payment History mounts the existing ServiceChargeBars expanded (engine untouched)', () => {
        const band = read(BAND);
        expect(band.match(/<ServiceChargeBars/g)?.length).toBe(1);
        expect(band).toContain('expanded={true}');
        expect(band).toContain('includeRent={actions.rentCollecting}');
        expect(band).toContain('actions.onUpdateRental(unit, updatedRental)');
        expect(band).toContain('actions.onCollectRent(unit, d)');
    });

    it('Actions-by-risk keeps the Money / Statutory / Operations grouping and every existing handler + gate', () => {
        const band = read(BAND);
        expect(band).toContain('aria-label="Money actions"');
        expect(band).toContain('aria-label="Statutory actions"');
        expect(band).toContain('aria-label="Operations actions"');
        // money
        expect(band).toContain("actions.onDraftAction('Rent Demand Notice', 'Demand', unit)");
        expect(band).toContain('actions.onCompose(unit, d)');
        expect(band).toContain('actions.onEditUnit(unit)');
        expect(band).toContain('actions.onShareLink(unit, d)');
        // statutory — same canUseEviction gating (4 sites) and the 7-day flow
        expect(band.match(/actions\.canUseEviction &&/g)?.length).toBe(4);
        expect(band).toContain('actions.onQuitNoticeDrafted(unit)');
        expect(band).toContain('actions.onMarkQuitNoticeServed(unit)');
        expect(band).toContain('actions.onDraftSevenDayNotice(unit)');
        expect(band.match(/\{ sevenDayNoticeStatus: 'served' \}/g)?.length).toBe(1);
        expect(band.match(/\{ sevenDayNoticeStatus: 'delivered' \}/g)?.length).toBe(1);
        expect(band).toContain("label={quitServed ? 'Supersede' : 'Quit Notice'}");
        expect(band).toContain("label={sevenDayDue ? '7-Day Due!' : '7-Day'}");
        // operations
        expect(band).toContain('actions.onInitializeMatter(unit)');
        expect(band).toContain("actions.onSetStatus(unit, 'Maintenance', d)");
        expect(band).toContain("actions.onSetStatus(unit, 'Vacant', d)");
        expect(band).toContain("actions.onSetStatus(unit, 'Occupied', d)");
        expect(band.match(/actions\.rentCollecting/g)?.length).toBe(4); // includeRent + Rent item + Receipt + Demand
    });

    it('destructive actions are SEPARATED at the end — Remove alone in its own row, still through actions.onRemoveUnit (confirm dialog)', () => {
        const band = read(BAND);
        const destructive = band.indexOf('aria-label="Destructive actions"');
        const operations = band.indexOf('aria-label="Operations actions"');
        expect(destructive).toBeGreaterThan(operations);
        expect(destructive).toBeGreaterThan(band.indexOf("actions.onSetStatus(unit, 'Occupied', d)"));
        // Remove is the only chip after the destructive group opens
        const tail = band.slice(destructive);
        expect(tail.match(/<ActionChip/g)?.length).toBe(1);
        expect(tail).toContain('actions.onRemoveUnit(unit, d)');
        expect(tail).toContain('label="Remove"');
        expect(tail).toContain('tone="danger"');
        // Remove no longer sits in the Operations row
        const opsRow = band.slice(operations, destructive);
        expect(opsRow).not.toContain('actions.onRemoveUnit');
        expect(opsRow).not.toContain('Trash2');
    });

    it('no raw form elements in the band — ui primitives only (ratchet)', () => {
        const band = read(BAND);
        expect(band).toContain("from '../../ui'");
        for (const raw of ['<button', '<input', '<select', '<textarea']) {
            expect(band.includes(raw)).toBe(false);
        }
    });
});

// ─── (3c) missing ≠ overdue — the band's outstanding line + badge ─────────────
describe('(3c) UnitDetailBand — the outstanding line never presents a live figure when no SC demand is recorded', () => {
    const band = read(BAND);

    it('uses hasRecordedDemand(scTimeline.periods) to decide between the live figure and the stored balance', () => {
        expect(band).toContain('hasRecordedDemand(scTimeline.periods)');
        expect(band).toContain('scHasDemandRecord && scLive !== \'none\' && scLive !== \'clear\'');
        expect(band).toContain("Number(d.outstandingServiceChargeBalance || rental.outstandingServiceChargeBalance || 0)");
        expect(band).toContain('stored balance — no service charge demand recorded');
    });

    it('the SC badge vocabulary lives in statusClasses and includes a NEUTRAL no_record state (never red)', () => {
        expect(band).toContain('SC_BADGE_CLASS[state]');
        expect(band).toContain('SC_BADGE_LABEL[state]');
        expect(band).toContain('scUnrecorded > 0 ? \'no_record\' : \'clear\'');
        expect(SC_BADGE_LABEL.no_record).toBe('No record');
        expect(SC_BADGE_CLASS.no_record).toMatch(/slate|zinc/);
        expect(SC_BADGE_CLASS.no_record).not.toMatch(/red|rose/);
        expect(SC_BADGE_CLASS.overdue).toMatch(/rose|red/); // red stays reserved for a recorded demand
    });

    it('behaviour: the engine flags the demand record so the band can fall back', () => {
        const noRecord = serviceChargeTimeline({
            unit: { rentalDetails: { leaseStart: '2025-11-01', rentFrequency: 'Annually', serviceCharge: 10000, serviceChargeAmount: 120000 } },
            now: new Date('2026-03-15'),
        });
        expect(hasRecordedDemand(noRecord.periods)).toBe(false);
        expect(noRecord.summary.overdueCount).toBe(0);
        expect(noRecord.summary.unrecordedCount).toBe(4);
        const recorded = serviceChargeTimeline({
            unit: { rentalDetails: { leaseStart: '2025-11-01', rentFrequency: 'Annually', serviceCharge: 10000, serviceChargeAmount: 120000, scPeriods: [{ index: 1, dueDate: '2025-11-01', status: 'outstanding', amount: 10000 }] } },
            now: new Date('2026-03-15'),
        });
        expect(hasRecordedDemand(recorded.periods)).toBe(true);
        expect(recorded.summary.state).toBe('overdue');
        expect(recorded.summary.overdueCount).toBe(1);
        expect(recorded.summary.outstandingTotal).toBe(20000); // Nov + Mar — Dec–Feb have no record
    });
});

// ─── (3c) the engine — builder distinguishes "no entry" from "entry outstanding" ─
describe('(3c) leaseTimeline — the missing-vs-overdue contract', () => {
    const engine = read(ENGINE);

    it('adds the unrecorded status + hasDemandRecord flag + requireDemandRecord opt-in + unrecordedCount (all additive)', () => {
        expect(engine).toContain("| 'unrecorded';");
        expect(engine).toContain('hasDemandRecord?: boolean;');
        expect(engine).toContain('requireDemandRecord?: boolean;');
        expect(engine).toContain('unrecordedCount: number;');
        expect(engine).toContain("if (status === 'overdue' && args.requireDemandRecord) status = 'unrecorded';");
        // summarizeTimeline never counts an unrecorded period as owed
        expect(engine).toContain("const unrecordedCount = real.filter(p => p.status === 'unrecorded').length;");
        expect(engine).not.toMatch(/p\.status === 'due' \|\| p\.status === 'overdue' \|\| p\.status === 'outstanding' \|\| p\.status === 'partial' \|\| p\.status === 'unrecorded'/);
    });

    it('serviceChargeTimeline opts in; buildRentTimeline does NOT (rent stays time-derived)', () => {
        const sc = engine.slice(engine.indexOf('export function serviceChargeTimeline'));
        expect(sc.slice(0, sc.indexOf('requireDemandRecord: true'))).toContain('stored: rental?.scPeriods');
        expect(sc).toContain('requireDemandRecord: true');
        const rent = engine.slice(engine.indexOf('export function buildRentTimeline'), engine.indexOf('export function summarizeTimeline'));
        expect(rent).not.toContain('requireDemandRecord');
    });

    it('the SC/MV consumers opt in: useUnitHealth MV + ServiceChargeBars MV', () => {
        expect(read(HEALTH)).toMatch(/stored: rental\.mvPeriods,\s*requireDemandRecord: true,/);
        expect(read(BARS)).toMatch(/stored: \(rental as any\)\?\.mvPeriods,\s*requireDemandRecord: true,/);
    });

    it('behaviour: rent past-window unpaid is still overdue — never softened by the demand-record flag', () => {
        const rent = buildRentTimeline({ leaseStart: '2025-11-01', rentFrequency: 'Monthly', rentAmount: 100000, now: new Date('2026-03-15') });
        expect(rent[0].status).toBe('overdue');
        expect(summarizeTimeline(rent, new Date('2026-03-15')).state).toBe('overdue');
    });
});

// ─── (3b) ServiceChargeBars — SC / MV spelled out, chips compact ───────────────
describe('(3b) ServiceChargeBars — "Service Charge (SC)" / "Minimum Vend (MV)" spelled out, chips compact', () => {
    const bars = read(BARS);

    it('defines the spelled-out names and uses them for the strip labels', () => {
        expect(bars).toContain("SC: 'Service Charge (SC)',");
        expect(bars).toContain("MV: 'Minimum Vend (MV)',");
        expect(bars).toContain("renderStrip(CHARGE_FULL_NAME.SC, scHint, scPeriods, 'SC'");
        expect(bars).toContain("renderStrip(CHARGE_FULL_NAME.MV, mvHint, mvPeriods, 'MV'");
        expect(bars).toContain("renderStrip(CHARGE_FULL_NAME.RENT, rentHint, rentPeriods, 'RENT'");
        expect(bars).not.toContain("renderStrip('SC',");
        expect(bars).not.toContain("renderStrip('MV',");
    });

    it('the Minimum Vend fallback label is spelled out too (unless the unit carries its own)', () => {
        expect(bars).toContain("minimumVendLabel || 'Minimum Vend'");
        expect(bars).not.toContain("minimumVendLabel || 'Min Vend'");
    });

    it('chips stay compact ("SC DUE"), tooltips + drawer header spell the stream out', () => {
        expect(bars).toContain('text = `${chargeLabel} DUE`;');
        expect(bars).toContain('text = `${chargeLabel} ${count > 1 ? `${count} MO ` : \'\'}OVERDUE`;');
        expect(bars).toContain('title = `${fullName}: ${formatNairaFull(summary.outstandingTotal)} due');
        expect(bars).toContain("{CHARGE_FULL_NAME[chargeType]} · {getFullMonthYear(period.dueDate)}");
        expect(bars).toContain('TimelineStatusChip chargeLabel="SC" chargeType="SC"');
        expect(bars).toContain('TimelineStatusChip chargeLabel="MV" chargeType="MV"');
    });

    it('legend + status meta carry the neutral "No record" state; red is reserved for a recorded demand', () => {
        expect(bars).toContain('No record</span>');
        expect(bars).toContain("period.status === 'unrecorded'");
        expect(bars).toContain("name: 'No record',");
        expect(bars).toContain('bg-slate-300 dark:bg-zinc-600');
        expect(bars).toContain('never counted as overdue');
        // the collapsed chip says it too, instead of claiming CLEAR
        expect(bars).toContain("text = `${chargeLabel} NO RECORD`;");
        expect(bars).toContain("summary.state === 'clear' && summary.unrecordedCount > 0");
        expect(bars).toContain('with no demand record (not counted)');
    });

    it('hasDemandRecord is never persisted into the scPeriods/mvPeriods ledger (engine derivation only)', () => {
        expect(bars).toContain('const { hasDemandRecord: _derived, ...storedRow } = updated;');
        expect(bars).toContain('updatedPeriods[existingIdx] = storedRow;');
        expect(bars).toContain('updatedPeriods.push(storedRow);');
    });

    it('does not add a new animate-pulse / deprecated radius / gray token (gates hold)', () => {
        expect(bars.match(/\banimate-pulse\b/g)?.length ?? 0).toBeLessThanOrEqual(1);
        const deprecatedRadius = ['rounded', '-xl'].join('');
        expect(bars).not.toContain(deprecatedRadius);
        expect(bars).not.toMatch(/\bgray-\d{2,3}\b/);
        expect(read(BAND)).not.toMatch(/\banimate-pulse\b/);
    });
});

// ─── (3d) the period drawer surfaces the source record fields ─────────────────
describe('(3d) the period click surfaces the source record fields', () => {
    const bars = read(BARS);

    it('renders charge type, demand record, demanded, paid, outstanding, due date, payment date, receipt in one block', () => {
        expect(bars).toContain('Source Record');
        for (const field of ['Charge type', 'Demand record', 'Demanded', 'Paid', 'Outstanding', 'Due date', 'Payment date', 'Receipt']) {
            expect(bars).toContain(`<SourceField label="${field}"`);
        }
        expect(bars).toContain('<SourceField label="Charge type" value={CHARGE_FULL_NAME[chargeType]} />');
        expect(bars).toContain("period.hasDemandRecord ? 'Stored entry' : 'None — calendar-derived'");
        expect(bars).toContain('<SourceField label="Demanded" value={formatNairaFull(period.amount)} />');
        expect(bars).toContain("<SourceField label=\"Paid\" value={period.paidAmount > 0 ? formatNairaFull(period.paidAmount) : '—'} />");
        expect(bars).toContain("<SourceField label=\"Outstanding\" value={remaining > 0 ? formatNairaFull(remaining) : '—'} />");
        expect(bars).toContain("<SourceField label=\"Due date\" value={formatDateShort(period.dueDate) || '—'} />");
        expect(bars).toContain("<SourceField label=\"Payment date\" value={period.paidDate ? formatDateShort(period.paidDate) : '—'} />");
        expect(bars).toContain("<SourceField label=\"Receipt\" value={period.receiptNumber || 'None issued yet'} />");
    });

    it('the receipt link/issue path is still there (no new query, existing mutation flow untouched)', () => {
        expect(bars).toContain("'View Issued Receipt' : 'Generate Receipt'");
        expect(bars).toContain('onGenerateReceipt');
        expect(bars).toContain('handleReceiptIssued');
        expect(bars).toContain('<ReceiptModal');
    });

    it('the source-record block is purely presentational — it adds no raw form element (ratchet)', () => {
        expect(bars).toContain('const SourceField: React.FC<{ label: string; value: string }>');
        expect(bars.match(/<SourceField/g)?.length).toBeGreaterThanOrEqual(9);
        // the only raw <button>s in the file are the pre-existing ten (drawer +
        // strip overflow + chip — the committed ratchet baseline for this file)
        expect((bars.match(/<button[\s>]/g) || []).length).toBeLessThanOrEqual(10);
        expect((bars.match(/<input[\s>]/g) || []).length).toBeLessThanOrEqual(1);
    });
});
