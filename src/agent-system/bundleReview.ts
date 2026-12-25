/**
 * bundleReview.ts — BUNDLE-LEVEL quality review (Layer 4b).
 * Procedural Bundle Intelligence, PracticePro VEGA, 2026-12-24.
 *
 * Independent of the SINGLE-document QC (qualityReview.ts + qcProfiles.ts):
 * a draft can pass its own category profile and the BUNDLE can still be
 * procedurally broken — a missing required accompaniment, a written
 * address arguing facts the affidavit never deposed to, an exhibit
 * referenced but never scheduled, a dependency finalised out of order.
 * The single-document score MUST NOT hide a critical procedural defect:
 * this review never consults document-quality scores, and
 * `readyForLawyerReview` goes false on ANY critical finding regardless of
 * how high the score is.
 *
 * 12 deterministic checks (same discipline as qualityReview.ts: the same
 * input always yields the same result — no model calls, so the checks are
 * regression-testable):
 *
 *   bundle_completeness            critical  — every required doc approved
 *   originating_process_present    critical  — the bundle has its originating process
 *   mandatory_accompaniments       critical  — the court's register requirements met
 *   dependency_enforcement         major     — nothing finalised ahead of its dependencies
 *   filing_sequence                major     — the filing order leads with the originating process
 *   party_consistency              critical  — same parties across documents
 *   relief_consistency             critical  — subsidiary docs never invent reliefs
 *   chronology_consistency         critical  — dates don't contradict the chronology (when provided)
 *   witness_pleading_consistency   critical  — witnesses deposed ↔ witnesses pleaded (when both present)
 *   exhibit_reference_validation   critical  — every exhibit cited is scheduled (when scheduled)
 *   address_affidavit_consistency  major     — the address argues from affidavit facts that exist
 *   version_and_approval           major     — approvals carry approver + version (audit trail)
 *
 * Facts are extracted deterministically from the drafted HTML (regex — no
 * model), which is what makes cross-document contradiction detection
 * possible without trusting the model to check itself.
 */

import {
  BUNDLE_RULES,
  basisVerification,
  bundleCompleteness,
  blockedDocuments,
  type BundleDocumentProgress,
  type BundleProgress,
  type BundleDocumentSpec,
  type ProceduralBundlePlan,
} from '../legal/proceduralBundle.ts';

// ─── Weights ────────────────────────────────────────────────────────────────

export const BUNDLE_SEVERITY_WEIGHT = { critical: 15, major: 8, minor: 3 } as const;
export type BundleSeverity = keyof typeof BUNDLE_SEVERITY_WEIGHT;
export const BUNDLE_PASSING_SCORE = 70;

// ─── Deterministic fact extraction ──────────────────────────────────────────

