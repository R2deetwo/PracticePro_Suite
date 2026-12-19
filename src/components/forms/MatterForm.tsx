import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Matter, User, Contact, WorkflowDefinition, MatterType, CourtType, AppMode, View, ContactType, BillingModel, BillingFrequency, MatterStatus, ModalType, FirmSpecialty, MatterSpecialtyData, LitigationParty, FileDetails, AldiaFullReport } from '../../types';
import { useUI } from '../../contexts/UIContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions, useDataState } from '../../contexts/DataContext';
import { useProduct } from '../../contexts/ProductContext';
import { useOfflineQueue } from '../../hooks/useOfflineQueue';
import { useFeatures } from '../../hooks/useFeatures';
import { OfficeBuildingIcon, ShieldCheckIcon, GavelIconLarge, CurrencyDollarIcon, PlusIcon, UserCircleIcon as UserIcon, MapPinIcon, CalendarIcon, DesktopComputerIcon as BriefcaseIcon, SearchIcon, XIcon, SaveIcon, PhoneIcon, MailIcon, DocumentTextIcon } from '../../constants';
import { UserAssignment } from './UserAssignment';
import { Button as UIButton, Input as UIInput, Select as UISelect } from '../ui';
// PHASE 3 (unsaved-change protection): every dismissal path of the hosting
// shell (Escape, backdrop, header close) consults this guard before closing.
import { useUnsavedFormGuard } from '../../overlays/primitives/useUnsavedFormGuard';
import { formatNaira, formatNumberWithCommas, parseFormattedNumber, autoFormatSuitTitle } from '../../utils/formatting';
import { analyzePartyName, analyzeMatterIntelligence } from '../../utils/defenseUtils';
import { inputModern } from '../../utils/formStyles';
import { getInitials, getUserColor } from '../../utils/colorUtils';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
// SIMPLIFY FIX: import removed with the Enterprise branch above.
// import { MatterIntakeWizard } from './MatterIntakeWizard';
import { ENTERPRISE_WORKFLOWS } from '../../utils/enterpriseWorkflows';
import { translateError } from '../../utils/errorTranslator';
// C-B SoftGate revival: the active-matters dimension. 80% soft prompt inline;
// SoftGateModal when the server (or the client pre-check) hits the wall.
import SoftGateModal from '../modals/SoftGateModal';
import { matterCapacity, parseCapacityCode, shouldShowSoftPrompt, type CapacityView } from '../../utils/capacityGate';
import { useAuth } from "../../contexts/AuthContext";
import { useConflictScreen } from '../../hooks/useConflictScreen';
import ConflictReviewDialog from '../modals/ConflictReviewDialog';
import { uploadBlobToConvex } from '../../utils/convexUpload';
import { OriginatingProcessUpload, ORIGINATING_PROCESS_TYPES, OriginatingProcessType } from './OriginatingProcessUpload';
// ROUND 54 (owner spec 2026-12-07, unified dates): the matter form's
// next-adjourned-date input is a canonical write — the linked court diary
// row is created / moved in step by the single sync writer.
// ROUND 1 — Workstream B2: the matter form's next-date input is routed
// through the server proceedings transaction (recordProceeding — the
// field's sole writer); the old client-side canonical sync is retired.
import { buildRefixArgs } from '../../utils/proceedingRefix';
import { useRecordProceeding } from '../../hooks/useRecordProceeding';
import { lagosToday } from '../../utils/lagosDate';
// ROUND 49 (owner spec 2026-12-03): the Nigerian legal nomenclature matrix —
// dynamic party labels / Firm-Reps toggles / quick-add presets / placeholders
// per matter family (criminal ACJA/ACJL, civil, matrimonial/petition,
// application, appellate).
import { matterNomenclatureFor, firmRepresentingSide } from '../../utils/matterNomenclature';
// ROUND 57 (owner spec 2026-12-09, appeals chunk): multi-tier Nigerian appeal
// chains — the appellate data model (Appeal No, who appealed, posture, parent
// link) plus the create/link helpers for the "Gone on Appeal" control.
import {
    APPEAL_TYPE_OPTIONS,
    APPEAL_WHO_OPTIONS,
    appealChainOf,
    appealChipTier,
    appealChipIdentifier,
    appealTypeLabel,
    appealWhoLabel,
    appellateChildren,
    appellateRoleForWho,
    buildAppellateMatterDraft,
    isAppellateCourt,
    isAppellateMatter,
    isOnAppeal,
} from '../../utils/matterAppeals';
// ROUND 57 (court-mode visibility chunk): the shared predicate for "this
// matter carries case/litigation details" (edit-mode accordion default +
// litigation load condition line up with Court Mode's roster rule).
import { hasCaseDetails } from '../aloa/courtModeUtils';

const commonInputClass = inputModern;

interface LitigationPartySectionProps {
    roleLabel: string;
    pluralLabel?: string;
    presets?: string[];
    list: LitigationParty[];
    showRepAction: boolean;
    onAdd: () => void;
    onPresetAdd: (name: string) => void;
    onRemove: (id: string) => void;
    onUpdate: (id: string, patch: Partial<LitigationParty>) => void;
}

