/**
 * atriumOnboardingProfile — the Atrium onboarding profile (owner brief
 * 2026-12-23, "simplify Atrium onboarding").
 *
 * WHAT THIS IS: the role/relationship question ("What best describes your
 * relationship with the properties you manage?"), its capacity follow-up,
 * the coarse portfolio-size ranges and the OPTIONAL coverage-states capture
 * from the setup wizard, normalized into a single storable preference blob
 * (firms.practiceProfile.onboardingProfile — the Convex field is v.any()).
 *
 * WHAT THIS IS NOT — read this twice:
 * It is NOT proof of ownership and it NEVER grants property or financial permissions.
 * The profile is a self-declared PREFERENCE used to tailor
 * defaults, copy and reporting. Nothing in this module feeds an
 * authorization check; property/financial permissions continue to flow
 * exclusively from firm roles + the permission hooks.
 *
 * Also exported: the pure normalizers the wizard and any Settings re-entry
 * use, so stale/corrupt stored values can never resurrect a wrong option.
 */

// ─── Relationship vocabulary ────────────────────────────────────────────────
// The wizard renders this as a selectable grid (label + hint per card).
export const PROPERTY_RELATIONSHIP_OPTIONS = [
  { value: 'owner', label: 'I own the properties', hint: 'Owner or landlord' },
  { value: 'manages_for_others', label: 'I manage properties for other owners', hint: 'Property or estate manager' },
  { value: 'property_company', label: 'I work for a property management company', hint: 'Staff or operations team' },
  { value: 'estate_surveyor', label: 'I am an estate surveyor or property consultant', hint: 'Agent, consultant or representative' },
  { value: 'facility_manager', label: 'I am a facility manager', hint: 'Manages building operations' },
  { value: 'letting_agent', label: 'I am a letting / leasing or real-estate agent', hint: 'Agency or brokerage' },
  { value: 'developer', label: 'I am a property developer', hint: 'Builds and sells or lets' },
  { value: 'family_representative', label: 'I represent a family or property owner', hint: 'Family or proxy representation' },
  { value: 'other', label: 'Other', hint: 'Another capacity' },
] as const;

export type PropertyRelationship = typeof PROPERTY_RELATIONSHIP_OPTIONS[number]['value'];

// ─── Capacity follow-up vocabulary ──────────────────────────────────────────
// Shown only when needsCapacityFollowUp(relationship) — i.e. for every
// non-owner. Optional; free of permissions semantics.
export const CAPACITY_OPTIONS: { value: string; label: string }[] = [
  { value: 'property_manager', label: 'Property manager' },
  { value: 'estate_surveyor', label: 'Estate surveyor' },
  { value: 'facility_manager', label: 'Facility manager' },
  { value: 'letting_agent', label: 'Letting / leasing agent' },
  { value: 'developer', label: 'Developer' },
  { value: 'company_employee', label: 'Property company employee' },
  { value: 'family_representative', label: 'Family representative' },
  { value: 'other', label: 'Other' },
];

// ─── Portfolio size ranges ──────────────────────────────────────────────────
// Coarse ranges REPLACE the old exact "Units under management" number input
// (owner brief: ranges, optional, skippable). 'skip' is a first-class value
// ("Prefer not to say") so the UI can render a real chip for it.
export const PORTFOLIO_SIZE_RANGES: { value: string; label: string }[] = [
  { value: '1-5', label: '1–5 units' },
  { value: '6-20', label: '6–20 units' },
  { value: '21-50', label: '21–50 units' },
  { value: '51-200', label: '51–200 units' },
  { value: '200+', label: 'More than 200 units' },
  { value: 'skip', label: 'Prefer not to say' },
];

// ─── Normalizers ────────────────────────────────────────────────────────────

/** unknown → PropertyRelationship | null. Anything outside the vocabulary
 *  (typo, corrupted storage, wrong type) normalizes to null. */
export function normalizeRelationship(value: unknown): PropertyRelationship | null {
  if (typeof value !== 'string') return null;
  const hit = PROPERTY_RELATIONSHIP_OPTIONS.find(opt => opt.value === value);
  return hit ? hit.value : null;
}

/** unknown → a valid PORTFOLIO_SIZE_RANGES value, else null. */
export function normalizePortfolioSize(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return PORTFOLIO_SIZE_RANGES.some(range => range.value === value) ? value : null;
}

/** The capacity follow-up applies to EVERY relationship except a direct
 *  owner (owners answer for themselves; nobody else needs "in what
 *  capacity?"). null (question skipped/unanswered) → false. */
export function needsCapacityFollowUp(relationship: PropertyRelationship | null): boolean {
  return relationship !== null && relationship !== 'owner';
}

// ─── Profile builder ────────────────────────────────────────────────────────

export interface AtriumOnboardingProfileInput {
  relationship: PropertyRelationship;
  capacity?: string | null;
  portfolioSize?: string | null;
  coverageStates?: string[] | null;
}

export interface AtriumOnboardingProfile {
  relationship: PropertyRelationship;
  /** Dropped ENTIRELY when relationship === 'owner' (an owner has no
   *  capacity to declare). Otherwise present only when non-empty. */
  capacity?: string;
  /** Present only when non-empty. */
  portfolioSize?: string;
  /** Non-empty strings only, capped at 12. Reporting-only (never property
   *  addresses). */
  coverageStates: string[];
  /** Date.now() at capture time — ordering/telemetry only. */
  capturedAt: number;
}

export function buildAtriumOnboardingProfile(input: AtriumOnboardingProfileInput): AtriumOnboardingProfile {
  const { relationship } = input;

  const coverageStates = (Array.isArray(input.coverageStates) ? input.coverageStates : [])
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .slice(0, 12);

  const profile: AtriumOnboardingProfile = {
    relationship,
    coverageStates,
    capturedAt: Date.now(),
  };

  // An owner answers for themselves — there is no capacity to record, so
  // the key is dropped entirely (not merely emptied).
  if (relationship !== 'owner') {
    const capacity = typeof input.capacity === 'string' ? input.capacity.trim() : '';
    if (capacity.length > 0) profile.capacity = capacity;
  }

  const portfolioSize = typeof input.portfolioSize === 'string' ? input.portfolioSize.trim() : '';
  if (portfolioSize.length > 0) profile.portfolioSize = portfolioSize;

  return profile;
}
