/**
 * bundleProduction.ts — COORDINATED BUNDLE PRODUCTION (Layer 3 annex).
 * Procedural Bundle Intelligence, PracticePro VEGA, 2026-12-24.
 *
 * Consumes a ProceduralBundlePlan (legal/proceduralBundle.ts) and upgrades
 * the EXISTING document-packet production path (utils/documentPacket.ts +
 * DocumentPacketCard + AloaChat) — it does NOT replace it, and no new
 * drafting engine is created here. Per-document blueprints, skills and QC
 * profiles are untouched: the bundle layer only makes the documents
 * COHERENT.
 *
 * What coherence means, mechanically:
 *   - ONE shared, controlled process context (court, parties, reliefs,
 *     chronology, exhibits, witnesses, missing information, the honesty
 *     basis) is rendered ONCE by buildBundleContextBlock and injected into
 *     EVERY document's draft prompt — no document re-derives the facts.
 *   - Documents are produced in the plan's PRODUCTION order
 *     (topological: dependencies first), while the card shows the plan's
 *     FILING order separately — two different concepts, never conflated.
 *   - A document whose dependencies are not yet approved is blocked from
 *     finalisation (the review enforces it; the prompt states it).
 *   - The packet carries the bundle's honesty banner: the certification is
 *     "partially_verified" at best until counsel confirms the
 *     instrument-identified provisions against the current instrument.
 *
 * No model calls, no storage, no React — deterministic and unit-tested.
 */

import {
  PROCEEDING_TYPE_LABELS,
  basisVerification,
  inferProceedingType,
  planProceduralBundle,
  topologicalSort,
  type BundleDocumentSpec,
  type ProceduralBundlePlan,
} from '../legal/proceduralBundle.ts';
import type { DocumentPacket, DocumentPacketBundleMeta, PacketDocument } from '../utils/documentPacket.ts';

// ─── Shared process context ─────────────────────────────────────────────────

export interface BundleContextInput {
  plan: ProceduralBundlePlan;
  /** Parties exactly as they must appear in EVERY document. */
  parties?: Array<{ name: string; capacity: string }>;
  /** The reliefs — identical wording across every document. */
  reliefs?: string[];
  /** Chronology events (date + what happened). */
  chronology?: Array<{ date: string; event: string }>;
  /** Witnesses to be deposed / listed. */
  witnesses?: string[];
  /** Exhibits (letter + description). */
  exhibits?: Array<{ letter: string; description: string }>;
}

/**
 * Render the ONE shared process context block. Injected into every bundle
 * document's draft prompt — the anti-fragmentation guarantee: every
 * document draws parties, dates, reliefs, witnesses and exhibits from THIS
 * block, never from its own re-derivation.
 */
export function buildBundleContextBlock(input: BundleContextInput): string {
  const { plan } = input;
  const lines: string[] = [];
  lines.push('SHARED PROCESS CONTEXT — the single source of truth for EVERY document in this bundle:');
  lines.push(`- PROCEEDING: ${PROCEEDING_TYPE_LABELS[plan.proceedingType]} in the ${plan.courtLabel}${plan.judicialDivision ? `, ${plan.judicialDivision} Judicial Division` : ''}.`);
  lines.push(`- GOVERNING RULES: ${plan.ruleset}.`);

  if (input.parties?.length) {
    lines.push('- PARTIES (use these EXACT names/designations in every document):');
    for (const p of input.parties) lines.push(`    ${p.name} — ${p.capacity}`);
  }
  if (input.reliefs?.length) {
    lines.push('- RELIEFS (identical wording in every document; a subsidiary document never adds, drops or rewords a relief):');
    for (const r of input.reliefs) lines.push(`    ${r}`);
  }
  if (input.chronology?.length) {
    lines.push('- CHRONOLOGY (dates come from here — never invent or restate a date differently):');
    for (const c of input.chronology) lines.push(`    ${c.date} — ${c.event}`);
  }
  if (input.witnesses?.length) {
    lines.push(`- WITNESSES: ${input.witnesses.join('; ')}.`);
  }
  if (input.exhibits?.length) {
    lines.push('- EXHIBITS (cite only these, by letter):');
    for (const e of input.exhibits) lines.push(`    Exhibit ${e.letter} — ${e.description}`);
  }

  if (plan.missingInformation.length) {
    lines.push('- MISSING INFORMATION (use [BRACKETED PLACEHOLDERS]; never fill these yourself):');
    for (const m of plan.missingInformation) lines.push(`    ${m.label}: ${m.detail}`);
  }

  const provisions = plan.documents
    .filter((d) => d.basis.provision && basisVerification(d.basis) !== 'unverified')
    .map((d) => `${d.basis.provision} (${d.title})`);
  if (provisions.length) {
    lines.push(`- RULE BASIS: ${[...new Set(provisions)].join('; ')}. These provisions are instrument-identified: show the citation WITH its provenance and mark it for counsel's confirmation — never present it as verified.`);
  } else {
    lines.push('- RULE BASIS: no provision of the governing instrument is verified in this repository for this bundle — cite the instrument by name only and mark every rule reference for counsel\'s confirmation.');
  }

  lines.push('- CONSISTENCY RULES (binding on every document in this bundle):');
  lines.push('    1. Party names and designations are IDENTICAL to the parties block above.');
  lines.push('    2. Dates and amounts come from the shared facts — the same event is never dated differently in two documents.');
  lines.push('    3. Reliefs are IDENTICAL to the reliefs list; the written address argues them, it never adds to them.');
  lines.push('    4. Exhibits are cited only by the letters above; every cited exhibit exists.');
  lines.push('    5. A supporting document (affidavit, witness statement, address) never introduces a fact the originating process or affidavit does not carry.');

  return lines.join('\n');
}

