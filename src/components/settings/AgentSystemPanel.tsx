import { useState, type ReactNode } from 'react';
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
 * AgentSystemPanel — Phase 6 dashboard for the Agent & Knowledge System.
 *
 * Admin-only. Surfaces the five layers in one place:
 *   Layer 1  agent directory (registry + per-firm enable/disable)
 *   Layer 2  knowledge dashboard (folders, items, conflicts)
 *   Layer 3  pipeline test runner (runs the real 7-stage drafting pipeline,
 *            AST engine path or prose path)
 *   Layer 4  QC results (score, pass/fail, failed checks)
 *   Layer 5  improvement proposals (Proposed → Under review → Approved/Rejected)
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
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground">{value ?? '—'}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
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
  // PHASE A (ALOA audit §10 — population path): the firm's folders, so an
  // admin can file new knowledge where the agents actually read it.
  const folders = useQuery(api.knowledgeSystem.listFolders, sessionArgs);

  const seedDirectory = useMutation(api.agentDirectory.seedAgentDirectory);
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

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Agents &amp; Knowledge</h2>
          <p className="text-sm text-muted-foreground">Agent directory, knowledge folders, drafting quality and continuous improvement for your firm.</p>
        </div>
        <Button
          type="button"
          variant="primary"
          loading={busy === 'seed'}
          onClick={() => guard('seed', async () => { await seedDirectory({ ...sessionArgs }); }, needsSeed ? 'Agent directory initialised.' : 'Agent directory refreshed from the registry.')}
        >
          {needsSeed ? 'Initialise agent directory' : 'Refresh agent directory'}
        </Button>
      </div>

      {notice ? (
        <div className="rounded-2xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground" role="status">{notice}</div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Agents" value={dashboard?.agents.total} hint={dashboard ? `${dashboard.agents.disabled} disabled for this firm` : undefined} />
        <Stat label="Knowledge items" value={dashboard?.knowledge.total} hint={dashboard ? `${dashboard.knowledge.approved} approved · ${dashboard.knowledge.draft} draft` : undefined} />
        <Stat label="Open conflicts" value={dashboard?.knowledge.openConflicts} hint={dashboard ? `${dashboard.knowledge.weakSources} weak sources approved` : undefined} />
        <Stat label="Runs (30 days)" value={dashboard?.executions.last30Days} hint={dashboard ? `${dashboard.executions.byStatus.failed ?? 0} failed` : undefined} />
        <Stat label="Avg QC score" value={dashboard?.quality.avgScore} hint={dashboard ? `${dashboard.quality.passRate ?? 0}% pass rate` : undefined} />
        <Stat label="Proposals" value={(dashboard?.proposals.proposed ?? 0) + (dashboard?.proposals.under_review ?? 0)} hint="awaiting review" />
      </div>

      <Card title="Agent directory">
        {agents === undefined ? (
          <p className="text-sm text-muted-foreground">Loading agents…</p>
        ) : agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">The directory has not been initialised yet. Click “Initialise agent directory” to register the agents that exist in this build.</p>
        ) : (
          <ul className="divide-y divide-border">
            {agents.map((agent) => (
              <li key={agent.agentKey} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{agent.name} <span className="ml-1 text-xs text-muted-foreground">({agent.product})</span></p>
                  <p className="text-xs text-muted-foreground">{agent.purpose}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Model: {agent.model} · Audit findings: {(agent.auditWeaknesses ?? []).length}</p>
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
      </Card>

      <Card
        title="Skill registry"
        actions={(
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
        )}
      >
        {skills === undefined ? (
          <p className="text-sm text-muted-foreground">Loading skills…</p>
        ) : skills.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            The skill registry has not been initialised yet. Click “Initialise skill registry” to register the skills this build ships with (drafting, compliance, citation verification, matter intelligence). Chat works normally without it.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Registered capabilities your assistants may activate per turn — procedures load only when the conversation matches (experimental skills never load in chat; disable any skill for this firm to stop it activating).
            </p>
            <ul className="divide-y divide-border">
              {skills.map((skill) => (
                <li key={skill.skillKey} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {skill.name}{' '}
                      <span className="ml-1 text-xs text-muted-foreground">({skill.skillKey} · v{skill.version} · {skill.lifecycleStatus})</span>
                    </p>
                    <p className="text-xs text-muted-foreground">{skill.description}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {skill.domain} · {skill.product} · {skill.jurisdiction} · bound to: {skill.agents?.length ? skill.agents.join(', ') : 'no agent'}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Activates on: {skill.activation?.triggers?.length ? skill.activation.triggers.slice(0, 5).join(', ') : 'task type only'}
                    </p>
                  </div>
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
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Card title="Knowledge base">
        {knowledge === undefined ? (
          <p className="text-sm text-muted-foreground">Loading knowledge…</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {knowledge.systemFolders} system folders · {knowledge.folders - knowledge.systemFolders} firm folders · {knowledge.openConflicts} unresolved source conflicts
            </p>

            {/* PHASE A (ALOA audit §10 — population path): the firm's
                folders, visible so an admin can see WHERE agents read from
                and how many items each folder holds. */}
            {folders !== undefined && folders.length > 0 && (
              <ul className="grid gap-1 sm:grid-cols-2">
                {folders.map((f) => (
                  <li key={f._id} className="flex items-baseline justify-between gap-2 rounded-lg bg-background px-3 py-1.5 text-xs">
                    <span className="truncate text-foreground">{f.isSystem ? '📦 ' : '🏢 '}{f.name}</span>
                    <span className="shrink-0 text-muted-foreground">{f.itemCount} item{f.itemCount === 1 ? '' : 's'} · floor {f.effective?.authorityFloor ?? '—'}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* PHASE A: ADD KNOWLEDGE — until now no surface could create an
                item (zero createKnowledgeItem callers repo-wide), so the
                wired knowledge injection had nothing firm-specific to read.
                Drafts queue for approval; admins may approve immediately
                (the server re-checks the role). */}
            <div className="grid gap-2 border-t border-border pt-3">
              <p className="text-sm font-medium text-foreground">Add knowledge</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select
                  label="Folder"
                  value={itemFolderId}
                  onChange={(e) => setItemFolderId(e.target.value)}
                  options={[
                    { value: '', label: 'Pick a folder…' },
                    ...(folders ?? []).map((f) => ({ value: String(f._id), label: `${f.isSystem ? '📦 ' : '🏢 '}${f.name}` })),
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
                  <p className="text-xs text-muted-foreground">Non-admin saves create a draft for admin approval.</p>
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
                  }, 'Knowledge item saved.')}
                >
                  Save knowledge item
                </Button>
              </div>
            </div>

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

            {knowledge.recentItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">No knowledge items yet — add the first one above; approved items are what ALOA/ARIA actually read.</p>
            ) : (
              <ul className="divide-y divide-border">
                {knowledge.recentItems.map((item) => (
                  <li key={item.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {item.title}
                        <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">v{item.version}</span>
                        {item.conflict ? <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">conflict</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">Authority rank {item.authorityRank} · {item.jurisdiction} · {item.status}</p>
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
          </>
        )}
      </Card>

      <Card title="Drafting pipeline — test run" actions={<span className="text-xs text-muted-foreground">Runs the real 7-stage pipeline and records the execution + QC evaluation</span>}>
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
            <span className="text-muted-foreground">Pipeline stages</span>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">Task understanding → Classification → Knowledge retrieval → Planning → Draft generation → Quality review → Finalisation</p>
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
              {pipeline.executionId ? <span className="text-xs text-muted-foreground">execution {pipeline.executionId.slice(0, 12)}…</span> : null}
            </div>
            <ol className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {pipeline.stages.map((s) => (
                <li key={s.stage} className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-1.5">
                  <span>{s.stage.replace(/_/g, ' ')}</span>
                  <span className={s.status === 'completed' ? 'text-emerald-700' : s.status === 'skipped' ? 'text-muted-foreground' : 'text-destructive'}>{s.status}</span>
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
      </Card>

      <Card title="Improvement proposals">
        <ul className="divide-y divide-border">
          {proposals === undefined || proposals.length === 0 ? (
            <li className="py-2 text-sm text-muted-foreground">No proposals yet. Capture recurring weaknesses from feedback and QC findings, then propose a change for review.</li>
          ) : proposals.map((p) => (
            <li key={p._id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {p.title}
                  <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{p.status.replace('_', ' ')}</span>
                  {p.agentKey ? <span className="ml-2 text-xs text-muted-foreground">{p.agentKey}</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">{p.problem}</p>
                {p.regressionResult ? (
                  <p className="text-xs text-muted-foreground">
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
      </Card>
    </div>
  );
}
