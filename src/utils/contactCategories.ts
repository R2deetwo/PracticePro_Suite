/**
 * PracticePro — contact category resolution, role-aware KYC profiles and
 * structured duty schedules (2026-12-16 onboarding/contacts brief §5).
 * ===========================================================================
 * Clean enterprise logic for the New Contact / Contacts workflow:
 *
 *  1. CLEAN PRIMARY CATEGORIES + "Others" — Landlord, Facility Manager,
 *     Tenant, Vendor and Agent sit upfront on property firms (Client,
 *     Lawyer, Opposing Counsel, Witness on Vega); specialised categories
 *     (Government Official / Agency, Guarantor, Next of Kin, External
 *     Counsel / Inspector, …) are revealed on demand under Others.
 *  2. ROLE- & ENTITY-AWARE KYC — only the compliance fields relevant to
 *     the selected category (+ individual vs corporate entity) are shown.
 *     Never a blanket DOB/NIN on government officials or vendors.
 *  3. DUTY SCHEDULES — structured { days, start, end, alwaysOn } data that
 *     drives the live On-Duty / Closed badge, computed in Africa/Lagos
 *     (the owner's timezone) and rendered as the human-readable dutyHours
 *     string the Residents' Portal directory already displays.
 *
 * Pure functions + constants — unit-testable with no React or Convex.
 */

import type { ContactCategory, ContactDutySchedule } from '../types';

// ── Canonical category keys ─────────────────────────────────────────────

export type ContactCategoryKey =
  | 'landlord'
  | 'facility_manager'
  | 'tenant'
  | 'vendor'
  | 'agent'
  | 'client'
  | 'lawyer'
  | 'opposing_counsel'
  | 'witness'
  | 'government'
  | 'guarantor'
  | 'next_of_kin'
  | 'external_counsel'
  | 'resident'
  | 'contractor'
  | 'caretaker'
  | 'court_official'
  | 'other';

export interface CategoryDef {
  key: ContactCategoryKey;
  /** Canonical display label (also the stored literal when no DB row exists). */
  label: string;
  /** Lower-case names that resolve to this def (DB rows and legacy literals). */
  aliases: string[];
}

export const CATEGORY_DEFS: CategoryDef[] = [
  { key: 'landlord', label: 'Landlord', aliases: ['landlord', 'property owner', 'landlord (property owner)', 'owner'] },
  { key: 'facility_manager', label: 'Facility Manager', aliases: ['facility manager', 'facilities manager', 'facility/facilities manager'] },
  { key: 'tenant', label: 'Tenant', aliases: ['tenant', 'tenant / resident', 'tenants', 'tenanted'] },
  { key: 'vendor', label: 'Vendor', aliases: ['vendor', 'vendor / artisan', 'vendor/artisan', 'vendors'] },
  { key: 'agent', label: 'Agent', aliases: ['agent', 'estate agent', 'property agent', 'agents'] },
  { key: 'client', label: 'Client', aliases: ['client', 'clients'] },
  { key: 'lawyer', label: 'Lawyer', aliases: ['lawyer', 'lawyers', 'advocate', 'counsel'] },
  { key: 'opposing_counsel', label: 'Opposing Counsel', aliases: ['opposing counsel'] },
  { key: 'witness', label: 'Witness', aliases: ['witness', 'witnesses'] },
  { key: 'government', label: 'Government Official / Agency', aliases: ['government official / agency', 'government official', 'govt agency', 'govt agency (lands, tax, utility)', 'government agency', 'ministry', 'agency'] },
  { key: 'guarantor', label: 'Guarantor', aliases: ['guarantor', 'tenant guarantor', 'guarantors'] },
  { key: 'next_of_kin', label: 'Next of Kin', aliases: ['next of kin', 'next-of-kin'] },
  { key: 'external_counsel', label: 'External Counsel / Inspector', aliases: ['external counsel / inspector', 'external counsel', 'inspector'] },
  { key: 'resident', label: 'Resident', aliases: ['resident', "residents' / estate committee", 'residents'] },
  { key: 'contractor', label: 'Contractor', aliases: ['contractor', 'contractors'] },
  { key: 'caretaker', label: 'Caretaker / Building Manager', aliases: ['caretaker / building manager', 'caretaker', 'building manager'] },
  { key: 'court_official', label: 'Court Official', aliases: ['court staff', 'registrar', 'bailiff', 'judiciary', 'sheriff'] },
];

