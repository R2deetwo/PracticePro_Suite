/**
 * locationDirectoryGovernance.test.ts — rebuild task 2-a: SOURCE-level
 * security tests for the governed Nigerian location directory.
 *
 * NO DB: these tests read convex/locations.ts, convex/schema.ts and
 * convex/myFunctions.ts as text and assert the governance contract that
 * the owner brief mandates:
 *
 *   G1  Every FOUNDER mutation is server-side gated (requireFounder) and
 *       audit-logged (location_review_log via logReview).
 *   G2  rejectSubmission refuses to run without a reason (exact throw).
 *   G3  ALOA-X research (researchLocationSubmission action) NEVER writes a
 *       status — it only stores an evidence report via storeResearch — and
 *       the module header states it can never approve.
 *   G4  The schema carries the three directory tables plus the additive
 *       structured location object on BOTH properties and contacts,
 *       immediately after their address field (never rewritten from).
 *   G5  Firm suggestions land pending + unverified, gated by requireFirmUser.
 *   G6  The checklist exposes the three Atrium depth booleans and the
 *       generic createItem/updateItem path carries the structured location
 *       arg for properties/contacts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolvePath(here, '../..');
const read = (p: string) => readFileSync(resolvePath(repoRoot, p), 'utf-8');

const locationsSrc = read('convex/locations.ts');
const schemaSrc = read('convex/schema.ts');
const myFunctionsSrc = read('convex/myFunctions.ts');

// ─── brace-matching source extractor ────────────────────────────────────────

/**
 * Extract the balanced block starting at the first `{` at/after startIdx
 * (string-, template- and comment-aware so literals like "{...}" cannot
 * break the match).
 */
