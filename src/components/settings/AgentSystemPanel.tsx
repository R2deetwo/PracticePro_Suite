import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { User } from '../../types';
import { DOCUMENT_CATEGORIES, CATEGORY_LABELS } from '../../agent-system/qcProfiles';
import { SOURCE_AUTHORITY_LEVELS } from '../../agent-system/authority';
import { FOLDER_CLASSES } from '../../agent-system/folders';
import type { PipelineResult } from '../../agent-system/draftingPipeline';
import { Button, Input, Select, Textarea } from '../ui';
import { useAuth } from '../../contexts/AuthContext';

/**
 * AgentSystemPanel — the Agents & Knowledge surface, reorganised around what
 * the machinery ACCOMPLISHES rather than the machinery itself (owner brief
 * 2026-12-20). Four sections, progressive disclosure:
 *
 *   1. Overview      — what PracticePro handles automatically (default view)
 *   2. Skills        — capabilities grouped by outcome, with real evidence
 *                      (registered ≠ enabled ≠ invoked ≠ evaluated)
 *   3. Knowledge     — three channels: working / firm-estate / authoritative,
 *                      plus the approval-controlled "Save to … Knowledge" path
 *   4. Advanced      — technical and administrative controls, collapsed
 *
 * NOTHING was removed: seeding, enable/disable, folder creation, knowledge
 * capture, approval, the pipeline test run and improvement proposals all
 * still exist — they now sit behind outcome-labelled accordions instead of
 * sharing one long administrative page.
 *
 * Auth (R16): every Convex call presents the bearer sessionToken; the server
 * derives the firm from the verified session — the panel never passes a firmId.
 */

const PRODUCT_OPTIONS = [
  { value: 'vega', label: 'Vega (legal)' },
  { value: 'atrium', label: 'Atrium (property)' },
  { value: 'komplete', label: 'Komplete (unified)' },
] as const;

function defaultProduct(user: User): 'vega' | 'atrium' | 'komplete' {
  if (user?.product === 'property') return 'atrium';
  if (user?.product === 'unified') return 'komplete';
  return 'vega';
}

/** Outcome groups — the way a practitioner thinks about a capability. */
const OUTCOME_GROUPS: { key: string; label: string; blurb: string }[] = [
  { key: 'research', label: 'Research & Authorities', blurb: 'Verify citations and find authoritative sources.' },
  { key: 'drafting', label: 'Drafting & Document Production', blurb: 'Pleadings, affidavits, opinions and other court-ready documents.' },
  { key: 'litigation', label: 'Litigation & Procedure', blurb: 'Court rules, filing steps and procedural checks.' },
  { key: 'analysis', label: 'Document Analysis', blurb: 'Quality assurance on drafts before they leave the firm.' },
  { key: 'property', label: 'Property & Estate Operations', blurb: 'Tenancy, lease and estate compliance.' },
  { key: 'practice', label: 'Matter & Practice Operations', blurb: 'Matter intelligence and practice support.' },
];

function outcomeForSkill(skillKey: string, domain: string): string {
  switch (skillKey) {
    case 'authority_verification': return 'research';
    case 'pleading_drafting':
    case 'affidavit_drafting':
    case 'legal_opinion': return 'drafting';
    case 'court_rules_compliance': return 'litigation';
    case 'document_qa': return 'analysis';
    case 'tenancy_compliance': return 'property';
    case 'matter_intelligence': return 'practice';
    default:
      if (domain === 'research') return 'research';
      if (domain === 'drafting') return 'drafting';
      if (domain === 'litigation') return 'litigation';
      if (domain === 'property') return 'property';
      if (domain === 'practice_mgmt') return 'practice';
      return 'analysis';
  }
}

function relativeTime(ts: number | null | undefined): string {
  if (!ts) return 'No use recorded';
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(ts).toLocaleDateString();
}

function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | number | null | undefined; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value ?? '—'}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

type ChipTone = 'neutral' | 'positive' | 'warning' | 'danger';
const CHIP_TONES: Record<ChipTone, string> = {
  neutral: 'bg-muted text-muted',
  positive: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'bg-destructive/10 text-destructive',
};