export const LitigationPartySection: React.FC<LitigationPartySectionProps> = React.memo(({
    roleLabel,
    pluralLabel,
    presets,
    list,
    showRepAction,
    onAdd,
    onPresetAdd,
    onRemove,
    onUpdate,
}) => {
    const heading = pluralLabel || `${roleLabel}s`;
    return (
        <div className="p-3 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700/50 rounded-lg space-y-2">
            <div className="flex items-center justify-between px-1">
                <span className="text-2xs uppercase font-black tracking-widest text-slate-500 dark:text-zinc-400">
                    {heading} ({list.length})
                </span>
                <button type="button" onClick={onAdd} className="text-2xs font-bold text-primary-600 dark:text-primary-300 dark:text-primary-400 flex items-center gap-1">
                    <PlusIcon className="w-3 h-3" /> Add
                </button>
            </div>
            {presets && presets.length > 0 && list.length === 0 && (
                <div className="flex flex-wrap gap-1.5 px-1">
                    {presets.map(preset => (
                        <UIButton key={preset} variant="secondary" size="sm" onClick={() => onPresetAdd(preset)}>
                            {preset}
                        </UIButton>
                    ))}
                </div>
            )}
            {list.length === 0 && (
                <div className="py-2 text-center text-2xs text-slate-400 dark:text-zinc-500 italic border border-dashed border-slate-200 dark:border-zinc-700 rounded-lg">
                    No {heading.toLowerCase()} added
                </div>
            )}
            <div className="space-y-2">
                {list.map((party, index) => (
                    <div key={party.id} className="flex flex-col gap-1.5 p-2 bg-slate-50 dark:bg-zinc-800/50 border border-slate-100 dark:border-zinc-700/50 rounded-lg relative">
                        <div className="flex gap-2 items-start">
                            <span className="text-2xs font-bold text-slate-300 dark:text-zinc-600 w-4 t-1">{index + 1}.</span>
                            <div className="flex-1 space-y-1.5 min-w-0">
                                <input
                                    autoComplete="off"
                                    data-lpignore="true"
                                    className="w-full bg-transparent border-0 outline-none text-sm font-medium p-0 placeholder-slate-300 dark:placeholder-zinc-600 focus:ring-0 dark:text-white"
                                    placeholder={`${roleLabel} Name`}
                                    value={party.name}
                                    list="matter-party-suggestions"
                                    onChange={event => onUpdate(party.id, { name: event.target.value })}
                                />
                                {party.isRepresentative && (
                                    <input
                                        autoComplete="off"
                                        data-lpignore="true"
                                        className="w-full bg-transparent border-0 outline-none text-2xs p-0 placeholder-slate-300 dark:placeholder-zinc-600 focus:ring-0 text-amber-600 dark:text-amber-400 font-semibold"
                                        placeholder="Capacity (e.g. Suing as...)"
                                        value={party.capacity || ''}
                                        onChange={event => onUpdate(party.id, { capacity: event.target.value })}
                                        autoFocus
                                    />
                                )}
                            </div>
                            <button type="button" onClick={() => onRemove(party.id)} className="p-1 text-slate-400 hover:text-red-500 transition-colors shrink-0">
                                <XIcon className="w-3 h-3" />
                            </button>
                        </div>
                        {showRepAction && (
                            <div className="flex items-center gap-1.5 pl-6 mt-0.5">
                                <button
                                    type="button"
                                    onClick={() => onUpdate(party.id, { isRepresentative: !party.isRepresentative, capacity: '' })}
                                    className={`text-3xs font-bold px-1.5 py-0.5 rounded border transition-colors ${
                                        party.isRepresentative
                                            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/50 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-700/50'
                                            : 'text-slate-400 border-transparent hover:bg-slate-100 hover:text-slate-600 dark:hover:text-zinc-300 dark:hover:bg-zinc-800'
                                    }`}
                                >
                                    Rep. Action?
                                </button>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
});
LitigationPartySection.displayName = 'LitigationPartySection';

// ─── AccordionSection (MODULE-LEVEL — outside MatterForm) ──────────
// CRITICAL: This component MUST be defined outside the component render
// function. When defined inside (as a closure), React treats it as a new
// component type on every render, causing all children to unmount/remount
// on every keystroke — which causes input focus loss.
// By defining it at module level with React.memo, the component identity
// is stable across re-renders, preserving DOM focus.
// (Mirrors the pattern used in PropertyForm.tsx and SmartMatterModal.tsx.)
//
// BUG FIX (Aug 2026): The previous version split the header into a <div>
// wrapper containing a <button flex-1> + accessory + chevron OUTSIDE the
// button. This caused the accordion toggle to be unreliable — the chevron
// and the right edge of the header were not clickable. Rewrote to match
// the WORKING pattern from PropertyForm: the ENTIRE header is a single
// <button> with w-full, and the chevron is INSIDE the button. The only
// exception is when disableHeaderToggle is true (litigation section),
// where the header is a plain <div> and the accessory (toggle switch)
// handles open/close.
interface AccordionSectionProps {
    id: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    iconBg: string;
    children: React.ReactNode;
    isOpen: boolean;
    onToggle: (id: string) => void;
    badge?: React.ReactNode;
    /** Optional right-side accessory rendered inline with the chevron (e.g. a toggle switch). */
    accessory?: React.ReactNode;
    /** When true, clicking the header does NOT toggle — used when the header has its own toggle (e.g. litigation). */
    disableHeaderToggle?: boolean;
}
const AccordionSectionInner: React.FC<AccordionSectionProps> = ({ id, title, subtitle, icon, iconBg, children, isOpen, onToggle, badge, accessory, disableHeaderToggle }) => {
    const headerRef = useRef<HTMLButtonElement>(null);

    // When disableHeaderToggle is true (litigation section), the header is
    // a plain <div> — the accessory (toggle switch) handles open/close.
    // Otherwise, the ENTIRE header is a <button> with w-full, so clicking
    // anywhere on the header (including the chevron) toggles the section.
    if (disableHeaderToggle) {
        return (
            <div
                className={`rounded-lg border shadow-sm overflow-hidden ${isOpen ? 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700' : 'bg-slate-50/50 dark:bg-zinc-800/30 border-slate-100 dark:border-zinc-700/50'}`}
            >
                <div className="w-full flex items-center gap-3 p-2.5 sm:p-3">
                    <div className={`p-1 ${iconBg} text-white rounded-md shadow-sm flex-shrink-0`}>
                        {icon}
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-2xs font-bold text-slate-600/70 dark:text-zinc-400 uppercase tracking-widest leading-none mb-0.5">{subtitle}</p>
                        <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">{title}</h3>
                    </div>
                    {badge}
                    {accessory}
                </div>
                {isOpen && (
                    <div className="p-2.5 sm:p-3 pt-0 space-y-2">
                        {children}
                    </div>
                )}
            </div>
        );
    }

    // Standard case: entire header is a single <button> with w-full.
    // The chevron is INSIDE the button so clicking anywhere on the header
    // (including the chevron area) toggles the section. This matches the
    // working pattern from PropertyForm.tsx and SmartMatterModal.tsx.
    return (
        <div
            data-section-id={id}
            className={`rounded-lg border shadow-sm overflow-hidden ${isOpen ? 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700' : 'bg-slate-50/50 dark:bg-zinc-800/30 border-slate-100 dark:border-zinc-700/50'}`}
        >
            <button
                ref={headerRef}
                type="button"
                tabIndex={0}
                onClick={() => {
                    onToggle(id);
                    if (!isOpen) {
                        setTimeout(() => {
                            headerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        }, 50);
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggle(id);
                    }
                }}
                className="w-full flex items-center gap-3 p-2.5 sm:p-3 hover:bg-slate-100/50 dark:hover:bg-zinc-700/30 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500/30 text-left"
            >
                <div className={`p-1 ${iconBg} text-white rounded-md shadow-sm flex-shrink-0`}>
                    {icon}
                </div>
                <div className="flex-1 min-w-0">
                    <p className="text-2xs font-bold text-slate-600/70 dark:text-zinc-400 uppercase tracking-widest leading-none mb-0.5">{subtitle}</p>
                    <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">{title}</h3>
                </div>
                {badge}
                <svg className={`w-4 h-4 text-slate-400 dark:text-zinc-400 transition-transform duration-200 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
            </button>
            {isOpen && (
                <div className="p-2.5 sm:p-3 pt-0 space-y-2">
                    {children}
                </div>
            )}
        </div>
    );
};
const AccordionSection = React.memo(AccordionSectionInner);

interface MatterFormProps {
    matters: Matter[];
    users: User[];
    contacts: Contact[];
    workflows: WorkflowDefinition[];
    onAddMatter: (matter: Omit<Matter, 'id' | 'referenceNumber'>, client: { data: Omit<Contact, 'id'>, createPortal: boolean } | null) => Promise<void> | void;
    onUpdateMatter: (matter: Matter) => Promise<void> | void;
    onClose: () => void;
    currentUser: User;
    matterToEdit?: Matter;
    appMode: AppMode;
    handleAddWorkflow: (workflow: any) => Promise<WorkflowDefinition> | WorkflowDefinition;
    handleAddWorkflowSubCategory: (id: string, subCategory: any) => void;
    onNavigate: (view: View, id?: string | null, context?: any) => void;
    initialContext?: any;
    openModal?: (modalType: ModalType, id?: string | null, context?: any) => void;
    isCompact?: boolean;
}

export const MatterForm: React.FC<MatterFormProps> = (props) => {
    const { bearerToken } = useAuth();
    const recordProceeding = useRecordProceeding();
    const { contacts, matters, workflows, onAddMatter, onUpdateMatter, onClose, currentUser, matterToEdit, appMode, initialContext, openModal, handleAddWorkflow, handleAddWorkflowSubCategory } = props;
    const { addToast } = useUI();
    const { executionState } = useExecutionState();
    const { coreState, isDataLoaded } = useCoreState();
    const { isProperty, terminology } = useProduct();
    const features = useFeatures();
    const dataHandlers = useDataActions();
    // C-B — the active-matters dimension: the Core plan's published 10-matter
    // cap is the Growth conversion moment (doc 05 §4).
    const { appState: capacityAppState } = useDataState();
    const activeMatterCount = (matters || []).filter((m: any) => m?.status === 'Active').length;
    const matterGate = matterCapacity(capacityAppState.firmDetails as any, activeMatterCount);
    const [matterSoftGate, setMatterSoftGate] = useState<CapacityView | null>(null);
    const { handleAddContact } = dataHandlers;
    const markAloaActionCompleted = useMutation(api.myFunctions.markAloaActionCompleted);
    const upsertRetainerSchedule = useMutation(api.retainerBilling.upsertMatterRetainerSchedule);
    const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);
    const { queueMutation, isOnline } = useOfflineQueue();
    // V3 (V-MATTER-6): the pre-creation conflict-of-interest screen.
    const conflictScreen = useConflictScreen();

    const availableWorkflows = executionState.workflows && executionState.workflows.length > 0 ? executionState.workflows : workflows;

    // ── SIMPLIFY FIX: Enterprise de-duplication ───────────────────────────
    // The old branch here routed Enterprise firms to MatterIntakeWizard (a
    // 4-screen wizard), while the SAME firm got SmartMatterModal (a different
    // 2-step creator) when clicking any "New Matter" button (ModalManager
    // intercepts newMatter for Enterprise first). Two creators, one firm,
    // depending on entry point. This branch only fired when ALOA opened the
    // form via DockedModal. Removed: Enterprise now gets the same universal
    // MatterForm here, and SmartMatterModal remains the sole Enterprise
    // creator for the primary button path. MatterIntakeWizard is retired
    // (its extraTasks editor also silently discarded user-entered tasks).
    // ────────────────────────────────────────────────────────────────────────

    // --- State ---
    const [isSubmitting, setIsSubmitting] = useState(false);

    // PHASE 3: the form's single dirty signal — set by ANY change event
    // bubbling off the root <form>, cleared by the guard's Discard. Every
    // shell dismissal path runs guardedClose first: clean → closes; dirty →
    // in-product "Discard changes?" confirm; submit in flight → vetoed.
    const { markDirty, guardedClose, ConfirmDialog: unsavedConfirmDialog } = useUnsavedFormGuard({ onClose, isSubmitting });

    // TASK 64 — STABLE SUBMISSION ID: every unsaved draft carries a UUID that
    // is persisted INSIDE the draft and reused across resubmits. It is sent
    // as matterData.id, and the backend createItem is idempotent on it — so
    // resubmitting a draft-restored form (the classic flaky-network loop:
    // save pends → user force-closes → reopens → form is pre-filled from the
    // still-saved draft → saves again) can never create a duplicate matter:
    // the second submission resolves to the SAME document. A brand-new form
    // (draft cleared after success) always starts with a fresh UUID.
    const [submissionId, setSubmissionId] = useState<string>(() => `matter_${uuidv4()}`);

    // TASK 64 — SUB-CATEGORY CREATION: when the selected practice area has
    // preset sub-categories, the picker previously offered a dead "Other /
    // Custom" option (value="") with no way to actually type a new one.
    // Now "+ Add new sub-category…" switches to a free-text input, and the
    // new value is persisted onto the workflow on save so it appears in the
    // picker for every future matter.
    const [isCreatingNewSubCategory, setIsCreatingNewSubCategory] = useState(false);

    // Core
    const [title, setTitle] = useState('');
    const [matterType, setMatterType] = useState<string>(currentUser.defaultMatterType || (availableWorkflows && availableWorkflows[0]?.type) || '');
    const [isCreatingNewType, setIsCreatingNewType] = useState(false);
    const [newMatterTypeName, setNewMatterTypeName] = useState('');

    const [subCategory, setSubCategory] = useState<string>('');
    const [clientId, setClientId] = useState<string>('');
    const [billingModel, setBillingModel] = useState<BillingModel>(BillingModel.Hourly);
    const [hourlyRate, setHourlyRate] = useState(100000);
    const [fixedFeeAmount, setFixedFeeAmount] = useState(0);
    const [billingPercentage, setBillingPercentage] = useState(2.5);
    const [billingBase, setBillingBase] = useState<'Rent' | 'Value' | 'Outcome' | 'Custom'>('Rent');
    // Retainer auto-billing fields — only active when billingModel === Retainer
    const [billingFrequency, setBillingFrequency] = useState<BillingFrequency>(BillingFrequency.Monthly);
    const [retainerAutoBillingEnabled, setRetainerAutoBillingEnabled] = useState<boolean>(true);
    const [assignedUsers, setAssignedUsers] = useState<Set<string>>(new Set());

    // Litigation Toggle & Fields
    const [isLitigation, setIsLitigation] = useState(false);
    const [suitNumber, setSuitNumber] = useState('');
    // ROUND 49 (owner spec 2026-12-03): NO blind court default — the court/
    // jurisdiction stays unselected ("-- Select Court --") until inferred from
    // explicit event/transcript context (matterPrefillFromEvent passes the
    // event's court when it recorded one) or chosen by the user.
    const [court, setCourt] = useState<string>('');
    const [judicialDivision, setJudicialDivision] = useState('');
    const [presidingJudge, setPresidingJudge] = useState('');
    const [courtRoom, setCourtRoom] = useState('');
    const [nextAdjournedDate, setNextAdjournedDate] = useState('');
    // ROUND 54 (owner spec 2026-12-07, matter-modal chunk): the NOMINAL
    // COMPLAINANT — criminal matters only, internal metadata that never
    // enters the parties list or the suit title (who reported the offence
    // when the prosecution is nominal, e.g. the complainant named in the
    // charge sheet).
    const [nominalComplainant, setNominalComplainant] = useState('');
    const [originatingProcess, setOriginatingProcess] = useState('');
    // ─── ROUND 57 (owner spec 2026-12-09, appeals chunk) ─────────────────
    // Appeal-chain state. appealNumber/appealType/whoAppealed/parentMatterId
    // describe the matter being edited (its own appeal file data, or — on an
    // ORIGINATING matter — the appeal declaration captured before/without
    // the appellate matter existing yet). goneOnAppeal is the origin's
    // "On Appeal" toggle; appealCourtChoice + the create/link targets feed
    // the "create or link the appellate matter" actions.
    const [appealNumber, setAppealNumber] = useState('');
    const [appealType, setAppealType] = useState('');
    const [whoAppealed, setWhoAppealed] = useState('');
    const [parentMatterId, setParentMatterId] = useState('');
    const [goneOnAppeal, setGoneOnAppeal] = useState(false);
    const [appealCourtChoice, setAppealCourtChoice] = useState<string>(CourtType.CourtOfAppeal);
    const [appealLinkTarget, setAppealLinkTarget] = useState('');
    const [appealBusy, setAppealBusy] = useState<'' | 'create' | 'link'>('');
    // The origin-control's own draft (who appealed / Appeal No / posture for
    // the appellate matter ABOUT to be created or linked). Kept separate
    // from the matter's own appeal data so a middle-of-chain matter (a Court
    // of Appeal file with a further Supreme Court appeal) can carry both.
    const [draftAppealNumber, setDraftAppealNumber] = useState('');
    const [draftAppealType, setDraftAppealType] = useState('');
    const [draftWhoAppealed, setDraftWhoAppealed] = useState('');
    const [originatingProcessType, setOriginatingProcessType] = useState<OriginatingProcessType | ''>('');
    const [originatingFile, setOriginatingFile] = useState<FileDetails | null>(null);
    const [originatingRawFile, setOriginatingRawFile] = useState<File | null>(null);
    const [originatingAnalysis, setOriginatingAnalysis] = useState<AldiaFullReport | null>(null);
    const [originatingAnalysisStatus, setOriginatingAnalysisStatus] = useState<'idle' | 'reading' | 'analyzing' | 'ready' | 'error'>('idle');
    const originatingAnalysisRef = useRef<AldiaFullReport | null>(null);
    const originatingDocumentRef = useRef<string | null>(null);
    // Enhanced Multi-Party State
    const [claimants, setClaimants] = useState<LitigationParty[]>([]);
    const [defendants, setDefendants] = useState<LitigationParty[]>([]);
    // 'Claimant' = initiating side (A), 'Defendant' = responding side (B) —
    // the nomenclature matrix relabels the TOGGLES per matter family.
    const [representingSide, setRepresentingSide] = useState<'Claimant'|'Defendant'>('Claimant');
    // ROUND 49: whether the user has explicitly picked a Firm-Reps side. If
    // not, switching matter type/court re-applies the family default
    // (criminal defaults the firm to Defendants — private firms defend).
    const [representingTouched, setRepresentingTouched] = useState(false);
    const [titleAutoGenerated, setTitleAutoGenerated] = useState(true);

    // Corporate
    const [cacAvailabilityCode, setCacAvailabilityCode] = useState('');
    const [rcNumber, setRcNumber] = useState('');
    const [shareCapital, setShareCapital] = useState<number>(0);
    const [annualReturnsDueDate, setAnnualReturnsDueDate] = useState('');

    // Real Estate
    const [propertyValue, setPropertyValue] = useState<number>(0);
    const [titleRegistrationDetails, setTitleRegistrationDetails] = useState('');
    const [transactionStage, setTransactionStage] = useState('');
    const [linkedPropertyId, setLinkedPropertyId] = useState<string>(matterToEdit?.specialtyData?.realEstate?.propertyId || '');

    // Enterprise Specialty Data
    const [specialtyData, setSpecialtyData] = useState<Partial<any>>({});
    // New Client Logic
    const [isCreatingClient, setIsCreatingClient] = useState(false);
    const [newClientName, setNewClientName] = useState('');
    const [newClientType, setNewClientType] = useState<ContactType>(ContactType.Individual);
    const [newClientEmail, setNewClientEmail] = useState('');
    const [newClientPhone, setNewClientPhone] = useState('');

    const isEditing = !!matterToEdit;
    const isCriminal = matterType.toLowerCase().includes('criminal');

    // TASK: Matters ALWAYS use "Client" terminology — never "Tenant".
    // Even in Komplete firms and even for Real Estate matters, the person
    // you're representing in a legal matter is your CLIENT.
    // The user explicitly stated: "in matters you are dealing with clients
    // even if they come from a landlord/tenant issue from the properties section."
    const clientLabel = 'Client';

    // --- EFFECT: ALOA Form Update Listener ---
    useEffect(() => {
        const handleAloaUpdate = (e: any) => {
            const data = e.detail;
            if (!data) return;

            if (data.title !== undefined) setTitle(data.title);
            if (data.matterType !== undefined) setMatterType(data.matterType);
            if (data.subCategory !== undefined) setSubCategory(data.subCategory);
            if (data.clientId !== undefined) setClientId(data.clientId);
            if (data.suitNumber !== undefined) {
                setSuitNumber(data.suitNumber);
                setIsLitigation(true);
            }
            if (data.court !== undefined) {
                setCourt(data.court);
                setIsLitigation(true);
            }
            if (data.presidingJudge !== undefined) setPresidingJudge(data.presidingJudge);
            if (data.billingModel !== undefined) setBillingModel(data.billingModel);
            if (data.propertyValue !== undefined) setPropertyValue(Number(data.propertyValue));
            
            // New client fields
            if (data.newClientName) {
                setIsCreatingClient(true);
                setNewClientName(data.newClientName);
            }
            if (data.newClientEmail) setNewClientEmail(data.newClientEmail);
            if (data.newClientPhone) setNewClientPhone(data.newClientPhone);
            
            addToast("ALOA updated the form with new details.", { type: 'info' });
        };

        window.addEventListener('aloa_update_form', handleAloaUpdate);
        return () => window.removeEventListener('aloa_update_form', handleAloaUpdate);
    }, [addToast]);

    useEffect(() => {
        if (!isCriminal) return;
        const clearRepresentativeFlag = (parties: LitigationParty[]) =>
            parties.some(party => party.isRepresentative)
                ? parties.map(party => ({ ...party, isRepresentative: false, capacity: '' }))
                : parties;
        setClaimants(clearRepresentativeFlag);
        setDefendants(clearRepresentativeFlag);
    }, [isCriminal]);

    useEffect(() => {
        if (isEditing && matterToEdit) {
            setTitle(matterToEdit.title);
            setMatterType(matterToEdit.type);
            setSubCategory(matterToEdit.subCategory || '');
            const clientExists = contacts.some(c => c.id === matterToEdit.clientId);
            setClientId(clientExists ? matterToEdit.clientId : '');

            setBillingModel(matterToEdit.billingModel);
            setHourlyRate(matterToEdit.hourlyRate);
            setFixedFeeAmount(matterToEdit.fixedFeeAmount || 0);
            setBillingPercentage(matterToEdit.billingPercentage || 2.5);
            setBillingBase(matterToEdit.billingBase || 'Rent');
            // Retainer auto-billing fields — only meaningful when billingModel is Retainer
            setBillingFrequency(matterToEdit.billingFrequency || BillingFrequency.Monthly);
            setRetainerAutoBillingEnabled(matterToEdit.retainerAutoBillingEnabled ?? true);
            setAssignedUsers(new Set(matterToEdit.assignedUsers));

            // ROUND 21 (owner report: a false "Matter Title is required" on
            // save, and the confusing Auto/Unlock buttons): an EXISTING
            // matter's title is bound, editable, and never auto-regenerated.
            setTitleAutoGenerated(false);
            // ROUND 57 (appeals chunk): load the appeal-chain state — the
            // appellate matter's own data, or the origin's appeal declaration.
            setAppealNumber(matterToEdit.appealNumber || '');
            setAppealType(matterToEdit.appealType || '');
            setWhoAppealed(matterToEdit.whoAppealed || '');
            setParentMatterId(matterToEdit.parentMatterId || '');
            setGoneOnAppeal(isOnAppeal(matterToEdit, matters));
            if (!isAppellateMatter(matterToEdit)) {
                // A trial-level matter's row fields are its appeal
                // DECLARATION (who appealed / Appeal No / posture recorded
                // before the appellate matter is created or linked) — they
                // load into the origin-control's draft fields.
                setDraftAppealNumber(matterToEdit.appealNumber || '');
                setDraftAppealType(matterToEdit.appealType || '');
                setDraftWhoAppealed(matterToEdit.whoAppealed || '');
            }
            // ROUND 57 (court-mode visibility chunk): the litigation fields
            // load whenever the matter carries ANY case detail (division,
            // judge, parties, appeal links…), not just suit/court — the same
            // predicate Court Mode uses for its roster.
            if (hasCaseDetails(matterToEdit)) {
                setIsLitigation(true);
                setSuitNumber(matterToEdit.suitNumber || '');
                setCourt(matterToEdit.court);
                setJudicialDivision(matterToEdit.judicialDivision);
                setPresidingJudge(matterToEdit.presidingJudge || '');
                setCourtRoom(matterToEdit.courtRoom || '');
                setNextAdjournedDate(matterToEdit.nextAdjournedDate || '');
                setNominalComplainant((matterToEdit as { nominalComplainant?: string }).nominalComplainant || '');
                setOriginatingProcess(matterToEdit.originatingProcess || '');
                const processType = ORIGINATING_PROCESS_TYPES.find(type => type === matterToEdit.originatingProcess);
                setOriginatingProcessType(processType || (matterToEdit.originatingProcess ? 'Other' : ''));
                if (matterToEdit.parties) {
                    // ROUND 21: accept every process-config party label
                    // (Plaintiff, Petitioner, Appellant, …) so an edited
                    // matter's parties never vanish from the form.
                    // ROUND 49: criminal prosecution labels join the
                    // initiating-side set (Prosecution / Complainant, …).
                    const claimantRoles = ['Claimant', 'Applicant', 'Plaintiff', 'Petitioner', 'Appellant', 'Prosecution / Complainant', 'Complainant', 'Prosecution'];
                    const defendantRoles = ['Defendant', 'Respondent', 'Co-Defendant'];
                    setClaimants(matterToEdit.parties.filter(p => claimantRoles.includes(p.role)));
                    setDefendants(matterToEdit.parties.filter(p => defendantRoles.includes(p.role)));
                }
                const storedRole = String(matterToEdit.specialtyData?.firmRepresentingRole || '');
                setRepresentingSide(firmRepresentingSide(storedRole) === 'B' ? 'Defendant' : 'Claimant');
                setRepresentingTouched(true);
            }

            setRcNumber(matterToEdit.rcNumber || '');
            setShareCapital(matterToEdit.shareCapital || 0);
            setAnnualReturnsDueDate(matterToEdit.annualReturnsDueDate || '');

            setPropertyValue(matterToEdit.propertyValue || 0);
            setTitleRegistrationDetails(matterToEdit.titleRegistrationDetails || '');
            setTransactionStage(matterToEdit.transactionStage || '');

        } else if (initialContext) {
            const context = initialContext.fields || initialContext;
            if (context.title) setTitle(context.title);
            if (context.clientId) setClientId(context.clientId);
            if (context.matterType) {
                setMatterType(context.matterType);
                if (context.matterType === MatterType.CivilLitigation || context.matterType === MatterType.CriminalDefense) {
                    setIsLitigation(true);
                }
            }
            if (context.subCategory) setSubCategory(context.subCategory);
            if (context.suitNumber) {
                setSuitNumber(context.suitNumber);
                setIsLitigation(true);
            }
            if (context.court) setCourt(context.court);
            // Vox provenance round (owner spec 2026-12-03): Create Matter
            // prefill from an unlinked court event also carries the judicial
            // division when the event recorded one.
            if (context.judicialDivision) setJudicialDivision(context.judicialDivision);
            if (context.presidingJudge) setPresidingJudge(context.presidingJudge);
            if (context.originatingProcess) {
                setOriginatingProcess(context.originatingProcess);
                const processType = ORIGINATING_PROCESS_TYPES.find(type => type === context.originatingProcess);
                setOriginatingProcessType(processType || 'Other');
            }
            // ROUND 49 (owner spec): event-to-matter prefill — the source
            // hearing/adjourned event's date lands in "Next Adjourned /
            // Hearing Date" (editable), and any parties split from the event
            // title seed the two party lists with the nomenclature roles.
            if (context.nextAdjournedDate) {
                setNextAdjournedDate(context.nextAdjournedDate);
                setIsLitigation(true);
            }
            if (context.courtRoom) setCourtRoom(context.courtRoom);
            if (context.originatingProcess) setOriginatingProcess(context.originatingProcess);
            if (Array.isArray(context.claimantNames) && context.claimantNames.length > 0) {
                const fam = matterNomenclatureFor(context.matterType, context.court);
                setClaimants(context.claimantNames.filter(Boolean).map((n: string) => ({ id: Math.random().toString(), name: n, role: fam.sideARole })));
            }
            if (Array.isArray(context.defendantNames) && context.defendantNames.length > 0) {
                const fam = matterNomenclatureFor(context.matterType, context.court);
                setDefendants(context.defendantNames.filter(Boolean).map((n: string) => ({ id: Math.random().toString(), name: n, role: fam.sideBRole })));
            }
            if (context.rcNumber) setRcNumber(context.rcNumber);
            if (context.propertyValue) {
                setPropertyValue(Number(context.propertyValue));
                setBillingModel(BillingModel.FixedFee);
            }
            if (appMode === 'multi' && currentUser) setAssignedUsers(new Set([currentUser.id]));
            if (context.newClientName) {
                setIsCreatingClient(true);
                setNewClientName(context.newClientName);
                if (context.newClientPhone) setNewClientPhone(context.newClientPhone);
                if (context.newClientEmail) setNewClientEmail(context.newClientEmail);
            }
        } else {
            // Check for saved draft in localStorage
            const savedDraft = localStorage.getItem(`draft_newMatter_${currentUser.id}`);
            if (savedDraft) {
                try {
                    const draft = JSON.parse(savedDraft);
                    // TASK 64: restore the draft's stable submission id so a
                    // resubmit stays idempotent against the original save.
                    if (draft.draftId) setSubmissionId(draft.draftId);
                    if (draft.title) setTitle(draft.title);
                    if (draft.matterType) setMatterType(draft.matterType);
                    if (draft.subCategory) setSubCategory(draft.subCategory);
                    if (draft.clientId) setClientId(draft.clientId);
                    if (draft.isLitigation) setIsLitigation(draft.isLitigation);
                    if (draft.suitNumber) setSuitNumber(draft.suitNumber);
                    if (draft.court) setCourt(draft.court);
                    if (draft.billingModel) setBillingModel(draft.billingModel);
                    if (draft.billingFrequency) setBillingFrequency(draft.billingFrequency);
                    if (typeof draft.retainerAutoBillingEnabled === 'boolean') setRetainerAutoBillingEnabled(draft.retainerAutoBillingEnabled);
                } catch (e) {
                    console.error("Failed to parse matter draft", e);
                }
            }
            if (appMode === 'multi' && currentUser) setAssignedUsers(new Set([currentUser.id]));
        }
    }, [isEditing, matterToEdit, initialContext, appMode, currentUser, contacts, addToast]);

    // --- EFFECT: Save Draft ---
    useEffect(() => {
        if (!isEditing && !isSubmitting && title && currentUser?.id) {
            const draft = {
                draftId: submissionId,
                title, matterType, subCategory, clientId, isLitigation, suitNumber, court, billingModel,
                billingFrequency, retainerAutoBillingEnabled,
                lastSaved: new Date().toISOString()
            };
            localStorage.setItem(`draft_newMatter_${currentUser.id}`, JSON.stringify(draft));
        }
    }, [title, matterType, subCategory, clientId, isLitigation, suitNumber, court, billingModel, billingFrequency, retainerAutoBillingEnabled, isEditing, isSubmitting, currentUser, submissionId]);

    const activeWorkflow = availableWorkflows.find(w => w.type === matterType);
    const subCategoryOptions = activeWorkflow?.subCategories ? Object.keys(activeWorkflow.subCategories) : [];

    // ── ROUND 49: Nigerian legal nomenclature matrix ───────────────────
    // Derived from matter type + court + originating process — relabels
    // party sections, Firm-Reps toggles, quick-add presets and placeholders
    // whenever the user switches matter type or court. Pure derivation =
    // zero stale labels on a criminal or petition form.
    const nomenclature = useMemo(
        () => matterNomenclatureFor(matterType, court, originatingProcess),
        [matterType, court, originatingProcess]
    );
    // When the user has NOT explicitly picked a side, the family default
    // follows the nomenclature (criminal → Defendants; others → side A).
    useEffect(() => {
        if (representingTouched) return;
        setRepresentingSide(nomenclature.defaultFirmReps === 'B' ? 'Defendant' : 'Claimant');
    }, [nomenclature.family, representingTouched]);

    // Determine the stages that will be used for this matter.
    // If a sub-category is selected and has stages, use those.
    // Otherwise use the workflow's default stages.
    // This replaces the old generic ['Intake', 'Drafting', 'Review', 'Execution', 'Closed']
    // that was hardcoded when creating a new matter type.
    const effectiveStages = useMemo(() => {
        if (activeWorkflow) {
            if (subCategory && activeWorkflow.subCategories?.[subCategory]?.stages) {
                return activeWorkflow.subCategories[subCategory].stages;
            }
            return activeWorkflow.default?.stages || [];
        }
        return [];
    }, [activeWorkflow, subCategory]);

    const [showWorkflowStages, setShowWorkflowStages] = useState(false);

    // TASK: Removed the useEffect that was CLEARING the subCategory field when
    // the user typed custom text. The old logic was:
    //   if (!isEditing && subCategory && !subCategoryOptions.includes(subCategory)) {
    //       setSubCategory('');
    //   }
    //
    // When subCategoryOptions is empty (no presets), ANY text the user types
    // fails the .includes() check → the effect fires → clears the field.
    // This is why "letters get immediately erased".
    //
    // The fix: only clear subCategory when the MATTER TYPE changes (not when
    // subCategory itself changes), and only if the current subCategory is NOT
    // a custom value (i.e., it was a preset option that no longer applies).
    const prevMatterTypeRef = useRef(matterType);
    useEffect(() => {
        if (matterType !== prevMatterTypeRef.current) {
            // Matter type changed — check if the current subCategory is still valid
            if (!isEditing && subCategory && subCategoryOptions.length > 0 && !subCategoryOptions.includes(subCategory)) {
                setSubCategory('');
            }
            // TASK 64: leaving the "+ Add new sub-category" input open across a
            // practice-area switch would attach the typed name to the WRONG area.
            setIsCreatingNewSubCategory(false);
            prevMatterTypeRef.current = matterType;
        }
    }, [matterType, subCategoryOptions, isEditing, subCategory]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;
        // ROUND 21: an EDIT falls back to the matter's own title — a bound,
        // pre-populated field can never fail with a false "required" prompt.
        const effectiveTitle = title.trim() || (isEditing && matterToEdit ? matterToEdit.title : '');
        if (!effectiveTitle) {
            addToast("Matter Title is required.", { type: 'error' });
            return;
        }
        if (!clientId && !newClientName.trim()) {
            addToast("Please select an existing client or add a new one.", { type: 'error' });
            return;
        }
        if (isCreatingNewType && !newMatterTypeName.trim()) {
            addToast("Please provide a name for the new practice area.", { type: 'error' });
            return;
        }
        if (isCreatingClient && (!newClientName.trim() || !newClientEmail.trim())) {
            addToast("New Client Name and Email are required.", { type: 'error' });
            return;
        }

        setIsSubmitting(true);
        try {
            const activeFirmId = coreState.firmDetails?.id || currentUser.firmId;
            if (!activeFirmId) throw new Error("Critical Error: No Firm ID found.");

            let finalMatterType = matterType;
            let workflow = availableWorkflows.find(w => w.type === finalMatterType);

            if (isCreatingNewType && newMatterTypeName.trim()) {
                finalMatterType = newMatterTypeName.trim();
                workflow = availableWorkflows.find(w => w.type === finalMatterType);
                if (!workflow) {
                    // Use the effective stages from the workflow preview if available,
                    // otherwise use a sensible default. The old hardcoded generic
                    // ['Intake', 'Drafting', 'Review', 'Execution', 'Closed'] is kept
                    // as the fallback only when no stages were defined.
                    const stagesToUse = effectiveStages.length > 0
                        ? effectiveStages
                        : ['Intake', 'In Progress', 'Closed'];
                    workflow = await Promise.resolve(handleAddWorkflow({
                        firmId: activeFirmId,
                        type: finalMatterType,
                        default: { stages: stagesToUse, suggestions: {} },
                        subCategories: subCategory ? { [subCategory]: { stages: stagesToUse, suggestions: {} } } : {},
                    }));
                }
            }

            // TASK: Removed handleAddWorkflowSubCategory call — it was NEVER
            // defined in the codebase, causing 'p is not a function' error.
            // The sub-category is saved as a plain text field on the matter
            // (matterData.subCategory at line 386). It doesn't need to be
            // registered as a workflow sub-category to function.
            // If we need workflow sub-categories in the future, we'll add a
            // proper mutation in Convex and wire it through the context.

            let finalClientId = clientId;
            let clientToCreate: any = null;
            // TASK 64 — CLIENT UUID: generated UP FRONT so the matter can
            // reference the not-yet-created client by a stable id. Previously
            // the matter was created with clientId '' and a backfill update
            // pointed it at the contact's LOCAL uuid — which the Phase B
            // backend merge replaced with the Convex _id, so the lookup never
            // matched and the matter showed "Deleted Client". With the uuid
            // on both records (matter.clientId AND contact.id) the link is
            // durable — and it works for the OFFLINE queue too, where no
            // backfill update was ever queued at all.
            const inlineClientUuid = `contact_${uuidv4()}`;
            if (isCreatingClient) {
                const newContactData = {
                    firmId: activeFirmId,
                    name: newClientName,
                    email: newClientEmail,
                    phone: newClientPhone,
                    contactType: newClientType,
                    category: 'Client'
                };
                if (isEditing) {
                    const newContact = await handleAddContact(newContactData, false);
                    if (newContact) finalClientId = newContact.id;
                    else throw new Error("Failed to create new client contact");
                } else {
                    clientToCreate = { data: { ...newContactData, id: inlineClientUuid }, createPortal: false };
                    finalClientId = inlineClientUuid;
                }
            }

            const matterData: any = {
                firmId: activeFirmId,
                title: effectiveTitle,
                // TASK 64: stable client-generated id — the backend createItem
                // is idempotent on it, so replays/resubmits of the same draft
                // can never duplicate the matter.
                ...(isEditing ? {} : { id: submissionId }),
                clientId: finalClientId,
                type: finalMatterType as MatterType,
                subCategory,
                billingModel, hourlyRate, fixedFeeAmount, billingPercentage, billingBase,
                // Retainer auto-billing config — passed to backend which enforces
                // premium-tier gating (Vega Growth+/Pro or Komplete).
                billingFrequency: billingModel === BillingModel.Retainer ? billingFrequency : undefined,
                retainerAutoBillingEnabled: billingModel === BillingModel.Retainer ? retainerAutoBillingEnabled : false,
                stage: isEditing ? matterToEdit!.stage : 'Intake',
                stageLastUpdated: new Date().toISOString(),
                status: isEditing ? matterToEdit!.status : MatterStatus.Active,
                assignedUsers: Array.from(assignedUsers),
                billingAccess: []
            };

            if (isLitigation) {
                matterData.suitNumber = suitNumber;
                matterData.court = court;
                matterData.judicialDivision = judicialDivision;
                matterData.presidingJudge = presidingJudge;
                matterData.courtRoom = courtRoom;
                // ROUND 1 — Workstream B2: the matter row is BORN with an empty
                // next-adjourned date — the initial date (create) and every
                // change (edit) is recorded by the proceedings transaction
                // immediately after the save (recordProceeding, the field's
                // sole writer). Only the offline queue's replay copy may
                // carry the typed date (no transaction can run offline).
                matterData.nextAdjournedDate = '';
                matterData.originatingProcess = originatingProcess;
                // ROUND 54: the nominal complainant is CRIMINAL-only internal
                // metadata — it is stored on the matter row and NEVER fed
                // into the parties list (partiesList below), the suit title
                // (autoFormatSuitTitle) or any court caption.
                matterData.nominalComplainant = isCriminal ? nominalComplainant.trim() : '';
                matterData.opposingCounsel = ''; // Deprecated, using parties

                // ROUND 57 (appeals chunk): the appeal-chain writes. On an
                // APPELLATE matter these are its own Appeal No / posture /
                // originating link. On an ORIGINATING (trial-level) matter the
                // origin-control's draft values persist as the appeal
                // DECLARATION ("gone on appeal — who appealed, which Appeal
                // No, which posture") even before the appellate matter is
                // created or linked, so typed data never vanishes. onAppeal is
                // also derived TRUE whenever the origin already has linked
                // appellate matters, so the marker can never drift from the
                // chain.
                const linkedChildren = isEditing && matterToEdit
                    ? appellateChildren(matterToEdit, matters).length
                    : 0;
                const formIsAppellate = isAppellateCourt(court) || !!(appealNumber.trim()) || !!(parentMatterId.trim());
                matterData.appealNumber = formIsAppellate ? appealNumber.trim() : draftAppealNumber.trim();
                matterData.appealType = formIsAppellate ? (appealType || '') : (draftAppealType || '');
                matterData.whoAppealed = formIsAppellate ? (whoAppealed || '') : (draftWhoAppealed || '');
                matterData.parentMatterId = formIsAppellate ? (parentMatterId || '') : '';
                matterData.onAppeal = isEditing ? (goneOnAppeal || linkedChildren > 0) : false;

                const partiesList: LitigationParty[] = [
                    ...claimants.filter(p => typeof p.name === 'string' && p.name.trim() !== ''),
                    ...defendants.filter(p => typeof p.name === 'string' && p.name.trim() !== '')
                ];
                matterData.parties = partiesList;
                matterData.specialtyData = {
                    ...(matterToEdit?.specialtyData || {}),
                    // ROUND 49: store the nomenclature-aware label of the side
                    // the firm represents (criminal → 'Defendant' or
                    // 'Prosecution / Complainant'; petition → 'Petitioner';
                    // application → 'Applicant'; appellate → 'Appellant';
                    // civil → 'Claimant'/'Defendant'). Endorsement appearances
                    // and the edit read-back both consume this string.
                    firmRepresentingRole: representingSide === 'Defendant' ? nomenclature.sideBRole : nomenclature.sideARole
                };
            } else {
                matterData.suitNumber = '';
                matterData.court = '';
                matterData.judicialDivision = '';
                matterData.presidingJudge = '';
                matterData.courtRoom = '';
                matterData.nextAdjournedDate = '';
                matterData.originatingProcess = '';
                // ROUND 54: non-criminal categories carry no nominal
                // complainant — the field is cleared, never leaked across
                // a type switch.
                matterData.nominalComplainant = '';
                matterData.opposingCounsel = '';
                // ROUND 57 (appeals chunk): litigation off — no appeal data
                // rides on a non-litigation matter.
                matterData.appealNumber = '';
                matterData.appealType = '';
                matterData.whoAppealed = '';
                matterData.parentMatterId = '';
                matterData.onAppeal = false;
            }

            if (finalMatterType === MatterType.CorporateCommercial) {
                matterData.cacAvailabilityCode = cacAvailabilityCode;
                matterData.rcNumber = rcNumber;
                matterData.shareCapital = shareCapital;
                matterData.annualReturnsDueDate = annualReturnsDueDate;
                matterData.specialtyData = { corporate: { rcNumber, shareCapital, annualReturnsDueDate } };
            } else if (finalMatterType === MatterType.RealEstate) {
                matterData.propertyValue = propertyValue;
                matterData.titleRegistrationDetails = titleRegistrationDetails;
                matterData.transactionStage = transactionStage;
                matterData.specialtyData = { 
                    realEstate: { 
                        purchasePrice: propertyValue, 
                        titleDocument: titleRegistrationDetails as any,
                        propertyId: linkedPropertyId 
                    } 
                };
            } else if (finalMatterType === MatterType.MaritimeAdmiralty) {
                matterData.specialtyData = { maritime: {} };
            } else if (finalMatterType === MatterType.OilGas) {
                matterData.specialtyData = { oilGas: {} };
            } else if (finalMatterType === MatterType.Tax) {
                matterData.specialtyData = { tax: {} };
            }

            // ROUND 54 (unified dates): the next-adjourned day key both save
            // paths (edit + create) hand the canonical sync writer.
            const newDateKeyForCreate = (nextAdjournedDate || '').slice(0, 10);

            if (isEditing && matterToEdit) {
                // ROUND 1 (B2): the edit payload NEVER carries the field — the
                // spread preserves the matter's stored date, and every change
                // (or the litigation→non-litigation clear) goes through the
                // proceedings transaction below (the field's sole writer).
                delete matterData.nextAdjournedDate;
                await onUpdateMatter({ ...matterToEdit, ...matterData });
                // ─── ROUND 1 (Workstream B2) — the canonical date write ───────
                // The form's next-adjourned-date input is a recorded re-fix
                // now: ONE server transaction (recordProceeding) creates /
                // moves the linked court diary row in step (never a duplicate
                // row, never a stale field), writes the proceedings row + the
                // mechanical case note + the audit trail, and moves the field
                // itself. Non-blocking — the matter already saved. A
                // litigation→non-litigation type switch CLEARS the date
                // through the same transaction.
                const oldDateKey = (matterToEdit.nextAdjournedDate || '').slice(0, 10);
                const newDateKey = (nextAdjournedDate || '').slice(0, 10);
                const dateChanged = isLitigation
                    ? !!newDateKey && newDateKey !== oldDateKey
                    : !!oldDateKey; // switching OFF litigation clears a held date
                if (dateChanged) {
                    try {
                        const result = await recordProceeding(
                            buildRefixArgs(
                                {
                                    matter: { ...matterToEdit, ...matterData },
                                    newDayKey: isLitigation ? newDateKey : '',
                                    source: 'matter_form',
                                },
                                lagosToday(),
                            ),
                        );
                        if (result?.eventCreated || result?.eventMoved) {
                            addToast('Next hearing date synced to the diary.', { type: 'success' });
                        }
                    } catch (e) {
                        console.warn('[MatterForm] Proceeding record failed:', e);
                        addToast("The matter saved, but its next hearing date could not be synced to the diary.", { type: 'warning' });
                    }
                }
                // Update property link if changed (TASK 64: non-blocking — an
                // edit must never fail wholesale because a side-link failed)
                if (linkedPropertyId) {
                    try {
                        const prop = coreState.properties.find(p => p.id === linkedPropertyId);
                        if (prop && prop.matterId !== matterToEdit.id) {
                             await dataHandlers.updateItem('properties', { ...prop, id: linkedPropertyId, matterId: matterToEdit.id }, 'Property Link');
                        }
                    } catch (e) {
                        console.warn('[MatterForm] Property link update failed:', e);
                    }
                }
                // ─── Sync retainer schedule on the backend ────────────────
                // This computes nextBillingDate and persists the auto-billing flag.
                // Non-premium firms will have autoBillingEnabled forced to false
                // by the backend (defense-in-depth).
                if (matterData.billingModel === BillingModel.Retainer && matterData.billingFrequency) {
                    try {
                        await upsertRetainerSchedule({
                            sessionToken: bearerToken ?? undefined,
                            matterId: matterToEdit.id,
                            billingFrequency: matterData.billingFrequency,
                            autoBillingEnabled: matterData.retainerAutoBillingEnabled ?? false,
                        });
                    } catch (e) {
                        console.warn('Failed to sync retainer schedule:', e);
                    }
                }
                addToast("Matter updated successfully.", { type: 'success' });
            } else {
                // TASK 64 — persist a NEWLY-TYPED sub-category onto the workflow
                // so it appears in the picker for every future matter. Runs
                // BEFORE the create so the workflow definition exists either
                // way; failures are non-blocking (the matter still saves with
                // the sub-category as a plain text field).
                if (!isEditing && subCategory.trim() && !isCreatingNewType &&
                    subCategoryOptions.length > 0 && !subCategoryOptions.includes(subCategory)) {
                    try {
                        const wf = availableWorkflows.find(w => w.type === finalMatterType);
                        if (wf) {
                            await dataHandlers.handleUpdateWorkflow({
                                ...wf,
                                subCategories: {
                                    ...(wf.subCategories || {}),
                                    [subCategory.trim()]: { stages: effectiveStages.length > 0 ? effectiveStages : ['Intake', 'In Progress', 'Closed'], suggestions: {} },
                                },
                            });
                        }
                    } catch (e) {
                        console.warn('[MatterForm] Could not persist new sub-category to workflow:', e);
                    }
                }

                // TASK: Offline queue — if the device is offline, queue the
                // matter creation in localStorage and notify the user.
                // The useOfflineQueue hook will auto-replay when connection returns.
                // TASK 64: matterData.id (stable draft UUID) + the inline
                // client UUID are already embedded, so the replay links the
                // client correctly and is idempotent against duplicates.
                if (!isOnline) {
                    queueMutation({
                        table: 'matters',
                        // ROUND 1 (B2): the OFFLINE replay copy carries the typed
                        // date (no transaction can run offline); the online
                        // path records it through recordProceeding instead.
                        data: { ...matterData, nextAdjournedDate, userEmail: currentUser?.email },
                        itemName: 'Matter',
                        userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                    });
                    if (clientToCreate) {
                        queueMutation({
                            table: 'contacts',
                            data: { ...clientToCreate.data, userEmail: currentUser?.email },
                            itemName: 'Contact',
                            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                        });
                    }
                    localStorage.removeItem(`draft_newMatter_${currentUser.id}`);
                    setSubmissionId(`matter_${uuidv4()}`); // next form = fresh submission identity
                    addToast('Matter saved offline. It will sync automatically when you reconnect — no need to submit it again.', { type: 'info', duration: 7000 });
                    onClose();
                    return;
                }

                // V3 (V-MATTER-6): CONFLICT-OF-INTEREST SCREEN — runs before
                // the matter is created. The server compares the client,
                // opposing parties and counsel against existing clients,
                // contacts and matters; potential matches are shown for
                // HUMAN review (nothing is auto-declared). Creation proceeds
                // only after a clear screen or a recorded review.
                const clientContactForScreen = contacts.find(c => c.id === finalClientId);
                const opposingForScreen: string[] = isLitigation
                    ? (representingSide === 'Defendant' ? claimants : defendants)
                        .map(p => (typeof p.name === 'string' ? p.name.trim() : ''))
                        .filter(Boolean)
                    : [];
                const screenProceed = await new Promise<boolean>((resolve) => {
                    conflictScreen.run({
                        clientName: clientContactForScreen?.name || newClientName || '',
                        clientEmail: clientContactForScreen?.email || newClientEmail || '',
                        opposingParties: opposingForScreen,
                        counsel: [],
                        onDone: (r) => resolve(r.proceed),
                    });
                });
                if (!screenProceed) {
                    // A human confirmed a genuine conflict — the matter is
                    // NOT created; the form stays open with its data intact.
                    setIsSubmitting(false);
                    return;
                }

                const res = await onAddMatter(matterData, clientToCreate);
                const newMatter = res as any; // onAddMatter returns the matter
                // ROUND 1 (Workstream B2): a NEW matter created with a next
                // hearing date gets it RECORDED immediately — one server
                // transaction (recordProceeding, kind 'refix', source
                // 'matter_form') writes the field (born empty above), the
                // canonical linked diary row (visible on the main calendar,
                // My/Firm Diary and the reminder pipeline — no date set in
                // one surface and missing from the others), the proceedings
                // row + the mechanical case note + the audit trail. Non-
                // blocking — the matter already saved.
                if (isLitigation && newDateKeyForCreate && newMatter?.id) {
                    try {
                        await recordProceeding(
                            buildRefixArgs(
                                { matter: newMatter, newDayKey: newDateKeyForCreate, source: 'matter_form' },
                                lagosToday(),
                            ),
                        );
                    } catch (e) {
                        console.warn('[MatterForm] Proceeding record failed on create:', e);
                    }
                }
                if (!isEditing && originatingFile && originatingRawFile && originatingProcessType) {
                    persistOriginatingProcess(
                        newMatter?.id || matterData.id,
                        effectiveTitle,
                        originatingRawFile,
                        originatingFile,
                        originatingProcessType,
                        submissionId,
                    );
                }
                
                // Bidirectional Link: Update property with new matterId.
                // TASK 64: wrapped — a failed property link must NOT throw
                // after the matter was created (that resurrected the cleared
                // draft via the save-draft effect on setIsSubmitting(false),
                // so the next "new matter" form appeared pre-filled with the
                // last matter's content).
                if (newMatter && linkedPropertyId) {
                    try {
                        const prop = coreState.properties.find(p => p.id === linkedPropertyId);
                        await dataHandlers.updateItem('properties', { ...(prop || {}), id: linkedPropertyId, matterId: newMatter.id }, 'Property Link');
                    } catch (e) {
                        console.warn('[MatterForm] Property link failed (matter is saved):', e);
                        addToast('Matter saved, but linking the property failed — link it from the property page.', { type: 'warning', duration: 6000 });
                    }
                }

                // ─── Sync retainer schedule on the backend ────────────────
                // Sets nextBillingDate = matter.createdAt + 1 cycle so the
                // cron-based retainer scheduler can pick it up at the right time.
                if (newMatter && matterData.billingModel === BillingModel.Retainer && matterData.billingFrequency) {
                    try {
                        await upsertRetainerSchedule({
                            sessionToken: bearerToken ?? undefined,
                            matterId: newMatter.id,
                            billingFrequency: matterData.billingFrequency,
                            autoBillingEnabled: matterData.retainerAutoBillingEnabled ?? false,
                        });
                    } catch (e) {
                        console.warn('Failed to sync retainer schedule:', e);
                    }
                }

                localStorage.removeItem(`draft_newMatter_${currentUser.id}`); // Clear draft on success
                setSubmissionId(`matter_${uuidv4()}`); // TASK 64: next form = fresh submission identity
                addToast("Matter created successfully.", { type: 'success' });
                
                // MARK ALOA ACTION COMPLETED
                if (initialContext?.aloaMessageId) {
                    try {
                        await markAloaActionCompleted({ messageId: initialContext.aloaMessageId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) || undefined });
                    } catch (e) {
                        console.error("Failed to mark ALOA action completed:", e);
                    }
                }
            }
            onClose();
        } catch (err: any) {
            console.error("Submission Error:", err);
            if (parseCapacityCode(err?.message) === 'MATTERS') {
                // C-B: the wall — show the upgrade moment instead of a bare toast.
                setMatterSoftGate(matterGate);
            } else {
                addToast(translateError(err, "save matter"), { type: 'error' });
            }
            setIsSubmitting(false);
        }
    };

    const handleMatterTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const val = e.target.value;
        if (val === '___NEW___') {
            setIsCreatingNewType(true);
            setMatterType('');
        } else {
            setIsCreatingNewType(false);
            setMatterType(val);
            if (val === MatterType.CivilLitigation || val === MatterType.CriminalDefense) {
                setIsLitigation(true);
            }
        }
    };

    const handleUserToggle = (id: string) => {
        setAssignedUsers(prev => {
            const newSet = new Set(prev);
            if (newSet.has(id)) newSet.delete(id);
            else newSet.add(id);
            return newSet;
        });
    };

    const commonInputClass = inputModern;
    const labelClass = "block text-xs font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 ml-0.5";

    const updatePartyList = (side: 'claimants' | 'defendants', newList: LitigationParty[]) => {
        let newTitle = title;
        if (titleAutoGenerated) {
            newTitle = autoFormatSuitTitle(
                side === 'claimants' ? newList : claimants,
                side === 'defendants' ? newList : defendants
            );
        }
        if (side === 'claimants') setClaimants(newList);
        else setDefendants(newList);
        setTitle(newTitle);
    };

    const addParty = (side: 'claimants' | 'defendants', defaultRole: string) => {
        updatePartyList(side, [...(side === 'claimants' ? claimants : defendants), { id: uuidv4(), name: '', role: defaultRole }]);
    };
    const removeParty = (side: 'claimants' | 'defendants', id: string) => {
        updatePartyList(side, (side === 'claimants' ? claimants : defendants).filter((x: any) => x.id !== id));
    };
    const updateParty = (side: 'claimants' | 'defendants', id: string, props: Partial<LitigationParty>) => {
        updatePartyList(side, (side === 'claimants' ? claimants : defendants).map((x: any) => x.id === id ? { ...x, ...props } : x));
    };

    const persistOriginatingProcess = (
        matterId: string,
        matterTitle: string,
        file: File,
        fileDetails: FileDetails,
        processType: OriginatingProcessType,
        stableSubmissionId: string,
    ) => {
        const documentId = `originating_process_${stableSubmissionId}`;
        void (async () => {
            try {
                const storageId = await uploadBlobToConvex(file, () =>
                    generateUploadUrl({ sessionToken: bearerToken ?? undefined })
                );
                const report = originatingAnalysisRef.current;
                const persistedFile: FileDetails = {
                    name: fileDetails.name,
                    type: fileDetails.type,
                    size: fileDetails.size,
                    filePath: '',
                    storageId,
                };
                const analysisFields = report ? {
                    aldiaReport: report,
                    aldiaTransmission: report.transmission,
                    summary: report.summary,
                    riskAnalysis: report.riskAnalysis,
                    extractedMetadata: report.extractedMetadata,
                    dataProtectionAnalysis: report.dataProtection,
                    rpcReview: report.rpcReview,
                    analysisState: 'complete' as const,
                    analysisCompletedAt: new Date().toISOString(),
                } : {
                    analysisState: originatingAnalysisStatus === 'error' ? 'failed' as const : 'pending' as const,
                };
                await dataHandlers.addItem('documents', {
                    id: documentId,
                    firmId: currentUser.firmId || coreState.firmDetails?.id,
                    title: fileDetails.name,
                    matter: { id: matterId, title: matterTitle },
                    matterId,
                    categoryId: 'court_process',
                    dateFiled: new Date().toISOString().slice(0, 10),
                    assignedUsers: [],
                    file: persistedFile,
                    source: 'upload',
                    uploadedBy: currentUser.id,
                    tag: 'originating-process',
                    processType,
                    isCourtProcess: true,
                    litigationStatus: 'draft',
                    ...analysisFields,
                }, 'Originating Process');
                originatingDocumentRef.current = documentId;

                const latestReport = originatingAnalysisRef.current;
                if (latestReport && latestReport !== report) {
                    await dataHandlers.updateItem('documents', {
                        id: documentId,
                        aldiaReport: latestReport,
                        aldiaTransmission: latestReport.transmission,
                        summary: latestReport.summary,
                        riskAnalysis: latestReport.riskAnalysis,
                        extractedMetadata: latestReport.extractedMetadata,
                        dataProtectionAnalysis: latestReport.dataProtection,
                        rpcReview: latestReport.rpcReview,
                        analysisState: 'complete',
                        analysisCompletedAt: new Date().toISOString(),
                    }, 'Originating Process');
                }
            } catch (error) {
                console.error('[MatterForm] Could not persist originating process:', error);
                addToast('Matter saved, but the originating process file could not be attached. Upload it from the matter documents.', { type: 'warning' });
            }
        })();
    };

    const handleOriginatingAnalysisStatus = useCallback((status: 'idle' | 'reading' | 'analyzing' | 'ready' | 'error') => {
        setOriginatingAnalysisStatus(status);
        const documentId = originatingDocumentRef.current;
        if (status === 'error' && documentId) {
            void dataHandlers.updateItem('documents', { id: documentId, analysisState: 'failed' }, 'Originating Process').catch(error => {
                console.error('[MatterForm] Could not update failed ALDIA status:', error);
                addToast('Matter saved, but the failed ALDIA status could not be saved.', { type: 'warning' });
            });
        }
    }, [dataHandlers, addToast]);

    const fillEmptyFieldsFromAnalysis = () => {
        const analysis = originatingAnalysis?.processAnalysis;
        if (!analysis) return;
        const updates: string[] = [];
        const caseNumber = analysis.suitOrChargeNumber?.trim();
        const courtParts = analysis.courtAndDivision?.split(/\s*[,|/]\s*/, 2).map(part => part.trim()).filter(Boolean) || [];
        const judge = analysis.presidingJudgeOrMagistrate?.trim();
        const hearingDate = analysis.keyDates?.hearingDate;
        const isIsoDate = typeof hearingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(hearingDate);
        const namedParties = (analysis.parties || []).filter(party => party.name.trim());
        const claimantParties = namedParties.filter(party => /claimant|applicant|petitioner|appellant|prosecution|complainant|plaintiff/i.test(party.role));
        const defendantParties = namedParties.filter(party => /defendant|respondent|accused/i.test(party.role));
        const hasNamedClaimants = claimants.some(party => party.name.trim());
        const hasNamedDefendants = defendants.some(party => party.name.trim());

        if (!suitNumber.trim() && caseNumber) updates.push(`Suit / charge number: ${caseNumber}`);
        if (!court.trim() && courtParts[0]) updates.push(`Court: ${courtParts[0]}`);
        if (!judicialDivision.trim() && courtParts[1]) updates.push(`Judicial division: ${courtParts[1]}`);
        if (!presidingJudge.trim() && judge) updates.push(`Presiding judge: ${judge}`);
        if (!nextAdjournedDate && isIsoDate) updates.push(`Next hearing date: ${hearingDate}`);
        if (!hasNamedClaimants && claimantParties.length) updates.push(`${nomenclature.sideAPlural}: ${claimantParties.map(party => party.name).join(', ')}`);
        if (!hasNamedDefendants && defendantParties.length) updates.push(`${nomenclature.sideBPlural}: ${defendantParties.map(party => party.name).join(', ')}`);
        if (!updates.length) {
            addToast('ALDIA found no values for currently empty matter fields.', { type: 'info' });
            return;
        }
        if (!window.confirm(`Fill only these empty matter fields from ALDIA's preliminary analysis?\n\n${updates.join('\n')}\n\nExisting values will not be changed. Review all entries before saving.`)) return;

        if (!suitNumber.trim() && caseNumber) setSuitNumber(caseNumber);
        if (!court.trim() && courtParts[0]) setCourt(courtParts[0]);
        if (!judicialDivision.trim() && courtParts[1]) setJudicialDivision(courtParts[1]);
        if (!presidingJudge.trim() && judge) setPresidingJudge(judge);
        if (!nextAdjournedDate && isIsoDate) setNextAdjournedDate(hearingDate);
        if (!hasNamedClaimants && claimantParties.length) {
            setClaimants(claimantParties.map(party => ({ id: uuidv4(), name: party.name, role: cRole })));
        }
        if (!hasNamedDefendants && defendantParties.length) {
            setDefendants(defendantParties.map(party => ({ id: uuidv4(), name: party.name, role: dRole })));
        }
    };

    // ROUND 49: the nomenclature matrix replaces the old originating-process
    // substring heuristic (which also mislabelled "Writ of Summons" matters as
    // Applicant/Respondent). Civil → Claimants/Defendants; petition →
    // Petitioners/Respondents; application → Applicants/Respondents; appellate
    // → Appellants/Respondents; criminal → Prosecution/Complainant vs Defendants.
    const cRole = nomenclature.sideARole;
    const dRole = nomenclature.sideBRole;
    const cPlural = nomenclature.sideAPlural;
    const dPlural = nomenclature.sideBPlural;

    // ─── ROUND 57 (appeals chunk): chain derivations + control actions ──
    // This form describes an appellate matter when its court is the Court of
    // Appeal / Supreme Court, an Appeal No is present, or it is linked to an
    // originating matter. Everything else is (at most) an origin.
    const formIsAppellate = isAppellateCourt(court) || !!(appealNumber.trim()) || !!(parentMatterId.trim());
    const linkedChain = isEditing && matterToEdit ? appealChainOf(matterToEdit, matters) : [];
    const linkedChildren = isEditing && matterToEdit ? appellateChildren(matterToEdit, matters) : [];
    // If the user re-files the matter itself at an appellate court, the
    // origin-control's declaration moves with it (typed data never vanishes).
    const appellateCourtTouchedRef = useRef(false);
    useEffect(() => {
        if (isAppellateCourt(court) && !appellateCourtTouchedRef.current) {
            appellateCourtTouchedRef.current = true;
            if (!appealNumber && (draftAppealNumber.trim() || draftWhoAppealed)) {
                setAppealNumber(draftAppealNumber);
                setAppealType(draftAppealType);
                setWhoAppealed(draftWhoAppealed);
            }
            return;
        }
        if (!isAppellateCourt(court)) appellateCourtTouchedRef.current = false;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [court]);

    // CREATE the appellate matter from the origin-control's draft values.
    // The child inherits client/parties/billing from the originating matter,
    // carries its own Appeal No / posture / who-appealed, relabels parties to
    // Appellant/Respondent per Nigerian appellate nomenclature, and links
    // back via parentMatterId.
    const handleCreateAppellateMatter = async () => {
        if (!isEditing || !matterToEdit) return;
        if (!isOnline) {
            addToast("You're offline — reconnect to create the appellate matter (the declaration still saves with this matter).", { type: 'warning' });
            return;
        }
        setAppealBusy('create');
        try {
            const activeFirmId = coreState.firmDetails?.id || currentUser.firmId;
            if (!activeFirmId) throw new Error("Critical Error: No Firm ID found.");
            const draft = buildAppellateMatterDraft(matterToEdit, {
                court: appealCourtChoice,
                appealNumber: draftAppealNumber,
                appealType: draftAppealType,
                whoAppealed: draftWhoAppealed,
                assignedUsers: Array.from(assignedUsers),
                id: `matter_${uuidv4()}`,
            });
            (draft as any).firmId = activeFirmId;
            const created = (await onAddMatter(draft as any, null)) as any;
            // Flip the origin's on-appeal marker immediately (optimistic
            // updateItem) so the chain is visible even before this form saves.
            try {
                await dataHandlers.updateItem('matters', { id: matterToEdit.id, onAppeal: true }, 'Matter appeal link');
            } catch (e) {
                console.warn('[MatterForm] Could not set the on-appeal marker (the appellate matter is created):', e);
            }
            setGoneOnAppeal(true);
            addToast(`Appellate matter created — "${draft.title}" (${appealCourtChoice}) is linked to this matter.`, { type: 'success' });
            if (created?.id) setAppealLinkTarget('');
        } catch (e: any) {
            console.error('Appeal matter creation failed:', e);
            addToast(translateError(e, 'create the appellate matter'), { type: 'error' });
        } finally {
            setAppealBusy('');
        }
    };

    // LINK an existing matter as this matter's appellate matter: writes the
    // chain link + the draft appeal details onto that matter.
    const handleLinkAppealMatter = async () => {
        if (!appealLinkTarget || !isEditing || !matterToEdit) return;
        const target = matters.find(m => m.id === appealLinkTarget);
        if (!target) return;
        setAppealBusy('link');
        try {
            await onUpdateMatter({
                ...target,
                parentMatterId: matterToEdit.id,
                appealNumber: draftAppealNumber.trim(),
                appealType: draftAppealType || '',
                whoAppealed: draftWhoAppealed || '',
            });
            try {
                await dataHandlers.updateItem('matters', { id: matterToEdit.id, onAppeal: true }, 'Matter appeal link');
            } catch (e) {
                console.warn('[MatterForm] Could not set the on-appeal marker (the link itself is saved):', e);
            }
            setGoneOnAppeal(true);
            setAppealLinkTarget('');
            addToast(`"${target.title}" is now linked as an appellate matter of this matter.`, { type: 'success' });
        } catch (e: any) {
            console.error('Appeal link failed:', e);
            addToast(translateError(e, 'link the appellate matter'), { type: 'error' });
        } finally {
            setAppealBusy('');
        }
    };

    // (ROUND 21 note: the live auto-title mechanism is updatePartyList just
    // below — parties fill the title of a NEW litigation matter while the
    // user has not typed their own. The removed Auto/Unlock buttons are the
    // only UX for it; the field itself is always editable now.)

    // ─── Accordion State ──────────────────────────────────────────────
    // ROUND 21 — Deep-Linked Accordion Routing: a workflow that opens this
    // modal can name its target section — openModal('newMatter'/'editMatter',
    // id, { focusSection: 'court' | 'parties' | 'basics' | … }) — and the
    // exact accordion opens, scrolls into view and takes focus.
    const focusSection = (initialContext as { focusSection?: string } | null | undefined)?.focusSection;
    const SECTION_ALIASES: Record<string, string> = {
        court: 'litigation', parties: 'litigation', litigation: 'litigation',
        basics: 'title', title: 'title',
        client: 'client', billing: 'billing', team: 'assignedTeam', assignedTeam: 'assignedTeam',
        classification: 'classification',
    };
    const focusTarget = focusSection ? (SECTION_ALIASES[focusSection] || null) : null;

    // ─── Accordion State (ROUND 57 defaults rewrite) ──────────────────
    // Owner spec 2026-12-09: in the EDIT form every accordion starts CLOSED
    // except ONE — the Case Details accordion when the matter already has
    // case details, or the deep-linked target when a workflow opened the
    // modal aimed at a specific section ("open only that targeted
    // accordion"). A NEW matter keeps the creation defaults (Practice Area
    // + Client, litigation when litigation-type), again except a targeted
    // section which opens alone.
    const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
        if (focusTarget) {
            return {
                classification: false, title: false, client: false,
                assignedTeam: false, billing: false,
                litigation: false,
                [focusTarget]: true,
            };
        }
        if (isEditing) {
            return {
                classification: false,
                title: false,
                client: false,
                assignedTeam: false,
                billing: false,
                // Case Details open (and only it) when the matter has them.
                litigation: matterToEdit ? hasCaseDetails(matterToEdit) : false,
            };
        }
        return {
            classification: true,
            title: false,
            client: true,
            assignedTeam: false,
            billing: false,
            litigation: isLitigation,
        };
    });
    // Re-sync the Case Details accordion when the edit load (or a
    // contextual prefill) flips litigation on after mount — the initializer
    // only runs once. NEVER re-opens anything while a deep-linked target
    // section owns the modal (that section stays the only open one), and
    // never re-closes a section the user opened by hand.
    const focusTargetRef = useRef<string | null>(focusTarget);
    useEffect(() => {
        if (isLitigation && !openSections.litigation && !focusTargetRef.current) {
            setOpenSections(prev => ({ ...prev, litigation: true }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLitigation]);
    const toggleSection = useCallback((id: string) => {
        setOpenSections(prev => ({ ...prev, [id]: !prev[id] }));
    }, []);

    // Deep-linked target: scrolls into view and focuses the header. The
    // section itself was opened ALONE by the initializer above.
    useEffect(() => {
        if (!focusTarget) return;
        const timer = window.setTimeout(() => {
            const element = document.querySelector(`[data-section-id="${focusTarget}"]`);
            if (!element) return;
            element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            const header = element.querySelector('button[type="button"]') as HTMLElement | null;
            header?.focus({ preventScroll: true });
        }, 150);
        return () => window.clearTimeout(timer);
    }, [focusTarget]);

    // Avatar-stack badge for Assigned Team (shown when section is collapsed).
    // Renders up to 3 user avatars + an overflow "+N" pill.
    const assignedTeamBadge = useMemo(() => {
        if (openSections.assignedTeam) return null;
        const list = (props.users || []).filter(u => assignedUsers.has(u.id));
        if (list.length === 0) return null;
        const shown = list.slice(0, 3);
        const extra = list.length - shown.length;
        return (
            <div className="flex items-center -space-x-1.5 mr-1">
                {shown.map(u => (
                    <div
                        key={u.id}
                        className={`h-6 w-6 rounded-full flex items-center justify-center text-white font-bold text-[10px] ring-2 ring-white dark:ring-zinc-800 ${getUserColor(u.name)}`}
                        title={u.name}
                    >
                        {getInitials(u.name)}
                    </div>
                ))}
                {extra > 0 && (
                    <div className="h-6 w-6 rounded-full bg-slate-200 dark:bg-zinc-700 flex items-center justify-center text-slate-600 dark:text-zinc-300 font-bold text-[10px] ring-2 ring-white dark:ring-zinc-800">
                        +{extra}
                    </div>
                )}
            </div>
        );
    }, [props.users, assignedUsers, openSections.assignedTeam]);

    return (
        <form onSubmit={handleSubmit} onChange={markDirty} className="flex flex-col h-full">
            {/* ── SOURCE EVENT CONTEXT (Vox provenance round, owner spec
                2026-12-03): a matter created from an unlinked calendar event
                (Create Matter in Event Details) opens pre-filled — this block
                shows the notes / Vox transcript reference the prefill came
                from, so the lawyer can see exactly what was dictated before
                filing the matter. */}
            {initialContext?.fromEvent?.description && (
                <div className="mb-3 p-3 rounded-lg border border-primary-100 dark:border-primary-900/40 bg-primary-50/50 dark:bg-primary-900/10">
                    <p className="text-2xs font-black uppercase tracking-widest text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
                        Prefilled from calendar event{initialContext?.fromEvent?.title ? ` — “${initialContext.fromEvent.title}”` : ''}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1.5 whitespace-pre-line leading-relaxed max-h-32 overflow-y-auto">{initialContext.fromEvent.description}</p>
                </div>
            )}
            {/* 2. SCROLLABLE FORM BODY — only this section scrolls.
                flex-1 + min-h-0 + overflow-y-auto makes it the scroll
                container. The footer below is a flex-shrink-0 sibling
                that always pins to the bottom of the modal.
                -mt-3 sm:-mt-5 cancels the Modal body's top padding so
                the form content starts flush at the top. */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-2 sm:space-y-3 -mt-3 sm:-mt-5 pb-4">

                {/* ── CLASSIFICATION (accordion) ── */}
                <AccordionSection
                    id="classification"
                    isOpen={!!openSections.classification}
                    onToggle={toggleSection}
                    title={isProperty ? 'Category' : 'Practice Area'}
                    subtitle="Classification"
                    icon={<BriefcaseIcon className="w-3.5 h-3.5" />}
                    iconBg="bg-indigo-600"
                >

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 p-1">
                        <div className="space-y-1.5">
                            <label className={labelClass}>{isProperty ? 'Category' : 'Practice Area'}</label>
                            {!isCreatingNewType ? (
                                <select
                                    value={matterType}
                                    onChange={handleMatterTypeChange}
                                    className={commonInputClass}
                                    required
                                >
                                    <option value="" disabled>{isProperty ? '-- Select Category --' : '-- Select Area --'}</option>
                                    {(availableWorkflows || []).map(w => <option key={w.id} value={w.type}>{w.type}</option>)}
                                    <option value="___NEW___">{isProperty ? '+ Add New Category' : '+ Add New Area'}</option>
                                </select>
                            ) : (
                                <div className="flex gap-2">
                                    <input autoComplete="off" data-lpignore="true" 
                                        type="text"
                                        value={newMatterTypeName}
                                        onChange={e => setNewMatterTypeName(e.target.value)}
                                        placeholder="Enter Area Name..."
                                        className={commonInputClass}
                                        autoFocus
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setIsCreatingNewType(false)}
                                        className="text-xs text-red-500 dark:text-red-400 font-bold hover:bg-red-50 dark:hover:bg-red-950/40 dark:hover:bg-red-900/10 px-3 rounded-lg transition-colors"
                                    >
                                        Cancel
                                    </button>
                                </div>
                            )}
                        </div>
                        <div className="space-y-1.5">
                            <label className={labelClass}>Sub-Category</label>
                            {subCategoryOptions.length > 0 && !isCreatingNewSubCategory ? (
                                <select
                                    value={subCategoryOptions.includes(subCategory) ? subCategory : ''}
                                    onChange={e => {
                                        if (e.target.value === '___NEW_SUB___') {
                                            setIsCreatingNewSubCategory(true);
                                            setSubCategory('');
                                        } else {
                                            setSubCategory(e.target.value);
                                        }
                                    }}
                                    className={commonInputClass}
                                >
                                    <option value="">-- No Sub-Category --</option>
                                    {subCategoryOptions.map(sc => (
                                        <option key={sc} value={sc}>{sc}</option>
                                    ))}
                                    {/* TASK 64: replaces the dead "Other / Custom" option (value=""
                                        that could never be typed into) with a real affordance —
                                        switching to a free-text input below. */}
                                    <option value="___NEW_SUB___">+ Add new sub-category…</option>
                                </select>
                            ) : (
                                <div className="flex gap-2">
                                    {/* TASK 64: shared ui primitives (ADR-0004) — the
                                        raw-element ratchet forbids adding new form
                                        elements outside the ui layer. */}
                                    <UIInput
                                        styleVariant="modern"
                                        type="text"
                                        value={subCategory}
                                        onChange={e => setSubCategory(e.target.value)}
                                        placeholder={subCategoryOptions.length > 0 ? 'New sub-category name…' : 'Optional Sub-Category...'}
                                        autoFocus={isCreatingNewSubCategory}
                                    />
                                    {isCreatingNewSubCategory && (
                                        <UIButton
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => { setIsCreatingNewSubCategory(false); setSubCategory(''); }}
                                            className="flex-shrink-0"
                                        >
                                            Cancel
                                        </UIButton>
                                    )}
                                </div>
                            )}
                            {subCategoryOptions.length > 0 && !isCreatingNewSubCategory && (
                                <p className="text-2xs text-slate-400 dark:text-zinc-500">
                                    Sort matters into a finer breakdown (e.g. Divorce Petition under Family Law). New entries are saved to the practice area for reuse.
                                </p>
                            )}
                        </div>
                    </div>

                    {/* WORKFLOW STAGES PREVIEW — subtle, collapsible */}
                    {matterType && (
                        <div className="mt-1">
                            <button
                                type="button"
                                onClick={() => setShowWorkflowStages(v => !v)}
                                className="flex items-center gap-1.5 text-2xs font-bold text-slate-500 dark:text-zinc-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                            >
                                <svg className={`w-3 h-3 transition-transform ${showWorkflowStages ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                                </svg>
                                {effectiveStages.length > 0
                                    ? `Workflow: ${effectiveStages.length} stages`
                                    : 'No workflow stages — click to create'}
                            </button>
                            {showWorkflowStages && (
                                <div className="mt-2 p-2.5 bg-slate-50 dark:bg-zinc-900/50 rounded-lg border border-slate-100 dark:border-zinc-700/50">
                                    {effectiveStages.length > 0 ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {effectiveStages.map((stage: string, i: number) => (
                                                <span key={i} className="inline-flex items-center gap-1 px-2 py-1 bg-white dark:bg-zinc-800 rounded-md text-2xs font-bold text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700">
                                                    <span className="text-primary-500">{i + 1}.</span> {stage}
                                                </span>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-2xs text-slate-500 dark:text-zinc-400 italic mb-2">No workflow defined for this type. A default will be created on save.</p>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => openModal?.('editWorkflow', activeWorkflow?.id, {
                                            isNewSub: !activeWorkflow,
                                            matterType: matterType,
                                            subCategoryName: subCategory || undefined,
                                        })}
                                        className="mt-2 text-2xs font-bold text-primary-600 dark:text-primary-300 dark:text-primary-400 hover:underline flex items-center gap-1"
                                    >
                                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                        </svg>
                                        {effectiveStages.length > 0 ? 'Edit stages' : 'Create workflow'}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                </AccordionSection>

                {/* ── MATTER TITLE (accordion) ── */}
                <AccordionSection
                    id="title"
                    isOpen={!!openSections.title}
                    onToggle={toggleSection}
                    title="Matter Title"
                    subtitle="Identification"
                    icon={<DocumentTextIcon className="w-3.5 h-3.5" />}
                    iconBg="bg-slate-600"
                >
                    <div className="space-y-1.5">
                        <label className={labelClass}>Matter Title</label>
                        {/* ROUND 21 (owner directive): the Auto/Unlock buttons are
                            GONE and the field is never disabled. A NEW litigation
                            matter still gets a live title from its parties (below);
                            an edit never regenerates the existing title. */}
                        <input autoComplete="off" data-lpignore="true"
                            type="text"
                            value={title}
                            onChange={e => {
                                setTitle(e.target.value);
                                if (isLitigation) setTitleAutoGenerated(false);
                            }}
                            className={commonInputClass}
                            placeholder="e.g. In the Matter of Land Recovery at Lekki Phase I"
                            required
                        />
                        {isLitigation && titleAutoGenerated && !isEditing && title ? (
                            <p className="text-2xs text-slate-400 dark:text-zinc-500">From the parties above — type to replace.</p>
                        ) : null}
                    </div>
                </AccordionSection>

                {/* ── CLIENT (accordion) ── */}
                <AccordionSection
                    id="client"
                    isOpen={!!openSections.client}
                    onToggle={toggleSection}
                    title="Client"
                    subtitle="Engagement"
                    icon={<UserIcon className="w-3.5 h-3.5" />}
                    iconBg="bg-indigo-600"
                >
                    <div className="space-y-2 sm:space-y-3">
                        <div className="flex justify-between items-center mb-1">
                            <label className={labelClass}>{clientLabel}</label>
                            <button
                                type="button"
                                onClick={() => setIsCreatingClient(!isCreatingClient)}
                                className="text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline flex items-center gap-1"
                            >
                                {isCreatingClient ? 'Cancel & Select' : '+ Create Profile'}
                            </button>
                        </div>

                        {isCreatingClient ? (
                            <div className="p-3 sm:p-4 bg-slate-50/50 dark:bg-zinc-900/50 rounded-2xl border border-slate-100 dark:border-zinc-800 space-y-2 sm:space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                    <input autoComplete="off" data-lpignore="true"  type="text" value={newClientName} onChange={e => setNewClientName(e.target.value)} className={commonInputClass} placeholder="Client Legal Name" />
                                    <input autoComplete="off" data-lpignore="true"  type="email" value={newClientEmail} onChange={e => setNewClientEmail(e.target.value)} className={commonInputClass} placeholder="Contact Email" />
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                    <div className="relative">
                                        <PhoneIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                                        <input autoComplete="off" data-lpignore="true"  type="tel" value={newClientPhone} onChange={e => setNewClientPhone(e.target.value)} className={`${commonInputClass} pl-11`} placeholder="Phone Number" />
                                    </div>
                                    <select value={newClientType} onChange={e => setNewClientType(e.target.value as ContactType)} className={commonInputClass}>
                                        <option value={ContactType.Individual}>Individual</option>
                                        <option value={ContactType.Company}>Company</option>
                                    </select>
                                </div>
                            </div>
                        ) : (
                            <div className="relative group">
                                <SearchIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-400 group-focus-within:text-primary-500 transition-colors" />
                                <select value={clientId} onChange={e => setClientId(e.target.value)} className={`${commonInputClass} pl-11 ring-primary-500/0 focus:ring-primary-500/20`} required>
                                    <option value="" disabled>-- Select Client --</option>
                                    {contacts.filter(c => c.category === 'Client').map(c => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* Property Link for Real Estate */}
                        {matterType === 'Real Estate' && clientId && (
                            <div className="space-y-1.5 animate-in fade-in slide-in-from-top-2 duration-300">
                                <label className={labelClass}>Link to Property Portfolio</label>
                                <select
                                    value={linkedPropertyId}
                                    onChange={e => setLinkedPropertyId(e.target.value)}
                                    className={commonInputClass}
                                >
                                    <option value="">-- No Linked Property --</option>
                                    {(coreState.properties || []).filter(p => p.contactId === clientId).map(p => (
                                        <option key={p.id} value={p.id}>{p.address.split('\n')[0]}</option>
                                    ))}
                                </select>
                                <p className="text-2xs text-slate-400 dark:text-zinc-400 px-1 italic">
                                    Linking a property synchronizes dispute details and status tracking.
                                </p>
                            </div>
                        )}
                    </div>
                </AccordionSection>

                {/* ── ASSIGNED TEAM (separate accordion — multi-user mode only) ── */}
                {appMode === 'multi' && (
                    <AccordionSection
                        id="assignedTeam"
                        isOpen={!!openSections.assignedTeam}
                        onToggle={toggleSection}
                        title="Assigned Team"
                        subtitle="Matter Access"
                        icon={<UserIcon className="w-3.5 h-3.5" />}
                        iconBg="bg-violet-600"
                        badge={assignedTeamBadge}
                    >
                        <UserAssignment
                            allUsers={props.users}
                            assignedUserIds={assignedUsers}
                            onToggle={handleUserToggle}
                            appMode={appMode}
                        />
                    </AccordionSection>
                )}

                {/* ── BILLING (accordion) ── */}
                <AccordionSection
                    id="billing"
                    isOpen={!!openSections.billing}
                    onToggle={toggleSection}
                    title="Billing Settings"
                    subtitle="Fee Structure"
                    icon={<CurrencyDollarIcon className="w-3.5 h-3.5" />}
                    iconBg="bg-emerald-600"
                >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 p-1">
                        <div className="space-y-1.5">
                            <label className={labelClass}>Billing Model</label>
                            <div className="flex flex-wrap gap-1.5 bg-white dark:bg-zinc-800 p-1 rounded-lg ring-1 ring-slate-200 dark:ring-zinc-700/50 shadow-sm">
                                {Object.values(BillingModel).map((model) => (
                                    <button
                                        key={model}
                                        type="button"
                                        onClick={() => setBillingModel(model)}
                                        className={`px-3 py-1.5 text-3xs font-black uppercase tracking-widest rounded-lg transition-all ${billingModel === model ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300'}`}
                                    >
                                        {model}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-2 sm:space-y-3">
                            {billingModel === BillingModel.Hourly && (
                                <div className="animate-in fade-in slide-in-from-right-2 duration-300">
                                    <label className={labelClass}>Standard Hourly Rate (₦)</label>
                                    <div className="relative">
                                        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">₦</div>
                                        <input autoComplete="off" data-lpignore="true" 
                                            type="text"
                                            value={formatNumberWithCommas(hourlyRate)}
                                            onChange={e => setHourlyRate(parseFormattedNumber(e.target.value))}
                                            className={`${commonInputClass} pl-10 text-right`}
                                        />
                                    </div>
                                    <p className="text-2xs font-medium text-slate-400 dark:text-zinc-400 mt-2 px-1">Applied to time entries.</p>
                                </div>
                            )}
                            {(billingModel === BillingModel.FixedFee || billingModel === BillingModel.Retainer || billingModel === BillingModel.Contingency) && (
                                <div className="animate-in fade-in slide-in-from-right-2 duration-300">
                                    <label className={labelClass}>{billingModel === BillingModel.FixedFee ? 'Total Fee' : billingModel === BillingModel.Retainer ? 'Retainer Amount' : 'Contingency Fee'} (₦)</label>
                                    <div className="relative">
                                        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">₦</div>
                                        <input autoComplete="off" data-lpignore="true" 
                                            type="text"
                                            value={formatNumberWithCommas(fixedFeeAmount)}
                                            onChange={e => setFixedFeeAmount(parseFormattedNumber(e.target.value))}
                                            className={`${commonInputClass} pl-10 text-right`}
                                        />
                                    </div>
                                    <p className="text-2xs font-medium text-slate-400 dark:text-zinc-400 mt-2 px-1">Consolidated fee structure for the engagement.</p>
                                </div>
                            )}
                            
                            {billingModel === BillingModel.Percentage && (
                                <div className="animate-in fade-in slide-in-from-right-2 duration-300 grid grid-cols-2 gap-3">
                                    <div>
                                        <label className={labelClass}>Percentage (%)</label>
                                        <div className="relative">
                                            <input autoComplete="off" data-lpignore="true" 
                                                type="number"
                                                step="0.1"
                                                value={billingPercentage}
                                                onChange={e => setBillingPercentage(parseFloat(e.target.value))}
                                                className={`${commonInputClass} pr-10`}
                                                placeholder="2.5"
                                            />
                                            <div className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">%</div>
                                        </div>
                                    </div>
                                    <div>
                                        <label className={labelClass}>Basis</label>
                                        <select 
                                            value={billingBase} 
                                            onChange={e => setBillingBase(e.target.value as any)}
                                            className={commonInputClass}
                                        >
                                            <option value="Rent">of Rent</option>
                                            <option value="Value">of Property Value</option>
                                            <option value="Outcome">of Outcome / Judgement</option>
                                            <option value="Custom">Custom Base</option>
                                        </select>
                                    </div>
                                    <p className="col-span-2 text-2xs font-medium text-slate-400 dark:text-zinc-400 px-1">Calculated as {billingPercentage}% of the selected basis.</p>
                                </div>
                            )}

                            {/* ─── RETAINER AUTO-BILLING SUB-CONFIG ──────────────────────────
                                Only visible when the user picks "Retainer" as the billing model.
                                Exposes a Payment Frequency selector (Weekly/Monthly/Quarterly/
                                Bi-Annually/Annually) and an auto-invoicing toggle.

                                Feature gate: `canUseRetainerAutoBilling` (Vega Growth+/Pro +
                                Komplete only). Lower-tier users can still select the Retainer
                                model itself (manual invoicing), but the auto-billing toggle is
                                locked and prompts an upgrade.
                            */}
                            {billingModel === BillingModel.Retainer && (
                                <div className="animate-in fade-in slide-in-from-right-2 duration-300 col-span-full mt-2 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40/60 dark:bg-emerald-900/10 border border-emerald-200/60 dark:border-emerald-800/30 space-y-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-2xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-widest leading-none mb-0.5">Recurring Retainer</p>
                                            <h4 className="text-sm font-bold text-slate-800 dark:text-white">Payment Frequency</h4>
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                                System auto-generates a draft invoice per cycle, staged for your review in the Billing Monitor.
                                            </p>
                                        </div>
                                        <div className={`shrink-0 px-2 py-1 rounded-full text-3xs font-black uppercase tracking-wider ${features.canUseRetainerAutoBilling ? 'bg-emerald-600 text-white' : 'bg-slate-300 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400'}`}>
                                            {features.canUseRetainerAutoBilling ? 'Premium' : 'Upgrade'}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap gap-1.5 bg-white dark:bg-zinc-800 p-1 rounded-lg ring-1 ring-slate-200 dark:ring-zinc-700/50 shadow-sm">
                                        {Object.values(BillingFrequency).map((freq) => (
                                            <button
                                                key={freq}
                                                type="button"
                                                onClick={() => setBillingFrequency(freq)}
                                                className={`px-3 py-1.5 text-3xs font-black uppercase tracking-widest rounded-lg transition-all ${billingFrequency === freq ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300'}`}
                                            >
                                                {freq}
                                            </button>
                                        ))}
                                    </div>

                                    {/* Auto-billing toggle — locked for non-premium tiers */}
                                    <div className="flex items-center justify-between gap-3 pt-1">
                                        <div className="flex-1">
                                            <p className="text-2xs font-bold text-slate-700 dark:text-zinc-200">
                                                Automated Invoicing
                                            </p>
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                                {features.canUseRetainerAutoBilling
                                                    ? 'Enables cron-based invoice generation + email staging.'
                                                    : 'Upgrade to Vega Growth+ or Komplete to enable cron-based auto-invoicing.'}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!features.canUseRetainerAutoBilling) {
                                                    openModal?.('upgradePlan');
                                                    return;
                                                }
                                                setRetainerAutoBillingEnabled(prev => !prev);
                                            }}
                                            className={`w-11 h-6 rounded-full p-0.5 transition-all duration-500 ease-in-out shrink-0 ${retainerAutoBillingEnabled && features.canUseRetainerAutoBilling ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-zinc-700'}`}
                                            aria-label="Toggle automated retainer invoicing"
                                        >
                                            <div className={`w-5 h-5 bg-white dark:bg-zinc-900 rounded-full shadow-sm transform transition-transform duration-300 ${retainerAutoBillingEnabled && features.canUseRetainerAutoBilling ? 'translate-x-5' : 'translate-x-0'}`} />
                                        </button>
                                    </div>

                                    {retainerAutoBillingEnabled && features.canUseRetainerAutoBilling && (
                                        <div className="flex items-center gap-2 pt-1 text-2xs text-emerald-700 dark:text-emerald-400 font-medium">
                                            <CalendarIcon className="w-3 h-3" />
                                            <span>
                                                Next invoice will stage automatically based on the {billingFrequency.toLowerCase()} cycle starting from matter creation.
                                            </span>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </AccordionSection>

                {/* ── CASE DETAILS / LITIGATION (accordion with toggle accessory) ── */}
                <AccordionSection
                    id="litigation"
                    isOpen={!!openSections.litigation}
                    onToggle={toggleSection}
                    title={isProperty ? 'Property Details' : 'Case Details'}
                    subtitle="Litigation"
                    icon={<GavelIconLarge className="w-3 h-3" />}
                    iconBg={isLitigation ? 'bg-rose-600' : 'bg-slate-400'}
                    disableHeaderToggle={true}
                    accessory={
                        <button
                            type="button"
                            onClick={() => {
                                const next = !isLitigation;
                                setIsLitigation(next);
                                // Auto-expand when turning litigation on, auto-collapse when off.
                                setOpenSections(prev => ({ ...prev, litigation: next }));
                            }}
                            className={`w-14 h-7 rounded-full p-1 transition-all duration-500 ease-in-out shrink-0 ${isLitigation ? 'bg-rose-600' : 'bg-slate-300 dark:bg-zinc-700'}`}
                            aria-label="Toggle litigation details"
                        >
                            <div className={`w-5 h-5 bg-white dark:bg-zinc-900 rounded-full shadow-sm transform transition-transform duration-300 ${isLitigation ? 'translate-x-7' : 'translate-x-0'}`} />
                        </button>
                    }
                >
                    {isLitigation ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 animate-in fade-in slide-in-from-top-4 duration-500">
                            {/* ROUND 21: party suggestions from the firm's
                                contacts (native datalist — never blocks
                                manual entry). */}
                            <datalist id="matter-party-suggestions">
                                {contacts.filter(c => c.name).slice(0, 300).map(c => (
                                    <option key={`c-${c.id}`} value={c.name} />
                                ))}
                                {matterToEdit?.parties?.filter(p => p.name).map(p => (
                                    <option key={`p-${p.id}`} value={p.name} />
                                ))}
                            </datalist>
                            <div className="space-y-1.5">
                                <label className={labelClass}>Jurisdiction / Court</label>
                                {/* ROUND 49: no blind default — explicit
                                    "-- Select Court --" until the user (or
                                    the event prefill) sets one. */}
                                <select value={court} onChange={e => setCourt(e.target.value)} className={commonInputClass}>
                                    <option value="">-- Select Court --</option>
                                    {Object.values(CourtType).map(ct => <option key={ct} value={ct}>{ct}</option>)}
                                </select>
                            </div>
                            <div className="space-y-1.5">
                                <label className={labelClass}>Suit Number</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" value={suitNumber} onChange={e => setSuitNumber(e.target.value)} className={commonInputClass} placeholder="e.g. FHC/L/CS/2024" />
                            </div>
                            <div className="space-y-1.5">
                                <label className={labelClass}>Judicial Division</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" value={judicialDivision} onChange={e => setJudicialDivision(e.target.value)} className={commonInputClass} placeholder="e.g. Lagos Mainland" />
                            </div>
                            <div className="space-y-1.5">
                                <label className={labelClass}>Presiding Judge</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" value={presidingJudge} onChange={e => setPresidingJudge(e.target.value)} className={commonInputClass} placeholder="Enter Name..." />
                            </div>
                            <div className="space-y-1.5 md:col-span-2 mt-2">
                                <div className="p-3 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700/50">
                                    <div className="flex items-center justify-between mb-3">
                                        <div>
                                            <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest">Litigation Parties</p>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-2">
                                                <span className="text-2xs font-bold text-slate-400 dark:text-zinc-400">Firm Reps:</span>
                                                <div className="flex gap-1">
                                                    {(['Claimant', 'Defendant'] as const).map(r => (
                                                        <button
                                                            key={r} type="button"
                                                            onClick={() => {
                                                                setRepresentingSide(r);
                                                                // ROUND 49: an explicit click locks the choice —
                                                                // later type/court switches no longer re-default it.
                                                                setRepresentingTouched(true);
                                                            }}
                                                            className={`px-2 py-1 text-3xs font-bold rounded transition-colors ${
                                                                representingSide === r
                                                                    ? 'bg-primary-500 text-white shadow-sm'
                                                                    : 'bg-slate-200 dark:bg-zinc-700 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400'
                                                            }`}
                                                        >
                                                            {r === 'Claimant' ? nomenclature.firmRepsOptions[0] : nomenclature.firmRepsOptions[1]}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                            {/* Criminal helper note — the flow is geared to defense. */}
                                            {nomenclature.firmRepsHint && (
                                                <span className="text-3xs italic text-slate-400 dark:text-zinc-500">{nomenclature.firmRepsHint}</span>
                                            )}
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <LitigationPartySection
                                            roleLabel={cRole}
                                            pluralLabel={cPlural}
                                            presets={nomenclature.sideAPresets}
                                            list={claimants}
                                            showRepAction={!isCriminal}
                                            onAdd={() => addParty('claimants', cRole)}
                                            onPresetAdd={name => updatePartyList('claimants', [{ id: uuidv4(), name, role: cRole }])}
                                            onRemove={id => removeParty('claimants', id)}
                                            onUpdate={(id, patch) => updateParty('claimants', id, patch)}
                                        />
                                        <LitigationPartySection
                                            roleLabel={dRole}
                                            pluralLabel={dPlural}
                                            list={defendants}
                                            showRepAction={!isCriminal}
                                            onAdd={() => addParty('defendants', dRole)}
                                            onPresetAdd={name => updatePartyList('defendants', [{ id: uuidv4(), name, role: dRole }])}
                                            onRemove={id => removeParty('defendants', id)}
                                            onUpdate={(id, patch) => updateParty('defendants', id, patch)}
                                        />
                                    </div>
                                </div>
                            </div>
                            {/* ── ROUND 54 (owner spec 2026-12-07): the NOMINAL
                                COMPLAINANT — criminal matters only. Internal
                                metadata: who reported the offence when the
                                prosecution is nominal (police/prosecutor
                                filed, e.g. the complainant named in the
                                charge sheet). NEVER a party, never in the
                                suit title, never in a court caption — this
                                row is the only place it is written. */}
                            {isCriminal && (
                                <div className="space-y-1.5 md:col-span-2 rounded-lg border border-dashed border-slate-200 dark:border-zinc-700 p-3 bg-slate-50/50 dark:bg-zinc-800/40">
                                    <label className={labelClass}>
                                        Nominal Complainant
                                        <span className="ml-1.5 normal-case tracking-normal font-medium text-slate-400 dark:text-zinc-500">(internal record — not a party)</span>
                                    </label>
                                    <div className="relative">
                                        <UserIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                                        <UIInput
                                            autoComplete="off"
                                            data-lpignore="true"
                                            type="text"
                                            value={nominalComplainant}
                                            onChange={e => setNominalComplainant(e.target.value)}
                                            className={`${commonInputClass} pl-11`}
                                            placeholder="e.g. Inspector Musa — the person who reported the offence"
                                        />
                                    </div>
                                    <p className="text-3xs text-slate-400 dark:text-zinc-500 leading-snug">
                                        Recorded for the file only — never added to the parties list, the charge sheet caption or the suit title. Hidden and cleared automatically for non-criminal categories.
                                    </p>
                                </div>
                            )}
                            <div className="space-y-1.5">
                                <label className={labelClass}>Court Room</label>
                                <div className="relative">
                                    <MapPinIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                                    <input autoComplete="off" data-lpignore="true"  type="text" value={courtRoom} onChange={e => setCourtRoom(e.target.value)} className={`${commonInputClass} pl-11`} placeholder={nomenclature.courtRoomPlaceholder} />
                                </div>
                            </div>
                            <div className="space-y-1.5 md:col-span-2">
                                <label className={labelClass}>Originating Process</label>
                                <UISelect
                                    value={originatingProcessType}
                                    onChange={event => {
                                        const nextType = event.target.value as OriginatingProcessType | '';
                                        if (nextType !== originatingProcessType && originatingRawFile) {
                                            originatingDocumentRef.current = null;
                                            originatingAnalysisRef.current = null;
                                            setOriginatingFile(null);
                                            setOriginatingRawFile(null);
                                            setOriginatingAnalysis(null);
                                            setOriginatingAnalysisStatus('idle');
                                        }
                                        setOriginatingProcessType(nextType);
                                    }}
                                    styleVariant="modern"
                                    selectClassName="w-full"
                                >
                                    <option value="">Select process type (optional)</option>
                                    {ORIGINATING_PROCESS_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                                </UISelect>
                                <UIInput
                                    autoComplete="off"
                                    data-lpignore="true"
                                    type="text"
                                    value={originatingProcess}
                                    onChange={event => setOriginatingProcess(event.target.value)}
                                    className={commonInputClass}
                                    placeholder={nomenclature.originatingProcessPlaceholder}
                                />
                                {originatingProcessType && (
                                    <OriginatingProcessUpload
                                        processType={originatingProcessType}
                                        onFile={(file, rawFile) => {
                                            originatingDocumentRef.current = null;
                                            setOriginatingFile(file);
                                            setOriginatingRawFile(rawFile);
                                        }}
                                        onAnalyzed={report => {
                                            originatingAnalysisRef.current = report;
                                            setOriginatingAnalysis(report);
                                            const documentId = originatingDocumentRef.current;
                                            if (report && documentId) {
                                                void dataHandlers.updateItem('documents', {
                                                    id: documentId,
                                                    aldiaReport: report,
                                                    aldiaTransmission: report.transmission,
                                                    summary: report.summary,
                                                    riskAnalysis: report.riskAnalysis,
                                                    extractedMetadata: report.extractedMetadata,
                                                    dataProtectionAnalysis: report.dataProtection,
                                                    rpcReview: report.rpcReview,
                                                    analysisState: 'complete',
                                                    analysisCompletedAt: new Date().toISOString(),
                                                }, 'Originating Process').catch(error => {
                                                    console.error('[MatterForm] Could not save ALDIA process analysis:', error);
                                                    addToast('Matter saved, but ALDIA analysis could not be saved to its document.', { type: 'warning' });
                                                });
                                            }
                                        }}
                                        onStatus={handleOriginatingAnalysisStatus}
                                    />
                                )}
                                {originatingAnalysis?.processAnalysis && (
                                    <div className="space-y-2 rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50/50 dark:bg-primary-950/20 p-3">
                                        <p className="text-xs text-slate-600 dark:text-zinc-300">{originatingAnalysis.summary}</p>
                                        <p className="text-2xs text-amber-700 dark:text-amber-300">
                                            ALDIA’s process analysis is preliminary and must be checked against the original document.
                                        </p>
                                        <UIButton type="button" variant="secondary" size="sm" onClick={fillEmptyFieldsFromAnalysis}>
                                            Fill empty fields
                                        </UIButton>
                                    </div>
                                )}
                            </div>
                            <div className="space-y-1.5 md:col-span-2">
                                <label className={labelClass}>Next Adjourned / Hearing Date</label>
                                <div className="relative">
                                    <CalendarIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                                    <input
                                        autoComplete="off"
                                        data-lpignore="true"
                                        type="date"
                                        value={nextAdjournedDate}
                                        onChange={e => setNextAdjournedDate(e.target.value)}
                                        className={`${commonInputClass} pl-11`}
                                        placeholder="Select next hearing date"
                                    />
                                </div>
                                <p className="text-xs text-slate-400">Used for court date reminders via WhatsApp/email (7, 3, and 1 day(s) before). <span className="font-semibold text-primary-600 dark:text-primary-300">Growth+ plan feature.</span></p>
                            </div>

                            {/* ── ROUND 57 (owner spec 2026-12-09, appeals
                                chunk): the appeal chain & the Gone-on-Appeal
                                control. Nigerian appeals run up the ladder
                                (Magistrate / High Court / FHC → Court of
                                Appeal → Supreme Court); each appellate step
                                is its own linked matter carrying its own
                                Appeal No, posture and who-appealed, with
                                Appellant/Respondent nomenclature. All
                                controls use the ui primitives (ADR-0004). ── */}
                            <div className="md:col-span-2 space-y-3 rounded-lg border border-slate-200 dark:border-zinc-700/50 bg-slate-50 dark:bg-zinc-900 p-3">
                                <p className="text-2xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest">Appeal & Linked Matters</p>

                                {formIsAppellate ? (
                                    <>
                                        <p className="text-3xs italic text-amber-700 dark:text-amber-300 leading-snug">
                                            Appellate matter — on appeal the parties are the <strong>Appellant</strong> and the <strong>Respondent</strong> (the Firm Reps labels above follow the appellate family). Record this file's own Appeal No and the matter it came from.
                                        </p>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            <div className="space-y-1.5">
                                                <label className={labelClass}>Appeal Number</label>
                                                <UIInput
                                                    autoComplete="off" data-lpignore="true" type="text"
                                                    value={appealNumber}
                                                    onChange={e => setAppealNumber(e.target.value)}
                                                    className={commonInputClass}
                                                    placeholder="e.g. CA/L/123/2026 or SC/…"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className={labelClass}>Appeal Type</label>
                                                <UISelect value={appealType} onChange={e => setAppealType(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                    <option value="">-- Select posture --</option>
                                                    {APPEAL_TYPE_OPTIONS.map(option => (
                                                        <option key={option.value} value={option.value}>{option.label}</option>
                                                    ))}
                                                </UISelect>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className={labelClass}>Who Appealed</label>
                                                <UISelect value={whoAppealed} onChange={e => setWhoAppealed(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                    <option value="">-- Select who appealed --</option>
                                                    {APPEAL_WHO_OPTIONS.map(option => (
                                                        <option key={option.value} value={option.value}>{option.label}</option>
                                                    ))}
                                                </UISelect>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className={labelClass}>Originating Matter</label>
                                                <UISelect value={parentMatterId} onChange={e => setParentMatterId(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                    <option value="">-- Link to originating matter --</option>
                                                    {matters
                                                        .filter(m => m.id !== matterToEdit?.id)
                                                        .map(m => (
                                                            <option key={m.id} value={m.id}>
                                                                {m.title}{m.court ? ` — ${m.court}` : ''}
                                                            </option>
                                                        ))}
                                                </UISelect>
                                            </div>
                                        </div>
                                    </>
                                ) : null}

                                {isEditing ? (
                                    <>
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">
                                                    {formIsAppellate ? 'Further appeal from this court?' : 'Gone on appeal?'}
                                                </p>
                                                <p className="text-3xs text-slate-500 dark:text-zinc-400 leading-snug">
                                                    Record who appealed, the appellate court/tier and the Appeal Number — then create or link the corresponding appellate matter (Court of Appeal → Supreme Court chains supported).
                                                </p>
                                            </div>
                                            {/* The switch rides a ui Button primitive (ADR-0004 —
                                                no raw elements; the litigation toggle above is
                                                grandfathered debt, new code stays clean). */}
                                            <UIButton
                                                variant="ghost"
                                                type="button"
                                                role="switch"
                                                aria-checked={goneOnAppeal}
                                                aria-label="Toggle appeal status"
                                                onClick={() => setGoneOnAppeal(value => !value)}
                                                className={`w-14 h-7 !rounded-full !p-1 !gap-0 transition-all duration-500 ease-in-out shrink-0 ${goneOnAppeal
                                                    ? '!bg-primary-600 hover:!bg-primary-700'
                                                    : '!bg-slate-300 hover:!bg-slate-300 dark:!bg-zinc-700 dark:hover:!bg-zinc-700'}`}
                                            >
                                                <div className={`w-5 h-5 bg-white dark:bg-zinc-900 rounded-full shadow-sm transform transition-transform duration-300 ${goneOnAppeal ? 'translate-x-7' : 'translate-x-0'}`} />
                                            </UIButton>
                                        </div>
                                        {goneOnAppeal ? (
                                            <>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                    <div className="space-y-1.5">
                                                        <label className={labelClass}>Who Appealed</label>
                                                        <UISelect value={draftWhoAppealed} onChange={e => setDraftWhoAppealed(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                            <option value="">-- Select who appealed --</option>
                                                            {APPEAL_WHO_OPTIONS.map(option => (
                                                                <option key={option.value} value={option.value}>{option.label}</option>
                                                            ))}
                                                        </UISelect>
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <label className={labelClass}>Appellate Court / Tier</label>
                                                        <UISelect value={appealCourtChoice} onChange={e => setAppealCourtChoice(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                            <option value={CourtType.CourtOfAppeal}>{CourtType.CourtOfAppeal}</option>
                                                            <option value={CourtType.SupremeCourt}>{CourtType.SupremeCourt}</option>
                                                        </UISelect>
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <label className={labelClass}>Appeal Number</label>
                                                        <UIInput
                                                            autoComplete="off" data-lpignore="true" type="text"
                                                            value={draftAppealNumber}
                                                            onChange={e => setDraftAppealNumber(e.target.value)}
                                                            className={commonInputClass}
                                                            placeholder="e.g. CA/L/123/2026"
                                                        />
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <label className={labelClass}>Appeal Type</label>
                                                        <UISelect value={draftAppealType} onChange={e => setDraftAppealType(e.target.value)} styleVariant="modern" selectClassName="w-full">
                                                            <option value="">-- Select posture --</option>
                                                            {APPEAL_TYPE_OPTIONS.map(option => (
                                                                <option key={option.value} value={option.value}>{option.label}</option>
                                                            ))}
                                                        </UISelect>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
                                                    <UIButton
                                                        variant="primary" size="sm" minTouchTarget type="button"
                                                        loading={appealBusy === 'create'}
                                                        disabled={appealBusy !== ''}
                                                        onClick={() => void handleCreateAppellateMatter()}
                                                    >
                                                        Create appellate matter ({appealCourtChoice})
                                                    </UIButton>
                                                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                                                        <UISelect value={appealLinkTarget} onChange={e => setAppealLinkTarget(e.target.value)} styleVariant="modern" selectClassName="min-w-0 flex-1">
                                                            <option value="">…or link an existing matter as the appeal</option>
                                                            {matters
                                                                .filter(m => m.id !== matterToEdit?.id && !linkedChain.some(c => c.id === m.id))
                                                                .map(m => (
                                                                    <option key={m.id} value={m.id}>
                                                                        {m.title}{m.court ? ` — ${m.court}` : ''}
                                                                    </option>
                                                                ))}
                                                        </UISelect>
                                                        <UIButton
                                                            variant="outline" size="sm" minTouchTarget type="button"
                                                            loading={appealBusy === 'link'}
                                                            disabled={!appealLinkTarget || appealBusy !== ''}
                                                            onClick={() => void handleLinkAppealMatter()}
                                                        >
                                                            Link
                                                        </UIButton>
                                                    </div>
                                                </div>
                                            </>
                                        ) : null}
                                    </>
                                ) : null}

                                {/* Linked Matters navigation — the whole chain
                                    (originating matter → Court of Appeal →
                                    Supreme Court), current matter marked. */}
                                {linkedChain.length > 0 ? (
                                    <div className="space-y-1.5">
                                        <p className="text-3xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest">Linked matters (this chain)</p>
                                        <div className="flex flex-col gap-1.5">
                                            {linkedChain.map(chainMatter => (
                                                <UIButton
                                                    key={chainMatter.id}
                                                    variant="ghost"
                                                    size="sm"
                                                    type="button"
                                                    fullWidth={false}
                                                    onClick={() => openModal?.('editMatter', chainMatter.id)}
                                                    className={`text-left w-full flex items-center gap-2 !px-2.5 !py-2 !rounded-lg border transition-colors ${
                                                        chainMatter.id === matterToEdit?.id
                                                            ? '!border-primary-200 !bg-primary-50/60 dark:!border-primary-800 dark:!bg-primary-900/20'
                                                            : '!border-slate-200 !bg-white hover:!border-primary-300 hover:!bg-slate-50 dark:!border-zinc-700 dark:!bg-zinc-800 dark:hover:!bg-zinc-700/60'
                                                    }`}
                                                >
                                                    {/* UI polish (owner spec): the clean court rung — no
                                                        '(originating)', no 'State ' prefix; the identifier is the
                                                        appeal/suit number the matter carries. */}
                                                    <span className="text-2xs font-black tracking-wide text-slate-500 dark:text-zinc-400 shrink-0">{appealChipTier(chainMatter)}</span>
                                                    <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate flex-1 min-w-0">{chainMatter.title}</span>
                                                    {appealChipIdentifier(chainMatter) ? (
                                                        <span className="text-2xs font-mono text-slate-500 dark:text-zinc-400 shrink-0">{appealChipIdentifier(chainMatter)}</span>
                                                    ) : null}
                                                    <span className="text-2xs font-bold text-primary-600 dark:text-primary-400 shrink-0">
                                                        {chainMatter.id === matterToEdit?.id ? 'Editing' : 'Open'}
                                                    </span>
                                                </UIButton>
                                            ))}
                                        </div>
                                        {linkedChildren.length === 0 && !goneOnAppeal ? (
                                            <p className="text-3xs text-slate-400 dark:text-zinc-500 italic">
                                                This matter has no appellate matter linked yet — toggle it on appeal above to create or link one.
                                            </p>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    ) : (
                        <p className="text-xs text-slate-500 dark:text-zinc-400 italic px-1 py-2">
                            Toggle on to add court details, suit number, parties, and hearing dates for this matter.
                        </p>
                    )}
                </AccordionSection>
            </div>

            {/* 3. PINNED BOTTOM FOOTER — flex-shrink-0 sibling of the scroll
                body. Always locks to the absolute bottom of the modal.
                No sticky positioning needed — the flex column layout keeps
                it pinned. Negative margins (-mx-3 -mb-3 sm:-mx-6 sm:-mb-5)
                cancel the Modal body's padding so the footer spans the full
                width edge-to-edge. bg-white + border-t + shadow ensures
                content doesn't bleed under the buttons when scrolling. */}
            {/* C-B — the 80% soft prompt: visible BEFORE the wall, never blocks. */}
            {matterGate.status === 'soft' && (
                <div className="mx-3 mb-2 sm:mx-6 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/40 text-2xs leading-relaxed" role="status">
                    <p className="font-bold text-amber-700 dark:text-amber-400">
                        {matterGate.count} of {matterGate.cap} active matters in use — approaching your plan's limit
                    </p>
                    <p className="text-amber-700/80 dark:text-amber-400/80 mt-0.5">
                        Upgrading unlocks unlimited active matters. Existing matters are never affected.
                    </p>
                </div>
            )}

            <div className="flex-shrink-0 z-20 -mx-3 -mb-3 sm:-mx-6 sm:-mb-5 px-3 py-3 sm:px-6 sm:py-4 pb-safe-extra bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 shadow-[0_-4px_12px_-4px_rgba(0,0,0,0.1)] flex flex-wrap-reverse sm:justify-end gap-2 sm:gap-3">
                <button type="button" onClick={() => { if (guardedClose()) onClose(); }} className="flex-1 sm:flex-none px-4 sm:px-6 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-xs font-semibold rounded-lg sm:rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2">
                    <XIcon className="w-3.5 h-3.5" /> Cancel
                </button>
                <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 sm:flex-none px-6 sm:px-10 py-2.5 bg-primary-600 text-white text-xs font-semibold rounded-lg sm:rounded-lg shadow-sm shadow-primary-500/20 hover:bg-primary-700 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {isSubmitting ? (
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                        <SaveIcon className="w-3.5 h-3.5" />
                    )}
                    {isEditing ? 'Save' : `Create ${terminology.matter}`}
                </button>
            </div>

            {/* V3 (V-MATTER-6): the conflict-review overlay — rendered when the
                pre-creation screen found potential matches. */}
            {conflictScreen.pending && (
                <ConflictReviewDialog
                    matches={conflictScreen.pending.matches}
                    clientName={conflictScreen.pending.clientName}
                    opposingParties={conflictScreen.pending.opposingParties}
                    counsel={conflictScreen.pending.counsel}
                    onDecision={(d) => conflictScreen.resolve(d)}
                    onBack={() => conflictScreen.resolve({ proceed: false })}
                />
            )}

            {/* C-B — SoftGateModal: the active-matters wall. */}
            {matterSoftGate && matterSoftGate.target && (
                <SoftGateModal
                    trigger={matterSoftGate.trigger}
                    targetPlan={matterSoftGate.target.plan}
                    monthlyPrice={matterSoftGate.target.monthlyPrice}
                    annualPrice={matterSoftGate.target.annualPrice}
                    featureUnlocked={matterSoftGate.target.featureUnlocked}
                    onClose={() => setMatterSoftGate(null)}
                />
            )}

            {/* PHASE 3 — unsaved-change confirm (renders only while the guard
                is asking; portaled to body by ConfirmDialogComponent). */}
            {unsavedConfirmDialog}
        </form>
    );
};
