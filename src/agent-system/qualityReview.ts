/**
 * Deterministic quality review — Layer 4 (Quality & Verification).
 *
 * Runs a draft (HTML from the drafting agent / DraftPro) against the QC
 * profile for its document category and produces a scored evaluation with
 * per-check findings. Deterministic by design: the same draft and profile
 * always yield the same result, which makes regression testing meaningful.
 *
 * Imports only the pure QC profile module.
 */

import {
  DEFAULT_PASSING_SCORE,
  QC_PROFILE_VERSION,
  SEVERITY_WEIGHT,
  getQcProfile,
  type CourtProcessSubType,
  type DocumentCategory,
  type QcCheck,
} from './qcProfiles.ts';

export type CheckStatus = 'passed' | 'failed' | 'skipped';

export interface QcFinding {
  checkId: string;
  label: string;
  severity: 'critical' | 'major' | 'minor';
  status: CheckStatus;
  message: string;
}

export interface DraftEvaluation {
  category: DocumentCategory;
  subType?: string;
  profileVersion: string;
  score: number;
  passed: boolean;
  failedCritical: number;
  findings: QcFinding[];
  summary: string;
}

// ─── Text extraction ────────────────────────────────────────────────────────

/** Strip HTML to plain text for regex checks that should not depend on markup. */
export function stripToText(html: string): string {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&rsquo;/gi, "'")
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// ─── Placeholder quality ────────────────────────────────────────────────────

const NON_ACTIONABLE_PLACEHOLDER = /^(x+|x|xx|xxx|name|text|info|details?|something|tbd|n\/a|insert|here|fill|data|value|item|field|content|todo|xxx+|\.+|-+)$/i;
const SPLIT_DATE_PLACEHOLDER = /\[\s*(day|month|year)\s*\]/i;

export interface PlaceholderReport {
  total: number;
  nonActionable: string[];
  splitDate: boolean;
}

export function inspectPlaceholders(html: string): PlaceholderReport {
  const placeholders = String(html || '').match(/\[[^\]\n]{1,80}\]/g) || [];
  const nonActionable: string[] = [];
  for (const raw of placeholders) {
    const inner = raw.slice(1, -1).trim();
    // Split-date tokens ([DAY]/[MONTH]/[YEAR]) are reported via `splitDate`, not here.
    if (/^(day|month|year)$/i.test(inner)) continue;
    if (inner.length < 4 || NON_ACTIONABLE_PLACEHOLDER.test(inner)) nonActionable.push(raw);
  }
  return { total: placeholders.length, nonActionable, splitDate: SPLIT_DATE_PLACEHOLDER.test(String(html || '')) };
}

// ─── Check evaluation ───────────────────────────────────────────────────────

function appliesToSubType(check: QcCheck, subType: string | undefined): boolean {
  if (!check.appliesTo || check.appliesTo.length === 0) return true;
  return !!subType && (check.appliesTo as readonly string[]).includes(subType);
}

function evaluateCheck(check: QcCheck, html: string, text: string): CheckStatus {
  switch (check.kind) {
    case 'present':
      return check.pattern && check.pattern.test(text + '\n' + html) ? 'passed' : 'failed';
    case 'absent':
      return check.pattern && check.pattern.test(html + '\n' + text) ? 'failed' : 'passed';
    case 'min_count': {
      if (!check.pattern) return 'passed';
      const source = html + '\n' + text;
      const flags = check.pattern.flags.includes('g') ? check.pattern.flags : check.pattern.flags + 'g';
      const matches = source.match(new RegExp(check.pattern.source, flags)) || [];
      return matches.length >= (check.min ?? 1) ? 'passed' : 'failed';
    }
    case 'placeholder_quality': {
      const report = inspectPlaceholders(html);
      if (report.splitDate) return 'failed';
      return report.nonActionable.length === 0 ? 'passed' : 'failed';
    }
    default:
      return 'skipped';
  }
}

/**
 * Evaluate a draft against its category profile.
 * @param html      Draft HTML (or plain text) as produced by the drafting agent.
 * @param category  Document category (contract, affidavit, …).
 * @param subType   Optional court_process sub-type (notice | motion | pleading | originating_process).
 */
export function evaluateDraft(html: string, category: DocumentCategory, subType?: string): DraftEvaluation {
  const profile = getQcProfile(category);
  const text = stripToText(html);
  const findings: QcFinding[] = [];
  let totalWeight = 0;
  let earnedWeight = 0;
  let failedCritical = 0;

  for (const check of profile.checks) {
    if (!appliesToSubType(check, subType)) {
      findings.push({ checkId: check.id, label: check.label, severity: check.severity, status: 'skipped', message: 'Not applicable to this sub-type.' });
      continue;
    }
    const status = evaluateCheck(check, html, text);
    const weight = SEVERITY_WEIGHT[check.severity];
    totalWeight += weight;
    if (status === 'passed') {
      earnedWeight += weight;
    } else if (check.severity === 'critical') {
      failedCritical += 1;
    }
    findings.push({ checkId: check.id, label: check.label, severity: check.severity, status, message: check.message });
  }

  const score = totalWeight === 0 ? 0 : Math.round((earnedWeight / totalWeight) * 100);
  const passed = failedCritical === 0 && score >= (profile.passingScore ?? DEFAULT_PASSING_SCORE);

  const failedFindings = findings.filter((f) => f.status === 'failed');
  const summary = failedFindings.length
    ? `${failedFindings.length} check(s) failed (${failedCritical} critical). Fix: ${failedFindings.slice(0, 3).map((f) => f.label).join('; ')}${failedFindings.length > 3 ? '; …' : ''}.`
    : 'All applicable checks passed.';

  return {
    category,
    subType,
    profileVersion: QC_PROFILE_VERSION,
    score,
    passed,
    failedCritical,
    findings,
    summary,
  };
}

/** Convenience: list only the failed findings, critical first. */
export function failedFindings(evaluation: DraftEvaluation): QcFinding[] {
  const order = { critical: 0, major: 1, minor: 2 } as const;
  return evaluation.findings
    .filter((f) => f.status === 'failed')
    .sort((a, b) => order[a.severity] - order[b.severity]);
}

export type { CourtProcessSubType };
