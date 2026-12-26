/**
 * nigeriaLegalVerification.test.ts — Nigerian legal-source STATUS
 * verification + Lagos tenancy territorial applicability (owner direction,
 * 2026-12-27).
 *
 * Pins the source-status contract: the Tenancy Law of Lagos State 2011 is
 * the active baseline where applicable; the Lagos State Tenancy and
 * Recovery of Premises Bill 2025 is a PROPOSED BILL (never enacted law,
 * never a baseline, never silently substituted); the s. 1(3) exempted areas
 * (Apapa, Ikeja GRA, Ikoyi, Victoria Island) are a POSSIBLE exclusion on a
 * name match and a CONFIRMED exclusion only on counsel's word; and
 * unregistered statute-shaped references are flagged for verification.
 */
import { describe, expect, it } from 'vitest';

import {
    LEGISLATION_STATUS_META,
    activeBaselineForTenancy,
    auditLegislationReferences,
    detectLegislationReferences,
    getLegislationRecord,
    refuseUnsupportedBasis,
} from '../../src/legal/legislationStatus';
import {
    EXCLUSION_VERIFICATION_CHECKLIST,
    LAGOS_2011_EXEMPT_AREAS,
    LAGOS_2011_EXEMPTION_CITATION,
    LAGOS_2011_GOVERNOR_ORDER_CAVEAT,
    assessTerritorialApplicability,
    detectLagosExemptArea,
    territorialRefusals,
} from '../../src/legal/tenancyTerritory';

// ─── Legislation status: pending versus enacted ─────────────────────────────

describe('legislationStatus — the 2011 Law is the verified, active baseline', () => {
    it('carries enacted-in-force status with an authoritative source', () => {
        const law = getLegislationRecord('lagos_tenancy_law_2011')!;
        expect(law.status).toBe('enacted_in_force');
        expect(law.baseline).toBe(true);
        expect(law.source).toMatch(/Lagos State Ministry of Justice/i);
        expect(law.verifiedOn).toBeTruthy();
        expect(law.scopeNotes).toMatch(/s\. 1\(3\)/);
        expect(LEGISLATION_STATUS_META[law.status].usableAsBaseline).toBe(true);
    });

    it('is returned by the baseline resolver for Lagos — with its territorial scope note', () => {
        const resolution = activeBaselineForTenancy('Lagos');
        expect(resolution.record).not.toBeNull();
        expect(resolution.record!.key).toBe('lagos_tenancy_law_2011');
        expect(resolution.record!.scopeNotes).toMatch(/Apapa/);
    });

    it('blocks outside Lagos — the state statute must be verified, never assumed', () => {
        const resolution = activeBaselineForTenancy('Ogun');
        expect(resolution.record).toBeNull();
        expect(resolution.blockedReason).toMatch(/Recovery of Premises|verify/i);
    });
});

describe('legislationStatus — the 2025/2026 Tenancy Bill is NOT enacted law', () => {
    it('carries proposed-bill status and is never usable as a baseline', () => {
        const bill = getLegislationRecord('lagos_tenancy_recovery_premises_bill_2025')!;
        expect(bill.status).toBe('proposed_bill');
        expect(bill.baseline).toBe(false);
        expect(LEGISLATION_STATUS_META[bill.status].usableAsBaseline).toBe(false);
        expect(bill.source).toMatch(/draft/i);
    });

    it('is NEVER returned as the active baseline — the 2011 Law never silently loses its place', () => {
        const resolution = activeBaselineForTenancy('Lagos');
        expect(resolution.record!.key).not.toBe('lagos_tenancy_recovery_premises_bill_2025');
    });

    it('flags a bill represented as enacted law', () => {
        const audit = auditLegislationReferences(
            'The Lagos State Tenancy and Recovery of Premises Bill 2025 has come into force and now governs rent in Lagos; pursuant to it, landlords must give six months notice.'
        );
        expect(audit.flags.some((f) => f.type === 'proposed_represented_as_law')).toBe(true);
        const flag = audit.flags.find((f) => f.type === 'proposed_represented_as_law')!;
        expect(flag.requiresCounselVerification).toBe(true);
        expect(flag.message).toMatch(/2011/);
        expect(audit.baselineIntact).toBe(false);
    });

    it('flags a bill standing in where the baseline statute should be', () => {
        const audit = auditLegislationReferences(
            'For the tenant in Lekki, the Lagos Tenancy Bill 2025 fixes the notice period for a yearly tenancy.'
        );
        expect(audit.flags.some((f) => f.type === 'proposed_used_instead_of_baseline')).toBe(true);
        expect(audit.baselineIntact).toBe(false);
    });

    it('does NOT flag the enacted 2011 Law — the baseline is intact', () => {
        const audit = auditLegislationReferences(
            'Under the Tenancy Law of Lagos State 2011, a yearly tenancy takes six months notice to quit.'
        );
        expect(audit.flags.filter((f) => f.type.startsWith('proposed'))).toHaveLength(0);
        expect(audit.baselineIntact).toBe(true);
        expect(audit.references.some((h) => h.record?.key === 'lagos_tenancy_law_2011')).toBe(true);
    });

    it('flags unregistered statute-shaped references for counsel verification', () => {
        const audit = auditLegislationReferences(
            'Service is governed by the Kaduna Recovery of Premises Edict 1997.'
        );
        expect(audit.flags.some((f) => f.type === 'unregistered_statutory_reference')).toBe(true);
        const flag = audit.flags.find((f) => f.type === 'unregistered_statutory_reference')!;
        expect(flag.message).toMatch(/verif/i);
        expect(flag.message).toMatch(/from memory/); // never state figures from memory
    });

    it('refuses to ground a deadline or drafting position on an unusable instrument', () => {
        const bill = getLegislationRecord('lagos_tenancy_recovery_premises_bill_2025')!;
        const refusal = refuseUnsupportedBasis([bill]);
        expect(refusal).toBeTruthy();
        expect(refusal!).toMatch(/Proposed bill/i);
        const law = getLegislationRecord('lagos_tenancy_law_2011')!;
        expect(refuseUnsupportedBasis([law])).toBeNull();
    });
});

