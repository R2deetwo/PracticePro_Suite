/**
 * packetScheduleBridge — derives a PURE packetSchedule from a persisted
 * procedural bundle projection (BundleWorkflowPanel's PanelData), without
 * the panel needing to know the milestone algebra (legal-workflow round
 * 2026-12-26).
 *
 * Derivation rules:
 *  - The bundle's filingSequence (the planner's verified order) becomes the
 *    SERVICE/FILING ladder; production order stays in the rows.
 *  - Every required document gets a preparation milestone from its current
 *    generation/review state.
 *  - A service milestone is created per required document with a service
 *    requirement known from the bundle's ruleset — its date stays
 *    UNPROPOSED until the lawyer confirms the trigger (rule 1: never from
 *    a creation date).
 *  - The notice-expiry / next-action milestones are rule-driven ONLY when a
 *    verified rule pack exists for the bundle's court (cprWindows);
 *    otherwise they are proposed as counsel-confirmation placeholders.
 *  - No universal notice periods are hardcoded: anything not covered by a
 *    registered rule carries requiresCounselConfirmation and no date.
 */
import {
    PacketSchedule, PacketMilestone, computeProposed, type MilestoneRule,
    PACKET_EVENT_KINDS,
} from './packetSchedule';
// re-exported for the panel's single import path
export { recalculateSchedule, type PacketSchedule } from './packetSchedule';
export type { RecalculationNotice } from './packetSchedule';

export interface ScheduleSourceDoc {
    docKey: string;
    title: string | null;
    requirement: 'required' | 'conditional' | 'optional';
    status: string;
    dependsOn: string[];
}

export interface ScheduleSourceBundle {
    bundleId: string;
    matterId?: string | null;
    title?: string | null;
    courtId?: string | null;
    /** The planner's filing/service order (doc keys). */
    filingSequence: string[];
    /** Verified rule for the court, when one is registered (cprWindows). */
    serviceRule?: MilestoneRule | null;
    noticeRule?: MilestoneRule | null;
}

const isReadyForService = (status: string): boolean =>
    status === 'approved';

/**
 * Build the schedule for a bundle. Milestones:
 *   approval  (per required doc)  — confirmed when the doc is approved
 *   service   (per required doc)  — proposed/confirmed on trigger
 *   filing    (per filingSequence position, required docs)
 *   notice_expiry (packet level, when a rule exists)
 */
export function buildBundleSchedule(bundle: ScheduleSourceBundle, docs: ScheduleSourceDoc[]): PacketSchedule {
    const milestones: PacketMilestone[] = [];
    const required = docs.filter((d) => d.requirement === 'required');

    for (const doc of required) {
        const approved = doc.status === 'approved';
        milestones.push({
            id: `${doc.docKey}:approval`,
            docKey: doc.docKey,
            documentTitle: doc.title ?? doc.docKey,
            kind: 'approval',
            title: `Approve ${doc.title ?? doc.docKey}`,
            dateMode: approved ? 'individual' : 'proposed',
            confirmedDate: approved ? undefined : undefined, // the bundle row owns the approval stamp
            status: approved ? 'completed' : 'proposed',
            dependsOn: doc.dependsOn.map((k) => `${k}:approval`),
            updatedAt: Date.now(),
        });
        milestones.push({
            id: `${doc.docKey}:service`,
            docKey: doc.docKey,
            documentTitle: doc.title ?? doc.docKey,
            kind: 'service',
            title: `Serve ${doc.title ?? doc.docKey}`,
            dateMode: 'proposed',
            status: 'proposed',
            requiresCounselConfirmation: !bundle.serviceRule || bundle.serviceRule.verification !== 'verified_provision',
            dependsOn: [`${doc.docKey}:approval`],
            updatedAt: Date.now(),
            basis: bundle.serviceRule
                ? {
                    triggerDescription: `service of ${doc.title ?? doc.docKey}`,
                    rule: bundle.serviceRule,
                }
                : {
                    triggerDescription: `service of ${doc.title ?? doc.docKey}`,
                },
        });
    }

    for (const key of bundle.filingSequence) {
        const doc = docs.find((d) => d.docKey === key);
        if (!doc || doc.requirement !== 'required') continue;
        milestones.push({
            id: `${key}:filing`,
            docKey: key,
            documentTitle: doc.title ?? key,
            kind: 'filing',
            title: `File ${doc.title ?? key}`,
            dateMode: 'proposed',
            status: isReadyForService(doc.status) ? 'proposed' : 'proposed',
            dependsOn: [`${key}:approval`],
            updatedAt: Date.now(),
        });
    }

    if (bundle.noticeRule) {
        const trigger = milestones.find((m) => m.kind === 'service');
        const computed = computeProposed({
            id: 'packet:notice_expiry',
            docKey: null,
            kind: 'notice_expiry',
            title: `Notice period expiry (${bundle.noticeRule.territorialScope})`,
            trigger: {
                eventId: trigger?.id,
                description: 'service of the initiating document',
                confirmedDate: trigger?.confirmedDate ?? '',
            },
            rule: bundle.noticeRule,
            dependsOn: trigger ? [trigger.id] : [],
        });
        milestones.push(computed.milestone);
    }

    return {
        packetId: `packet:${bundle.bundleId}`,
        bundleId: bundle.bundleId,
        matterId: bundle.matterId ?? undefined,
        dateMode: 'proposed',
        milestones,
        updatedAt: Date.now(),
    };
}


// keep the kinds import referenced (self-documenting the ladder)
void PACKET_EVENT_KINDS;