function Chip({ tone = 'neutral', children }: { tone?: ChipTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${CHIP_TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Collapsible, outcome-labelled accordion (native <details> = accessible). */
function Accordion({ title, lede, children, defaultOpen = false }: { title: string; lede?: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-2xl border border-border bg-card">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-foreground marker:hidden">
        <span className="inline-block transition-transform group-open:rotate-90">▸</span> {title}
        {lede ? <span className="mt-0.5 block text-xs font-normal text-muted">{lede}</span> : null}
      </summary>
      <div className="border-t border-border px-4 py-4 space-y-3">{children}</div>
    </details>
  );
}

export function AgentSystemPanel({ currentUser }: { currentUser: User }) {
  const { bearerToken } = useAuth();
  const sessionArgs = { userEmail: currentUser?.email || undefined, sessionToken: bearerToken ?? undefined };

  const dashboard = useQuery(api.agentImprovement.getDashboard, sessionArgs);
  const agents = useQuery(api.agentDirectory.listAgents, sessionArgs);
  const knowledge = useQuery(api.knowledgeSystem.getKnowledgeDashboard, sessionArgs);
  const proposals = useQuery(api.agentImprovement.listProposals, sessionArgs);
  // SKILL-DRIVEN ARCHITECTURE (Phase 3): the skill registry surfaces in the
  // existing admin panel (no new navigation, no skill pickers anywhere else).
  const skills = useQuery(api.skillDirectory.listSkills, sessionArgs);
  // SKILL OBSERVABILITY: real recorded invocations — no second telemetry
  // subsystem. The evidence stays separate from configuration: a skill that is
  // registered and enabled is NOT thereby "used" or "accurate".
  const skillUsage = useQuery(api.skillDirectory.getSkillUsage, { ...sessionArgs, windowDays: 30 });
  // PHASE A (ALOA audit §10 — population path): the firm's folders, so an
  // admin can file new knowledge where the agents actually read it.
  const folders = useQuery(api.knowledgeSystem.listFolders, sessionArgs);
  const lagosSources = useQuery(api.legal.lagosSources.listLagosSources, sessionArgs);
  const lagosMonitorRuns = useQuery(api.legal.lagosSources.listMonitorRuns, { ...sessionArgs, limit: 5 });

  const seedDirectory = useMutation(api.agentDirectory.seedAgentDirectory);
  const seedLagosSources = useMutation(api.legal.lagosSources.seedLagosPrioritySources);
  const transitionLagosSource = useMutation(api.legal.lagosSources.transitionLagosSource);
  const setAgentStatus = useMutation(api.agentDirectory.setAgentStatusForFirm);
  // Skill registry: seed (idempotent, admin-only) + per-firm enable/disable,
  // mirroring the agent directory controls exactly.
  const seedSkills = useMutation(api.skillDirectory.seedSkillDirectory);
  const setSkillStatus = useMutation(api.skillDirectory.setSkillStatusForFirm);
  const approveItem = useMutation(api.knowledgeSystem.approveKnowledgeItem);
  // PHASE A population path: create mutations (admin-only panel; the server
  // still validates authority/jurisdiction/product against the folder).
  const createItem = useMutation(api.knowledgeSystem.createKnowledgeItem);
  const createFolder = useMutation(api.knowledgeSystem.createFolder);
  const createProposal = useMutation(api.agentImprovement.createProposal);
  const startReview = useMutation(api.agentImprovement.startReview);
  const approveProposal = useMutation(api.agentImprovement.approveProposal);
  const rejectProposal = useMutation(api.agentImprovement.rejectProposal);
  const runPipeline = useAction(api.agentExecution.runDraftingPipeline);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const [product, setProduct] = useState<'vega' | 'atrium' | 'komplete'>(() => defaultProduct(currentUser));
  const [category, setCategory] = useState<'' | (typeof DOCUMENT_CATEGORIES)[number]>('');
  const [pipeline, setPipeline] = useState<PipelineResult & { executionId?: string } | null>(null);
  const [proposalTitle, setProposalTitle] = useState('');
  const [proposalProblem, setProposalProblem] = useState('');
  const [proposalText, setProposalText] = useState('');

  // Skill evidence drawer: one skill at a time keeps the section scannable.
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);

  // PHASE A: the add-knowledge form (population path).
  const isAdmin = currentUser?.role === 'Admin';
  const [itemFolderId, setItemFolderId] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [itemSummary, setItemSummary] = useState('');
  const [itemContent, setItemContent] = useState('');
  const [itemAuthority, setItemAuthority] = useState<string>('case_law');
  const [itemCitation, setItemCitation] = useState('');
  const [itemSourceUrl, setItemSourceUrl] = useState('');
  const [itemJurisdiction, setItemJurisdiction] = useState('NG');
  const [itemTags, setItemTags] = useState('');
  const [itemApproveNow, setItemApproveNow] = useState(true);
  // "Save to … Knowledge" — the low-friction capture path. `captureTarget`
  // narrows the folder list to the channel the user asked for.
  const [captureTarget, setCaptureTarget] = useState<'firm' | 'estate' | null>(null);

  // PHASE A: the create-folder form.
  const [folderKey, setFolderKey] = useState('');
  const [folderName, setFolderName] = useState('');
  const [folderClass, setFolderClass] = useState<string>('B_knowledge_reference');
  const [folderParentId, setFolderParentId] = useState('');
  const [folderJurisdiction, setFolderJurisdiction] = useState('NG');
  const [folderDescription, setFolderDescription] = useState('');

  const guard = async (key: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const needsSeed = agents !== undefined && agents.length === 0;
  const needsSkillSeed = skills !== undefined && skills.length === 0;

  const usageByKey = useMemo(() => {
    const map = new Map<string, any>();
    for (const entry of skillUsage?.skills ?? []) map.set(entry.skillKey, entry);
    return map;
  }, [skillUsage]);

  const groupedSkills = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const skill of skills ?? []) {
      const outcome = outcomeForSkill(skill.skillKey, String(skill.domain ?? ''));
      if (!groups.has(outcome)) groups.set(outcome, []);
      groups.get(outcome)!.push(skill);
    }
    return groups;
  }, [skills]);

  const captureFolders = useMemo(() => {
    const all = (folders ?? []).filter((f: any) => !f.isSystem);
    if (captureTarget === 'estate') {
      const estate = all.filter((f: any) =>
        /estate|property|tenan|lease|atrium/i.test(String(f.name ?? '')) ||
        /atrium|property/i.test(String(f.product ?? '')));
      return estate.length ? estate : all;
    }
    return all;
  }, [folders, captureTarget]);

  const pendingApprovals = knowledge?.itemsByStatus?.draft ?? 0;
  const failedExecutions = dashboard?.executions?.byStatus?.failed ?? 0;
  const needsAttention = pendingApprovals + (knowledge?.openConflicts ?? 0) + failedExecutions;

  return (
    <div className="space-y-5">
      {/* ── Page heading ─────────────────────────────────────────────── */}
      <div>
        <h2 className="text-lg font-semibold text-foreground">Agents &amp; Knowledge</h2>
        <p className="text-sm text-muted">
          Your firm's intelligence works in the background to support research, drafting, compliance and property operations.
        </p>
      </div>

      {notice ? (
        <div className="rounded-2xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground" role="status">{notice}</div>
      ) : null}

      {/* ── 1. Overview — what PracticePro handles automatically ─────── */}
      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">What PracticePro handles automatically</h3>
          <p className="mt-1 text-sm text-muted">
            You do not choose skills for ordinary work. PracticePro reads the work you are doing and selects what it needs.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Capabilities available"
            value={(skills ?? []).filter((s) => s.firmStatus !== 'disabled').length}
            hint={skills ? `of ${skills.length} registered for this firm` : undefined}
          />
          <Stat
            label="Recent activity"
            value={dashboard?.executions.last30Days}
            hint={dashboard ? `${failedExecutions} failed run${failedExecutions === 1 ? '' : 's'} in 30 days` : undefined}
          />
          <Stat
            label="Knowledge sources"
            value={dashboard?.knowledge.approved}
            hint={knowledge ? `${pendingApprovals} awaiting approval · ${knowledge.openConflicts} conflict${knowledge.openConflicts === 1 ? '' : 's'}` : undefined}
          />
          <Stat
            label="Items needing attention"
            value={needsAttention}
            hint={needsAttention === 0 ? 'Nothing pending' : 'approvals, conflicts or failed runs'}
          />
        </div>

        <ul className="grid gap-2 text-sm text-muted sm:grid-cols-2">
          <li><span className="font-medium text-foreground">Identifies the work.</span> The active matter, document, jurisdiction and estate context decide what applies.</li>
          <li><span className="font-medium text-foreground">Selects capabilities.</span> Relevant agents and skills are loaded per turn — no manual skill picker.</li>
          <li><span className="font-medium text-foreground">Retrieves authorised knowledge.</span> Matter, firm and estate information is read only with permission, scoped to your firm and jurisdiction.</li>
          <li><span className="font-medium text-foreground">Keeps the record.</span> The capabilities and sources used are recorded on turns and runs, and quality checks run before documents leave the firm.</li>
        </ul>

        <p className="text-xs text-muted">
          Technical settings are in <span className="font-medium text-foreground">Advanced controls</span> below, collapsed by default.
        </p>
      </section>

      {/* ── 2. Skills — what your AI capabilities can do ─────────────── */}
      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-foreground">What your AI capabilities can do</h3>
            <p className="mt-1 text-sm text-muted">
              Grouped by outcome. Registration, firm enablement, recorded use and measured quality are different things — none implies another.
            </p>
          </div>
          {needsSkillSeed ? (
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'seed-skills'}
              onClick={() => guard('seed-skills', async () => {
                const result = await seedSkills({ ...sessionArgs });
                setNotice(`Skill registry initialised: ${result?.skillsUpserted ?? 0} skill(s) upserted.`);
              })}
            >
              Initialise skill registry
            </Button>
          ) : null}
        </div>

        {skills === undefined ? (
          <p className="text-sm text-muted">Loading skills…</p>
        ) : skills.length === 0 ? (
          <p className="text-sm text-muted">
            The skill registry has not been initialised yet. Click “Initialise skill registry” to register the skills this build ships with (drafting, compliance, citation verification, matter intelligence). Chat works normally without it.
          </p>
        ) : (
          <div className="space-y-4">
            {OUTCOME_GROUPS.filter((g) => groupedSkills.has(g.key)).map((group) => (
              <div key={group.key} className="space-y-1">
                <div className="flex items-baseline gap-2">
                  <h4 className="text-sm font-semibold text-foreground">{group.label}</h4>
                  <span className="text-xs text-muted">{group.blurb}</span>
                </div>
                <ul className="divide-y divide-border">
                  {groupedSkills.get(group.key)!.map((skill) => {
                    const usage = usageByKey.get(skill.skillKey);
                    const enabled = skill.firmStatus !== 'disabled';
                    const lifecycle = String(skill.lifecycleStatus ?? skill.status ?? '');
                    const evaluated = usage?.evaluation?.count > 0;
                    const expanded = expandedSkill === skill.skillKey;
                    return (
                      <li key={skill.skillKey} className="py-2.5">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground">
                              {skill.name}
                              <span className="ml-1 text-xs text-muted">v{skill.version}</span>
                            </p>
                            <p className="text-xs text-muted">{skill.description}</p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <Chip tone="neutral">Registered</Chip>
                              {String((skill as any).visibility ?? '') === 'internal' && (
                                <Chip tone="warning">Internal — back-end only</Chip>
                              )}
                              {enabled ? <Chip tone="positive">Enabled</Chip> : <Chip tone="neutral">Disabled</Chip>}
                              <Chip tone={lifecycle === 'experimental' ? 'warning' : lifecycle === 'deprecated' ? 'danger' : 'neutral'}>
                                {lifecycle || 'status not set'}
                              </Chip>
                              <span className="text-xs text-muted">
                                {usage?.invocations > 0
                                  ? `${usage.invocations} use${usage.invocations === 1 ? '' : 's'} in 30 days`
                                  : 'No use recorded'}
                              </span>
                              {evaluated ? (
                                <Chip tone={usage.evaluation.passRate >= 80 ? 'positive' : 'warning'}>
                                  {usage.evaluation.avgScore}/100 · {usage.evaluation.passRate}% pass
                                </Chip>
                              ) : (
                                <Chip tone="neutral">Not evaluated</Chip>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => setExpandedSkill(expanded ? null : skill.skillKey)}
                              aria-expanded={expanded}
                            >
                              {expanded ? 'Hide activity' : 'View activity'}
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              loading={busy === `skill-${skill.skillKey}`}
                              onClick={() => guard(`skill-${skill.skillKey}`, async () => {
                                await setSkillStatus({ skillKey: skill.skillKey, status: skill.firmStatus === 'disabled' ? 'active' : 'disabled', ...sessionArgs });
                              }, skill.firmStatus === 'disabled' ? `${skill.name} enabled for this firm.` : `${skill.name} disabled for this firm.`)}
                            >
                              {skill.firmStatus === 'disabled' ? 'Enable' : 'Disable'}
                            </Button>
                          </div>
                        </div>

                        {expanded ? (
                          <dl className="mt-3 grid gap-x-4 gap-y-2 rounded-lg bg-background p-3 text-xs sm:grid-cols-2">
                            <div>
                              <dt className="text-muted">Last used</dt>
                              <dd className="font-medium text-foreground">{relativeTime(usage?.lastUsedAt)}</dd>
                            </div>
                            <div>
                              <dt className="text-muted">Recorded runs</dt>
                              <dd className="font-medium text-foreground">
                                {usage?.executions?.total
                                  ? `${usage.executions.total} (${usage.executions.completed} completed · ${usage.executions.failed} failed)`
                                  : 'No runs recorded'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted">Quality evidence</dt>
                              <dd className="font-medium text-foreground">
                                {evaluated
                                  ? `${usage.evaluation.count} evaluation${usage.evaluation.count === 1 ? '' : 's'} · ${usage.evaluation.avgScore}/100 average`
                                  : 'Not evaluated — no QC or evaluation results recorded'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted">Human review</dt>
                              <dd className="font-medium text-foreground">{skill.outputContract?.humanReviewRequired ? 'Required' : 'Not required'}</dd>
                            </div>
                            <div className="sm:col-span-2">
                              <dt className="text-muted">Activation</dt>
                              <dd className="text-muted">
                                {skill.activation?.triggers?.length ? skill.activation.triggers.slice(0, 8).join(' · ') : 'Task type only'}
                                {skill.agents?.length ? <span className="ml-2">Bound to: {skill.agents.join(', ')}</span> : null}
                              </dd>
                            </div>
                          </dl>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── 3. Knowledge — what PracticePro knows ────────────────────── */}
      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">What PracticePro knows</h3>
          <p className="mt-1 text-sm text-muted">
            Automatic indexing is not approval. Only approved items become reusable institutional knowledge.
          </p>
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Working knowledge</p>
            <p className="mt-1 text-sm font-medium text-foreground">Automatic</p>
            <p className="mt-1 text-xs text-muted">
              Relevant documents, notes and work context are indexed for retrieval, subject to your access permissions. Nothing here is authoritative until approved.
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Firm &amp; estate knowledge</p>
            <p className="mt-1 text-sm font-medium text-foreground">Approval controlled</p>
            <p className="mt-1 text-xs text-muted">
              Approved precedents, policies, procedures, leases and estate rules. {knowledge ? `${knowledge.itemsByStatus.approved ?? 0} approved · ${pendingApprovals} awaiting approval.` : 'Loading…'}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Authoritative legal knowledge</p>
            <p className="mt-1 text-sm font-medium text-foreground">Curated</p>
            <p className="mt-1 text-xs text-muted">
              Statutes, rules and court forms keep separate source-verification and currency controls. Index status lives in Advanced controls → Legal knowledge engine.
            </p>
          </div>
        </div>

        {/* Save to … Knowledge — the two low-friction capture actions. */}
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium text-foreground">Save useful work as firm knowledge</p>
              <p className="text-xs text-muted">
                Submits an item into the existing folder taxonomy and approval workflow. Nothing is promoted automatically.
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setCaptureTarget(captureTarget === 'firm' ? null : 'firm')}>
                Save to Firm Knowledge
              </Button>
              <Button type="button" variant="secondary" onClick={() => setCaptureTarget(captureTarget === 'estate' ? null : 'estate')}>
                Save to Estate Knowledge
              </Button>
            </div>
          </div>

          {captureTarget ? (
            <div className="mt-3 grid gap-2 border-t border-border pt-3">
              <p className="text-sm font-medium text-foreground">
                {captureTarget === 'estate' ? 'Save to Estate Knowledge' : 'Save to Firm Knowledge'}
              </p>
              {captureTarget === 'estate' && captureFolders.length === 0 ? (
                <p className="text-xs text-muted">No estate or property folder exists yet — pick any firm folder below, or create one in Advanced controls.</p>
              ) : null}
              <div className="grid gap-2 sm:grid-cols-2">
                <Select
                  label="Folder"
                  value={itemFolderId}
                  onChange={(e) => setItemFolderId(e.target.value)}
                  options={[
                    { value: '', label: 'Pick a folder…' },
                    ...captureFolders.map((f: any) => ({ value: String(f._id), label: `${f.isSystem ? '📦 ' : '🏢 '}${f.name}` })),
                  ]}
                />
                <Select
                  label="Authority"
                  value={itemAuthority}
                  onChange={(e) => setItemAuthority(e.target.value)}
                  options={SOURCE_AUTHORITY_LEVELS.map((l) => ({ value: l.key, label: `${l.rank} — ${l.label}` }))}
                />
                <Input label="Title" value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} />
                <Input label="Citation (optional)" value={itemCitation} onChange={(e) => setItemCitation(e.target.value)} />
                <Input label="Jurisdiction (NG, NG-LA, all)" value={itemJurisdiction} onChange={(e) => setItemJurisdiction(e.target.value)} />
                <Input label="Tags (comma-separated, optional)" value={itemTags} onChange={(e) => setItemTags(e.target.value)} />
                <Input label="Source URL (optional)" value={itemSourceUrl} onChange={(e) => setItemSourceUrl(e.target.value)} />
                <Input label="Summary (one sentence, optional)" value={itemSummary} onChange={(e) => setItemSummary(e.target.value)} />
              </div>
              <Textarea
                label="Content — what the assistant should know"
                value={itemContent}
                onChange={(e) => setItemContent(e.target.value)}
                className="min-h-24"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {isAdmin ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setItemApproveNow((v) => !v)}
                    aria-pressed={itemApproveNow}
                  >
                    {itemApproveNow ? '☑' : '☐'} Approve immediately
                  </Button>
                ) : (
                  <p className="text-xs text-muted">Non-admin saves create a draft for admin approval.</p>
                )}
                <Button
                  type="button"
                  variant="primary"
                  loading={busy === 'create-item'}
                  disabled={!itemFolderId || !itemTitle.trim() || !itemContent.trim()}
                  onClick={() => guard('create-item', async () => {
                    await createItem({
                      folderId: itemFolderId as any,
                      title: itemTitle,
                      summary: itemSummary || undefined,
                      content: itemContent,
                      authority: itemAuthority,
                      citation: itemCitation || undefined,
                      sourceUrl: itemSourceUrl || undefined,
                      jurisdiction: itemJurisdiction || undefined,
                      tags: itemTags ? itemTags.split(',').map((t) => t.trim()).filter(Boolean) : undefined,
                      sourceType: 'manual',
                      approveImmediately: isAdmin ? itemApproveNow : undefined,
                      ...sessionArgs,
                    });
                    setItemTitle(''); setItemSummary(''); setItemContent(''); setItemCitation(''); setItemSourceUrl(''); setItemTags('');
                  }, captureTarget === 'estate' ? 'Saved to estate knowledge.' : 'Saved to firm knowledge.')}
                >
                  Save knowledge item
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Approval queue + recent items — the existing surface, kept. */}
        <div className="grid gap-2">
          <p className="text-sm font-medium text-foreground">
            Approvals &amp; recent items
            {knowledge ? <span className="ml-2 text-xs text-muted">{pendingApprovals} awaiting approval</span> : null}
          </p>
          {knowledge === undefined ? (
            <p className="text-sm text-muted">Loading knowledge…</p>
          ) : knowledge.recentItems.length === 0 ? (
            <p className="text-sm text-muted">No knowledge items yet — use Save to Firm Knowledge above; approved items are what ALOA/ARIA actually read.</p>
          ) : (
            <ul className="divide-y divide-border">
              {knowledge.recentItems.map((item) => (
                <li key={item.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {item.title}
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted">v{item.version}</span>
                      {item.conflict ? <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">conflict</span> : null}
                    </p>
                    <p className="text-xs text-muted">Authority rank {item.authorityRank} · {item.jurisdiction} · {item.status}</p>
                  </div>
                  {item.status === 'draft' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      loading={busy === `approve-${item.id}`}
                      onClick={() => guard(`approve-${item.id}`, async () => { await approveItem({ itemId: item.id as any, ...sessionArgs }); }, 'Knowledge item approved.')}
                    >
                      Approve
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ── 4. Advanced controls — collapsed by default ─────────────── */}
      <section className="space-y-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">Advanced controls</h3>
          <p className="text-sm text-muted">Technical and administrative settings. Leave collapsed unless you administer the system.</p>
        </div>

        <Accordion
          title="What this handles"
          lede="How PracticePro selects capabilities and keeps knowledge permission-aware."
        >
          <p className="text-sm text-muted">
            Skills are selected per turn from the registry, filtered by product, lifecycle status, the agent's bindings, the firm's enable/disable choice and the
            task at hand. Knowledge retrieval is scoped to your firm and jurisdiction, and institutional knowledge requires approval. Automatic indexing never
            silently promotes a document or an AI draft into authoritative guidance.
          </p>
        </Accordion>

        <Accordion
          title="How capabilities are selected"
          lede="The agent directory and each agent's firm-level enable state."
        >
          {agents === undefined ? (
            <p className="text-sm text-muted">Loading agents…</p>
          ) : agents.length === 0 ? (
            <p className="text-sm text-muted">The directory has not been initialised yet. Use “Initialise agent directory” in Registry and permissions.</p>
          ) : (
            <ul className="divide-y divide-border">
              {agents.map((agent) => (
                <li key={agent.agentKey} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{agent.name} <span className="ml-1 text-xs text-muted">({agent.product})</span></p>
                    <p className="text-xs text-muted">{agent.purpose}</p>
                    <p className="mt-1 text-xs text-muted">Model: {agent.model} · Audit findings: {(agent.auditWeaknesses ?? []).length}</p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === `agent-${agent.agentKey}`}
                    onClick={() => guard(`agent-${agent.agentKey}`, async () => {
                      await setAgentStatus({ agentKey: agent.agentKey, status: agent.status === 'disabled' ? 'active' : 'disabled', ...sessionArgs });
                    }, agent.status === 'disabled' ? `${agent.name} enabled for this firm.` : `${agent.name} disabled for this firm.`)}
                  >
                    {agent.status === 'disabled' ? 'Enable' : 'Disable'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Accordion>

        <Accordion
          title="Knowledge sources and indexing"
          lede="Folders, metadata inheritance and the firm's capture path."
        >
          {knowledge === undefined ? (
            <p className="text-sm text-muted">Loading knowledge…</p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {knowledge.systemFolders} system folders · {knowledge.folders - knowledge.systemFolders} firm folders · {knowledge.openConflicts} unresolved source conflicts
              </p>
              {folders !== undefined && folders.length > 0 && (
                <ul className="grid gap-1 sm:grid-cols-2">
                  {folders.map((f) => (
                    <li key={f._id} className="flex items-baseline justify-between gap-2 rounded-lg bg-background px-3 py-1.5 text-xs">
                      <span className="truncate text-foreground">{f.isSystem ? '📦 ' : '🏢 '}{f.name}</span>
                      <span className="shrink-0 text-muted">{f.itemCount} item{f.itemCount === 1 ? '' : 's'} · floor {f.effective?.authorityFloor ?? '—'}</span>
                    </li>
                  ))}
                </ul>
              )}

              {/* PHASE A: CREATE FOLDER — firm folders for estate-specific or
                  practice-specific groupings; system folders stay read-only. */}
              <div className="grid gap-2 border-t border-border pt-3">
                <p className="text-sm font-medium text-foreground">Create folder</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input label="Key (lowercase-with-dashes)" value={folderKey} onChange={(e) => setFolderKey(e.target.value)} />
                  <Input label="Name" value={folderName} onChange={(e) => setFolderName(e.target.value)} />
                  <Select
                    label="Class"
                    value={folderClass}
                    onChange={(e) => setFolderClass(e.target.value)}
                    options={FOLDER_CLASSES.map((c) => ({ value: c.key, label: c.label }))}
                  />
                  <Select
                    label="Parent (optional)"
                    value={folderParentId}
                    onChange={(e) => setFolderParentId(e.target.value)}
                    options={[
                      { value: '', label: 'No parent' },
                      ...(folders ?? []).filter((f) => !f.isSystem).map((f) => ({ value: String(f._id), label: f.name })),
                    ]}
                  />
                  <Input label="Jurisdiction (NG default)" value={folderJurisdiction} onChange={(e) => setFolderJurisdiction(e.target.value)} />
                  <Input label="Description (optional)" value={folderDescription} onChange={(e) => setFolderDescription(e.target.value)} />
                </div>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === 'create-folder'}
                    disabled={!folderKey.trim() || !folderName.trim()}
                    onClick={() => guard('create-folder', async () => {
                      await createFolder({
                        key: folderKey,
                        name: folderName,
                        folderClass,
                        parentId: folderParentId ? (folderParentId as any) : undefined,
                        jurisdiction: folderJurisdiction || undefined,
                        description: folderDescription || undefined,
                        ...sessionArgs,
                      });
                      setFolderKey(''); setFolderName(''); setFolderDescription('');
                    }, 'Folder created.')}
                  >
                    Create folder
                  </Button>
                </div>
              </div>
            </>
          )}
        </Accordion>

        <Accordion
          title="AI providers and engines"
          lede="Providers, model ladders and API keys are configured in AI Settings."
        >
          <p className="text-sm text-muted">
            This panel does not duplicate provider configuration. Open <span className="font-medium text-foreground">Settings → AI Settings</span> for the legal
            knowledge engine index status, provider keys and model ladders.
          </p>
        </Accordion>

        <Accordion
          title="Registry and permissions"
          lede="Initialise or refresh the agent and skill registries from this build."
        >
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="primary"
              loading={busy === 'seed'}
              onClick={() => guard('seed', async () => { await seedDirectory({ ...sessionArgs }); }, needsSeed ? 'Agent directory initialised.' : 'Agent directory refreshed from the registry.')}
            >
              {needsSeed ? 'Initialise agent directory' : 'Refresh agent directory'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'seed-skills'}
              onClick={() => guard('seed-skills', async () => {
                const result = await seedSkills({ ...sessionArgs });
                setNotice(`Skill registry ${needsSkillSeed ? 'initialised' : 'refreshed'}: ${result?.skillsUpserted ?? 0} skill(s) upserted${result?.skillsRetired ? `, ${result.skillsRetired} retired` : ''}.`);
              })}
            >
              {needsSkillSeed ? 'Initialise skill registry' : 'Refresh skill registry'}
            </Button>
          </div>
          <p className="text-xs text-muted">
            Seeding is idempotent and admin-only. Skills removed from this build are retired to “deprecated”, never silently deleted.
          </p>
        </Accordion>

        <Accordion
          title="Lagos Civil Procedure Sources & Monitoring"
          lede="Authoritative source registry, verification/approval state machine, and weekly/monthly currency monitoring."
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              Only verified tier 1–3 instruments may become ACTIVE. Detected updates await human legal review.
            </p>
            <Button
              type="button"
              variant="secondary"
              loading={busy === 'seed-lagos-sources'}
              onClick={() => guard('seed-lagos-sources', async () => {
                const res = await seedLagosSources({ ...sessionArgs });
                setNotice(`Lagos priority sources: ${res?.inserted ?? 0} inserted, ${res?.skipped ?? 0} already present.`);
              })}
            >
              Seed Lagos priority sources
            </Button>
          </div>
          {Array.isArray(lagosSources) && lagosSources.length > 0 ? (
            <div className="space-y-2">
              {lagosSources.map((src: any) => (
                <div key={src.sourceId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-medium text-foreground">{src.instrumentTitle}</div>
                    <div className="text-muted">
                      Tier {src.hierarchyLevel} · {src.jurisdiction} · {src.approvalStatus} · {src.verificationStatus}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {src.approvalStatus === 'DETECTED' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => guard(`review-${src.sourceId}`, async () => {
                          await transitionLagosSource({ sourceId: src.sourceId, nextState: 'UNDER_REVIEW', ...sessionArgs });
                        }, `Marked ${src.sourceId} UNDER_REVIEW.`)}
                      >
                        Start review
                      </Button>
                    ) : null}
                    {src.approvalStatus === 'UNDER_REVIEW' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => guard(`verify-${src.sourceId}`, async () => {
                          await transitionLagosSource({
                            sourceId: src.sourceId,
                            nextState: 'VERIFIED_PENDING_APPROVAL',
                            verificationStatus: 'verified_official',
                            ...sessionArgs,
                          });
                        }, `Verified ${src.sourceId} pending final approval.`)}
                      >
                        Verify official
                      </Button>
                    ) : null}
                    {src.approvalStatus === 'VERIFIED_PENDING_APPROVAL' ? (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => guard(`activate-${src.sourceId}`, async () => {
                          await transitionLagosSource({
                            sourceId: src.sourceId,
                            nextState: 'ACTIVE',
                            verificationStatus: 'verified_official',
                            ...sessionArgs,
                          });
                        }, `Activated ${src.sourceId}.`)}
                      >
                        Approve & Activate
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted">No Lagos source records seeded yet.</p>
          )}
          {Array.isArray(lagosMonitorRuns) && lagosMonitorRuns.length > 0 ? (
            <div className="space-y-1 border-t border-border pt-2 text-xs text-muted">
              <div className="font-medium text-foreground">Recent source monitoring runs</div>
              {lagosMonitorRuns.map((run: any) => (
                <div key={run.runKey}>
                  {run.runType} ({run.runKey}): {run.summary}
                </div>
              ))}
            </div>
          ) : null}
        </Accordion>

        <Accordion
          title="Quality checks and evaluations"
          lede="Run the real drafting pipeline, review QC results and manage improvement proposals."
        >
          <div className="grid gap-3 lg:grid-cols-3">
            <Select
              label="Product"
              value={product}
              onChange={(e) => setProduct(e.target.value as typeof product)}
              options={PRODUCT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            />
            <Select
              label="Document category (optional — otherwise classified automatically)"
              value={category}
              onChange={(e) => setCategory(e.target.value as typeof category)}
              options={[{ value: '', label: 'Auto-classify' }, ...DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))]}
            />
            <div className="text-sm">
              <span className="text-muted">Pipeline stages</span>
              <p className="mt-1 text-xs leading-6 text-muted">Task understanding → Classification → Knowledge retrieval → Planning → Draft generation → Quality review → Finalisation</p>
            </div>
          </div>
          <Textarea
            label="Drafting instruction"
            placeholder="Drafting instruction, e.g. Draft an affidavit of service for the court bailiff in Adeyemi v. State"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="min-h-24"
          />
          <Button
            type="button"
            variant="primary"
            loading={busy === 'pipeline'}
            disabled={instructions.trim().length < 10}
            onClick={() => guard('pipeline', async () => {
              const result = await runPipeline({
                task: { instructions: instructions.trim(), product, documentCategory: category || null },
                ...sessionArgs,
              });
              setPipeline(result as PipelineResult & { executionId?: string });
            })}
          >
            Run pipeline
          </Button>

          {pipeline ? (
            <div className="space-y-3 rounded-2xl bg-muted/30 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-foreground">Status: {pipeline.status}</span>
                {pipeline.classification ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{CATEGORY_LABELS[pipeline.classification.category]}{pipeline.classification.subType ? ` · ${pipeline.classification.subType}` : ''}</span> : null}
                {pipeline.evaluation ? (
                  <span className={`rounded-full px-2 py-0.5 text-xs ${pipeline.evaluation.passed ? 'bg-emerald-500/10 text-emerald-700' : 'bg-destructive/10 text-destructive'}`}>
                    QC {pipeline.evaluation.score}/100 · {pipeline.evaluation.passed ? 'passed' : 'revision required'}
                  </span>
                ) : null}
                {pipeline.executionId ? <span className="text-xs text-muted">execution {pipeline.executionId.slice(0, 12)}…</span> : null}
              </div>
              <ol className="grid gap-1 text-xs text-muted sm:grid-cols-2">
                {pipeline.stages.map((s) => (
                  <li key={s.stage} className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-1.5">
                    <span>{s.stage.replace(/_/g, ' ')}</span>
                    <span className={s.status === 'completed' ? 'text-emerald-700' : s.status === 'skipped' ? 'text-muted' : 'text-destructive'}>{s.status}</span>
                  </li>
                ))}
              </ol>
              {pipeline.evaluation && !pipeline.evaluation.passed ? (
                <div className="text-sm text-destructive">{pipeline.evaluation.summary}</div>
              ) : null}
              {pipeline.error ? <div className="text-sm text-destructive">{pipeline.error}</div> : null}
              {pipeline.draft ? (
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-foreground">Draft output (shown as text — not rendered)</summary>
                  <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-background p-3 text-xs text-foreground">{pipeline.draft}</pre>
                </details>
              ) : null}
            </div>
          ) : null}

          <div className="border-t border-border pt-3">
            <p className="text-sm font-medium text-foreground">Improvement proposals</p>
            <ul className="mt-1 divide-y divide-border">
              {proposals === undefined || proposals.length === 0 ? (
                <li className="py-2 text-sm text-muted">No proposals yet. Capture recurring weaknesses from feedback and QC findings, then propose a change for review.</li>
              ) : proposals.map((p) => (
                <li key={p._id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {p.title}
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted">{p.status.replace('_', ' ')}</span>
                      {p.agentKey ? <span className="ml-2 text-xs text-muted">{p.agentKey}</span> : null}
                    </p>
                    <p className="text-xs text-muted">{p.problem}</p>
                    {p.regressionResult ? (
                      <p className="text-xs text-muted">
                        Regression: {p.regressionResult.ran ? `avg ${p.regressionResult.before} → ${p.regressionResult.after}, ${p.regressionResult.regressions.length} regressions` : 'not run (no prior executions)'}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {p.status === 'proposed' ? (
                      <Button type="button" variant="secondary" loading={busy === `review-${p._id}`} onClick={() => guard(`review-${p._id}`, async () => { await startReview({ proposalId: p._id, ...sessionArgs }); }, 'Proposal moved to review.')}>Start review</Button>
                    ) : null}
                    {(p.status === 'proposed' || p.status === 'under_review') ? (
                      <>
                        <Button type="button" variant="primary" loading={busy === `approve-${p._id}`} onClick={() => guard(`approve-${p._id}`, async () => { await approveProposal({ proposalId: p._id, ...sessionArgs }); }, 'Proposal approved and applied.')}>Approve</Button>
                        <Button type="button" variant="secondary" loading={busy === `reject-${p._id}`} onClick={() => guard(`reject-${p._id}`, async () => { await rejectProposal({ proposalId: p._id, reviewNote: 'Rejected from the agent dashboard.', ...sessionArgs }); }, 'Proposal rejected.')}>Reject</Button>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            <div className="grid gap-2 border-t border-border pt-3">
              <Input label="Proposal title" value={proposalTitle} onChange={(e) => setProposalTitle(e.target.value)} />
              <Input label="Problem (the recurring weakness)" value={proposalProblem} onChange={(e) => setProposalProblem(e.target.value)} />
              <Textarea label="Proposed change" value={proposalText} onChange={(e) => setProposalText(e.target.value)} className="min-h-16" />
              <Button
                type="button"
                variant="secondary"
                loading={busy === 'create-proposal'}
                disabled={!proposalTitle.trim() || !proposalProblem.trim() || !proposalText.trim()}
                onClick={() => guard('create-proposal', async () => {
                  await createProposal({ title: proposalTitle, problem: proposalProblem, proposal: proposalText, agentKey: 'drafting', ...sessionArgs });
                  setProposalTitle(''); setProposalProblem(''); setProposalText('');
                }, 'Proposal created.')}
              >
                Create proposal
              </Button>
            </div>
          </div>
        </Accordion>

        <Accordion
          title="System diagnostics"
          lede="Runs, outcomes, QC results and feedback counts for this firm."
        >
          {dashboard === undefined ? (
            <p className="text-sm text-muted">Loading diagnostics…</p>
          ) : (
            <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-muted">Runs in 30 days</dt>
                <dd className="font-medium text-foreground">
                  {dashboard.executions.last30Days}
                  {Object.keys(dashboard.executions.byStatus).length
                    ? <span className="ml-1 text-muted">({Object.entries(dashboard.executions.byStatus).map(([k, v]) => `${v} ${k}`).join(' · ')})</span>
                    : null}
                </dd>
              </div>
              <div>
                <dt className="text-muted">QC evaluations</dt>
                <dd className="font-medium text-foreground">
                  {dashboard.quality.evaluations30Days}
                  {dashboard.quality.avgScore !== null ? <span className="ml-1 text-muted">avg {dashboard.quality.avgScore}/100 · {dashboard.quality.passRate ?? 0}% pass</span> : null}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Skills used in 30 days</dt>
                <dd className="font-medium text-foreground">{skillUsage?.totals.turnsWithSkills ?? '—'} turns</dd>
              </div>
              <div>
                <dt className="text-muted">Proposals</dt>
                <dd className="font-medium text-foreground">
                  {(dashboard.proposals.proposed ?? 0) + (dashboard.proposals.under_review ?? 0)} awaiting review
                </dd>
              </div>
            </dl>
          )}
        </Accordion>
      </section>
    </div>
  );
}