/** Primary chips per product shape (owner brief §5.1). */
const PRIMARY_PROPERTY: ContactCategoryKey[] = ['landlord', 'facility_manager', 'tenant', 'vendor', 'agent'];
const PRIMARY_LEGAL: ContactCategoryKey[] = ['client', 'lawyer', 'opposing_counsel', 'witness'];
/** Komplete shows the union, trimmed to the highest-frequency six. */
const PRIMARY_UNIFIED: ContactCategoryKey[] = ['landlord', 'tenant', 'client', 'vendor', 'facility_manager', 'lawyer'];

/** Specialised categories grouped under "Others" (revealed on demand). */
const OTHERS_PROPERTY: ContactCategoryKey[] = ['government', 'guarantor', 'next_of_kin', 'external_counsel', 'resident', 'contractor', 'caretaker'];
const OTHERS_LEGAL: ContactCategoryKey[] = ['government', 'guarantor', 'next_of_kin', 'external_counsel', 'court_official'];
const OTHERS_UNIFIED: ContactCategoryKey[] = ['government', 'guarantor', 'next_of_kin', 'external_counsel', 'resident', 'contractor', 'caretaker', 'opposing_counsel', 'witness', 'court_official'];

export interface ResolvedCategory {
  /** The stored category value — a DB row id when the firm has the row, else the canonical literal. */
  value: string;
  label: string;
  key: ContactCategoryKey;
}

function defForName(nameLower: string): CategoryDef | null {
  for (const def of CATEGORY_DEFS) {
    if (def.aliases.includes(nameLower)) return def;
  }
  return null;
}

function resolveDef(def: CategoryDef, dbCategories: ContactCategory[]): ResolvedCategory {
  const row = dbCategories.find(c => def.aliases.includes(String(c.name || '').toLowerCase().trim()));
  if (row?.id) return { value: row.id, label: String(row.name || def.label), key: def.key };
  return { value: def.label, label: def.label, key: def.key };
}

export type CategoryProduct = 'property' | 'legal' | 'unified';

/**
 * Build the picker model: primary chips + the "Others" expansion, in that
 * order, with DB rows preferred over canonical literals (so the stored
 * value always matches what the firm's Contacts directory groups by).
 */
export function resolveCategoryPicker(
  dbCategories: ContactCategory[],
  product: CategoryProduct,
): { primaries: ResolvedCategory[]; others: ResolvedCategory[] } {
  const primaryKeys = product === 'legal' ? PRIMARY_LEGAL : product === 'unified' ? PRIMARY_UNIFIED : PRIMARY_PROPERTY;
  const otherKeys = product === 'legal' ? OTHERS_LEGAL : product === 'unified' ? OTHERS_UNIFIED : OTHERS_PROPERTY;
  const primaries = primaryKeys
    .map(k => CATEGORY_DEFS.find(d => d.key === k))
    .filter((d): d is CategoryDef => !!d)
    .map(d => resolveDef(d, dbCategories));

  const coveredAliases = new Set(CATEGORY_DEFS.flatMap(d => d.aliases));
  const dbOnly = dbCategories
    .filter(c => {
      const n = String(c.name || '').toLowerCase().trim();
      if (!n || coveredAliases.has(n)) return false;
      // Rows already surfaced by a primary chip are not "others".
      return !primaries.some(p => p.value === c.id);
    })
    .map(c => ({ value: String(c.id || c.name), label: String(c.name), key: 'other' as ContactCategoryKey }));

  const others = [
    ...otherKeys
      .map(k => CATEGORY_DEFS.find(d => d.key === k))
      .filter((d): d is CategoryDef => !!d)
      .map(d => resolveDef(d, dbCategories)),
    ...dbOnly,
  ];
  return { primaries, others };
}

/**
 * Resolve the ACTIVE category from the stored value (a DB id OR a legacy
 * literal name) into { key, label } for the KYC profile + estate-ops rules.
 */