// ─── Plan → packet ──────────────────────────────────────────────────────────

/** Compact bundle meta attached to the packet for the DraftPro overview (Phase 9).
 *  The shape is owned by utils/documentPacket.ts (dependency-free); this is
 *  the same type under its production-side name. */
export type PacketBundleMeta = DocumentPacketBundleMeta;

const CERTIFICATION_LABELS: Record<string, string> = {
  verified: 'Rule basis verified in this repository',
  'instrument-identified': 'Partially verified — provisions identified with provenance; counsel must confirm against the current instrument before filing',
  unverified: 'NOT verified — no bundle rule for this court is carried in this repository; every procedural requirement needs counsel\'s confirmation',
};

function docRequirementLabel(doc: BundleDocumentSpec): PacketDocument['requirement'] {
  return doc.requirement;
}

function docBasisText(doc: BundleDocumentSpec): string {
  const b = doc.basis;
  const bits: string[] = [];
  if (b.provision) bits.push(b.provision);
  if (b.instrument) bits.push(b.instrument);
  const level = basisVerification(b);
  if (level === 'verified') bits.push('(text quoted verbatim in this repository)');
  else if (level === 'instrument-identified') bits.push('(instrument-identified — counsel confirms against the current edition)');
  else bits.push('(unverified — no reliable basis in this repository)');
  return bits.length ? `${bits.join(', ')}. ${b.rationale}` : b.rationale;
}

function docNotesText(doc: BundleDocumentSpec): string {
  const bits: string[] = [];
  if (doc.condition) bits.push(`Applies when: ${doc.condition}`);
  if (doc.multiplicity && doc.multiplicity !== 'one') {
    bits.push(doc.multiplicity === 'per_witness' ? 'One per witness.' : doc.multiplicity === 'per_respondent' ? 'One per respondent.' : 'One per exhibit.');
  }
  if (doc.dependsOn.length) bits.push(`Depends on: ${doc.dependsOn.join(', ')}.`);
  if (doc.notes) bits.push(doc.notes);
  return bits.join(' ');
}

/**
 * Convert a bundle plan into the EXISTING DocumentPacket shape so the
 * packet production path (card, draft keys, per-document prompts, Draft
 * all) carries bundle intelligence without a second UI. Documents are
 * laid out in PRODUCTION order (topological); `meta.filingSequence`
 * carries the filing order separately.
 */
