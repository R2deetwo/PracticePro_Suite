/**
 * OperationsCadenceView — the Atrium estate operations workspace.
 *
 * REBUILT 2026-12-16 (owner direction). The previous version opened with four
 * cards of explanation — a lens explainer, the operating-model essay, a CSO
 * reporting paragraph, the PM/FM duty matrix and a notification routing grid —
 * and only then reached the cadence checklists. The owner's verdict: "I don't
 * understand it and I am certain every other person will not understand it …
 * why do we have to have all that explanation at the top of the page."
 *
 * So the page is now built around the work, in this order:
 *
 *   1. THE WORK — the estate's recurring duties, shortest cycle first, each
 *      item tickable for the current period (a tick clears when the period
 *      rolls over: cycleStart() in utils/operationsCadence.ts) and each one
 *      convertible into a real task with one tap.
 *   2. THE SPLIT — one slim row: does this estate run with two leads (PM + FM)
 *      or one operator covering both? Still audited, no longer an essay.
 *   3. YOUR PEOPLE — the estate's assigned PM / FM / CSO contacts, one tap
 *      to call or WhatsApp (owner brief §2.2, the internal side).
 *   4. THE ESTATE'S OWN ROUTINES — custom recurring templates the leads
 *      create when the built-in checks don't cover an estate-specific duty
 *      (owner brief §1.1). They appear in the cadence like any other item.
 *   5. THE REFERENCE — who does what and how alerts travel, collapsed below
 *      the work in plain words.
 *
 * TASKS FROM THE CADENCE (owner brief §1.2–§1.4):
 *   • every created task carries the EXACT period window in its title,
 *     description and due date ("Week of 14–20 Dec", due 2026-12-20);
 *   • the assignee picker is scoped to internal staff only — operational
 *     work is never assigned to clients or residents;
 *   • once a task exists for the item's CURRENT period, the row reads
 *     "Task active" and leaves the due queue (no duplicates); when that
 *     task is completed anywhere in the app, the period is satisfied and
 *     the next occurrence appears with fresh dates (read-time join in
 *     estateOperations.getEstateCadenceState — one clock, no cron).
 *
 * Content + the cadence clock live in src/utils/operationsCadence.ts; this
 * file is layout and interaction only.
 *
 * Product scope: deep estate operations belong to ATRIUM (and Komplete's
 * property bridge). Standalone Vega never sees this view (route guard +
 * sidebar gate). Design tokens: CARD_ELEVATED, BORDER_STANDARD, primary-*,
 * true OLED dark mode via the zinc dark pairs.
 */
import React, { useMemo, useState, useCallback } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import {
    Briefcase, Wrench, ShieldCheck, Plus, Check, Info,
    Phone, MessageCircle, Pencil, Trash2, X, Users,
} from 'lucide-react';

import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { Button, Select, Input, Textarea } from '../ui';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { DisclosureGroup } from '../ui/DisclosureGroup';
import { FilterChipBar } from '../ui/FilterChipBar';
import { CARD_ELEVATED, BORDER_STANDARD } from '../../utils/designTokens';
import { normaliseNgPhone, isValidNgPhone, formatNgPhoneE164 } from '../../utils/ngPhone';
import { whatsappShareUrl } from '../../utils/whatsappShare';
import { useEstates } from './estateOps/useEstates';
import {
    CADENCE,
    CYCLE_ORDER,
    DOMAIN_LABELS,
    type CadenceItem,
    type CadenceKey,
    type CadenceProgressEntry,
    type CadenceTemplate,
    type CadenceDispatch,
    type Domain,
    type Lens,
    cadenceProgressKey,
    cadenceRowState,
    cycleItems,
    cycleProgress,
    currentPeriodStarts,
    isDoneInCycle,
    itemVisible,
    lensCounts,
    periodWindow,
} from '../../utils/operationsCadence';

const DOMAIN_ICONS: Record<Domain, React.ReactNode> = {
    pm: <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />,
    fm: <Wrench className="w-3.5 h-3.5" aria-hidden="true" />,
    shared: <Check className="w-3.5 h-3.5" aria-hidden="true" />,
    cso: <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />,
};

const MODEL_COPY: Record<'shared' | 'merged', { label: string; hint: string }> = {
    shared: {
        label: 'Two leads',
        hint: 'The property manager and the facilities manager each own their area, with equal standing.',
    },
    merged: {
        label: 'One operator',
        hint: 'One person or team covers both roles — common on smaller estates.',
    },
};