export function resolveActiveCategory(
  value: string,
  dbCategories: ContactCategory[],
): ResolvedCategory | null {
  const v = String(value || '').trim();
  if (!v) return null;
  const row = dbCategories.find(c => String(c.id || '') === v);
  const nameLower = String(row?.name || v).toLowerCase().trim();
  const def = defForName(nameLower);
  if (def) {
    return row?.id
      ? { value: String(row.id), label: String(row.name || def.label), key: def.key }
      : { value: v, label: def.label, key: def.key };
  }
  // DB row with no canonical mapping (a firm-created category).
  if (row) return { value: String(row.id), label: String(row.name), key: 'other' };
  // Literal the DB doesn't know — try label match on defs.
  const byLabel = CATEGORY_DEFS.find(d => d.label.toLowerCase() === nameLower);
  if (byLabel) return { value: v, label: byLabel.label, key: byLabel.key };
  return { value: v, label: v, key: 'other' };
}

/** Estate-operations categories whose contacts may hold a PM/FM/CSO duty. */
const OPERATIONAL_KEYS: ContactCategoryKey[] = ['facility_manager', 'caretaker'];
const OPERATIONAL_NAME_RE = /property manager|facility manager|facilities manager|cso|chief security|estate manager|estate operations|building manager|caretaker/;

export function isOperationalContactCategory(cat: ResolvedCategory | null): boolean {
  if (!cat) return false;
  if (OPERATIONAL_KEYS.includes(cat.key)) return true;
  return OPERATIONAL_NAME_RE.test(cat.label.toLowerCase());
}

// ── Role- & entity-aware KYC profiles (owner brief §5.2) ────────────────

export type KycEntity = 'individual' | 'company';

export type KycFieldId =
  | 'nin' | 'dob' | 'tin' | 'nok'
  | 'occupation' | 'emergency'
  | 'titleRef' | 'remittance'
  | 'rc' | 'incorp'
  | 'trade' | 'settlement' | 'sla'
  | 'certification' | 'ministry' | 'department';

export interface KycField {
  id: KycFieldId;
  label: string;
  placeholder?: string;
  type?: 'text' | 'date' | 'tel';
  /** Span the full grid width. */
  wide?: boolean;
}

const TENANT_FIELDS: KycField[] = [
  { id: 'nin', label: 'NIN / Government ID', placeholder: 'NIN or ID number' },
  { id: 'occupation', label: 'Occupation / Employer', placeholder: 'e.g. Teacher, Lagos State' },
  { id: 'nok', label: 'Guarantor / Next of Kin', placeholder: 'Name & relationship' },
  { id: 'emergency', label: 'Emergency contact', placeholder: 'Name & phone', type: 'tel' },
];

const LANDLORD_INDIVIDUAL: KycField[] = [
  { id: 'nin', label: 'NIN (individual owner)', placeholder: 'NIN' },
  { id: 'titleRef', label: 'Ownership / title verification reference', placeholder: 'C-of-O, deed or survey ref', wide: true },
  { id: 'remittance', label: 'Remittance / settlement bank details', placeholder: 'Bank · account name · number', wide: true },
];

const LANDLORD_COMPANY: KycField[] = [
  { id: 'rc', label: 'CAC RC number (corporate owner)', placeholder: 'RC123456' },
  { id: 'tin', label: 'TIN (corporate owner)', placeholder: 'Company TIN' },
  { id: 'titleRef', label: 'Ownership / title verification reference', placeholder: 'C-of-O, deed or survey ref', wide: true },
  { id: 'remittance', label: 'Remittance / settlement bank details', placeholder: 'Bank · account name · number', wide: true },
];

const VENDOR_FIELDS: KycField[] = [
  { id: 'trade', label: 'Trade category', placeholder: 'e.g. Electrical, Plumbing, Cleaning' },
  { id: 'settlement', label: 'Settlement details', placeholder: 'Bank or payout preference', wide: true },
  { id: 'sla', label: 'SLA / insurance info', placeholder: 'Response window, insurance ref (optional)' },
];

const VENDOR_COMPANY_FIELDS: KycField[] = [
  { id: 'rc', label: 'Business / CAC RC number', placeholder: 'RC123456' },
  { id: 'tin', label: 'TIN', placeholder: 'Company TIN' },
  { id: 'trade', label: 'Trade category', placeholder: 'e.g. Electrical, Plumbing, Facilities' },
  { id: 'settlement', label: 'Settlement details', placeholder: 'Bank or payout preference', wide: true },
  { id: 'sla', label: 'SLA / insurance info', placeholder: 'Response window, insurance ref (optional)' },
];

