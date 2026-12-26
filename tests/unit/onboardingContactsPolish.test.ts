/**
 * Onboarding polish + New Contact enterprise workflow (2026-12-16)
 * ===========================================================================
 * Pins the owner-brief fixes:
 *  §1  wizard starts cleanly at the top (scroll reset) + Atrium simplification
 *      (owner brief 2026-12-23: relationship question, optional coverage
 *      states, NO mandatory primary state for Atrium; Vega jurisdiction
 *      framing unchanged)
 *  §2  Atrium/Vega channel copy split, Email standard+default, WhatsApp
 *      opt-in with concrete impact notes
 *  §3  no literal "$Atrium" token; product-aware team role copy
 *  §4  non-blocking background seeding (onComplete before seeding; the
 *      pill runs from runSetupInBackground)
 *  §5  contact categories (primaries + Others), role-aware KYC (no
 *      blanket DOB/NIN — government never gets them), conditional estate
 *      ops section, empty-estate escape, structured duty schedule with a
 *      live On-Duty/Closed computation, contact-vs-account separation,
 *      and the schema fields that carry the new data.
 */
import { readFileSync, existsSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { resolveCategoryPicker, resolveActiveCategory, getKycFields, isOperationalContactCategory, isOnDuty, formatDutyHours, minutesToTimeLabel, sanitizeDutySchedule, DEFAULT_DUTY_SCHEDULE, getLagosNowParts } from '../../src/utils/contactCategories';
import { Z_CLASS, Z_TIERS } from '../../src/overlays/constants';
import type { ContactCategory } from '../../src/types';

const read = (...p: string[]) => readFileSync(`${__dirname}/../../${p.join('/')}`, 'utf8');
const exists = (...p: string[]) => existsSync(`${__dirname}/../../${p.join('/')}`);

const wizard = () => read('src', 'components', 'modals', 'OnboardingWizard.tsx');
const contactForm = () => read('src', 'components', 'forms', 'ContactForm.tsx');
const schema = () => read('convex', 'schema.ts');
const setupProgress = () => read('src', 'utils', 'setupProgress.ts');
const app = () => read('src', 'components', 'App.tsx');
const constants = () => read('src', 'overlays', 'constants.ts');

describe('§1 — vertical positioning + property-scope state questions', () => {
  it('the wizard scroll container resets to the top on every step change', () => {
    const w = wizard();
    expect(w).toContain('scrollContainerRef');
    expect(w).toContain('scrollContainerRef.current?.scrollTo({ top: 0 });');
    expect(w).toContain('}, [step]);');
    // The oversized py-20 top padding is gone from the actual container —
    // steps start near the top.
    expect(w).not.toMatch(/scroll-smooth py-20/);
    expect(w).toMatch(/scroll-smooth py-10 sm:py-12 px-6/);
  });

  it('Atrium asks the relationship question with optional coverage; Vega keeps the legal jurisdiction framing', () => {
    const w = wizard();
    expect(w).toContain("What kind of properties do you manage?");
    // ATRIUM SIMPLIFICATION (owner brief 2026-12-23): the relationship
    // question replaces the mandatory property-state question; coverage
    // states are optional and reporting-only.
    expect(w).toContain('What best describes your relationship with the properties you manage?');
    expect(w).toContain('States covered');
    expect(w).toContain('Used for reporting only — not property addresses.');
    expect(w).toContain('disabled={!isAtrium && !primaryState}');
    // The old mandatory Atrium state wording is gone (no mandatory state).
    expect(w).not.toContain("'Primary State — where your main property or estate is located'");
    expect(w).not.toContain('Do you manage or have properties in other states?');
    // The legal-only wording stays for Vega, never unconditional.
    expect(w).toContain("'Primary State of Operation'");
    expect(w).toContain('Also operate in…');
  });
});

describe('§2 — communication channels: product split, email default, WhatsApp opt-in', () => {
  it('channel relevance copy is product-split with no cross-product bleed', () => {
    const w = wizard();
    // Atrium map: property examples only.
    expect(w).toContain('service-charge updates and lease-expiry nudges to tenants');
    // Vega map: legal examples only, in its own entry.
    expect(w).toContain('Hearing reminders, matter status updates, court-date alerts and document-signing requests to clients');
    // The maps are looked up per product, not shared verbatim.
    expect(w).toContain('WHATSAPP_RELEVANCE[productName]');
    expect(w).toContain('EMAIL_RELEVANCE[productName]');
    expect(w).toContain('WHATSAPP_IMPACT[productName]');
    expect(w).toContain('EMAIL_IMPACT[productName]');
  });

  it('Email is the standard pre-selected channel; WhatsApp is an explicit opt-in', () => {
    const w = wizard();
    expect(w).toContain('const [useWhatsapp, setUseWhatsapp] = useState<boolean>(false);');
    expect(w).toContain('const [useEmail, setUseEmail] = useState<boolean>(true);');
    expect(w).toContain('Standard — selected');
    expect(w).toContain('Optional — opt in');
    expect(w).toContain('Add WhatsApp');
    // The old forced-answer gate (both null) is gone.
    expect(w).not.toContain('useWhatsapp === null');
  });

  it('skipping a channel shows a concrete impact note', () => {
    const w = wizard();
    expect(w).toContain('tenants may see them hours later');
    expect(w).toContain('clients may see them hours later');
    expect(w).toContain('WhatsApp fallback delivery is unavailable');
  });
});

describe('§3 — team setup copy', () => {
  it('the literal $-token bug is gone and roles are product-aware', () => {
    const w = wizard();
    // The bug: plain-JSX text rendered the template literal verbatim.
    expect(w).not.toContain("work in ${productName}");
    expect(w).toContain("Property managers, facility managers, accountants, site supervisors");
    expect(w).toContain('"Lawyers, paralegals, litigation secretaries, accountants');
    // Invite code block stays clean and copy-focused.
    expect(w).toContain('Share this code — teammates enter it on the signup page to join.');
    expect(w).toContain('Keep this code to invite someone later.');
    expect(w).toContain("{productName === 'Vega' ? 'Lawyers' : 'Team Members'}");
  });
});

describe('§4 — non-blocking background seeding', () => {
  it('wizard completion enters the workspace FIRST, then seeds in the background', () => {
    const w = wizard();
    expect(w).toContain('runSetupInBackground');
    expect(w).toContain('startBlueprintInBackground');
    // onComplete() fires before the background seed kicks off.
    expect(w).toContain('onComplete();\n      startBlueprintInBackground();');
    // The blocking await is gone.
    expect(w).not.toContain('await applyBlueprint()');
    // BlueprintAppliedAt is stamped optimistically for the checklist.
    expect(w).toContain('blueprintAppliedAt: hasBlueprintSelection && blueprintPlan');
  });

  it('the progress store is a fire-and-forget pub/sub with a completed state', () => {
    const s = setupProgress();
    expect(s).toContain('export function runSetupInBackground(');
    expect(s).toContain('export function subscribeSetupProgress(');
    expect(s).toContain('Setting up your office');
    // Guard against double-fire.
    expect(s).toContain('if (state.active)');
  });

  it('the progress indicator is mounted in App and is non-intrusive (named z tier, pointer-events-none)', () => {
    // 2026-12-26 (design-system phase 2): the pill became the Activity Island —
    // ONE floating surface for toasts, tracked tasks, setup progress and live
    // dictation. The guarantees moved with it, none weakened: mounted in App,
    // pointer-events-none on the fixed layer, the PASSIVE tier stays 2950
    // (above docked chrome, below the modal tier), and the same progress
    // stores feed it (no second progress store).
    expect(app()).toContain('<ActivityIsland />');
    expect(app()).not.toContain('<SetupProgressIndicator />');
    const ind = read('src', 'components', 'ActivityIsland.tsx');
    expect(ind).toContain('pointer-events-none');
    expect(ind).toContain('Z_CLASS.setupProgress');
    // The pill takes a NAMED tier (UX-18): Z_CLASS ≡ Z_TIERS, sitting above
    // docked chrome but below the modal tier (a passive pill never covers
    // focused modal work).
    expect(Z_TIERS.setupProgress).toBe(2950);
    expect(Z_CLASS.setupProgress).toBe(`z-[${Z_TIERS.setupProgress}]`);
    expect(Z_TIERS.setupProgress).toBeLessThan(Z_TIERS.modal);
    expect(Z_TIERS.setupProgress).toBeGreaterThan(Z_TIERS.docked);
    // Passive activity (tasks/setup/review-ready) rides that tier; transient
    // feedback and live dictation ride the toast tier — the model decides.
    const model = read('src', 'utils', 'activityIslandModel.ts');
    expect(model).toContain('export function isPassiveItem');
    // LIVE-ACTIVITY (2026-12-26): passive is now everything except transient
    // toast feedback and live dictation — updates, sync, workflows, packets
    // and banners all stay below the modal tier.
    expect(model).toContain("item.kind !== 'toast' && item.kind !== 'dictation'");
    expect(ind).toContain('Z_CLASS.toast');
    // The retired competing presentations are gone from the tree.
    expect(exists('src', 'components', 'ToastContainer.tsx')).toBe(false);
    expect(exists('src', 'components', 'SetupProgressIndicator.tsx')).toBe(false);
  });
});

describe('§5 — contacts: categories, KYC profiles, estate ops, schedules', () => {
  it('schema carries the structured contact fields', () => {
    const s = schema();
    expect(s).toContain('kycDetails: v.optional(v.any())');
    expect(s).toContain('dutySchedule: v.optional(v.any())');
    expect(s).toContain('facilityPropertyId: nullableString');
  });

  it('property primaries are Landlord, Facility Manager, Tenant, Vendor, Agent — specialised under Others', () => {
    const db: ContactCategory[] = [
      { id: 'c1', firmId: 'f', name: 'Landlord' },
      { id: 'c2', firmId: 'f', name: 'Tenant' },
      { id: 'c3', firmId: 'f', name: 'Govt Agency' },
      { id: 'c4', firmId: 'f', name: 'Vendor/Artisan' },
      { id: 'c5', firmId: 'f', name: 'Facility Manager' },
    ];
    const { primaries, others } = resolveCategoryPicker(db, 'property');
    // DB rows win for BOTH value and label (the directory groups by them).
    expect(primaries.map(p => p.label)).toEqual(['Landlord', 'Facility Manager', 'Tenant', 'Vendor/Artisan', 'Agent']);
    expect(primaries.find(p => p.key === 'vendor')?.value).toBe('c4');
    expect(primaries.find(p => p.key === 'landlord')?.value).toBe('c1');
    // Specialised categories are Others, never primaries (DB row label wins).
    const otherKeys = others.map(o => o.label);
    expect(otherKeys).toContain('Govt Agency');
    expect(otherKeys).toContain('Guarantor');
    expect(otherKeys).toContain('Next of Kin');
    expect(otherKeys).toContain('External Counsel / Inspector');
    expect(primaries.map(p => p.label)).not.toContain('Govt Agency');
  });

  it('form renders primary chips + Others and never the blanket category dropdown', () => {
    const f = contactForm();
    expect(f).toContain('categoryPicker.primaries');
    expect(f).toContain("isOtherActive && activeCategory ? activeCategory.label : 'Others'");
    expect(f).not.toContain('<select id="contactCategory"');
    expect(f).toContain('getCategoryHint(activeCategory?.key ?? null)');
  });

  it('KYC is role- and entity-aware — government NEVER gets DOB/NIN; vendor company gets no personal fields', () => {
    const gov = getKycFields('government', 'individual');
    expect(gov?.map(f => f.id)).toEqual(['ministry', 'department']);
    const vendorCompany = getKycFields('vendor', 'company');
    expect(vendorCompany?.map(f => f.id)).toEqual(['rc', 'tin', 'trade', 'settlement', 'sla']);
    const tenant = getKycFields('tenant', 'individual');
    expect(tenant?.map(f => f.id)).toEqual(['nin', 'occupation', 'nok', 'emergency']);
    const landlordCo = getKycFields('landlord', 'company');
    expect(landlordCo?.map(f => f.id)).toEqual(['rc', 'tin', 'titleRef', 'remittance']);
    // Ordinary contacts: no compliance fields at all.
    expect(getKycFields('other', 'individual')).toBeNull();
  });

  it('the estate-ops section is conditional (never on landlord/ordinary) with an explicit toggle', () => {
    const f = contactForm();
    expect(f).toContain('const showEstateOps = hasPropertyFeatures && (');
    expect(f).toContain('showEstateOpsToggle');
    expect(f).toContain('Mark as estate operations staff');
    // Landlord gets the lightweight association block instead.
    expect(f).toContain("activeCategory?.key === 'landlord'");
    expect(f).toContain('Property association');
  });

  it('the empty-estate state explains, allows saving unassigned, and offers inline + Create Estate', () => {
    const f = contactForm();
    expect(f).toContain('No estate exists yet');
    expect(f).toContain('handleInlineCreateEstate');
    expect(f).toContain('Create Estate');
  });

  it('structured duty schedule defaults to Mon–Sat 8:00 AM – 6:00 PM and formats the readable string', () => {
    expect(DEFAULT_DUTY_SCHEDULE.days).toEqual([1, 2, 3, 4, 5, 6]);
    expect(DEFAULT_DUTY_SCHEDULE.startMinutes).toBe(480);
    expect(DEFAULT_DUTY_SCHEDULE.endMinutes).toBe(1080);
    expect(formatDutyHours(DEFAULT_DUTY_SCHEDULE)).toBe('Mon–Sat · 8:00 AM – 6:00 PM');
    expect(minutesToTimeLabel(480)).toBe('8:00 AM');
    expect(minutesToTimeLabel(1080)).toBe('6:00 PM');
    expect(formatDutyHours({ days: [0], startMinutes: 0, endMinutes: 1440, alwaysOn: true })).toBe('Available 24/7 for emergencies');
  });

  it('the live On-Duty/Closed computation is timezone-correct and the form renders the badge', () => {
    const wed10am = { day: 3, minutes: 600 };
    expect(isOnDuty(DEFAULT_DUTY_SCHEDULE, wed10am)).toBe(true);
    expect(isOnDuty(DEFAULT_DUTY_SCHEDULE, { day: 0, minutes: 600 })).toBe(false); // Sunday
    expect(isOnDuty(DEFAULT_DUTY_SCHEDULE, { day: 3, minutes: 420 })).toBe(false); // 7 AM
    expect(isOnDuty({ days: [1], startMinutes: 0, endMinutes: 1440, alwaysOn: true }, { day: 0, minutes: 0 })).toBe(true);
    // Lagos derivation returns a valid weekday + minute-of-day.
    const now = getLagosNowParts();
    expect(now.day).toBeGreaterThanOrEqual(0);
    expect(now.day).toBeLessThanOrEqual(6);
    expect(now.minutes).toBeGreaterThanOrEqual(0);
    expect(now.minutes).toBeLessThan(1440);
    const f = contactForm();
    expect(f).toContain("On duty · 24/7");
    expect(f).toContain("'On duty now'");
    expect(f).toContain("'Closed · Off duty'");
    expect(f).toContain('getLagosNowParts');
    expect(f).toContain('Africa/Lagos');
  });

  it('contact records stay separate from app accounts — the form states it explicitly', () => {
    const f = contactForm();
    expect(f).toContain('never creates an app login or grants workspace access');
    expect(f).toContain('Settings → Team');
    // Association fields are persisted but documented as directory-only.
    expect(f).toContain('facilityPropertyId: !operationalRole && facilityPropertyId ? facilityPropertyId : undefined');
  });

  it('structured schedule + KYC extras are persisted on save', () => {
    const f = contactForm();
    expect(f).toContain('dutySchedule: operationalRole ? dutySchedule : undefined');
    expect(f).toContain('dutyHours: operationalRole ? (dutySummary || undefined) : undefined');
    expect(f).toContain('kycDetails: Object.keys(kycExtras).length > 0 ? kycExtras : undefined');
  });

  it('sanitizeDutySchedule defends against malformed stored data', () => {
    expect(sanitizeDutySchedule(null)).toBeNull();
    expect(sanitizeDutySchedule('junk')).toBeNull();
    const s = sanitizeDutySchedule({ days: [1, 9, 'x'], startMinutes: '480', endMinutes: 99999, alwaysOn: 'yes' });
    // Days filter to valid weekdays; minutes clamp into range; alwaysOn is strict.
    expect(s).toEqual({ days: [1], startMinutes: 480, endMinutes: 1440, alwaysOn: false });
  });

  it('legacy free-text duty hours are surfaced once, then replaced by the pickers', () => {
    const f = contactForm();
    expect(f).toContain('Previous availability note:');
    expect(f).toContain('setLegacyDutyHours(!contactToEdit.dutySchedule && contactToEdit.dutyHours ? contactToEdit.dutyHours : \'\')');
  });

  it('resolving an edited contact maps legacy literal categories onto the canonical model', () => {
    const active = resolveActiveCategory('Property Agent', []);
    expect(active?.key).toBe('agent');
    expect(resolveActiveCategory('Govt Agency', [])?.key).toBe('government');
    expect(resolveActiveCategory('Tenant / Resident', [])?.key).toBe('tenant');
    expect(resolveActiveCategory('Some Custom', [])?.key).toBe('other');
  });

  it('operational-contact detection drives the estate-ops visibility rule', () => {
    expect(isOperationalContactCategory({ value: 'x', label: 'Facility Manager', key: 'facility_manager' })).toBe(true);
    expect(isOperationalContactCategory({ value: 'x', label: 'Caretaker', key: 'caretaker' })).toBe(true);
    expect(isOperationalContactCategory({ value: 'x', label: 'Landlord', key: 'landlord' })).toBe(false);
    expect(isOperationalContactCategory(null)).toBe(false);
  });
});
