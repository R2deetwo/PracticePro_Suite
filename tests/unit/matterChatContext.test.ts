/**
 * PHASE 1 (matter-bound threads, 2026-12-29) — the golden pin for the ONE
 * matter chat-context builder (src/components/aloa/matterContext.ts).
 *
 * Before Phase 1 the same intent was hand-built in three places with three
 * different shapes. Phase 1 extracts the MatterDetailView shape verbatim, so
 * every surface that grounds a thread in a matter sends the SAME six fields.
 * This golden test is what stops that shape drifting silently: the builder's
 * output is compared FIELD FOR FIELD against what the old builder produced.
 */

import { describe, expect, it } from 'vitest';
import { buildMatterChatContext } from '../../src/components/aloa/matterContext';
import type { Matter } from '../../src/types';

/** A fixture matter carrying exactly the fields the payload reads. */
const FIXTURE_MATTER = {
    id: 'matter_okafor_1',
    firmId: 'firm_1',
    referenceNumber: 'LIT/2026/0142',
    title: 'Okafor v Nwosu',
    type: 'Civil',
    subCategory: 'Land',
    clientId: 'contact_okafor',
    court: 'Lagos State High Court',
    judicialDivision: 'Ikeja',
    stage: 'Pleadings',
    stageLastUpdated: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    hourlyRate: 0,
    billingModel: 'Fixed Fee',
    status: 'Active',
    assignedUsers: ['user_1'],
} as unknown as Matter;

/** The OLD builder's exact output, written out by hand from
 *  src/components/details/MatterDetailView.tsx (pre-phase). */
const EXPECTED_LEGACY_OUTPUT = {
    entityType: 'matter',
    entityId: 'matter_okafor_1',
    entityName: 'Okafor v Nwosu',
    payload: {
        title: 'Okafor v Nwosu',
        type: 'Civil',
        stage: 'Pleadings',
        status: 'Active',
        court: 'Lagos State High Court',
        clientId: 'contact_okafor',
    },
};

describe('buildMatterChatContext — golden (field for field with the old builder)', () => {
    it('equals the pre-phase MatterDetailView payload exactly', () => {
        expect(buildMatterChatContext(FIXTURE_MATTER)).toEqual(EXPECTED_LEGACY_OUTPUT);
    });

    it('carries exactly the six payload keys — no additions, no omissions', () => {
        const keys = Object.keys(buildMatterChatContext(FIXTURE_MATTER).payload).sort();
        expect(keys).toEqual(['clientId', 'court', 'stage', 'status', 'title', 'type']);
    });

    it('identifies the entity by the matter id, never by its title', () => {
        const ctx = buildMatterChatContext(FIXTURE_MATTER);
        expect(ctx.entityType).toBe('matter');
        expect(ctx.entityId).toBe('matter_okafor_1');
        expect(ctx.entityId).not.toBe(ctx.entityName);
    });

    it('is a pure mapping — the same matter yields an equal context every time', () => {
        expect(buildMatterChatContext(FIXTURE_MATTER)).toEqual(buildMatterChatContext(FIXTURE_MATTER));
    });
});