function extractBlock(src: string, startIdx: number): string {
    let i = startIdx;
    let depth = 0;
    let started = false;
    let inString: "'" | '"' | '`' | null = null;
    while (i < src.length) {
        const ch = src[i];
        const next = src[i + 1];
        if (inString) {
            if (ch === '\\') { i += 2; continue; }
            if (ch === inString) inString = null;
            i++;
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') { inString = ch; i++; continue; }
        if (ch === '/' && next === '/') {
            const nl = src.indexOf('\n', i);
            if (nl === -1) break;
            i = nl + 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end === -1 ? src.length : end + 2;
            continue;
        }
        if (ch === '{') { depth++; started = true; }
        if (ch === '}') {
            depth--;
            if (started && depth === 0) return src.slice(startIdx, i + 1);
        }
        i++;
    }
    return src.slice(startIdx);
}

/**
 * fnSource(src, name) — find a declaration by name and return its balanced
 * block (for `export const x = mutation({…})` this is the whole function
 * definition; for plain functions it is the function body).
 */
function fnSource(src: string, name: string): string {
    const decl = [
        `export const ${name} =`,
        `export function ${name} `,
        `export function ${name}(`,
        `function ${name}(`,
        `const ${name} =`,
    ].find((p) => src.includes(p));
    if (!decl) throw new Error(`fnSource: declaration '${name}' not found`);
    const declIdx = src.indexOf(decl);
    // First `{` that OPENS the definition block — skip type-annotation
    // literals (`entry: { … }` in a parameter list), which are preceded
    // by a colon.
    let braceIdx = -1;
    for (let i = declIdx; i < src.length; i++) {
        if (src[i] !== '{') continue;
        let j = i - 1;
        while (j >= 0 && /\s/.test(src[j])) j--;
        if (j >= 0 && src[j] === ':') {
            // Type-annotation literal (e.g. `entry: { … }` in a parameter
            // list) — skip its balanced extent and keep scanning.
            i = src.indexOf('}', extractBlock(src, i).length + i - 1) + 1;
            continue;
        }
        braceIdx = i;
        break;
    }
    if (braceIdx === -1) throw new Error(`fnSource: no block after '${name}'`);
    return extractBlock(src, braceIdx);
}

/** Slice a whole table block out of schema.ts (start marker → next table). */
function tableSlice(src: string, startMarker: string, endMarker: string): string {
    const start = src.indexOf(startMarker);
    const end = src.indexOf(endMarker);
    expect(start, `${startMarker} present`).toBeGreaterThan(-1);
    expect(end, `${endMarker} present`).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return src.slice(start, end);
}

// ─── the governed set ───────────────────────────────────────────────────────

const FOUNDER_MUTATIONS = [
    'approveSubmission',
    'rejectSubmission',
    'requestClarification',
    'mergeSubmission',
    'reclassifySubmission',
] as const;

const STATUS_WRITE_RE = /status:\s*["'](?:approved|rejected|merged|pending)["']/;

describe('locationDirectoryGovernance — convex/locations.ts', () => {
    it('imports the exact session-auth helpers the repo conventions mandate', () => {
        expect(locationsSrc).toContain('import { requireFirmUser } from "./authHelpers"');
        expect(locationsSrc).toContain('import { requireFounder } from "./founderMetrics"');
    });

    it('G1: every founder mutation is gated by requireFounder', () => {
        for (const name of FOUNDER_MUTATIONS) {
            const src = fnSource(locationsSrc, name);
            expect(src, `${name} must call requireFounder`).toContain('requireFounder(');
        }
    });

    it('G1: every founder mutation writes the audit trail via logReview(', () => {
        for (const name of FOUNDER_MUTATIONS) {
            const src = fnSource(locationsSrc, name);
            expect(src, `${name} must audit-log through logReview(`).toContain('logReview(');
        }
    });

    it('G1: logReview writes the append-only location_review_log row', () => {
        const src = fnSource(locationsSrc, 'logReview');
        expect(src).toContain('"location_review_log"');
        expect(src).toContain('submissionId');
        expect(src).toContain('createdAtMs');
    });

    it('G2: rejectSubmission refuses a blank reason with the exact message', () => {
        const src = fnSource(locationsSrc, 'rejectSubmission');
        expect(src).toContain('throw new Error("A rejection reason is required.")');
    });

    it('G2: approveSubmission requires a canonical name and publishes verified', () => {
        const src = fnSource(locationsSrc, 'approveSubmission');
        expect(src).toContain('throw new Error("A canonical name is required.")');
        expect(src).toContain('"verified"');
        expect(src).toContain('normalizedName');
    });

    it('G2: mergeSubmission only targets approved rows', () => {
        const src = fnSource(locationsSrc, 'mergeSubmission');
        expect(src).toContain('Merge target must exist and be approved.');
        expect(src).toContain('mergedIntoId');
    });

    it('G2: reclassifySubmission enforces the FCT territory rule', () => {
        const src = fnSource(locationsSrc, 'reclassifySubmission');
        // FCT is a territory — its units are Area Councils, never LGAs.
        expect(src).toContain('FCT Area Council (not an LGA)');
        expect(src).toContain('Constitutional LGA');
        // The parent area must exist in the reference map.
        expect(src).toContain('findNigeriaArea');
        expect(src).toContain('not a recognised admin area');
    });

    it('G3: the ALOA-X research action NEVER writes a status', () => {
        const src = fnSource(locationsSrc, 'researchLocationSubmission');
        expect(src).not.toMatch(STATUS_WRITE_RE);
    });

    it('G3: the research action stores evidence via storeResearch (its only write)', () => {
        const src = fnSource(locationsSrc, 'researchLocationSubmission');
        expect(src).toContain('storeResearch');
        expect(src).toContain('assertFounderForAction');
        expect(src).toContain('findCandidatesInternal');
        // The action must not call ctx.db directly (actions have no ctx.db;
        // every write goes through the storeResearch internalMutation).
        expect(src).not.toContain('ctx.db.insert');
        expect(src).not.toContain('ctx.db.patch');
    });

    it('G3: assertFounderForAction is the action\u2019s founder gate', () => {
        const src = fnSource(locationsSrc, 'assertFounderForAction');
        expect(src).toContain('requireFounder(');
    });

    it('G3: storeResearch writes the report and NOTHING else', () => {
        const src = fnSource(locationsSrc, 'storeResearch');
        expect(src).toContain('"location_research"');
        expect(src).not.toMatch(STATUS_WRITE_RE);
        expect(src).not.toContain('"location_directory"');
    });

    it('G3: the module header states ALOA-X can never approve', () => {
        expect(locationsSrc).toMatch(/cannot approve|never approve/i);
    });

    it('G5: firm suggestions land pending + unverified behind requireFirmUser', () => {
        const src = fnSource(locationsSrc, 'submitLocationSuggestion');
        expect(src).toContain('requireFirmUser(');
        expect(src).toContain('status: "pending"');
        expect(src).toContain('sourceConfidence: "unverified"');
        expect(src).toContain('originalText'); // preserved verbatim
        expect(src).toContain('suggestedByFirmId');
    });

    it('G5: searchDirectory returns approved rows only, exact matches first', () => {
        const src = fnSource(locationsSrc, 'searchDirectory');
        expect(src).toContain('"approved"');
        expect(src).toContain('by_name');
        expect(src).toContain('by_state_status');
    });

    it('founder review surfaces (listSubmissions/getSubmission/directoryStats) are gated', () => {
        for (const name of ['listSubmissions', 'getSubmission', 'directoryStats']) {
            const src = fnSource(locationsSrc, name);
            expect(src, `${name} must call requireFounder`).toContain('requireFounder(');
        }
    });
});

describe('locationDirectoryGovernance — convex/schema.ts', () => {
    it('G4: the three directory tables exist', () => {
        expect(schemaSrc).toContain('location_directory: defineTable({');
        expect(schemaSrc).toContain('location_review_log: defineTable({');
        expect(schemaSrc).toContain('location_research: defineTable({');
    });

    it('G4: location_directory carries the governed vocabulary', () => {
        const block = tableSlice(schemaSrc, 'location_directory: defineTable({', 'location_review_log: defineTable({');
        for (const marker of [
            'v.literal("pending")', 'v.literal("approved")', 'v.literal("rejected")',
            'v.literal("merged")', 'v.literal("deprecated")',
            'v.literal("user_submission")', 'v.literal("alox_research")',
            'v.literal("verified")', 'v.literal("unverified")',
            'originalText', 'suggestedByFirmId', 'mergedIntoId',
            'normalizedName', 'createdAtMs', 'reviewedAtMs',
        ]) {
            expect(block, `location_directory missing ${marker}`).toContain(marker);
        }
        // Indexes mandated by the brief.
        for (const idx of ['by_status', 'by_firm', 'by_state_status', 'by_name']) {
            expect(block, `location_directory missing index ${idx}`).toContain(`"${idx}"`);
        }
    });

    it('G4: location_review_log is the append-only audit trail', () => {
        const block = tableSlice(schemaSrc, 'location_review_log: defineTable({', 'location_research: defineTable({');
        for (const marker of ['submissionId', 'action', 'reviewerId', 'previousStatus', 'newStatus', 'reason', 'evidence', 'createdAtMs']) {
            expect(block, `location_review_log missing ${marker}`).toContain(marker);
        }
        expect(block).toContain('"by_submission"');
        expect(block).toContain('"by_created"');
    });

    it('G4: location_research holds evidence reports only', () => {
        const tail = schemaSrc.slice(schemaSrc.indexOf('location_research: defineTable({'));
        expect(tail).toContain('report: v.any()');
        expect(tail).toContain('"by_submission"');
    });

    it('G4: both properties and contacts carry the additive structured location AFTER address', () => {
        const contactsBlock = tableSlice(schemaSrc, 'contacts: defineTable({', 'tasks: defineTable({');
        const propertiesBlock = tableSlice(schemaSrc, 'properties: defineTable({', 'tenancies: defineTable({');

        const LOCATION_OBJECT =
            'location: v.optional(v.object({\n' +
            '      country: v.optional(v.string()),\n' +
            '      stateKey: v.optional(v.string()),\n' +
            '      stateName: v.optional(v.string()),\n' +
            '      lgaName: v.optional(v.string()),\n' +
            '      lgaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council"))),\n' +
            '      locality: v.optional(v.string()),\n' +
            '      locationId: v.optional(v.string()),\n' +
            '      custom: v.optional(v.boolean()),\n' +
            '      suggestedName: v.optional(v.string()),\n' +
            '    })),';

        for (const [table, block] of [['contacts', contactsBlock], ['properties', propertiesBlock]] as const) {
            expect(block, `${table} carries the structured location object`).toContain(LOCATION_OBJECT);
            const addressIdx = block.indexOf('address: nullableString');
            const locationIdx = block.indexOf('location: v.optional(v.object({');
            expect(addressIdx, `${table}.address exists`).toBeGreaterThan(-1);
            expect(locationIdx, `${table}.location exists`).toBeGreaterThan(-1);
            // Immediately after address (nothing else between them but the comment).
            const afterAddressLine = block.indexOf('\n', addressIdx);
            const between = block.slice(afterAddressLine + 1, locationIdx);
            expect(between, `${table}.location must sit directly after address`)
                .not.toMatch(/^\s*(\w+):\s*(v\.||nullable)/m); // no other FIELD between address and location
            // The additive contract comment.
            expect(block, `${table} must document the additive contract`).toContain('NEVER rewritten');
        }
    });

    it('G4: lgaKind distinguishes constitutional LGAs from FCT Area Councils', () => {
        expect(schemaSrc).toMatch(/v\.literal\("lga"\), v\.literal\("area_council"\)/);
    });
});

describe('locationDirectoryGovernance — convex/myFunctions.ts wiring', () => {
    it('G6: the checklist exposes the three Atrium depth booleans', () => {
        const src = fnSource(myFunctionsSrc, 'getGettingStartedChecklist');
        for (const flag of ['hasUnitsConfigured', 'hasRentConfigured', 'hasPropertyContact']) {
            expect(src, `checklist missing ${flag}`).toContain(flag);
        }
        // Existing fields preserved.
        for (const flag of ['hasProperty', 'hasTenantOnProperty', 'hasServiceCharge', 'hasBankAccount']) {
            expect(src, `checklist must keep ${flag}`).toContain(flag);
        }
    });

    it('G6: createItem carries the validated structured location arg', () => {
        const src = fnSource(myFunctionsSrc, 'createItem');
        expect(src).toContain('location: v.optional(locationObjectValidator)');
        expect(src).toContain('normalizeStructuredLocation');
        expect(src).toMatch(/NEVER rewritten|NEVER touched/);
    });

    it('G6: updateItem carries the validated structured location arg', () => {
        const src = fnSource(myFunctionsSrc, 'updateItem');
        expect(src).toContain('location: v.optional(locationObjectValidator)');
        expect(src).toContain('normalizeStructuredLocation');
        expect(src).toMatch(/NEVER rewritten|NEVER touched/);
    });

    it('G6: the location validator matches the schema shape exactly', () => {
        const src = fnSource(myFunctionsSrc, 'locationObjectValidator');
        for (const key of ['country', 'stateKey', 'stateName', 'lgaName', 'locality', 'locationId', 'suggestedName']) {
            expect(src, `validator missing ${key}`).toContain(`${key}: v.optional(v.string())`);
        }
        expect(src).toContain('lgaKind: v.optional(v.union(v.literal("lga"), v.literal("area_council")))');
        expect(src).toContain('custom: v.optional(v.boolean())');
    });

    it('G6: the location write path never touches the address field', () => {
        const createSrc = fnSource(myFunctionsSrc, 'createItem');
        const updateSrc = fnSource(myFunctionsSrc, 'updateItem');
        for (const src of [createSrc, updateSrc]) {
            // The WRITE-SITE block is the LAST STRUCTURED LOCATION comment in
            // the handler (the first one is the args declaration comment).
            const locIdx = src.lastIndexOf('STRUCTURED LOCATION');
            const locBlock = locIdx === -1 ? '' : src.slice(locIdx);
            expect(locBlock).toContain('LOCATION_TABLES');
            expect(locBlock).toContain('normalizeStructuredLocation');
            // The structured-location block itself must not write address.
            expect(locBlock).not.toMatch(/sanitizedData\.address|patchData\.address/);
        }
    });
});