const OPERATIONS_FIELDS: KycField[] = [
  { id: 'certification', label: 'Agency / professional certification', placeholder: 'License, certification or registration (optional)', wide: true },
];

const GOVERNMENT_FIELDS: KycField[] = [
  { id: 'ministry', label: 'Ministry / Agency name', placeholder: 'e.g. Lagos State Lands Bureau', wide: true },
  { id: 'department', label: 'Department / Title', placeholder: 'e.g. Director, Land Services' },
];

const LEGAL_INDIVIDUAL: KycField[] = [
  { id: 'nin', label: 'Identification Number', placeholder: 'NIN / Passport' },
  { id: 'dob', label: 'Date of Birth', type: 'date' },
  { id: 'tin', label: 'Taxpayer ID (TIN)', placeholder: 'TIN-XXXXX' },
  { id: 'nok', label: 'Next of Kin', placeholder: 'Name & Relationship' },
];

const LEGAL_COMPANY: KycField[] = [
  { id: 'rc', label: 'RC Registration Number', placeholder: 'RC123456' },
  { id: 'tin', label: 'Corporate Tax ID', placeholder: 'Company TIN' },
  { id: 'incorp', label: 'Date of Incorporation', type: 'date', wide: true },
];

/**
 * The KYC/compliance fields relevant to this category + entity.
 * `null` = category needs NO compliance fields at all (ordinary contact) —
 * the form shows a quiet hint instead of blanket inputs. Government
 * officials NEVER get DOB/NIN fields by construction.
 */
export function getKycFields(key: ContactCategoryKey, entity: KycEntity): KycField[] | null {
  switch (key) {
    case 'tenant':
    case 'resident':
    case 'guarantor':
      return entity === 'company'
        ? [{ id: 'rc', label: 'CAC RC number', placeholder: 'RC123456' }, { id: 'tin', label: 'TIN', placeholder: 'Company TIN' }, TENANT_FIELDS[3]]
        : TENANT_FIELDS;
    case 'landlord':
      return entity === 'company' ? LANDLORD_COMPANY : LANDLORD_INDIVIDUAL;
    case 'vendor':
    case 'contractor':
      return entity === 'company' ? VENDOR_COMPANY_FIELDS : VENDOR_FIELDS;
    case 'facility_manager':
    case 'caretaker':
    case 'agent':
      return OPERATIONS_FIELDS;
    case 'government':
      // Official contact only — never personal DOB / NIN (brief §5.2).
      return GOVERNMENT_FIELDS;
    case 'client':
    case 'lawyer':
    case 'opposing_counsel':
    case 'witness':
    case 'external_counsel':
    case 'court_official':
      return entity === 'company' ? LEGAL_COMPANY : LEGAL_INDIVIDUAL;
    case 'next_of_kin':
      return entity === 'company' ? [] : [
        { id: 'nin', label: 'NIN / Government ID', placeholder: 'NIN or ID number' },
        { id: 'emergency', label: 'Reachable phone', placeholder: '+234…', type: 'tel' },
      ];
    case 'other':
    default:
      return null;
  }
}

/** Short helper line under the category chips. */
export function getCategoryHint(key: ContactCategoryKey | null): string | null {
  switch (key) {
    case 'landlord': return 'The property owner — title verification and remittance details live under Compliance & KYC.';
    case 'facility_manager': return 'Operations contact — can hold an estate operations duty (PM / FM / CSO) for one estate.';
    case 'caretaker': return 'On-site caretaker or building manager — can hold an estate operations duty.';
    case 'tenant': return 'A tenant of a unit — tenant KYC (ID, occupation, guarantor) under Compliance & KYC.';
    case 'resident': return 'A resident of the estate — appears in tenancy and directory contexts.';
    case 'vendor': return 'Artisan, supplier or contractor — trade and settlement details, not personal KYC.';
    case 'contractor': return 'Contracted works provider — trade, settlement and SLA details.';
    case 'agent': return 'Estate or letting agent acting on a property.';
    case 'client': return 'The firm\u2019s client — matters and invoices link here.';
    case 'government': return 'Ministry or agency contact — official details only; personal DOB/NIN never collected.';
    case 'guarantor': return 'Stands behind a tenant — tenant-style KYC applies.';
    default: return null;
  }
}