export function packetFromBundlePlan(
  plan: ProceduralBundlePlan,
  context?: Omit<BundleContextInput, 'plan'>,
): DocumentPacket {
  const ordered = topologicalSort(plan.documents);
  const documents: PacketDocument[] = ordered.map((doc) => ({
    name: doc.title,
    purpose: docBasisText(doc),
    legalBasis: doc.basis.provision ? `${doc.basis.provision}${doc.basis.instrument ? ` — ${doc.basis.instrument}` : ''}` : undefined,
    notes: docNotesText(doc),
    requirement: docRequirementLabel(doc),
    docKey: doc.key,
  }));

  const filingTitles = plan.filingSequence
    .map((k) => plan.documents.find((d) => d.key === k))
    .filter((d): d is BundleDocumentSpec => !!d)
    .map((d, i) => `${i + 1}. ${d.title}`);

  const certificationNote = CERTIFICATION_LABELS[plan.proceduralCertification] || CERTIFICATION_LABELS['unverified'];
  const requiredList = plan.requiredKeys
    .map((k) => plan.documents.find((d) => d.key === k)?.title)
    .filter(Boolean)
    .join(', ');

  const processSummary = [
    `${PROCEEDING_TYPE_LABELS[plan.proceedingType]} — planned as a ${plan.documents.length}-document bundle for the ${plan.courtLabel}${plan.judicialDivision ? `, ${plan.judicialDivision} Judicial Division` : ''}.`,
    `PRODUCTION ORDER (draft in this order — dependencies first): ${ordered.map((d) => d.title).join(' → ')}.`,
    `FILING/SERVICE ORDER (the registrar's view): ${filingTitles.join('  ')}.`,
    context?.chronology?.length ? `Chronology events provided: ${context.chronology.length}.` : 'No chronology provided yet — dates will carry placeholders until the lawyer supplies the chronology.',
  ].join('\n');

  const legalRequirements = [
    `REQUIRED documents: ${requiredList || 'none declared'}. A required document is never dropped because it is inconvenient — an exclusion is a recorded lawyer decision.`,
    plan.conditionalKeys.length ? `CONDITIONAL documents (apply only when their condition holds): ${plan.conditionalKeys.map((k) => plan.documents.find((d) => d.key === k)?.title).filter(Boolean).join(', ')}.` : '',
    `HONESTY BANNER: ${certificationNote}.`,
    plan.unverifiedRequirements.length ? `Unverified requirement bases (disclosed, never presented as rule): ${plan.unverifiedRequirements.length} — see each document's purpose line.` : '',
  ].filter(Boolean).join(' ');

  return {
    jobId: plan.bundleId,
    jobTitle: plan.legalObjective,
    processSummary,
    legalRequirements,
    documents,
    createdAt: plan.createdAt,
  };
}

// ─── Packet augmentation (the ALOA entry point) ─────────────────────────────

/** Plan without ever throwing — the planner refuses unsupported proceedings; production must not crash on them. */
function safePlanBundle(
  objective: string,
  opts: { courtId?: string; judicialDivision?: string; firmId?: string; matterId?: string },
): ProceduralBundlePlan | null {
  try {
    return planProceduralBundle({
      legalObjective: objective,
      courtId: opts.courtId!,
      judicialDivision: opts.judicialDivision,
      firmId: opts.firmId,
      matterId: opts.matterId,
    });
  } catch {
    return null;
  }
}

export interface AugmentResult {
  packet: DocumentPacket;
  bundleMeta?: PacketBundleMeta;
}

/**
 * Attach bundle intelligence to a model-planned packet — the Phase 4/9
 * integration point. Called from the `plan_document_packet` handler: when
 * the packet's objective matches a registered proceeding, the deterministic
 * planner re-plans the bundle and MERGES it into the packet (production
 * order, per-document requirement labels, dependency notes, honesty
 * banner, filing sequence). When nothing matches, the packet passes
 * through untouched — the planner never blocks a non-proceeding packet.
 */