// ─── Territorial applicability ──────────────────────────────────────────────

describe('tenancyTerritory — detection of the s. 1(3) exempted areas', () => {
    it('detects all four exempted areas, case-insensitively', () => {
        expect(detectLagosExemptArea('Flat 4, 12B Gerrard Road, Ikoyi, Lagos')).toBe('Ikoyi');
        expect(detectLagosExemptArea('Commercial warehouse, Apapa, Lagos')).toBe('Apapa');
        expect(detectLagosExemptArea('Office on Adeola Odeku Street, Victoria Island')).toBe('Victoria Island');
        expect(detectLagosExemptArea('Duplex at 23 Awuse Estate, IKEJA GRA, Lagos')).toBe('Ikeja GRA');
        expect(detectLagosExemptArea('house in Ikeja G.R.A.')).toBe('Ikeja GRA');
    });

    it('does NOT treat plain Ikeja as exempt — only Ikeja GRA is', () => {
        expect(detectLagosExemptArea('Plot 14, Allen Avenue, Ikeja, Lagos')).toBeNull();
        expect(detectLagosExemptArea('Ikeja, Lagos')).toBeNull();
    });

    it('returns null for non-exempt Lagos addresses and empty input', () => {
        expect(detectLagosExemptArea('No. 20 Westsyde Drive, Ogombo, Ajah, Lagos')).toBeNull();
        expect(detectLagosExemptArea('Yaba, Lagos')).toBeNull();
        expect(detectLagosExemptArea('')).toBeNull();
        expect(detectLagosExemptArea(null)).toBeNull();
    });

    it('carries the verified citation and the Governor\u2019s-order caveat', () => {
        expect(LAGOS_2011_EXEMPT_AREAS).toEqual(['Apapa', 'Ikeja GRA', 'Ikoyi', 'Victoria Island']);
        expect(LAGOS_2011_EXEMPTION_CITATION).toMatch(/s\. 1\(3\)/);
        expect(LAGOS_2011_GOVERNOR_ORDER_CAVEAT).toMatch(/Gazette/);
    });
});

describe('tenancyTerritory — possible versus confirmed exclusion', () => {
    it('Lagos + no name match → the Law applies as the baseline', () => {
        const assessment = assessTerritorialApplicability({ state: 'Lagos', address: '12 Ajah, Lagos' });
        expect(assessment.applicability).toBe('applicable');
        expect(assessment.area).toBeNull();
        expect(assessment.basis).toMatch(/s\. 1\(3\)/);
        expect(territorialRefusals(assessment)).toBeNull();
    });

    it('Lagos + name match + no counsel confirmation → POSSIBLE exclusion with a verification checklist', () => {
        const assessment = assessTerritorialApplicability({ state: 'Lagos', address: 'Flat 2, Kingsway Road, Ikoyi' });
        expect(assessment.applicability).toBe('possible_exclusion');
        expect(assessment.area).toBe('Ikoyi');
        expect(assessment.confirmedByCounsel).toBe(false);
        expect(assessment.note).toMatch(/POSSIBLE exclusion/i);
        expect(assessment.note).not.toMatch(/^The 2011 Law does not apply/);
        for (const item of EXCLUSION_VERIFICATION_CHECKLIST) {
            expect(assessment.verificationRequired).toContain(item);
        }
        expect(assessment.verificationRequired.some((v) => v.match(/Gazette/))).toBe(true);
        const refusals = territorialRefusals(assessment)!;
        expect(refusals[0]).toMatch(/No deadline computed/);
    });

    it('Lagos + name match + counsel confirmation → CONFIRMED exclusion, regime still to verify', () => {
        const assessment = assessTerritorialApplicability({
            state: 'Lagos',
            address: 'Flat 2, Kingsway Road, Ikoyi',
            counselConfirmedExemption: true,
        });
        expect(assessment.applicability).toBe('confirmed_exclusion');
        expect(assessment.confirmedByCounsel).toBe(true);
        expect(assessment.note).toMatch(/does NOT apply/i);
        // A confirmed exclusion never invents the governing regime.
        expect(assessment.verificationRequired.some((v) => v.match(/regime that governs/))).toBe(true);
        expect(assessment.verificationRequired.some((v) => v.match(/Gazette/))).toBe(true);
    });

    it('outside Lagos → the 2011 Law does not apply; the state statute is a verification item', () => {
        const assessment = assessTerritorialApplicability({ state: 'Rivers', address: 'Port Harcourt' });
        expect(assessment.applicability).toBe('outside_state');
        expect(assessment.note).toMatch(/does not apply/i);
        expect(assessment.verificationRequired[0]).toMatch(/Rivers/);
    });

    it('unknown state → nothing can be assessed yet', () => {
        const assessment = assessTerritorialApplicability({ state: '', address: 'Ikoyi' });
        expect(assessment.applicability).toBe('state_unverified');
        expect(assessment.verificationRequired[0]).toMatch(/Identify the state/);
    });
});