// ── Structured duty schedule (owner brief §5.5) ─────────────────────────

export const LAGOS_TZ = 'Africa/Lagos';

export const DEFAULT_DUTY_SCHEDULE: ContactDutySchedule = {
  days: [1, 2, 3, 4, 5, 6], // Mon–Sat
  startMinutes: 8 * 60,     // 8:00 AM
  endMinutes: 18 * 60,      // 6:00 PM
  alwaysOn: false,
};

const WEEKDAY_TO_NUM: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Current weekday (0=Sun…6=Sat) + minutes-from-midnight in Africa/Lagos. */
export function getLagosNowParts(d: Date = new Date()): { day: number; minutes: number } {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: LAGOS_TZ,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(d);
    const wd = parts.find(p => p.type === 'weekday')?.value || 'Sun';
    let hour = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
    if (hour === 24) hour = 0; // hour12:false can emit '24' at midnight
    const minute = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
    return { day: WEEKDAY_TO_NUM[wd] ?? 0, minutes: hour * 60 + minute };
  } catch {
    const now = d;
    return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
  }
}

/** Is this desk/person on duty right now (per the structured schedule)? */
export function isOnDuty(schedule: ContactDutySchedule | null | undefined, now: { day: number; minutes: number }): boolean {
  if (!schedule) return false;
  if (schedule.alwaysOn) return true;
  const days = Array.isArray(schedule.days) ? schedule.days : [];
  if (!days.includes(now.day)) return false;
  const start = Number(schedule.startMinutes) || 0;
  const end = Number(schedule.endMinutes) || 0;
  if (end <= start) return false;
  return now.minutes >= start && now.minutes < end;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayListLabel(days: number[]): string {
  if (days.length === 7) return 'Daily';
  if (days.length === 0) return 'No duty days';
  const sorted = [...days].sort((a, b) => a - b);
  // Contiguous Mon..Sat / Mon..Fri collapse to a range.
  const contiguous = sorted.length >= 2 && sorted.every((v, i) => i === 0 || v === sorted[i - 1] + 1);
  if (contiguous && sorted.length >= 3) return `${DAY_NAMES[sorted[0]]}\u2013${DAY_NAMES[sorted[sorted.length - 1]]}`;
  return sorted.map(d => DAY_NAMES[d]).join(', ');
}

/** "8:00 AM" from minutes-from-midnight. */
export function minutesToTimeLabel(mins: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(mins)));
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${ampm}`;
}

/** The human-readable dutyHours string the directory and ops views render. */
export function formatDutyHours(schedule: ContactDutySchedule | null | undefined): string {
  if (!schedule) return '';
  if (schedule.alwaysOn) return 'Available 24/7 for emergencies';
  const days = Array.isArray(schedule.days) ? schedule.days : [];
  if (days.length === 0) return '';
  return `${dayListLabel(days)} \u00b7 ${minutesToTimeLabel(schedule.startMinutes)} \u2013 ${minutesToTimeLabel(schedule.endMinutes)}`;
}

/** Half-hour time options for the structured day & time pickers. */
export const TIME_OPTIONS: { value: number; label: string }[] = (() => {
  const out: { value: number; label: string }[] = [];
  for (let m = 0; m < 24 * 60; m += 30) out.push({ value: m, label: minutesToTimeLabel(m) });
  return out;
})();

export const DUTY_DAY_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

/** Defensive hydration of a stored dutySchedule (schema field is v.any()). */
export function sanitizeDutySchedule(raw: unknown): ContactDutySchedule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const days = Array.isArray(r.days)
    ? (r.days as unknown[]).map(v => Number(v)).filter(v => Number.isInteger(v) && v >= 0 && v <= 6)
    : [];
  const start = Number(r.startMinutes);
  const end = Number(r.endMinutes);
  return {
    days,
    startMinutes: Number.isFinite(start) ? Math.max(0, Math.min(24 * 60 - 1, start)) : DEFAULT_DUTY_SCHEDULE.startMinutes,
    endMinutes: Number.isFinite(end) ? Math.max(0, Math.min(24 * 60, end)) : DEFAULT_DUTY_SCHEDULE.endMinutes,
    alwaysOn: r.alwaysOn === true,
  };
}