/** The estate's operational role-holders — labels + who residents contact. */
const OPERATIONAL_ROLE_LABELS: Record<string, { label: string; hint: string }> = {
    pm: { label: 'Property Manager', hint: 'Rent, service charge, leases and tenancy matters' },
    fm: { label: 'Facilities Manager', hint: 'Power, water, plumbing, generator and maintenance issues' },
    cso: { label: 'Chief Security Officer', hint: 'Access, visitors and security emergencies' },
    gatehouse: { label: 'Gatehouse', hint: 'Visitor access and gate queries' },
    maintenance: { label: 'Maintenance Lead', hint: 'Repairs, faults and estate upkeep' },
};

const CYCLE_SELECT_OPTIONS: { value: CadenceKey; label: string }[] = [
    { value: 'weekly', label: 'Weekly' },
    { value: 'monthly', label: 'Monthly' },
    { value: 'quarterly', label: 'Quarterly' },
    { value: 'annual', label: 'Annual' },
];

const DOMAIN_SELECT_OPTIONS: { value: Domain; label: string }[] = [
    { value: 'pm', label: 'Property Manager (PM)' },
    { value: 'fm', label: 'Facilities Manager (FM)' },
    { value: 'cso', label: 'Security (CSO)' },
    { value: 'shared', label: 'Shared' },
];

/** wa.me deep link for a stored phone — through the ONE shared builder
 *  (src/utils/whatsappShare.ts owns the Nigerian normalisation; the
 *  wa.me handoff audit bans inline builders everywhere else). */
function waLink(phone: string | null | undefined): string | null {
    if (!phone) return null;
    const e164 = formatNgPhoneE164(normaliseNgPhone(phone));
    return e164 ? whatsappShareUrl(phone, '') : null;
}

function telLink(phone: string | null | undefined): string | null {
    if (!phone) return null;
    const digits = phone.replace(/\D/g, '');
    return digits.length >= 7 ? `tel:${digits}` : null;
}