const EXHIBIT_RE = /\bexhibits?\s+([A-Z])(\d+)?\b/gi;
const DATE_RE = /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?[A-Za-z]+,?\s+\d{4}\b/g;
const RELIEF_RE = /\b(?:an\s+order(?:\s+of)?|orders?\s+of|a\s+declaration|declaration\s+of|injunction|injunct(?:ing|ion)|damages|restraining|mandamus|certiorari|prohibition)\b[^.;\n]{0,160}/gi;
const PARTY_RE = /\b(claimant|defendant|applicant|respondent|plaintiff)\b[\s:—-]{0,4}([A-Z][\w'&.,\- ]{2,80})/gi;
const WITNESS_RE = /\b(?:witness|deponent)s?\b[\s:—-]{0,4}(?:is\s+)?([A-Z][\w'&.,\- ]{2,60})/gi;

export interface DocumentFacts {
  documentKey: string;
  documentType?: string;
  parties: string[];
  reliefs: string[];
  dates: string[];
  exhibits: string[];
  witnesses: string[];
}

function normaliseName(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:is\s+)?(?:one\s+)?/i, '')
    .replace(/[\s.,;:—-]+$/, '')
    .trim();
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const k = item.toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

/** Extract deterministic facts from a drafted document's HTML (no model). */
export function extractDocumentFacts(documentKey: string, documentType: string | undefined, html: string): DocumentFacts {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&rsquo;/gi, "'")
    .replace(/[ \t]+/g, ' ');

  const parties: string[] = [];
  for (const m of text.matchAll(PARTY_RE)) {
    const name = normaliseName(m[2]);
    // Skip the empty and the placeholder: [CLAIMANT'S NAME] never becomes a party.
    if (!name || name.startsWith('[') || name.length < 3) continue;
    parties.push(name);
  }

  const reliefs: string[] = unique(
    (text.match(RELIEF_RE) || []).map((r) => r.replace(/\s+/g, ' ').trim().toLowerCase()),
  ).slice(0, 40);

  const dates = unique((text.match(DATE_RE) || []).map((d) => d.trim()));
  const exhibits = unique([...text.matchAll(EXHIBIT_RE)].map((m) => m[1].toUpperCase()));

  const witnesses: string[] = [];
  for (const m of text.matchAll(WITNESS_RE)) {
    const name = normaliseName(m[1]);
    if (!name || name.startsWith('[') || name.length < 3) continue;
    witnesses.push(name);
  }

  return {
    documentKey,
    documentType,
    parties: unique(parties).slice(0, 20),
    reliefs,
    dates,
    exhibits,
    witnesses: unique(witnesses).slice(0, 20),
  };
}

// ─── Review input / result ──────────────────────────────────────────────────

export interface BundleReviewInput {
  plan: ProceduralBundlePlan;
  /** Per-document progress (statuses, approvers, versions). */
  progress: BundleProgress;
  /** Extracted facts per document (drafted documents only). */
  facts: DocumentFacts[];
  /** Optional firm chronology (ISO dates) to check document dates against. */
  chronology?: Array<{ date: string; event: string }>;
  /** Exhibit letters the firm has actually scheduled (e.g. ['A','B']). */
  scheduledExhibits?: string[];
}

export interface BundleFinding {
  checkId: string;
  label: string;
  severity: BundleSeverity;
  status: 'passed' | 'failed' | 'skipped';
  message: string;
  /** Document keys involved — where to look. */
  documents?: string[];
}

export interface BundleReviewResult {
  bundleId: string;
  proceedingType: string;
  score: number;
  passed: boolean;
  readyForLawyerReview: boolean;
  failedCritical: number;
  findings: BundleFinding[];
  summary: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const PARTY_ALIASES: Record<string, string> = {
  claimant: 'claimant',
  plaintiff: 'claimant',
  applicant: 'applicant',
  defendant: 'defendant',
  respondent: 'defendant',
};

function partySide(name: string, cap: string): string {
  const key = cap.toLowerCase().replace(/\d+|st|nd|rd|th/g, '').trim();
  return PARTY_ALIASES[key] || key;
}

function docByKey(plan: ProceduralBundlePlan, key: string): BundleDocumentSpec | undefined {
  return plan.documents.find((d) => d.key === key);
}

function originatingDoc(plan: ProceduralBundlePlan): BundleDocumentSpec | undefined {
  const orig = plan.documents.find((d) => d.relations.some((r) => r.type === 'originates'));
  if (orig) return orig;
  // A response bundle's answer papers ARE the first filing of its set — the
  // proceeding itself originated on the other side.
  return plan.documents.find((d) => d.relations.some((r) => r.type === 'responds_to'));
}

function draftedKeys(plan: ProceduralBundlePlan, progress: BundleProgress): string[] {
  return plan.documents
    .filter((d) => ['drafted', 'qc_passed', 'approved'].includes(progress[d.key]?.status || 'pending'))
    .map((d) => d.key);
}

// ─── The review ─────────────────────────────────────────────────────────────

export function reviewProceduralBundle(input: BundleReviewInput): BundleReviewResult {
  const { plan, progress, facts } = input;
  const findings: BundleFinding[] = [];
  const factsByKey = new Map(facts.map((f) => [f.documentKey, f]));
  const drafted = new Set(draftedKeys(plan, progress));

  const push = (f: BundleFinding) => findings.push(f);

  // ── 1. bundle_completeness (critical) ────────────────────────────────────
  {
    const c = bundleCompleteness(plan, progress);
    if (c.missingRequired.length) {
      const excluded = c.missingRequired.filter((k) => progress[k]?.status === 'excluded');
      const detail = excluded.length
        ? `REQUIRED documents excluded: ${excluded.join(', ')}. A mandatory document is never dropped merely because it is inconvenient to produce — reinstate it or record counsel's reasoned basis.`
        : `Required documents not yet approved: ${c.missingRequired.join(', ')}.`;
      push({
        checkId: 'bundle_completeness', label: 'Bundle completeness', severity: 'critical', status: 'failed',
        message: detail, documents: c.missingRequired,
      });
    } else {
      push({ checkId: 'bundle_completeness', label: 'Bundle completeness', severity: 'critical', status: 'passed', message: 'Every required document is approved.' });
    }
  }

  // ── 2. originating_process_present (critical) ────────────────────────────
  {
    const orig = originatingDoc(plan);
    if (!orig) {
      push({ checkId: 'originating_process_present', label: 'Originating process present', severity: 'critical', status: 'failed', message: 'No document originates this proceeding — the bundle has nothing to file first.' });
    } else if (!drafted.has(orig.key) && !progress[orig.key]) {
      push({ checkId: 'originating_process_present', label: 'Originating process present', severity: 'critical', status: 'failed', message: `The originating process (${orig.title}) has not been drafted.`, documents: [orig.key] });
    } else {
      push({ checkId: 'originating_process_present', label: 'Originating process present', severity: 'critical', status: 'passed', message: `${orig.title} is in the bundle.` });
    }
  }

  // ── 3. mandatory_accompaniments (critical) ───────────────────────────────
  {
    const rules = BUNDLE_RULES[plan.courtId];
    if (!rules) {
      push({
        checkId: 'mandatory_accompaniments', label: 'Mandatory accompaniments', severity: 'minor', status: 'skipped',
        message: `No bundle rules registered for ${plan.courtId} in this repository — the planner's conditional requirements stand in; counsel confirms the court's accompaniment requirements directly.`,
      });
    } else {
      const failures: string[] = [];
      const requiredAccompaniments: Array<{ key: string; documentType: string; provision: string }> = [];
      const orig = originatingDoc(plan);
      if (orig?.documentType === 'writ_of_summons' && rules.writAccompaniment) {
        requiredAccompaniments.push({ key: 'statement_of_claim', documentType: 'statement_of_claim', provision: rules.writAccompaniment.provision });
      }
      if (orig?.documentType === 'originating_summons' && rules.osAccompaniments) {
        for (const t of rules.osAccompaniments.documents) {
          requiredAccompaniments.push({ key: t, documentType: t, provision: rules.osAccompaniments.provision });
        }
      }
      for (const req of requiredAccompaniments) {
        const spec = plan.documents.find((d) => d.documentType === req.documentType);
        if (!spec) {
          failures.push(`${req.documentType} is missing (required by ${req.provision})`);
        } else if (!drafted.has(spec.key)) {
          failures.push(`${spec.title} is not drafted (required by ${req.provision})`);
        }
      }
      if (rules.frontloading && drafted.size > 0) {
        const origIsDrafted = orig && drafted.has(orig.key);
        for (const t of ['witness_statement_on_oath', 'list_of_witnesses', 'list_of_documents'] as const) {
          const spec = plan.documents.find((d) => d.documentType === t && d.requirement === 'required');
          if (origIsDrafted && spec && !drafted.has(spec.key)) {
            failures.push(`${spec.title} is not drafted (frontloading: ${rules.frontloading.provision} — filed WITH the originating process)`);
          }
        }
      }
      if (failures.length) {
        push({ checkId: 'mandatory_accompaniments', label: 'Mandatory accompaniments', severity: 'critical', status: 'failed', message: failures.join('; ') + '.', documents: plan.documents.filter((d) => failures.some((f) => f.startsWith(d.title))).map((d) => d.key) });
      } else {
        push({ checkId: 'mandatory_accompaniments', label: 'Mandatory accompaniments', severity: 'critical', status: 'passed', message: 'Every registered accompaniment is present.' });
      }
    }
  }

  // ── 4. dependency_enforcement (major) ────────────────────────────────────
  {
    const blocked = blockedDocuments(plan, progress);
    if (blocked.length) {
      push({
        checkId: 'dependency_enforcement', label: 'Dependency enforcement', severity: 'major', status: 'failed',
        message: blocked.map((b) => {
          const spec = docByKey(plan, b.key);
          return `${spec?.title || b.key} cannot be finalised before ${b.unmet.join(', ')}`;
        }).join('; ') + '.',
        documents: blocked.map((b) => b.key),
      });
    } else {
      push({ checkId: 'dependency_enforcement', label: 'Dependency enforcement', severity: 'major', status: 'passed', message: 'No document is finalised ahead of its dependencies.' });
    }
  }

  // ── 5. filing_sequence (major) ───────────────────────────────────────────
  {
    const first = plan.filingSequence[0];
    const firstDoc = first ? docByKey(plan, first) : undefined;
    if (!firstDoc || !(firstDoc.relations.some((r) => r.type === 'originates') || firstDoc.relations.some((r) => r.type === 'responds_to'))) {
      push({
        checkId: 'filing_sequence', label: 'Filing sequence', severity: 'major', status: 'failed',
        message: 'The filing sequence must lead with the originating process — the registrar files (and service happens on) the process that commences the proceeding first.',
      });
    } else {
      push({ checkId: 'filing_sequence', label: 'Filing sequence', severity: 'major', status: 'passed', message: `Filing sequence leads with ${firstDoc.title}.` });
    }
  }

  // ── 6. party_consistency (critical) ──────────────────────────────────────
  {
    const withParties = facts.filter((f) => f.parties.length > 0);
    if (withParties.length >= 2) {
      // Reference: the originating (or first) document's party map.
      const ref = factsByKey.get(withParties[0]!.documentKey) || withParties[0]!;
      const refMap = new Map<string, string>(); // normalised name → side
      for (const p of ref.parties) refMap.set(p.toLowerCase(), p);
      const conflicts: string[] = [];
      for (const f of withParties.slice(1)) {
        for (const p of f.parties) {
          const norm = p.toLowerCase();
          if (!refMap.has(norm) && !norm.startsWith('[')) {
            conflicts.push(`"${p}" appears in ${f.documentKey} but not in ${ref.documentKey}`);
          }
        }
      }
      if (conflicts.length) {
        push({
          checkId: 'party_consistency', label: 'Party consistency', severity: 'critical', status: 'failed',
          message: `Cross-document party mismatch: ${conflicts.slice(0, 4).join('; ')}. Every document names the SAME parties, in the SAME designations — fix the outlier, never assume it is an alias.`,
          documents: conflicts.slice(0, 4).map((c) => c.split(' appears in ')[1]?.split(' ')[0] || ''),
        });
      } else {
        push({ checkId: 'party_consistency', label: 'Party consistency', severity: 'critical', status: 'passed', message: 'Parties are consistent across drafted documents.' });
      }
    } else {
      push({ checkId: 'party_consistency', label: 'Party consistency', severity: 'critical', status: 'skipped', message: 'Fewer than two drafted documents carry party names — nothing to cross-check yet.' });
    }
  }

  // ── 7. relief_consistency (critical) ─────────────────────────────────────
  {
    const withReliefs = facts.filter((f) => f.reliefs.length > 0);
    if (withReliefs.length >= 2) {
      // Reference reliefs: originating process + motions (they carry the prayers).
      const anchorKeys = plan.documents
        .filter((d) => d.relations.some((r) => r.type === 'originates') || d.documentType.startsWith('motion'))
        .map((d) => d.key);
      const anchorReliefs = new Set<string>();
      for (const key of anchorKeys) {
        const f = factsByKey.get(key);
        for (const r of f?.reliefs || []) anchorReliefs.add(r);
      }
      if (anchorReliefs.size === 0) {
        for (const f of withReliefs) for (const r of f.reliefs) anchorReliefs.add(r);
      }
      const invented: string[] = [];
      for (const f of withReliefs) {
        if (anchorKeys.includes(f.documentKey)) continue;
        for (const r of f.reliefs) {
          const matched = [...anchorReliefs].some((a) => a.includes(r.slice(0, 40)) || r.includes(a.slice(0, 40)));
          if (!matched) invented.push(`${f.documentKey}: "${r.slice(0, 80)}"`);
        }
      }
      if (invented.length) {
        push({
          checkId: 'relief_consistency', label: 'Relief consistency', severity: 'critical', status: 'failed',
          message: `Reliefs that appear in a subsidiary document but in NO originating process/motion: ${invented.slice(0, 3).join('; ')}. A written address cannot pray for what the motion never asked for.`,
        });
      } else {
        push({ checkId: 'relief_consistency', label: 'Relief consistency', severity: 'critical', status: 'passed', message: 'Reliefs are consistent with the originating process/motion.' });
      }
    } else {
      push({ checkId: 'relief_consistency', label: 'Relief consistency', severity: 'critical', status: 'skipped', message: 'Fewer than two drafted documents carry reliefs — nothing to cross-check yet.' });
    }
  }

  // ── 8. chronology_consistency (critical; only when chronology provided) ──
  {
    if (input.chronology && input.chronology.length > 0) {
      const times = input.chronology
        .map((c) => Date.parse(c.date))
        .filter((t) => !Number.isNaN(t));
      if (times.length >= 1) {
        const min = Math.min(...times);
        const max = Math.max(...times);
        const outOfRange: string[] = [];
        for (const f of facts) {
          for (const d of f.dates) {
            const t = Date.parse(d);
            if (Number.isNaN(t)) continue;
            if (t < min - 86400000 || t > max + 86400000) {
              outOfRange.push(`${f.documentKey}: "${d}" is outside the chronology (${input.chronology[0]!.date} → ${input.chronology[input.chronology.length - 1]!.date})`);
            }
          }
        }
        if (outOfRange.length) {
          push({
            checkId: 'chronology_consistency', label: 'Chronology consistency', severity: 'critical', status: 'failed',
            message: `Document dates contradict the matter chronology: ${outOfRange.slice(0, 3).join('; ')}. Either the chronology is incomplete or the document invented a date — resolve before filing.`,
          });
        } else {
          push({ checkId: 'chronology_consistency', label: 'Chronology consistency', severity: 'critical', status: 'passed', message: 'Document dates sit inside the chronology.' });
        }
      } else {
        push({ checkId: 'chronology_consistency', label: 'Chronology consistency', severity: 'critical', status: 'skipped', message: 'Chronology carries no parsable dates.' });
      }
    } else {
      push({ checkId: 'chronology_consistency', label: 'Chronology consistency', severity: 'critical', status: 'skipped', message: 'No chronology provided — skipped (provide the matter chronology to enable the date check).' });
    }
  }

  // ── 9. witness_pleading_consistency (critical; when pleading + witnesses both present) ──
  {
    const pleading = facts.find((f) => ['statement_of_claim', 'originating_summons', 'statement_of_defence', 'statement_of_defence_and_counterclaim'].includes(f.documentType || ''));
    const witnessDocs = facts.filter((f) => (f.documentType || '').includes('witness_statement') && f.witnesses.length > 0);
    if (pleading && witnessDocs.length) {
      const pleaded = new Set(pleading.witnesses.map((w) => w.toLowerCase()));
      const unknown: string[] = [];
      for (const w of witnessDocs) {
        for (const name of w.witnesses) {
          if (!pleaded.has(name.toLowerCase())) unknown.push(`${w.documentKey}: "${name}"`);
        }
      }
      if (unknown.length) {
        push({
          checkId: 'witness_pleading_consistency', label: 'Witness ↔ pleading consistency', severity: 'critical', status: 'failed',
          message: `Witnesses who depose but are not named in the pleading: ${unknown.slice(0, 3).join('; ')}. Add them to the pleading/list of witnesses or correct the name.`,
        });
      } else {
        push({ checkId: 'witness_pleading_consistency', label: 'Witness ↔ pleading consistency', severity: 'critical', status: 'passed', message: 'Every deposing witness appears in the pleading.' });
      }
    } else {
      push({ checkId: 'witness_pleading_consistency', label: 'Witness ↔ pleading consistency', severity: 'critical', status: 'skipped', message: 'Pleading or witness facts absent — nothing to cross-check yet.' });
    }
  }

  // ── 10. exhibit_reference_validation (critical; when scheduledExhibits provided) ──
  {
    if (input.scheduledExhibits && input.scheduledExhibits.length > 0) {
      const scheduled = new Set(input.scheduledExhibits.map((s) => s.toUpperCase()));
      const unknown: string[] = [];
      for (const f of facts) {
        for (const e of f.exhibits) {
          if (!scheduled.has(e)) unknown.push(`${f.documentKey}: Exhibit ${e}`);
        }
      }
      if (unknown.length) {
        push({
          checkId: 'exhibit_reference_validation', label: 'Exhibit reference validation', severity: 'critical', status: 'failed',
          message: `Exhibits cited but never scheduled: ${unknown.slice(0, 4).join('; ')}. Schedule the exhibit or fix the reference — a citation to nothing is a defect at filing.`,
        });
      } else {
        push({ checkId: 'exhibit_reference_validation', label: 'Exhibit reference validation', severity: 'critical', status: 'passed', message: 'Every cited exhibit is scheduled.' });
      }
    } else {
      push({ checkId: 'exhibit_reference_validation', label: 'Exhibit reference validation', severity: 'critical', status: 'skipped', message: 'No scheduled exhibit list provided — skipped.' });
    }
  }

  // ── 11. address_affidavit_consistency (major) ────────────────────────────
  {
    const addresses = facts.filter((f) => (f.documentType || '') === 'written_address');
    const affidavitWitnesses = new Set<string>(
      facts.filter((f) => (f.documentType || '').includes('affidavit'))
        .flatMap((f) => [...f.witnesses, ...f.parties])
        .map((w) => w.toLowerCase()),
    );
    if (addresses.length && affidavitWitnesses.size > 0) {
      const unknown: string[] = [];
      for (const a of addresses) {
        for (const name of [...a.witnesses]) {
          if (!affidavitWitnesses.has(name.toLowerCase())) unknown.push(`${a.documentKey}: "${name}"`);
        }
      }
      if (unknown.length) {
        push({
          checkId: 'address_affidavit_consistency', label: 'Address ↔ affidavit consistency', severity: 'major', status: 'failed',
          message: `The written address relies on deponents the affidavits do not contain: ${unknown.slice(0, 3).join('; ')}. An address argues from affidavit FACTS — it cannot summon new ones.`,
        });
      } else {
        push({ checkId: 'address_affidavit_consistency', label: 'Address ↔ affidavit consistency', severity: 'major', status: 'passed', message: 'The address argues from deponents the affidavits contain.' });
      }
    } else {
      push({ checkId: 'address_affidavit_consistency', label: 'Address ↔ affidavit consistency', severity: 'major', status: 'skipped', message: 'No written address + affidavit pair drafted yet.' });
    }
  }

  // ── 12. version_and_approval (major) ─────────────────────────────────────
  {
    const bad: string[] = [];
    for (const [key, p] of Object.entries(progress)) {
      if (!p) continue;
      if (p.status === 'approved') {
        if (!p.approvedBy) bad.push(`${key}: approved with no approver recorded`);
        if (!p.version || p.version < 1) bad.push(`${key}: approved with no version (audit trail broken)`);
      }
      if (p.status === 'excluded') {
        const spec = docByKey(plan, key);
        if (spec?.requirement === 'required') bad.push(`${key}: REQUIRED document excluded — never silently dropped`);
      }
    }
    if (bad.length) {
      push({
        checkId: 'version_and_approval', label: 'Version & approval audit', severity: 'major', status: 'failed',
        message: bad.join('; ') + '.',
      });
    } else {
      push({ checkId: 'version_and_approval', label: 'Version & approval audit', severity: 'major', status: 'passed', message: 'Approvals carry approver + version; no required document was excluded.' });
    }
  }

  // ── Score ────────────────────────────────────────────────────────────────
  let totalWeight = 0;
  let earnedWeight = 0;
  let failedCritical = 0;
  for (const f of findings) {
    const w = BUNDLE_SEVERITY_WEIGHT[f.severity];
    if (f.status === 'skipped') continue; // skipped checks don't inflate the score
    totalWeight += w;
    if (f.status === 'passed') earnedWeight += w;
    else if (f.severity === 'critical') failedCritical += 1;
  }
  const score = totalWeight === 0 ? 0 : Math.round((earnedWeight / totalWeight) * 100);
  const passed = failedCritical === 0 && score >= BUNDLE_PASSING_SCORE;

  const completeness = bundleCompleteness(plan, progress);
  const readyForLawyerReview = failedCritical === 0 && completeness.missingRequired.length === 0;

  const failedFindings = findings.filter((f) => f.status === 'failed');
  const summary = failedFindings.length
    ? `${failedFindings.length} bundle check(s) failed (${failedCritical} critical). This review is independent of document-quality scores — a critical procedural defect is never hidden by a high document score. Fix: ${failedFindings.slice(0, 3).map((f) => f.label).join('; ')}${failedFindings.length > 3 ? '; …' : ''}.`
    : 'All applicable bundle checks passed.';

  return {
    bundleId: plan.bundleId,
    proceedingType: plan.proceedingType,
    score,
    passed,
    readyForLawyerReview,
    failedCritical,
    findings,
    summary,
  };
}

/** Critical failures only — the list that MUST block lawyer hand-off. */
export function criticalBundleFailures(result: BundleReviewResult): BundleFinding[] {
  return result.findings.filter((f) => f.status === 'failed' && f.severity === 'critical');
}

/** Render the review as a compact block for the chat / DraftPro overview. */
export function renderBundleReview(result: BundleReviewResult): string {
  const failed = result.findings.filter((f) => f.status === 'failed');
  const lines: string[] = [];
  lines.push(`<bundle_review bundleId="${result.bundleId}" proceedingType="${result.proceedingType}" score="${result.score}" passed="${result.passed}" readyForLawyerReview="${result.readyForLawyerReview}">`);
  for (const f of failed) {
    lines.push(`  <finding checkId="${f.checkId}" severity="${f.severity}"${f.documents?.length ? ` documents="${f.documents.join(',')}"` : ''}>`);
    lines.push(`    ${f.message}`);
    lines.push(`  </finding>`);
  }
  if (!failed.length) lines.push('  <finding checkId="none" severity="minor">All applicable bundle checks passed.</finding>');
  lines.push('</bundle_review>');
  return lines.join('\n');
}

// Back-compat alias (the progress record type travels with the review).
export type { BundleDocumentProgress, BundleProgress };