export function augmentPacketWithBundle(
  packet: DocumentPacket,
  opts: { courtId?: string; judicialDivision?: string; firmId?: string; matterId?: string; context?: Omit<BundleContextInput, 'plan'> } = {},
): AugmentResult {
  // No court → nothing to plan against; the packet passes through untouched.
  if (!opts.courtId) return { packet };
  const proceedingType = inferProceedingType(packet.jobTitle);
  if (!proceedingType) return { packet };

  const plan = safePlanBundle(packet.jobTitle, opts);
  if (!plan) return { packet }; // unsupported proceeding — the model's packet stands, the planner stays silent

  const planned = packetFromBundlePlan(plan, opts.context);
  const meta: PacketBundleMeta = {
    bundleId: plan.bundleId,
    proceedingType: plan.proceedingType,
    proceedingLabel: PROCEEDING_TYPE_LABELS[plan.proceedingType],
    courtId: plan.courtId,
    courtLabel: plan.courtLabel,
    ruleset: plan.ruleset,
    certification: plan.proceduralCertification,
    requiredKeys: plan.requiredKeys,
    conditionalKeys: plan.conditionalKeys,
    optionalKeys: plan.optionalKeys,
    filingSequence: plan.filingSequence,
    requiresLawyerApproval: plan.requiresLawyerApproval,
    missingInformation: plan.missingInformation,
    unverifiedRequirements: plan.unverifiedRequirements,
  };

  return {
    packet: {
      ...planned,
      // Keep the model's research sources — they are the packet's provenance.
      sources: packet.sources,
      bundle: meta,
    },
    bundleMeta: meta,
  };
}

/**
 * Convenience for the chat's per-document draft path: re-plan
 * deterministically from the packet (the planner is pure — same input, same
 * plan) and render the shared-context annex for the document at docIndex.
 * Returns '' when the packet is not a bundle packet — ordinary packets
 * draft exactly as before.
 */
export function annexForPacketDoc(
  packet: DocumentPacket,
  docIndex: number,
  context?: Omit<BundleContextInput, 'plan'>,
): string {
  const meta = packet.bundle;
  const doc = packet.documents[docIndex];
  if (!meta || !doc) return '';
  try {
    const plan = planProceduralBundle({
      legalObjective: packet.jobTitle,
      courtId: meta.courtId,
      judicialDivision: undefined,
      firmId: undefined,
      matterId: undefined,
    });
    return renderBundleDraftAnnex(plan, doc.docKey || '', context);
  } catch {
    return ''; // never block drafting on a re-plan failure
  }
}

/**
 * Deterministic court detection from free text — for wiring the planner to
 * a packet when no structured court field exists. Returns undefined when
 * no court is named: the planner then stays out of the way (it never GUESSES
 * a court). Same discipline as the rest of the layer: detect, never invent.
 */
export function detectCourtId(text: string): string | undefined {
  const t = String(text || '').toLowerCase();
  if (/\blagos\b/.test(t)) return 'lagos-hc';
  if (/\bfederal high court\b|\bfhc\b/.test(t)) return 'federal-hc';
  if (/\bfct\b|\babuja\b/.test(t)) return 'fct-hc';
  if (/\bnational industrial court\b|\bnicn\b/.test(t)) return 'nicn';
  if (/\bcourt of appeal\b/.test(t)) return 'court-of-appeal';
  if (/\bsupreme court\b/.test(t)) return 'supreme-court';
  return undefined;
}

/**
 * Per-document prompt annex: the shared context block + this document's
 * bundle duties. One string, rendered once, carried by every draft.
 */
export function renderBundleDraftAnnex(
  plan: ProceduralBundlePlan,
  docKey: string,
  context?: Omit<BundleContextInput, 'plan'>,
): string {
  const doc = plan.documents.find((d) => d.key === docKey);
  const lines: string[] = [];
  lines.push(buildBundleContextBlock({ plan, ...context }));
  if (doc) {
    lines.push('');
    lines.push(`THIS DOCUMENT'S BUNDLE DUTIES (${doc.title}):`);
    if (doc.dependsOn.length) {
      const depTitles = doc.dependsOn
        .map((k) => plan.documents.find((d) => d.key === k)?.title || k)
        .join(', ');
      lines.push(`- It depends on: ${depTitles}. Draw the facts it shares with them from the SAME shared context — do not restate them differently.`);
    }
    if (doc.relations.some((r) => r.type === 'responds_to')) {
      lines.push('- It ANSWERS the other side\'s document: answer paragraph-for-paragraph, admit or deny expressly, never restate their case in your own words.');
    }
    if (doc.documentType.includes('affidavit')) {
      lines.push('- Sworn FACTS only — argument belongs in the written address, not here.');
    }
    if (doc.documentType === 'written_address') {
      lines.push('- Argue from the affidavit\'s facts and the authorities; introduce no new facts, no new reliefs.');
    }
    if (doc.relations.some((r) => r.type === 'originates')) {
      lines.push('- This is the originating process: every other document in the bundle must be consistent with what it says.');
    }
  }
  return lines.join('\n');
}