// ─── Component ───────────────────────────────────────────────────────────
// COMMAND CENTRE PHASE 2 (estate-ops audit §7.2 B, 2026-12-17): the view is
// lifted wholesale into the Command Centre's Inspections & Facilities pane —
// the cadence content itself is preserved verbatim. The shell may CONTROL
// the estate selection via `controlledEstateId` (an estate _id); when
// provided, this view uses it and hides its own picker. Uncontrolled mount
// (the direct route) behaves exactly as before.
const OperationsCadenceView: React.FC<{
    controlledEstateId?: string;
    hidePicker?: boolean;
}> = ({ controlledEstateId, hidePicker }) => {
    const { currentUser, bearerToken } = useAuth();
    const { coreState } = useCoreState();
    const { openModal, addToast, navigateTo } = useUI();

    const firmId = currentUser?.firmId || '';
    const sessionToken = bearerToken ?? undefined;
    const userEmail = currentUser?.email;

    // ── Estate picker: the ONE shared address-keyed derivation (lifted into
    //    estateOps/useEstates per audit §7.1 — the memo was duplicated in
    //    two files). Controlled by the Command Centre when mounted as a pane.
    const { estates, estateId, setEstateId } = useEstates();
    const firstEstateId = estates.length > 0 ? estates[0].id : '';
    const activeEstateId = controlledEstateId || estateId || firstEstateId;
    const selectedEstate = estates.find(e => e.id === activeEstateId) || null;

    // ── Per-estate operations settings (model, retention, checklist ticks).
    const opsSettings = useQuery(
        api.estateOperations.getEstateOperationsSettings,
        firmId && activeEstateId
            ? { firmId, propertyId: activeEstateId, userEmail, sessionToken }
            : 'skip',
    );
    const operatingModel: 'shared' | 'merged' =
        opsSettings?.operatingModel === 'merged' ? 'merged' : 'shared';
    const savedProgress: CadenceProgressEntry[] = opsSettings?.cadenceProgress ?? [];

    // ── The estate's own routines + the current-period dispatches (tasks).
    const periodStarts = useMemo(() => currentPeriodStarts(), []);
    const cadenceState = useQuery(
        api.estateOperations.getEstateCadenceState,
        firmId && activeEstateId
            ? { firmId, propertyId: activeEstateId, periodStarts, userEmail, sessionToken }
            : 'skip',
    );
    const templates: CadenceTemplate[] = cadenceState?.templates ?? [];
    const dispatches: CadenceDispatch[] = cadenceState?.dispatches ?? [];

    // ── The estate's assigned PM / FM / CSO contacts (owner brief §2.2).
    const operationalContacts = useQuery(
        api.estateOperations.getEstateOperationalContacts,
        firmId && activeEstateId
            ? { firmId, propertyId: activeEstateId, userEmail, sessionToken }
            : 'skip',
    );

    const saveModel = useMutation(api.estateOperations.saveEstateOperatingModel);
    const saveRole = useMutation(api.estateOperations.setOperationalRole);
    const markItem = useMutation(api.estateOperations.setCadenceItemDone);
    const saveTemplate = useMutation(api.estateOperations.saveEstateCadenceTemplate);
    const deleteTemplate = useMutation(api.estateOperations.deleteEstateCadenceTemplate);
    const [savingModel, setSavingModel] = useState(false);

    // Optimistic ticks: a checkbox must respond on the tap, not on the round
    // trip. The query result replaces this the moment Convex syncs.
    const [pendingTicks, setPendingTicks] = useState<Record<string, boolean>>({});

    const progressFor = useCallback((cycle: CadenceKey, item: CadenceItem): boolean => {
        const key = cadenceProgressKey(cycle, item.title);
        if (key in pendingTicks) return pendingTicks[key];
        const entry = savedProgress.find(p => p.key === key);
        return isDoneInCycle(entry, cycle);
    }, [pendingTicks, savedProgress]);

    const handleToggle = (cycle: CadenceKey, item: CadenceItem) => {
        if (!firmId || !activeEstateId) return;
        const key = cadenceProgressKey(cycle, item.title);
        const next = !progressFor(cycle, item);
        setPendingTicks(prev => ({ ...prev, [key]: next }));
        markItem({
            firmId,
            propertyId: activeEstateId,
            cycle,
            itemKey: item.title,
            done: next,
            userEmail,
            sessionToken,
        })
            .then(() => setPendingTicks(prev => {
                const { [key]: _cleared, ...rest } = prev;
                return rest;
            }))
            .catch(() => {
                setPendingTicks(prev => {
                    const { [key]: _reverted, ...rest } = prev;
                    return rest;
                });
                addToast('Could not save that tick — try again.', { type: 'error' });
            });
    };

    const handleSaveModel = async (model: 'shared' | 'merged') => {
        if (!firmId || !activeEstateId || savingModel) return;
        if (model === operatingModel) return;
        setSavingModel(true);
        try {
            await saveModel({
                firmId,
                propertyId: activeEstateId,
                operatingModel: model,
                userEmail,
                sessionToken,
            });
            addToast(
                model === 'merged'
                    ? 'This estate now runs with one operator covering both roles.'
                    : 'This estate now runs with two leads — PM and FM.',
                { type: 'success' },
            );
        } catch (err: any) {
            addToast(err?.message || 'Could not save the operating model.', { type: 'error' });
        } finally {
            setSavingModel(false);
        }
    };

    // ── Lens: defaults to the signed-in user's primary operational role.
    const storedRole = (currentUser as any)?.operationalRole;
    // COMMAND CENTRE PHASE 2 (audit §7.4): 'cso' lands the Security lens;
    // 'estate_admin' (and everything else) reads as All — one map, four role
    // defaults.
    const [lens, setLens] = useState<Lens>(
        storedRole === 'pm' ? 'pm'
            : storedRole === 'fm' ? 'fm'
            : storedRole === 'cso' ? 'cso'
            : 'all',
    );
    const handleLensChange = (next: Lens) => {
        setLens(next);
        // Persist as the user's default lens (self-service, own record only).
        if (!firmId) return;
        const role = next === 'pm' ? 'pm' : next === 'fm' ? 'fm' : next === 'cso' ? 'cso' : null;
        saveRole({ role: role ?? undefined, userEmail, sessionToken })
            .then(() => {
                if (role) addToast(`Default view saved — you'll land on ${next.toUpperCase()}.`, { type: 'success', duration: 4000 });
            })
            .catch(() => { /* best-effort: the lens still applies for this session */ });
    };

    const counts = useMemo(() => lensCounts(lens), [lens]);

    // The work, per cycle: the built-in checks + this estate's own templates,
    // filtered by the lens exactly like the built-ins (shared/CSO duties show
    // under PM and FM — they are the handoffs).
    const cycleWork = useCallback((cycle: CadenceKey): CadenceItem[] => {
        const own: CadenceItem[] = templates
            .filter(t => t.cycle === cycle)
            .map(t => ({ title: t.title, detail: t.detail, domain: t.domain, templateId: t.id }));
        return [...cycleItems(cycle, lens), ...own.filter(i => {
            // Same visibility rule as the built-ins, applied to custom items —
            // through the ONE itemVisible() so a lens change (including the
            // Phase 2 Security lens) can never diverge between the two sets.
            return itemVisible(i, lens);
        })].map(i => i as CadenceItem);
    }, [templates, lens]);

    const totalOpen = useMemo(
        () => CYCLE_ORDER.reduce((sum, cycle) => {
            const items = cycleWork(cycle);
            const { done } = cycleProgress(cycle, items, savedProgress, undefined, dispatches);
            return sum + (items.length - done);
        }, 0),
        [cycleWork, savedProgress, dispatches],
    );

    // ── Task creation from the cadence (owner brief §1.2 + §1.3): the EXACT
    //    period rides in the title, description and due date; assignment is
    //    scoped to internal staff only; the dispatch block (passed through
    //    the task form into createTask) links task ↔ item ↔ period.
    const createTask = (cycle: CadenceKey, item: CadenceItem) => {
        const period = periodWindow(cycle);
        openModal('newTask', null, {
            title: `[${period.label}] ${item.title}`,
            description: `${item.detail}\n\nPeriod: ${period.sentence}\n\n(From the Estate Operations ${CADENCE[cycle].label.toLowerCase()} checklist — ${DOMAIN_LABELS[item.domain].label} duty.)`,
            priority: 'Medium',
            dueDate: period.dueDate,
            assignedUsers: currentUser?.id ? [currentUser.id] : undefined,
            assigneeType: 'team',
            internalOnly: true,
            cadenceDispatch: activeEstateId
                ? {
                    propertyId: activeEstateId,
                    cycle,
                    itemKey: item.title,
                    periodStart: period.start,
                    source: item.templateId ? 'template' : 'builtin',
                    templateId: item.templateId,
                }
                : undefined,
        });
    };

    // ── Custom templates (owner brief §1.1): create / edit / delete inline.
    const [templateFormOpen, setTemplateFormOpen] = useState(false);
    const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
    const [templateTitle, setTemplateTitle] = useState('');
    const [templateDetail, setTemplateDetail] = useState('');
    const [templateDomain, setTemplateDomain] = useState<Domain>('fm');
    const [templateCycle, setTemplateCycle] = useState<CadenceKey>('weekly');
    const [savingTemplate, setSavingTemplate] = useState(false);

    const openTemplateForm = (t?: CadenceTemplate) => {
        if (t) {
            setEditingTemplateId(t.id);
            setTemplateTitle(t.title);
            setTemplateDetail(t.detail);
            setTemplateDomain(t.domain);
            setTemplateCycle(t.cycle);
        } else {
            setEditingTemplateId(null);
            setTemplateTitle('');
            setTemplateDetail('');
            setTemplateDomain('fm');
            setTemplateCycle('weekly');
        }
        setTemplateFormOpen(true);
    };

    const closeTemplateForm = () => {
        setTemplateFormOpen(false);
        setEditingTemplateId(null);
    };

    const handleSaveTemplate = async () => {
        if (!firmId || !activeEstateId || savingTemplate) return;
        setSavingTemplate(true);
        try {
            await saveTemplate({
                firmId,
                propertyId: activeEstateId,
                templateId: editingTemplateId ?? undefined,
                title: templateTitle,
                detail: templateDetail || undefined,
                domain: templateDomain,
                cycle: templateCycle,
                userEmail,
                sessionToken,
            });
            addToast(editingTemplateId ? 'Template updated.' : 'Template added to the cadence.', { type: 'success' });
            closeTemplateForm();
        } catch (err: any) {
            addToast(err?.message || 'Could not save the template.', { type: 'error' });
        } finally {
            setSavingTemplate(false);
        }
    };

    const handleDeleteTemplate = async (t: CadenceTemplate) => {
        if (!firmId || !activeEstateId) return;
        try {
            await deleteTemplate({
                firmId,
                propertyId: activeEstateId,
                templateId: t.id,
                userEmail,
                sessionToken,
            });
            addToast(`"${t.title}" removed from the cadence.`, { type: 'success' });
        } catch (err: any) {
            addToast(err?.message || 'Could not remove the template.', { type: 'error' });
        }
    };

    const estateLabel = selectedEstate ? selectedEstate.label : 'your estate';

    // COMMAND CENTRE PHASE 2: as a controlled pane the shell owns the title
    // and the picker — the view's own header is not rendered. Uncontrolled
    // (direct route) keeps the original header.
    const showHeader = !(hidePicker && controlledEstateId);

    return (
        <div className={hidePicker && controlledEstateId
            ? 'bg-transparent'
            : 'flex-grow flex flex-col overflow-hidden bg-slate-50 dark:bg-zinc-900'}>
            {/* ── Header ── */}
            <header className={`sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 sm:px-6 lg:px-8 shadow-sm border-b border-slate-200 dark:border-zinc-700 ${showHeader ? '' : 'hidden'}`}>
                <div className="flex flex-wrap items-center gap-3 justify-between">
                    <div className="min-w-0">
                        <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight leading-tight">
                            Estate Operations
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                            What has to happen at {estateLabel}, and when. Tick things off as they are done;
                            turn anything into a task for the person doing it.
                        </p>
                    </div>
                    {/* COMMAND CENTRE PHASE 2: the picker hides when the shell
                        controls the estate; the option shape is the shared
                        EstateOption (id + label). */}
                    {!hidePicker && !controlledEstateId && estates.length > 1 && (
                        <Select
                            aria-label="Estate"
                            value={activeEstateId}
                            onChange={e => setEstateId(e.target.value)}
                            options={estates.map(e => ({
                                value: e.id,
                                label: e.label,
                            }))}
                            styleVariant="bare"
                            containerClassName="!w-auto min-w-[180px] max-w-[260px]"
                            selectClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-sm px-3 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary-500"
                        />
                    )}
                </div>
            </header>

            <div className="flex-grow overflow-y-auto custom-scrollbar px-4 sm:px-6 lg:px-8 py-5 space-y-4 max-w-5xl w-full mx-auto">
                {/* ── Filter + the one setting that shapes the page ── */}
                <div className={`rounded-md ${CARD_ELEVATED} p-4 space-y-3`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <FilterChipBar<Lens>
                            ariaLabel="Show duties for"
                            className="flex-wrap"
                            value={lens}
                            onChange={handleLensChange}
                            options={[
                                { key: 'all', label: 'Everyone', count: counts.all },
                                { key: 'pm', label: 'PM', count: counts.pm },
                                { key: 'fm', label: 'FM', count: counts.fm },
                                { key: 'cso', label: 'Security', count: counts.cso },
                                { key: 'shared', label: 'Shared', count: counts.shared },
                            ]}
                        />
                        <p className="text-2xs text-slate-500 dark:text-zinc-400">
                            {totalOpen === 0
                                ? 'Everything is ticked off for this period.'
                                : `${totalOpen} open across ${CYCLE_ORDER.length} cycles · ticks clear when the next period starts`}
                        </p>
                    </div>

                    <div className={`pt-3 border-t ${BORDER_STANDARD} flex flex-wrap items-center justify-between gap-3`}>
                        <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800 dark:text-zinc-100">
                                Who runs this estate
                            </p>
                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 max-w-xl">
                                {MODEL_COPY[operatingModel].hint}
                            </p>
                        </div>
                        <div className="flex items-center rounded-sm border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 overflow-hidden" role="group" aria-label="Who runs this estate">
                            {(['shared', 'merged'] as const).map(m => (
                                <Button
                                    key={m}
                                    size="sm"
                                    variant="bare"
                                    aria-pressed={operatingModel === m}
                                    disabled={savingModel || !activeEstateId}
                                    onClick={() => handleSaveModel(m)}
                                    className={`rounded-none px-3 text-2xs font-bold uppercase tracking-wide ${
                                        operatingModel === m
                                            ? 'bg-primary-600 text-white'
                                            : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-700'
                                    }`}
                                >
                                    {MODEL_COPY[m].label}
                                </Button>
                            ))}
                        </div>
                    </div>

                    {/* ── Your people on this estate (owner brief §2.2) ── */}
                    {(operationalContacts?.length ?? 0) > 0 && (
                        <div className={`pt-3 border-t ${BORDER_STANDARD}`}>
                            <p className="text-xs font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                                Your people on this estate
                            </p>
                            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                {(operationalContacts ?? []).map(c => {
                                    const roleMeta = OPERATIONAL_ROLE_LABELS[c.role] ?? { label: c.role, hint: '' };
                                    const tel = telLink(c.phone || c.whatsapp);
                                    const wa = waLink(c.whatsapp || c.phone);
                                    return (
                                        <div
                                            key={c.id}
                                            className={`rounded-sm border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 px-3 py-2`}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100 truncate">{c.name}</p>
                                                    <p className="text-2xs font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400">{roleMeta.label}</p>
                                                    {c.dutyHours && (
                                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-snug">{c.dutyHours}</p>
                                                    )}
                                                </div>
                                                <div className="flex-shrink-0 flex items-center gap-1">
                                                    {tel && (
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            iconOnly
                                                            icon={Phone}
                                                            aria-label={`Call ${c.name} (${roleMeta.label})`}
                                                            title={`Call ${c.name}`}
                                                            onClick={() => { window.location.href = tel; }}
                                                        />
                                                    )}
                                                    {wa && (
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            iconOnly
                                                            icon={MessageCircle}
                                                            aria-label={`WhatsApp ${c.name} (${roleMeta.label})`}
                                                            title={`WhatsApp ${c.name}`}
                                                            onClick={() => { window.open(wa, '_blank', 'noopener'); }}
                                                        />
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* ── The work: recurring duties, shortest cycle first ── */}
                <div className="space-y-4">
                    {CYCLE_ORDER.map(cycle => {
                        const group = CADENCE[cycle];
                        const items = cycleWork(cycle);
                        if (items.length === 0) return null;
                        const { done, total } = cycleProgress(cycle, items, savedProgress, undefined, dispatches);
                        const pct = total === 0 ? 0 : Math.round((done / total) * 100);
                        const period = periodWindow(cycle);
                        return (
                            <section
                                key={cycle}
                                aria-labelledby={`ops-cycle-${cycle}`}
                                className={`rounded-md ${CARD_ELEVATED} p-4 sm:p-5`}
                            >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h3
                                            id={`ops-cycle-${cycle}`}
                                            className="text-sm font-bold text-slate-900 dark:text-white tracking-tight"
                                        >
                                            {group.label}
                                        </h3>
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                            {group.blurb} <span className="font-semibold text-slate-600 dark:text-zinc-300">{period.label}</span>
                                        </p>
                                    </div>
                                    <span className="text-2xs font-semibold tabular-nums text-slate-500 dark:text-zinc-400">
                                        {done} of {total} done
                                    </span>
                                </div>

                                <div
                                    className="mt-3 h-1 rounded-full bg-slate-100 dark:bg-zinc-700 overflow-hidden"
                                    role="progressbar"
                                    aria-label={`${group.label} progress`}
                                    aria-valuenow={done}
                                    aria-valuemin={0}
                                    aria-valuemax={total}
                                >
                                    <div
                                        className={`h-full transition-all duration-300 ${done === total ? 'bg-emerald-500' : 'bg-primary-500'}`}
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>

                                <ul className="mt-4 space-y-2">
                                    {items.map(item => {
                                        const meta = DOMAIN_LABELS[item.domain];
                                        const info = cadenceRowState(cycle, item, savedProgress, dispatches);
                                        const doneState = info.state === 'done';
                                        const ticked = doneState && !info.taskId;
                                        const viaTask = doneState && !!info.taskId;
                                        return (
                                            <li
                                                key={item.title}
                                                className={`flex flex-wrap items-start gap-3 rounded-sm border px-3 py-2.5 transition-colors ${
                                                    doneState
                                                        ? `border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-900/10 ${BORDER_STANDARD}`
                                                        : `${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 hover:border-primary-200 dark:hover:border-primary-800/60`
                                                }`}
                                            >
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    iconOnly
                                                    role="checkbox"
                                                    aria-checked={info.state === 'active' ? 'mixed' : doneState}
                                                    aria-label={`Mark "${item.title}" done for ${group.label.toLowerCase()}`}
                                                    onClick={() => handleToggle(cycle, item)}
                                                    disabled={info.state === 'active' || viaTask}
                                                    className={`mt-0.5 flex-shrink-0 ${
                                                        doneState
                                                            ? 'border-emerald-400 bg-emerald-500 text-white hover:bg-emerald-600 dark:border-emerald-500'
                                                            : 'text-transparent'
                                                    }`}
                                                >
                                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                                </Button>
                                                <div className="min-w-[200px] flex-1">
                                                    <p className={`text-sm font-semibold leading-snug ${
                                                        doneState
                                                            ? 'text-slate-500 dark:text-zinc-500 line-through'
                                                            : 'text-slate-800 dark:text-zinc-100'
                                                    }`}>
                                                        {item.title}
                                                    </p>
                                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                                                        {item.detail}
                                                    </p>
                                                    <span className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 text-3xs font-bold uppercase tracking-widest">
                                                        {DOMAIN_ICONS[item.domain]}
                                                        {meta.short}
                                                        {item.templateId && <span aria-hidden="true">·</span>}
                                                        {item.templateId && <span>Custom</span>}
                                                    </span>
                                                </div>
                                                <div className="ml-auto flex-shrink-0">
                                                    {info.state === 'active' ? (
                                                        <span
                                                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800/50 text-2xs font-bold uppercase tracking-widest text-primary-700 dark:text-primary-300"
                                                            title={info.taskTitle || 'A task is already active for this period'}
                                                        >
                                                            <span className="w-1.5 h-1.5 rounded-full bg-primary-500 animate-pulse" aria-hidden="true" />
                                                            Task active
                                                        </span>
                                                    ) : viaTask ? (
                                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 text-2xs font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
                                                            <Check className="w-3 h-3" aria-hidden="true" />
                                                            Done via task
                                                        </span>
                                                    ) : (
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            icon={Plus}
                                                            onClick={() => createTask(cycle, item)}
                                                            title={`Create a task: ${item.title}`}
                                                            aria-label={`Create a task: ${item.title}`}
                                                        >
                                                            Create task
                                                        </Button>
                                                    )}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </section>
                        );
                    })}
                </div>

                {/* ── The estate's own routines (owner brief §1.1) ── */}
                <DisclosureGroup
                    title="Custom checklist templates"
                    description="Estate-specific routines that run alongside the built-in checks."
                    defaultOpen={false}
                    headerTrailing={
                        <Button
                            size="sm"
                            variant="outline"
                            icon={templateFormOpen ? X : Plus}
                            onClick={(e) => { e.stopPropagation(); templateFormOpen ? closeTemplateForm() : openTemplateForm(); }}
                            aria-label={templateFormOpen ? 'Close the template form' : 'New template'}
                        >
                            {templateFormOpen ? 'Close' : 'New template'}
                        </Button>
                    }
                >
                    <div className="space-y-3">
                        {templateFormOpen && (
                            <div className={`rounded-md border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 p-3 space-y-3`}>
                                <Input
                                    label="What has to happen?"
                                    value={templateTitle}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTemplateTitle(e.target.value)}
                                    placeholder="e.g. Dewatering pump check (rainy season)"
                                    maxLength={140}
                                />
                                <Textarea
                                    label="How it's done (one or two plain sentences)"
                                    value={templateDetail}
                                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setTemplateDetail(e.target.value)}
                                    placeholder="e.g. Test the pump, clear the intake screen, log the runtime."
                                    rows={2}
                                    maxLength={600}
                                />
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <Select
                                        label="Who owns it"
                                        value={templateDomain}
                                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTemplateDomain(e.target.value as Domain)}
                                        options={DOMAIN_SELECT_OPTIONS}
                                        styleVariant="bare"
                                        selectClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-sm px-3 py-2 text-sm text-slate-700 dark:text-zinc-200"
                                    />
                                    <Select
                                        label="How often"
                                        value={templateCycle}
                                        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setTemplateCycle(e.target.value as CadenceKey)}
                                        options={CYCLE_SELECT_OPTIONS}
                                        styleVariant="bare"
                                        selectClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-sm px-3 py-2 text-sm text-slate-700 dark:text-zinc-200"
                                    />
                                </div>
                                <div className="flex items-center justify-end gap-2">
                                    <Button size="sm" variant="ghost" onClick={closeTemplateForm}>Cancel</Button>
                                    <Button
                                        size="sm"
                                        variant="primary"
                                        onClick={handleSaveTemplate}
                                        loading={savingTemplate}
                                        disabled={!templateTitle.trim()}
                                    >
                                        {editingTemplateId ? 'Save changes' : 'Add to cadence'}
                                    </Button>
                                </div>
                            </div>
                        )}

                        {templates.length === 0 && !templateFormOpen && (
                            <p className="text-xs text-slate-500 dark:text-zinc-400">
                                No custom templates yet for this estate — the built-in PM, FM and CSO checks above
                                cover the standard cycle. Use <strong>New template</strong> when this estate has a routine of its own.
                            </p>
                        )}

                        {templates.length > 0 && (
                            <ul className="space-y-1.5">
                                {templates.map(t => (
                                    <li
                                        key={t.id}
                                        className={`flex flex-wrap items-start gap-3 rounded-sm border ${BORDER_STANDARD} bg-white dark:bg-zinc-800/60 px-3 py-2`}
                                    >
                                        <div className="min-w-[200px] flex-1">
                                            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100 leading-snug">{t.title}</p>
                                            {t.detail && (
                                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">{t.detail}</p>
                                            )}
                                            <span className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400 text-3xs font-bold uppercase tracking-widest">
                                                {DOMAIN_ICONS[t.domain]}
                                                {DOMAIN_LABELS[t.domain].short}
                                                <span aria-hidden="true">·</span>
                                                {CYCLE_SELECT_OPTIONS.find(o => o.value === t.cycle)?.label}
                                            </span>
                                        </div>
                                        <div className="ml-auto flex-shrink-0 flex items-center gap-1">
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                iconOnly
                                                icon={Pencil}
                                                aria-label={`Edit template: ${t.title}`}
                                                title="Edit"
                                                onClick={() => openTemplateForm(t)}
                                            />
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                iconOnly
                                                icon={Trash2}
                                                aria-label={`Remove template: ${t.title}`}
                                                title="Remove"
                                                onClick={() => handleDeleteTemplate(t)}
                                            />
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </DisclosureGroup>

                {/* ── Reference, collapsed: who does what ── */}
                <DisclosureGroup
                    title="Who does what on this estate"
                    description="The property manager, the facilities manager and the security line — in plain words."
                    defaultOpen={false}
                >
                    <div className="space-y-4">
                        <div className="flex items-start gap-3">
                            <div className="flex-shrink-0 w-8 h-8 rounded-md bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800/50 flex items-center justify-center text-primary-600 dark:text-primary-400">
                                <Briefcase className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Property Manager (PM)</h4>
                                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed mt-1">
                                    Runs the money and the leases: service charge and rent, billing and arrears, lease
                                    renewals and tenancy compliance (including Lagos State Tenancy Law 2011), and the
                                    financial reports owners receive.
                                </p>
                            </div>
                        </div>

                        <div className="flex items-start gap-3">
                            <div className="flex-shrink-0 w-8 h-8 rounded-md bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
                                <Wrench className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Facilities Manager (FM)</h4>
                                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed mt-1">
                                    Runs the estate itself: preventive and emergency maintenance on generators, transformers,
                                    lifts, HVAC, plumbing and water treatment; vendor and contractor supervision, including
                                    guards; fire and safety readiness; power, water, parking and the gatehouse.
                                </p>
                            </div>
                        </div>

                        <div className="flex items-start gap-3">
                            <div className="flex-shrink-0 w-8 h-8 rounded-md bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Security reporting line (CSO)</h4>
                                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed mt-1">
                                    Guards report to the <strong>Chief Security Officer</strong> — or directly to the{' '}
                                    <strong>facilities manager</strong> where there is no CSO. The CSO looks after access, the
                                    gatehouse, visitor and staff passes and the incident log, and takes resident, rule or
                                    contract issues to the property manager. Both PM and FM receive urgent security and
                                    emergency alerts.
                                </p>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2 flex items-start gap-1.5">
                                    <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" aria-hidden="true" />
                                    Security &amp; gatehouse logs are kept for {opsSettings?.logRetentionDays ?? 90} days
                                    {opsSettings?.logRetentionDays === 90 ? ' (the default)' : ''} — change it per estate in
                                    Security &amp; Access.
                                </p>
                            </div>
                        </div>

                        {(operationalContacts?.length ?? 0) > 0 && (
                            <div className={`rounded-sm border ${BORDER_STANDARD} bg-slate-50/60 dark:bg-zinc-800/40 p-3`}>
                                <p className="text-xs font-bold text-slate-800 dark:text-zinc-100">Assigned role-holders</p>
                                <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                    Tag these roles on a contact (open the contact → Estate operations role). Residents see
                                    the ones you publish in their portal directory.
                                </p>
                                <ul className="mt-2 space-y-1">
                                    {(operationalContacts ?? []).map(c => (
                                        <li key={c.id} className="text-xs text-slate-600 dark:text-zinc-300">
                                            <strong className="text-slate-800 dark:text-zinc-100">{c.name}</strong>
                                            {' — '}{OPERATIONAL_ROLE_LABELS[c.role]?.label ?? c.role}
                                            {c.showInResidentDirectory ? ' · shown to residents' : ' · internal only'}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                </DisclosureGroup>

                {/* ── Reference, collapsed: alerts ── */}
                <DisclosureGroup
                    title="Notification routing"
                    description="Who hears about what, and where to change it."
                    defaultOpen={false}
                >
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className={`rounded-sm border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                                <p className="text-2xs font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400 mb-1.5">Property manager</p>
                                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                    Leases, renewals, billing and arrears, tenancy disputes, statutory notice dates, owner reports.
                                </p>
                            </div>
                            <div className={`rounded-sm border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                                <p className="text-2xs font-bold uppercase tracking-widest text-amber-600 dark:text-amber-400 mb-1.5">Facilities manager</p>
                                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                    Maintenance tickets, power, water and plant alerts, vendor SLAs, safety reminders, gatehouse escalations.
                                </p>
                            </div>
                            <div className={`rounded-sm border ${BORDER_STANDARD} p-3 bg-slate-50/60 dark:bg-zinc-800/40`}>
                                <p className="text-2xs font-bold uppercase tracking-widest text-rose-600 dark:text-rose-400 mb-1.5">Both</p>
                                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                                    Emergencies, security incidents, resident escalations, approvals above threshold, overdue checklist items.
                                </p>
                            </div>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">
                            Delivery rides each user's own channels (in-app, email, WhatsApp) and event toggles — set yours in
                            <button
                                type="button"
                                onClick={() => navigateTo('settings', null, { section: 'notification-settings' })}
                                className="text-primary-600 dark:text-primary-400 font-semibold hover:underline ml-1"
                            >
                                Settings → Notifications
                            </button>. A task created from this page notifies the person it is assigned to.
                        </p>
                    </div>
                </DisclosureGroup>

                <p className="text-2xs text-slate-400 dark:text-zinc-500 text-center pt-1 pb-6">
                    Checklist ticks are per period and per estate. Changing who runs the estate is logged with the actor,
                    timestamp and estate scope.
                </p>
            </div>
        </div>
    );
};

export default OperationsCadenceView;
