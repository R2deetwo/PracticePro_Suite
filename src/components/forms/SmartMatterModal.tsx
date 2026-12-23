import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import {
    Matter, User, Contact, MatterType, BillingModel, MatterStatus,
    ContactType, CourtType, LitigationParty, ModalType, AppMode
} from '../../types';
import { useUI } from '../../contexts/UIContext';
import {
    XIcon, ChevronRightIcon, GavelIconLarge, OfficeBuildingIcon,
    UserIcon, CurrencyDollarIcon, SparklesIcon, BriefcaseIcon,
    DocumentTextIcon, UserCircleIcon
} from '../../constants';
import {
    MATTER_PROCESS_CONFIGS,
    LITIGATION_PROCESS_OPTIONS,
    getProcessConfigByLabel,
    MatterProcessConfig,
} from '../../config/matterProcessConfig';
import { v4 as uuidv4 } from 'uuid';
import { unitLabelForIndex, type UnitNamingScheme } from '../../utils/unitNaming';
// CHUNK 1 (owner spec 2026-12-08): inline Vox dictation on the process
// drafting fields — each field dictates into its DEDICATED Nigerian legal
// section formatter (motion prayers, grounds, writ endorsement…), and the
// lawyer reviews/edits the formatted result before Proceed to Draft.
import { useFieldDictation } from '../../hooks/useFieldDictation';
import { formatVox } from '../../services/vox/voxFormatService';
import { MicrophoneIcon } from '../../constants';
// CHUNK 2 (owner spec 2026-12-08): Court + State + Judicial Division /
// Magisterial District selection from the curated jurisdiction registry —
// no hardcoded single-division assumption (Lagos ≠ always Ikeja).
import {
    NIGERIAN_STATES,
    divisionKindForCourt,
    divisionOptionsFor,
    divisionHintFor,
} from '../../utils/jurisdictionConfig';
import { Select, Button, MoneyInput } from '../ui';
import { useConflictScreen } from '../../hooks/useConflictScreen';
import ConflictReviewDialog from '../modals/ConflictReviewDialog';
import {
    autoFormatSuitTitle
} from '../../utils/formatting';
import { RealEstateUnit } from '../../types';
// SIMPLIFY FIX: MatterIntakeWizard file deleted (retired Enterprise wizard,
// never mounted). Its recordActionUsed helper wrote a localStorage frequency
// map that nothing reads — the call site was removed too.
import { UserAssignment } from './UserAssignment';
import { getInitials, getUserColor } from '../../utils/colorUtils';

import { Z_CLASS } from '../../overlays/constants';
// ── Icons ────────────────────────────────────────────────────────────────────
const Icon: React.FC<{ d: string; className?: string }> = ({ d, className = 'w-5 h-5' }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
);
const ICONS: Record<string, string> = {
    litigation:  'M12 3v17.25m0 0c1.414 0 2.813-.198 4.15-.572M12 20.25c-1.414 0-2.813-.198-4.15-.572M3 13.5h18',
    realestate:  'M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21',
    corporate:   'M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 00.75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175',
    family:      'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0',
    employment:  'M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18M3.75 14.15v4.25c0 1.094.787 2.036 1.872 2.18M12 12.75h.008v.008H12v-.008z',
    other:       'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5M13.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25',
};

const MATTER_TYPES = [
    { type: MatterType.CivilLitigation,     label: 'Litigation',       icon: ICONS.litigation,  color: 'from-red-500 to-rose-600',      desc: 'Writs, motions, court filings' },
    { type: MatterType.RealEstate,          label: 'Real Estate',      icon: ICONS.realestate,  color: 'from-emerald-500 to-teal-600',  desc: 'Property transactions & titles' },
    { type: MatterType.CorporateCommercial, label: 'Corporate',        icon: ICONS.corporate,   color: 'from-blue-500 to-indigo-600',   desc: 'CAC filings, M&A, contracts' },
    { type: MatterType.FamilyLaw,           label: 'Family Law',       icon: ICONS.family,      color: 'from-pink-500 to-rose-500',     desc: 'Divorce, custody, probate' },
    { type: MatterType.EmploymentLabor,     label: 'Employment',       icon: ICONS.employment,  color: 'from-amber-500 to-orange-600',  desc: 'Wrongful dismissal, NICN' },
    { type: MatterType.Tax,                 label: 'Tax',              icon: ICONS.litigation,  color: 'from-violet-500 to-purple-600', desc: 'FIRS objections, TAT appeals' },
    { type: MatterType.OilGas,              label: 'Oil & Gas',        icon: ICONS.corporate,   color: 'from-slate-600 to-zinc-700',    desc: 'NUPRC licensing, PIA matters' },
    { type: MatterType.Other,              label: 'Other / Advisory', icon: ICONS.other,       color: 'from-slate-400 to-slate-500',   desc: 'Custom or bespoke matters' },
];

// Legacy constant kept for recordActionUsed compatibility — display now comes from config
const LITIGATION_ACTIONS = LITIGATION_PROCESS_OPTIONS.map(o => o.label);
// CHUNK 2 sentinel: the "Other Court / State" select value (never persisted).
const OTHER_COURT_VALUE = '__other__';

// ── CHUNK 1: field → dedicated Nigerian legal section formatter mapping ──
// Every match routes the field's dictation to ONE VOX_SECTION_PROMPTS entry —
// styles are never mixed across sections (motion prayers never borrow the
// endorsement style; pleadings never inherit court-caption formatting).
function voxSectionForField(fieldId: string, processCategoryName: string): string | null {
    const f = String(fieldId || '').toLowerCase();
    const p = String(processCategoryName || '').toLowerCase();
    if (/ground/.test(f)) return 'motion_grounds';
    if (/relief/.test(f)) {
        if (p.includes('motion')) return 'motion_prayers';
        if (p.includes('writ')) return 'writ_endorsement';
        return 'statement_of_claim';
    }
    if (/order/.test(f) && p.includes('motion')) return 'motion_prayers';
    if (/brief_facts|^facts/.test(f)) return p.includes('writ') ? 'statement_of_claim' : 'case_note';
    if (/question|determination/.test(f)) return 'motion_grounds';
    return null;
}
const COURTS = [
    { value: CourtType.StateHighCourt,                        label: 'State High Court' },
    // ROUND 21 (owner directive): the commercial / specialist divisions.
    { value: CourtType.StateHighCourtCommercialDivision,      label: 'State High Court (Commercial Division)' },
    { value: CourtType.FederalHighCourt,                      label: 'Federal High Court' },
    { value: CourtType.NationalIndustrialCourt,               label: 'National Industrial Court' },
    { value: CourtType.MagistrateCourt,                       label: 'Magistrate Court' },
    { value: CourtType.CourtOfAppeal,                         label: 'Court of Appeal' },
    { value: CourtType.SupremeCourt,                          label: 'Supreme Court' },
    // CHUNK 2 (owner spec 2026-12-08): appellate/foreign/custom fora — reveals
    // clean custom inputs for the court name, state/division and suit number.
    { value: OTHER_COURT_VALUE,                               label: 'Other Court / State' },
];

const inp = 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all text-slate-900 dark:text-white placeholder-slate-400';
const lbl = 'block text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-1';

// ─── AccordionSection (MODULE-LEVEL — outside SmartMatterModal) ──────────
// CRITICAL: This component MUST be defined outside the component render
// function. When defined inside (as a closure), React treats it as a new
// component type on every render, causing all children to unmount/remount
// on every keystroke — which causes input focus loss.
// By defining it at module level with React.memo, the component identity
// is stable across re-renders, preserving DOM focus.
// (Mirrors the pattern used in PropertyForm.tsx.)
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
}
const AccordionSectionInner: React.FC<AccordionSectionProps> = ({ id, title, subtitle, icon, iconBg, children, isOpen, onToggle, badge }) => {
    const headerRef = useRef<HTMLButtonElement>(null);
    return (
        <div
            data-section-id={id}
            className={`rounded-lg border shadow-sm overflow-hidden ${isOpen ? 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700' : 'bg-slate-50/50 dark:bg-zinc-800/30 border-slate-100 dark:border-zinc-700/50'}`}
            // NOTE: Removed `style={{ willChange: 'height', contain: 'layout style' }}`
            // — CSS containment was unnecessary and can interfere with pointer events.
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
                className="w-full flex items-center gap-4 p-3 sm:p-4 hover:bg-slate-100/50 dark:hover:bg-zinc-700/30 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500/30"
            >
                <div className={`p-1.5 ${iconBg} text-white rounded-lg shadow-sm flex-shrink-0`}>
                    {icon}
                </div>
                <div className="text-left flex-1 min-w-0">
                    <p className="text-2xs font-bold text-slate-600/70 dark:text-zinc-400 uppercase tracking-widest leading-none mb-0.5">{subtitle}</p>
                    <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">{title}</h3>
                </div>
                {badge}
                <svg className={`w-4 h-4 text-slate-400 transition-transform duration-200 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
            </button>
            {isOpen && (
                <div className="p-3 sm:p-4 pt-0 space-y-2 sm:space-y-3">
                    {children}
                </div>
            )}
        </div>
    );
};
const AccordionSection = React.memo(AccordionSectionInner);

interface SmartMatterModalProps {
    contacts: Contact[];
    users: User[];
    currentUser: User;
    onClose: () => void;
    onAddMatter: (matter: Omit<Matter, 'id' | 'referenceNumber'>, client: { data: Omit<Contact, 'id'>; createPortal: boolean } | null) => Promise<any>;
    onNavigate?: (view: any, id?: string | null, context?: any) => void;
    openModal?: (type: ModalType, id?: string | null, ctx?: any) => void;
    initialContext?: any;
}

export const SmartMatterModal: React.FC<SmartMatterModalProps> = ({
    contacts, users, currentUser, onClose, onAddMatter, onNavigate, initialContext,
}) => {
    const { addToast } = useUI();
    // V3 (V-MATTER-6): the pre-creation conflict-of-interest screen.
    const conflictScreen = useConflictScreen();

    // Step 0 = pick type, Step 1 = fill details
    const [step, setStep] = useState<0 | 1>(0);
    const [matterType, setMatterType] = useState<MatterType | null>(null);

    // Shared fields
    const [title, setTitle]           = useState('');
    const [clientId, setClientId]     = useState('');
    const [newClientName, setNewClientName] = useState('');
    const [isNewClient, setIsNewClient]     = useState(false);
    const [billingModel, setBillingModel]   = useState<BillingModel>(BillingModel.Hourly);
    const [hourlyRate, setHourlyRate]       = useState(100000);
    const [fixedFeeAmount, setFixedFeeAmount]     = useState(0);
    const [billingPercentage, setBillingPercentage] = useState(0);
    const [billingBase, setBillingBase]           = useState<'Rent' | 'Value' | 'Outcome' | 'Custom'>('Rent');
    const [startDrafting, setStartDrafting] = useState(false);
    const [isSubmitting, setIsSubmitting]   = useState(false);

    // ── Assigned Team ──
    // Multi-select set of user IDs. Defaults to current user (so the creator
    // is always assigned). Rendered as its own accordion section below billing.
    const [assignedUsers, setAssignedUsers] = useState<Set<string>>(() => new Set([currentUser.id]));
    const handleUserToggle = useCallback((id: string) => {
        setAssignedUsers(prev => {
            const newSet = new Set(prev);
            if (newSet.has(id)) {
                // Prevent unassigning the current user (always assigned)
                if (id === currentUser.id) return newSet;
                newSet.delete(id);
            } else {
                newSet.add(id);
            }
            return newSet;
        });
    }, [currentUser.id]);

    // Litigation fields
    const [legalAction, setLegalAction]           = useState(MATTER_PROCESS_CONFIGS[0].processCategoryName);
    // ROUND 49 (owner spec 2026-12-03): NO blind Federal High Court default —
    // the court select starts unselected ("-- Select Court --") until the
    // user picks one; an empty value is submitted as '' (never a silent FHC).
    const [court, setCourt]                       = useState<string>('');
    const [judicialDivision, setJudicialDivision] = useState('');
    // CHUNK 2: the STATE the court sits in (drives the division options), the
    // custom court name for "Other Court / State", the division "Other
    // (specify)" free text, and the firm's capacity choice.
    const [courtStateKey, setCourtStateKey]       = useState<string>('');
    const [otherCourtName, setOtherCourtName]     = useState<string>('');
    const [divisionCustom, setDivisionCustom]     = useState<boolean>(false);
    const [capacityChoice, setCapacityChoice]     = useState<string>('');
    const [otherCapacity, setOtherCapacity]       = useState<string>('');
    const [claimant, setClaimant]                 = useState('');
    const [defendant, setDefendant]               = useState('');
    const [suitNumber, setSuitNumber]             = useState('');
    // Dynamic process-specific intake field values keyed by fieldId
    const [processFields, setProcessFields]       = useState<Record<string, string>>({});
    const setProcessField = (id: string, val: string) =>
        setProcessFields(prev => ({ ...prev, [id]: val }));

    // ── CHUNK 1: inline Vox dictation on the process drafting fields ─────
    // ONE recorder instance targets whichever field's Vox button is live:
    // the 10s batch transcript streams into that field, and on stop the
    // field's OWN section formatter (VOX_SECTION_PROMPTS) restructures the
    // spoken text into the formal Nigerian form — editable in place before
    // Proceed to Draft.
    const [activeVoxField, setActiveVoxField] = useState<{ fieldId: string; sectionType: string; label: string } | null>(null);
    const activeVoxFieldRef = useRef<{ fieldId: string; sectionType: string; label: string } | null>(null);
    activeVoxFieldRef.current = activeVoxField;
    const fieldDictation = useFieldDictation({
        onAppend: (text) => {
            const target = activeVoxFieldRef.current;
            if (!target || !text?.trim()) return;
            setProcessField(target.fieldId, `${(processFields[target.fieldId] || '').trim()}${(processFields[target.fieldId] || '').trim() && text.trim() ? ' ' : ''}${text.trim()}`);
        },
        onError: (message, opts) => addToast(message, opts),
        onFinish: ({ appended }) => {
            const target = activeVoxFieldRef.current;
            if (!target || !appended) return;
            const raw = processFields[target.fieldId] || '';
            if (!raw.trim()) return;
            void formatVox({
                surface: 'form',
                mode: 'reformat',
                text: raw,
                sectionType: target.sectionType,
                entityContext: [
                    { key: 'PROCESS', value: legalAction },
                    { key: 'FIELD', value: target.label },
                ],
            }).then((out) => {
                if (out?.formatted?.trim()) {
                    setProcessField(target.fieldId, out.formatted);
                    addToast(`${target.label} formatted for ${target.sectionType.replace(/_/g, ' ')} — review and edit in place.`, { type: 'success' });
                }
            }).catch((e: any) => {
                // The raw words stay in the field — a failed format pass never
                // costs the lawyer their dictation.
                addToast(e?.message || 'Vox formatting failed — your dictated text is kept for manual formatting.', { type: 'error' });
            });
        },
    });
    const startFieldVox = (fieldId: string, sectionType: string, label: string) => {
        if (activeVoxField?.fieldId === fieldId && fieldDictation.isRecording) {
            fieldDictation.toggle(); // stop → onFinish runs the section format
            return;
        }
        if (fieldDictation.isRecording) {
            // Switching fields mid-take: stop the previous target first.
            fieldDictation.toggle();
        }
        setActiveVoxField({ fieldId, sectionType, label });
        setTimeout(() => fieldDictation.toggle(), 60);
    };

    // Derive active process config from selected legalAction
    const activeProcessConfig: MatterProcessConfig =
        getProcessConfigByLabel(legalAction) ?? MATTER_PROCESS_CONFIGS[0];

    // CHUNK 2: division selector inputs (court kind, curated options, label,
    // hint) and the "Other Court / State" posture.
    const isOtherCourt = court === OTHER_COURT_VALUE;
    const divisionKind = divisionKindForCourt(isOtherCourt ? 'other' : court);
    const divisionOpts = divisionOptionsFor(court, courtStateKey);
    const divisionLabel = divisionKind === 'magisterial' ? 'Magisterial District' : 'Judicial Division';
    const divisionHint = divisionHintFor(isOtherCourt ? 'other' : court, courtStateKey);
    // The submitted capacity: the picked standard posture, the custom text,
    // or (untouched) the process config's primary party label.
    const resolvedCapacity = capacityChoice === OTHER_COURT_VALUE
        ? otherCapacity.trim()
        : (capacityChoice || activeProcessConfig.primaryPartyLabel);

    // Real Estate fields
    const [propertyValue, setPropertyValue]       = useState(0);
    const [titleDoc, setTitleDoc]                 = useState('');
    const [linkedPropertyId, setLinkedPropertyId] = useState('');
    const [propertyAddress, setPropertyAddress]   = useState('');
    const [propertyCategory, setPropertyCategory] = useState('Tenanted Property');
    const [propertyType, setPropertyType]         = useState('Residential');
    const [propertyStatus, setPropertyStatus]     = useState('Occupied');
    const [targetPrice, setTargetPrice]           = useState(0);
    const [listingAgent, setListingAgent]         = useState('');
    const [disputeCourt, setDisputeCourt]         = useState('');
    const [disputeSuitNo, setDisputeSuitNo]       = useState('');
    const [adverseParty, setAdverseParty]         = useState('');

    // Multi-unit support
    const [numberOfUnits, setNumberOfUnits]       = useState(1);
    // R39 — the unit-numbering switch, same as PropertyForm: units generated
    // after a flip carry the scheme's labels; each unit name stays editable.
    const [unitNaming, setUnitNaming] = useState<UnitNamingScheme>('sequential');
    const [activeUnitIndex, setActiveUnitIndex]   = useState(0);
    const [unitsData, setUnitsData] = useState<RealEstateUnit[]>([{
        id: uuidv4(),
        unitName: 'Unit 1',
        rentAmount: 0,
        rentFrequency: 'Annually',
        leaseStart: '',
        leaseEnd: '',
        tenantName: '',
    }]);

    // Keep unitsData in sync with numberOfUnits
    React.useEffect(() => {
        setUnitsData(prev => {
            if (prev.length === numberOfUnits) return prev;
            if (numberOfUnits > prev.length) {
                const added: RealEstateUnit[] = [];
                for (let i = prev.length; i < numberOfUnits; i++) {
                    added.push({
                        id: uuidv4(),
                        unitName: unitLabelForIndex(i, unitNaming),
                        rentAmount: 0,
                        rentFrequency: 'Annually',
                        leaseStart: '',
                        leaseEnd: '',
                        tenantName: '',
                    });
                }
                return [...prev, ...added];
            } else {
                return prev.slice(0, numberOfUnits);
            }
        });
    }, [numberOfUnits, unitNaming]);

    // Auto-calculate Percentage Fee
    React.useEffect(() => {
        if (billingModel === BillingModel.Percentage) {
            if (billingBase === 'Rent') {
                const totalRent = unitsData.reduce((sum, u) => sum + (u.rentAmount || 0), 0);
                setFixedFeeAmount(Math.round((billingPercentage / 100) * totalRent));
            } else if (billingBase === 'Value') {
                setFixedFeeAmount(Math.round((billingPercentage / 100) * propertyValue));
            }
        }
    }, [billingModel, billingPercentage, billingBase, unitsData, propertyValue]);

    const updateUnit = (index: number, field: keyof RealEstateUnit, value: any) => {
        setUnitsData(prev => {
            const newUnits = [...prev];
            const updatedUnit = { ...newUnits[index], [field]: value };

            // Auto-calculate lease end if start or period changed
            if (field === 'leaseStart' || field === 'tenancyPeriod') {
                const start = field === 'leaseStart' ? value : updatedUnit.leaseStart;
                const period = field === 'tenancyPeriod' ? value : updatedUnit.tenancyPeriod;

                if (start && period) {
                    const date = new Date(start);
                    if (period === '1 Year') date.setFullYear(date.getFullYear() + 1);
                    else if (period === '2 Years') date.setFullYear(date.getFullYear() + 2);
                    else if (period === '3 Years') date.setFullYear(date.getFullYear() + 3);
                    else if (period === '6 Months') date.setMonth(date.getMonth() + 6);
                    else if (period === 'Monthly') date.setMonth(date.getMonth() + 1);

                    date.setDate(date.getDate() - 1);
                    updatedUnit.leaseEnd = date.toISOString().split('T')[0];
                }
            }

            newUnits[index] = updatedUnit;
            return newUnits;
        });
    };

    // Litigation toggle for RE matters
    const [reHasLitigation, setReHasLitigation]  = useState(false);

    // Corporate fields
    const [rcNumber, setRcNumber]   = useState('');
    const [shareCapital, setShareCapital] = useState(0);

    // SIMPLIFY FIX: align with MatterDetailView's CONTENTIOUS_MATTER_TYPES —
    // Family Law is contentious (parties + process apply) but was excluded
    // here, so Enterprise family-law matters got no process/parties section.
    const isLitigation = matterType === MatterType.CivilLitigation ||
        matterType === MatterType.FamilyLaw ||
        matterType === MatterType.CriminalDefense ||
        matterType === MatterType.Tax || matterType === MatterType.OilGas ||
        matterType === MatterType.EmploymentLabor;

    // All properties across all contacts for the property picker
    const allProperties = useMemo(() =>
        contacts.flatMap(c => (c.properties || []).map(p => ({ ...p, ownerName: c.name, ownerId: c.id })))
    , [contacts]);

    const handleTypeSelect = (t: MatterType) => {
        setMatterType(t);
        setStep(1);
    };

    // ROUND 21 — workflow prefill (mount-once): a routed entry arrives with
    // fields; the form opens pre-filled, past the type picker, at the
    // deep-linked section — the user never re-enters what the workflow
    // already knows.
    useEffect(() => {
        const c = workflowContext || undefined;
        if (!c) return;
        const fields = (c.fields && typeof c.fields === 'object') ? c.fields : c;
        if (typeof fields.title === 'string' && fields.title) setTitle(fields.title);
        if (typeof fields.clientId === 'string' && fields.clientId) setClientId(fields.clientId);
        if (typeof fields.suitNumber === 'string' && fields.suitNumber) setSuitNumber(fields.suitNumber);
        if (typeof fields.court === 'string' && fields.court) setCourt(fields.court);
        const knownType = MATTER_TYPES.find((m) => m.type === fields.matterType);
        if (knownType) { setMatterType(knownType.type); setStep(1); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const autoTitle = useMemo(() => {
        if (matterType === MatterType.RealEstate) {
            const address = propertyAddress.split(',')[0].trim();
            const clientName = isNewClient ? newClientName : contacts.find(c => c.id === clientId)?.name;
            if (address && clientName) return `${address} (${clientName})`;
            if (address) return address;
            return '';
        }
        if (!isLitigation || !claimant) return '';
        if (activeProcessConfig.opposingPartyLabel === null) return claimant;
        if (!defendant) return '';
        try {
            const c: LitigationParty[] = [{ id: 'tmp-c', name: claimant, role: activeProcessConfig.primaryPartyLabel, isRepresented: false }];
            const d: LitigationParty[] = [{ id: 'tmp-d', name: defendant, role: activeProcessConfig.opposingPartyLabel ?? 'Respondent', isRepresented: false }];
            return autoFormatSuitTitle(c, d);
        } catch { return defendant ? `${claimant} v ${defendant}` : claimant; }
    }, [matterType, propertyAddress, isNewClient, newClientName, clientId, contacts, isLitigation, claimant, defendant, activeProcessConfig]);

    // ─── ROUND 21 — Deep-Linked Accordion Routing ─────────────────────
    // Any workflow that opens this modal can name the section it wants:
    //   openModal('newMatter', null, { focusSection: 'court' })
    // Aliases (court/parties → the litigation process section; basics → the
    // title section) map onto the modal's own section ids, and the opened
    // section is scrolled into view + focused after mount.
    // A workflow context that carries court fields (court / suitNumber — e.g.
    // the jurisdiction scenarios, ALOA's matter-creation flow) is a
    // court-section entry too, and its fields are prefilled on mount.
    const workflowContext = (initialContext as Record<string, any> | null | undefined) || undefined;
    const carriedCourtFields = Boolean(
        workflowContext && (workflowContext.court || workflowContext.suitNumber || workflowContext.focusSection === 'court' || workflowContext.focusSection === 'parties')
    );
    const focusSection: string | undefined = workflowContext?.focusSection ||
        (carriedCourtFields ? 'court' : undefined);
    const SECTION_ALIASES: Record<string, string> = {
        court: 'process', parties: 'process', process: 'process',
        basics: 'title', title: 'title',
        client: 'client', billing: 'billing', team: 'assignedTeam', assignedTeam: 'assignedTeam',
        drafting: 'drafting', property: 'property', corporate: 'corporate',
    };
    const focusTarget = focusSection ? (SECTION_ALIASES[focusSection] || null) : null;
    const focusTargetRef = useRef<string | null>(focusTarget);
    focusTargetRef.current = focusTarget;
    useEffect(() => {
        if (step !== 1 || !focusTargetRef.current) return;
        const target = focusTargetRef.current;
        const timer = window.setTimeout(() => {
            const element = document.querySelector(`[data-section-id="${target}"]`);
            if (!element) return;
            element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            const header = element.querySelector('button[type="button"]') as HTMLElement | null;
            header?.focus({ preventScroll: true });
        }, 150);
        return () => window.clearTimeout(timer);
    }, [step, matterType]);

    // ─── Accordion State ──────────────────────────────────────────────
    // Contextual auto-expansion: when entering step 1, open the section that
    // is most relevant for the chosen matter type — UNLESS a deep-linked
    // focusSection overrides it (Round 21).
    //   - Litigation → process (the dynamic intake fields)
    //   - Real Estate → property
    //   - Corporate → corporate
    //   - Other → title
    // All other sections start collapsed.
    const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
    React.useEffect(() => {
        if (step !== 1 || !matterType) return;
        const initial: Record<string, boolean> = {
            process: false,
            property: false,
            corporate: false,
            title: false,
            client: false,
            billing: false,
            assignedTeam: false,
            drafting: false,
        };
        if (focusTarget) {
            // Deep-linked entry: the named section wins over the contextual
            // default, so the user lands exactly where the workflow sent them.
            initial[focusTarget] = true;
        } else if (isLitigation) {
            initial.process = true;
        } else if (matterType === MatterType.RealEstate) {
            initial.property = true;
        } else if (matterType === MatterType.CorporateCommercial) {
            initial.corporate = true;
        } else {
            initial.title = true;
        }
        setOpenSections(initial);
    }, [step, matterType, isLitigation, focusTarget]);

    const toggleSection = useCallback((id: string) => {
        setOpenSections(prev => ({ ...prev, [id]: !prev[id] }));
    }, []);

    const handleSubmit = async () => {
        if (!title && !autoTitle) { addToast('Please enter a matter title.', { type: 'error' }); return; }
        if (!isNewClient && !clientId) { addToast('Please select or create a client.', { type: 'error' }); return; }
        // Validate new client name when "New Client" toggle is on
        if (isNewClient && !newClientName.trim()) { addToast('Please enter the new client name.', { type: 'error' }); return; }

        setIsSubmitting(true);
        try {
            const finalTitle = title || autoTitle;

            const parties: LitigationParty[] = [];
            if (isLitigation) {
                if (claimant) parties.push({ id: `p-${Date.now()}-1`, name: claimant, role: activeProcessConfig.primaryPartyLabel, isRepresented: false });
                if (defendant && activeProcessConfig.opposingPartyLabel) parties.push({ id: `p-${Date.now()}-2`, name: defendant, role: activeProcessConfig.opposingPartyLabel, isRepresented: false });
            }

            const matterData: Omit<Matter, 'id' | 'referenceNumber'> = {
                firmId: currentUser.firmId || '',
                title: finalTitle,
                type: matterType!,
                clientId: clientId || '',
                billingModel,
                hourlyRate: billingModel === BillingModel.Hourly ? hourlyRate : 0,
                fixedFeeAmount: (billingModel === BillingModel.FixedFee || billingModel === BillingModel.Retainer || billingModel === BillingModel.Percentage) ? fixedFeeAmount : 0,
                billingPercentage: billingModel === BillingModel.Percentage ? billingPercentage : undefined,
                billingBase: billingModel === BillingModel.Percentage ? billingBase : undefined,
                // Use the user-selected assigned team (always includes currentUser.id).
                assignedUsers: Array.from(assignedUsers),
                status: MatterStatus.Active,
                createdAt: new Date().toISOString(),
                stageLastUpdated: new Date().toISOString(),
                stage: 'Intake',
                // SIMPLIFY FIX (data loss): court defaulted to FederalHighCourt and
                // was submitted for every matter (corporate/real-estate included),
                // polluting matter detail. Only send a court for litigation matters.
                // ROUND 49: an unselected court submits '' — never a blind FHC.
                // CHUNK 2: "Other Court / State" submits the TYPED court name —
                // the sentinel value never reaches the record.
                court: isLitigation ? (isOtherCourt ? (otherCourtName.trim() || 'Other Court') : court) : '',
                judicialDivision,
                suitNumber,
                originatingProcess: isLitigation ? legalAction : '',
                parties,
                propertyValue: matterType === MatterType.RealEstate ? propertyValue : 0,
                titleRegistrationDetails: matterType === MatterType.RealEstate ? titleDoc : '',
                rcNumber: matterType === MatterType.CorporateCommercial ? rcNumber : '',
                shareCapital: matterType === MatterType.CorporateCommercial ? shareCapital : 0,
                specialtyData: {
                    // SIMPLIFY FIX (data loss): the UI collected these fields
                    // (some labelled required) but submit silently dropped them.
                    // They now persist under specialtyData.realEstate so nothing
                    // the user typed disappears.
                    realEstate: matterType === MatterType.RealEstate ? {
                        purchasePrice: propertyValue,
                        titleDocument: titleDoc as any,
                        propertyId: linkedPropertyId,
                        units: unitsData,
                        propertyAddress,
                        propertyCategory,
                        propertyType,
                        propertyStatus,
                        targetPrice,
                        listingAgent,
                        disputeCourt,
                        disputeSuitNo,
                        adverseParty,
                        hasLitigation: reHasLitigation,
                    } : undefined,
                    firmRepresentingRole: resolvedCapacity || activeProcessConfig.primaryPartyLabel,
                    processIntakeFields: processFields,
                    draftingExpectations: activeProcessConfig.draftingExpectations,
                } as any,
            };

            const clientPayload = isNewClient && newClientName ? {
                data: { name: newClientName, contactType: ContactType.Individual, email: '', phone: '', address: '', firmId: currentUser.firmId || '', category: 'Client' },
                createPortal: false,
            } : null;

            if (isLitigation && legalAction) { /* frequency tracking removed — no reader */ }

            // V3 (V-MATTER-6): CONFLICT-OF-INTEREST SCREEN before creation.
            // Compares the client, opposing party (defendant / adverse party)
            // against existing clients, contacts and matters; potential
            // matches go to HUMAN review — nothing is auto-declared.
            const clientContactForScreen = contacts.find(c => c.id === clientId);
            const opposingForScreen: string[] = [];
            if (isLitigation && defendant && activeProcessConfig.opposingPartyLabel) opposingForScreen.push(defendant.trim());
            if (matterType === MatterType.RealEstate && adverseParty) opposingForScreen.push(adverseParty.trim());
            const screenProceed = await new Promise<boolean>((resolve) => {
                conflictScreen.run({
                    clientName: clientContactForScreen?.name || newClientName || '',
                    clientEmail: clientContactForScreen?.email || '',
                    opposingParties: opposingForScreen.filter(Boolean),
                    counsel: [],
                    onDone: (r) => resolve(r.proceed),
                });
            });
            if (!screenProceed) {
                // A human confirmed a genuine conflict — nothing is created.
                setIsSubmitting(false);
                return;
            }

            const res = await onAddMatter(matterData, clientPayload);

            // Handle both { id } and bare string returns from onAddMatter.
            const matterId = res?.id || (typeof res === 'string' ? res : null);
            if (matterId) {
                addToast(`Matter "${finalTitle}" created.`, { type: 'success' });
                onClose();
                if (startDrafting && onNavigate) {
                    onNavigate('editor', null, { matterId, autoStartDrafting: true });
                } else if (onNavigate) {
                    onNavigate('matterDetail', matterId);
                }
            } else {
                addToast(`Matter "${finalTitle}" created.`, { type: 'success' });
                onClose();
            }
            setIsSubmitting(false);
        } catch (err: any) {
            addToast(`Failed: ${err.message || 'Unknown error'}`, { type: 'error' });
            setIsSubmitting(false);
        }
    };

    // ── Assigned-team summary chip (shown when section is collapsed) ──
    const assignedTeamBadge = useMemo(() => {
        const list = users.filter(u => assignedUsers.has(u.id));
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
    }, [users, assignedUsers]);

    return (
        <div className={`fixed inset-0 ${Z_CLASS.modalRaised} flex items-center justify-center p-4`} role="dialog" aria-modal="true" aria-labelledby="smart-matter-title">
            <div className="absolute inset-0 bg-black/50 sm:backdrop-blur-sm" onClick={onClose} />
            <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden shadow-2xl bg-white dark:bg-zinc-900 border border-slate-200/70 dark:border-zinc-700/60">

                {/* Accent */}
                <div className="h-1 w-full flex-shrink-0 bg-gradient-to-r from-primary-600 via-primary-500 to-indigo-500" />

                {/* Header */}
                <div className="flex items-center justify-between px-4 sm:px-6 pt-3 sm:pt-5 pb-4 border-b border-slate-100 dark:border-zinc-800 flex-shrink-0">
                    <div className="flex items-center gap-3">
                        {step === 1 && (
                            <button onClick={() => setStep(0)} className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors">
                                <ChevronRightIcon className="w-4 h-4 rotate-180" />
                            </button>
                        )}
                        <div>
                            <p className="text-2xs font-black text-primary-600 dark:text-primary-400 uppercase tracking-wide-label">New Matter</p>
                            <h1 id="smart-matter-title" className="text-lg font-bold text-slate-900 dark:text-white leading-tight">
                                {step === 0 ? 'What type of matter is this?' : MATTER_TYPES.find(m => m.type === matterType)?.label + ' Matter'}
                            </h1>
                        </div>
                    </div>
                    <button onClick={onClose} className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors">
                        <XIcon className="w-4 h-4" />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar overscroll-contain">

                    {/* Step 0 — Type picker */}
                    {step === 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            {MATTER_TYPES.map(mt => (
                                <button
                                    key={mt.type}
                                    onClick={() => handleTypeSelect(mt.type)}
                                    className="flex flex-col items-center gap-2 p-3 sm:p-4 rounded-lg border-2 border-slate-100 dark:border-zinc-800 hover:border-primary-400 hover:shadow-md dark:hover:border-primary-600 bg-white dark:bg-zinc-800/50 transition-all group text-center"
                                >
                                    <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${mt.color} flex items-center justify-center text-white shadow-sm group-hover:scale-110 transition-transform`}>
                                        <Icon d={mt.icon} className="w-5 h-5" />
                                    </div>
                                    <p className="text-sm font-bold text-slate-800 dark:text-white">{mt.label}</p>
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 leading-tight">{mt.desc}</p>
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Step 1 — Detail form (accordion layout, mirrors PropertyForm) */}
                    {step === 1 && (
                        <div className="space-y-2 sm:space-y-3">

                            {/* ── Process Details (Litigation only) ── */}
                            {isLitigation && (
                                <AccordionSection
                                    id="process"
                                    isOpen={!!openSections.process}
                                    onToggle={toggleSection}
                                    title="Originating Process & Parties"
                                    subtitle="Process Details"
                                    icon={<GavelIconLarge className="w-3.5 h-3.5" />}
                                    iconBg="bg-red-600"
                                >
                                    {/* Process selector */}
                                    <div>
                                        <label className={lbl}>Originating Process / Action</label>
                                        <select
                                            value={legalAction}
                                            onChange={e => { setLegalAction(e.target.value); setProcessFields({}); }}
                                            className={inp}
                                        >
                                            {MATTER_PROCESS_CONFIGS.map(cfg => (
                                                <option key={cfg.processId} value={cfg.processCategoryName}>
                                                    {cfg.processCategoryName}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {/* Primary party */}
                                    <div className={activeProcessConfig.opposingPartyLabel ? 'grid grid-cols-2 gap-3' : ''}>
                                        <div>
                                            <label className={lbl}>{activeProcessConfig.primaryPartyLabel}</label>
                                            <input autoComplete="off" data-lpignore="true"  className={inp} value={claimant} onChange={e => setClaimant(e.target.value)} placeholder={`${activeProcessConfig.primaryPartyLabel} name...`} />
                                        </div>
                                        {/* Opposing party — hidden for ex parte / regulatory */}
                                        {activeProcessConfig.opposingPartyLabel && (
                                            <div>
                                                <label className={lbl}>{activeProcessConfig.opposingPartyLabel}</label>
                                                <input autoComplete="off" data-lpignore="true"  className={inp} value={defendant} onChange={e => setDefendant(e.target.value)} placeholder={`${activeProcessConfig.opposingPartyLabel} name...`} />
                                            </div>
                                        )}
                                    </div>

                                    {/* Secondary / additional parties */}
                                    {activeProcessConfig.secondaryParties.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5">
                                            <span className="text-2xs font-bold text-slate-400 uppercase tracking-wider self-center mr-1">Also may include:</span>
                                            {activeProcessConfig.secondaryParties.map(p => (
                                                <span key={p} className="px-2 py-0.5 text-2xs font-semibold bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 rounded-full border border-slate-200 dark:border-zinc-700">
                                                    {p}
                                                </span>
                                            ))}
                                        </div>
                                    )}

                                    {/* Court + State + Division (CHUNK 2) — the
                                        division control adapts to the court:
                                        Judicial Division for state/federal high
                                        courts, Magisterial District for
                                        magistrate courts, free division text for
                                        appellate courts, and full custom inputs
                                        for Other Court / State. Nothing is
                                        pre-selected (no blind Ikeja). */}
                                    <div className="space-y-3">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className={lbl}>Court</label>
                                                <select value={court} onChange={e => { setCourt(e.target.value); setJudicialDivision(''); setDivisionCustom(false); }} className={inp}>
                                                    {/* ROUND 49: explicit unselected state — no blind default. */}
                                                    <option value="">-- Select Court --</option>
                                                    {COURTS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                                                </select>
                                            </div>
                                            {isOtherCourt ? (
                                                <div>
                                                    <label className={lbl}>Court Name</label>
                                                    <input autoComplete="off" data-lpignore="true" className={inp} value={otherCourtName} onChange={e => setOtherCourtName(e.target.value)} placeholder="e.g. Shari'ah Court of Appeal, Zamfara State" />
                                                </div>
                                            ) : (
                                                <div>
                                                    <label className={lbl}>State of the Court</label>
                                                    <select value={courtStateKey} onChange={e => { setCourtStateKey(e.target.value); setJudicialDivision(''); setDivisionCustom(false); }} className={inp}>
                                                        <option value="">-- Select State --</option>
                                                        {NIGERIAN_STATES.map(s => <option key={s.key} value={s.key}>{s.name}</option>)}
                                                    </select>
                                                </div>
                                            )}
                                        </div>
                                        {!isOtherCourt && divisionKind !== 'none' && (
                                            <div>
                                                <label className={lbl}>{divisionLabel}</label>
                                                {divisionKind === 'other' || divisionKind === 'appellate' || divisionCustom || divisionOpts.length === 0 ? (
                                                    <input autoComplete="off" data-lpignore="true" className={inp} value={judicialDivision} onChange={e => setJudicialDivision(e.target.value)} placeholder={divisionHint} />
                                                ) : (
                                                    <div className="grid grid-cols-2 gap-3">
                                                        <select value={judicialDivision} onChange={e => { if (e.target.value === OTHER_COURT_VALUE) { setDivisionCustom(true); setJudicialDivision(''); } else { setDivisionCustom(false); setJudicialDivision(e.target.value); } }} className={inp}>
                                                            <option value="">-- Select {divisionLabel} --</option>
                                                            {divisionOpts.map(d => <option key={d} value={d}>{d}</option>)}
                                                            <option value={OTHER_COURT_VALUE}>Other (specify)…</option>
                                                        </select>
                                                        {divisionCustom && (
                                                            <input autoComplete="off" data-lpignore="true" className={inp} value={judicialDivision} onChange={e => setJudicialDivision(e.target.value)} placeholder={`Exact ${divisionLabel} name`} />
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {isOtherCourt && (
                                            <div>
                                                <label className={lbl}>State / Division</label>
                                                <input autoComplete="off" data-lpignore="true" className={inp} value={judicialDivision} onChange={e => setJudicialDivision(e.target.value)} placeholder="e.g. Enugu State — Enugu Judicial Division" />
                                            </div>
                                        )}
                                    </div>

                                    {/* Suit number */}
                                    <div>
                                        <label className={lbl}>Suit Number (if known)</label>
                                        <input autoComplete="off" data-lpignore="true"  className={inp} value={suitNumber} onChange={e => setSuitNumber(e.target.value)} placeholder={isOtherCourt ? 'e.g. ZCA/ZS/CV/12/2026 (appeal no. also accepted)' : 'e.g. FHC/L/CS/000/2026'} />
                                    </div>

                                    {/* CHUNK 2: the firm's CAPACITY in this process —
                                        drives the party lines in every draft. The four
                                        standard postures stay one click away; Other reveals
                                        a clean text input for third-party,
                                        interested-party or multi/tri-capacity postures. */}
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className={lbl}>Firm's Capacity</label>
                                            <select value={capacityChoice} onChange={e => { setCapacityChoice(e.target.value); if (e.target.value !== OTHER_COURT_VALUE) setOtherCapacity(''); }} className={inp}>
                                                <option value="">-- Select capacity --</option>
                                                <option value="Claimant / Applicant">Claimant / Applicant</option>
                                                <option value="Defendant / Applicant">Defendant / Applicant</option>
                                                <option value="Appellant / Applicant">Appellant / Applicant</option>
                                                <option value="Respondent / Applicant">Respondent / Applicant</option>
                                                <option value={OTHER_COURT_VALUE}>Other…</option>
                                            </select>
                                        </div>
                                        {capacityChoice === OTHER_COURT_VALUE && (
                                            <div>
                                                <label className={lbl}>Specify capacity</label>
                                                <input autoComplete="off" data-lpignore="true" className={inp} value={otherCapacity} onChange={e => setOtherCapacity(e.target.value)} placeholder="e.g. Interested Party; 2nd Defendant & Counter-Claimant" />
                                            </div>
                                        )}
                                    </div>

                                    {/* ── Process-specific dynamic intake fields ── */}
                                    {activeProcessConfig.keyIntakeFields.length > 0 && (
                                        <div className="space-y-2 sm:space-y-3 pt-2 border-t border-slate-100 dark:border-zinc-800">
                                            <p className="text-2xs font-black text-primary-500 uppercase tracking-eyebrow pt-2">Process-Specific Details</p>
                                            {activeProcessConfig.keyIntakeFields.map(field => {
                                                const fieldSection = field.type === 'textarea' ? voxSectionForField(field.fieldId, legalAction) : null;
                                                const fieldIsLive = activeVoxField?.fieldId === field.fieldId;
                                                return (
                                                <div key={field.fieldId}>
                                                    <label className={lbl}>
                                                        {field.label}
                                                        {field.required && <span className="text-red-500 dark:text-red-400 ml-0.5">*</span>}
                                                    </label>
                                                    {fieldSection && (
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span className="text-2xs text-slate-400 dark:text-zinc-500">{fieldIsLive && fieldDictation.isRecording ? 'Recording — speak the section, then stop' : `Dictate with Vox — formats as ${fieldSection.replace(/_/g, ' ')}`}</span>
                                                            <Button
                                                                variant={fieldIsLive && fieldDictation.isRecording ? 'primary' : 'secondary'}
                                                                size="sm"
                                                                type="button"
                                                                icon={MicrophoneIcon}
                                                                onClick={(e) => { e.preventDefault(); startFieldVox(field.fieldId, fieldSection, field.label); }}
                                                                aria-pressed={fieldIsLive}
                                                                className="whitespace-nowrap"
                                                            >
                                                                {fieldIsLive && fieldDictation.isRecording ? 'Stop' : 'Vox'}
                                                            </Button>
                                                        </div>
                                                    )}
                                                    {field.type === 'textarea' ? (
                                                        <textarea
                                                            rows={3}
                                                            className={inp + ' resize-none'}
                                                            value={processFields[field.fieldId] ?? ''}
                                                            onChange={e => setProcessField(field.fieldId, e.target.value)}
                                                            placeholder={field.placeholder ?? ''}
                                                        />
                                                    ) : field.type === 'date' ? (
                                                        <input autoComplete="off" data-lpignore="true"
                                                            type="date"
                                                            className={inp}
                                                            value={processFields[field.fieldId] ?? ''}
                                                            onChange={e => setProcessField(field.fieldId, e.target.value)}
                                                        />
                                                    ) : field.type === 'number' ? (
                                                        <div className="relative">
                                                            {field.isCurrency ? (
                                                                <MoneyInput
                                                                    value={(processFields[field.fieldId] as string | number) ?? ''}
                                                                    onChange={(v, text) => setProcessField(field.fieldId, text)}
                                                                    currency=""
                                                                    styleVariant="bare"
                                                                    inputClassName={`${inp} pl-7`}
                                                                    placeholder={field.placeholder ?? '0'}
                                                                />
                                                            ) : (
                                                                <input autoComplete="off" data-lpignore="true"
                                                                    type="number"
                                                                    className={inp}
                                                                    value={processFields[field.fieldId] ?? ''}
                                                                    onChange={e => setProcessField(field.fieldId, e.target.value)}
                                                                    placeholder={field.placeholder ?? '0'}
                                                                />
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <input autoComplete="off" data-lpignore="true"
                                                            type="text"
                                                            className={inp}
                                                            value={processFields[field.fieldId] ?? ''}
                                                            onChange={e => setProcessField(field.fieldId, e.target.value)}
                                                            placeholder={field.placeholder ?? ''}
                                                        />
                                                    )}
                                                </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {/* ALOA hint */}
                                    <div className="flex items-start gap-2 p-3 bg-primary-50 dark:bg-primary-900/10 border border-primary-100 dark:border-primary-900/30 rounded-lg">
                                        <svg className="w-4 h-4 text-primary-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.347.347a3.75 3.75 0 01-5.3 0l-.347-.347z" /></svg>
                                        <p className="text-2xs text-primary-700 dark:text-primary-300 leading-snug">
                                            <span className="font-bold">ALOA will draft: </span>
                                            {activeProcessConfig.draftingExpectations}
                                        </p>
                                    </div>
                                </AccordionSection>
                            )}

                            {/* ── Property Intake (Real Estate only) ── */}
                            {matterType === MatterType.RealEstate && (
                                <AccordionSection
                                    id="property"
                                    isOpen={!!openSections.property}
                                    onToggle={toggleSection}
                                    title="Property Intake"
                                    subtitle="Real Estate Details"
                                    icon={<OfficeBuildingIcon className="w-3.5 h-3.5" />}
                                    iconBg="bg-emerald-600"
                                >
                                    {/* Link to existing property */}
                                    {allProperties.length > 0 && (
                                        <div>
                                            <label className={lbl}>Link to Existing Property</label>
                                            <select value={linkedPropertyId} onChange={e => setLinkedPropertyId(e.target.value)} className={inp}>
                                                <option value="">— Start Fresh —</option>
                                                {allProperties.map(p => (
                                                    <option key={p.id} value={p.id}>{p.address} ({p.ownerName})</option>
                                                ))}
                                            </select>
                                        </div>
                                    )}

                                    {/* Property Address */}
                                    <div>
                                        <label className={lbl}>Property Address <span className="text-red-500 dark:text-red-400">*</span></label>
                                        <textarea rows={2} className={inp + ' resize-none'} value={propertyAddress} onChange={e => setPropertyAddress(e.target.value)} placeholder="Full property address..." />
                                    </div>

                                    {/* Category + Type + Status */}
                                    <div className="grid grid-cols-3 gap-3">
                                        <div>
                                            <label className={lbl}>Category</label>
                                            <select value={propertyCategory} onChange={e => setPropertyCategory(e.target.value)} className={inp}>
                                                <option value="Tenanted Property">Tenanted / Rental</option>
                                                <option value="Property For Sale">For Sale</option>
                                                <option value="Personal Residence">Personal Residence</option>
                                                <option value="Disputed Property">Disputed Land</option>
                                                <option value="Other">Other</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className={lbl}>Property Type</label>
                                            <select value={propertyType} onChange={e => setPropertyType(e.target.value)} className={inp}>
                                                <option>Residential</option>
                                                <option>Commercial</option>
                                                <option>Industrial</option>
                                                <option>Land</option>
                                                <option>Mixed Use</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className={lbl}>Status</label>
                                            <select value={propertyStatus} onChange={e => setPropertyStatus(e.target.value)} className={inp}>
                                                <option>Occupied</option>
                                                <option>Vacant</option>
                                                <option>Listed</option>
                                                <option>Maintenance</option>
                                                <option>Sold</option>
                                            </select>
                                        </div>
                                    </div>

                                    {/* Valuation + Title Doc + Units */}
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                        <div>
                                            <label className={lbl}>Valuation (₦)</label>
                                            <MoneyInput
                                                value={propertyValue || ''}
                                                onChange={v => setPropertyValue(v ?? 0)}
                                                currency=""
                                                styleVariant="bare"
                                                inputClassName={inp}
                                                placeholder="0.00"
                                            />
                                        </div>
                                        <div>
                                            <label className={lbl}>Title Document</label>
                                            <select value={titleDoc} onChange={e => setTitleDoc(e.target.value)} className={inp}>
                                                <option value="">Select...</option>
                                                {['Certificate of Occupancy (C of O)', "Governor's Consent", 'Deed of Assignment', 'Right of Occupancy (R of O)', 'Deed of Conveyance', 'Survey Plan', 'Gazette', 'Other'].map(t => <option key={t}>{t}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className={lbl}>Total Units</label>
                                            <input autoComplete="off" data-lpignore="true"
                                                type="number"
                                                min={1}
                                                className={inp}
                                                value={numberOfUnits}
                                                onChange={e => setNumberOfUnits(Math.max(1, parseInt(e.target.value) || 1))}
                                                placeholder="1"
                                            />
                                        </div>
                                        <div>
                                            {/* R39 — the numbering switch: same options as the
                                                full PropertyForm; flips the labels of every unit
                                                tab below (each stays editable inline). */}
                                            <label className={lbl}>Unit Numbering</label>
                                            <Select
                                                styleVariant="bare"
                                                selectClassName={inp}
                                                aria-label="Unit numbering scheme"
                                                value={unitNaming}
                                                onChange={(e) => {
                                                    const scheme = e.target.value as UnitNamingScheme;
                                                    setUnitNaming(scheme);
                                                    setUnitsData(prev => prev.map((u, i) => ({ ...u, unitName: unitLabelForIndex(i, scheme) })));
                                                }}
                                                options={[
                                                    { value: 'sequential', label: 'Unit 1, 2, 3…' },
                                                    { value: 'blocks', label: 'A1–A6, B1–B6…' },
                                                ]}
                                            />
                                        </div>
                                    </div>

                                    {/* Unit Selection Tabs (only if multiple units) */}
                                    {numberOfUnits > 1 && (
                                        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                                            {unitsData.map((unit, idx) => (
                                                <button
                                                    key={unit.id}
                                                    type="button"
                                                    onClick={() => setActiveUnitIndex(idx)}
                                                    className={`px-3 py-1 rounded-lg text-2xs font-bold transition-all ${
                                                        activeUnitIndex === idx
                                                        ? 'bg-primary-600 text-white'
                                                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700'
                                                    }`}
                                                >
                                                    {unit.unitName}
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    {/* Tenanted / Rental sub-section */}
                                    {(propertyCategory === 'Tenanted Property' || propertyCategory === 'Personal Residence' || propertyCategory === 'Other') && (
                                        <div className="space-y-2 sm:space-y-3 p-3 sm:p-4 bg-emerald-50 dark:bg-emerald-900/5 border border-emerald-100 dark:border-emerald-900/20 rounded-lg animate-fade-in">
                                            <div className="flex justify-between items-center">
                                                <p className="text-2xs font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-eyebrow">
                                                    {numberOfUnits > 1 ? `${unitsData[activeUnitIndex].unitName} Details` : 'Rental / Lease Details'}
                                                </p>
                                                {numberOfUnits > 1 && (
                                                    <input autoComplete="off" data-lpignore="true"
                                                        className="text-2xs font-bold bg-transparent border-none text-emerald-600 dark:text-emerald-400 focus:ring-0 p-0 text-right w-24"
                                                        value={unitsData[activeUnitIndex].unitName}
                                                        onChange={e => updateUnit(activeUnitIndex, 'unitName', e.target.value)}
                                                        placeholder="Unit Name"
                                                    />
                                                )}
                                            </div>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div>
                                                    <label className={lbl}>Tenant Name</label>
                                                    <input autoComplete="off" data-lpignore="true"
                                                        className={inp}
                                                        value={unitsData[activeUnitIndex].tenantName || ''}
                                                        onChange={e => updateUnit(activeUnitIndex, 'tenantName', e.target.value)}
                                                        placeholder="Full name / entity"
                                                    />
                                                </div>
                                                <div>
                                                    <label className={lbl}>Rent Amount (₦)</label>
                                                    <MoneyInput
                                                        value={unitsData[activeUnitIndex].rentAmount || ''}
                                                        onChange={v => updateUnit(activeUnitIndex, 'rentAmount', v ?? 0)}
                                                        currency=""
                                                        styleVariant="bare"
                                                        inputClassName={inp}
                                                        placeholder="0.00"
                                                    />
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-3 gap-3">
                                                <div>
                                                    <label className={lbl}>Lease Start</label>
                                                    <input autoComplete="off" data-lpignore="true"
                                                        type="date"
                                                        className={inp}
                                                        value={unitsData[activeUnitIndex].leaseStart || ''}
                                                        onChange={e => updateUnit(activeUnitIndex, 'leaseStart', e.target.value)}
                                                     />
                                                 </div>
                                                 <div>
                                                     <label className={lbl}>Period</label>
                                                     <select
                                                         className={inp}
                                                         value={unitsData[activeUnitIndex].tenancyPeriod || ''}
                                                         onChange={e => updateUnit(activeUnitIndex, 'tenancyPeriod', e.target.value)}
                                                     >
                                                         <option value="">Manual</option>
                                                        <option value="1 Year">1 Year</option>
                                                        <option value="2 Years">2 Years</option>
                                                        <option value="3 Years">3 Years</option>
                                                        <option value="6 Months">6 Months</option>
                                                        <option value="Monthly">Monthly</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className={lbl}>Lease End</label>
                                                    <input autoComplete="off" data-lpignore="true"
                                                        type="date"
                                                        className={inp}
                                                        value={unitsData[activeUnitIndex].leaseEnd || ''}
                                                        onChange={e => updateUnit(activeUnitIndex, 'leaseEnd', e.target.value)}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* For Sale sub-section */}
                                    {propertyCategory === 'Property For Sale' && (
                                        <div className="space-y-2 sm:space-y-3 p-3 sm:p-4 bg-blue-50 dark:bg-blue-900/5 border border-blue-100 dark:border-blue-900/20 rounded-lg animate-fade-in">
                                            <p className="text-2xs font-black text-blue-600 dark:text-blue-400 uppercase tracking-eyebrow">Listing Details</p>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div>
                                                    <label className={lbl}>Target Price (₦)</label>
                                                    <MoneyInput
                                                        value={targetPrice || ''}
                                                        onChange={v => setTargetPrice(v ?? 0)}
                                                        currency=""
                                                        styleVariant="bare"
                                                        inputClassName={inp}
                                                        placeholder="0.00"
                                                    />
                                                </div>
                                                <div>
                                                    <label className={lbl}>Listing Agent</label>
                                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={listingAgent} onChange={e => setListingAgent(e.target.value)} placeholder="Agent / firm name" />
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Disputed sub-section */}
                                    {propertyCategory === 'Disputed Property' && (
                                        <div className="space-y-2 sm:space-y-3 p-3 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-lg">
                                            <p className="text-2xs font-black text-red-600 dark:text-red-400 uppercase tracking-eyebrow">Dispute / Litigation Details</p>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div>
                                                    <label className={lbl}>Court</label>
                                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={disputeCourt} onChange={e => setDisputeCourt(e.target.value)} placeholder="e.g. Lagos High Court" />
                                                </div>
                                                <div>
                                                    <label className={lbl}>Suit Number</label>
                                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={disputeSuitNo} onChange={e => setDisputeSuitNo(e.target.value)} placeholder="e.g. LD/.../2024" />
                                                </div>
                                            </div>
                                            <div>
                                                <label className={lbl}>Adverse Party</label>
                                                <input autoComplete="off" data-lpignore="true"  className={inp} value={adverseParty} onChange={e => setAdverseParty(e.target.value)} placeholder="Full name / legal entity" />
                                            </div>
                                        </div>
                                    )}

                                    {/* Add litigation toggle for non-disputed categories */}
                                    {propertyCategory !== 'Disputed Property' && (
                                        <label className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-zinc-800/60 rounded-lg border border-slate-100 dark:border-zinc-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
                                            <input autoComplete="off" data-lpignore="true"  type="checkbox" checked={reHasLitigation} onChange={e => setReHasLitigation(e.target.checked)} className="w-4 h-4 rounded text-primary-600 accent-primary-600" />
                                            <div>
                                                <p className="text-sm font-bold text-slate-800 dark:text-white">This property is also in litigation</p>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400">Check to add court & dispute details</p>
                                            </div>
                                        </label>
                                    )}
                                    {reHasLitigation && propertyCategory !== 'Disputed Property' && (
                                        <div className="space-y-2 sm:space-y-3 p-3 bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/30 rounded-lg">
                                            <p className="text-2xs font-black text-red-600 dark:text-red-400 uppercase tracking-eyebrow">Litigation Details</p>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div>
                                                    <label className={lbl}>Court</label>
                                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={disputeCourt} onChange={e => setDisputeCourt(e.target.value)} placeholder="e.g. Lagos High Court" />
                                                </div>
                                                <div>
                                                    <label className={lbl}>Suit Number</label>
                                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={disputeSuitNo} onChange={e => setDisputeSuitNo(e.target.value)} placeholder="e.g. LD/.../2024" />
                                                </div>
                                            </div>
                                            <div>
                                                <label className={lbl}>Adverse Party</label>
                                                <input autoComplete="off" data-lpignore="true"  className={inp} value={adverseParty} onChange={e => setAdverseParty(e.target.value)} placeholder="Full name / legal entity" />
                                            </div>
                                        </div>
                                    )}
                                </AccordionSection>
                            )}

                            {/* ── Corporate Details (Corporate only) ── */}
                            {matterType === MatterType.CorporateCommercial && (
                                <AccordionSection
                                    id="corporate"
                                    isOpen={!!openSections.corporate}
                                    onToggle={toggleSection}
                                    title="Corporate Details"
                                    subtitle="Entity Information"
                                    icon={<BriefcaseIcon className="w-3.5 h-3.5" />}
                                    iconBg="bg-blue-600"
                                >
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className={lbl}>RC Number</label>
                                            <input autoComplete="off" data-lpignore="true"  className={inp} value={rcNumber} onChange={e => setRcNumber(e.target.value)} placeholder="e.g. RC 1234567" />
                                        </div>
                                        <div>
                                            <label className={lbl}>Share Capital (₦)</label>
                                            <MoneyInput
                                                value={shareCapital || ''}
                                                onChange={v => setShareCapital(v ?? 0)}
                                                currency=""
                                                styleVariant="bare"
                                                inputClassName={inp}
                                                placeholder="0.00"
                                            />
                                        </div>
                                    </div>
                                </AccordionSection>
                            )}

                            {/* ── Matter Title ── */}
                            <AccordionSection
                                id="title"
                                isOpen={!!openSections.title}
                                onToggle={toggleSection}
                                title="Matter Title"
                                subtitle="Identification"
                                icon={<DocumentTextIcon className="w-3.5 h-3.5" />}
                                iconBg="bg-slate-600"
                            >
                                {autoTitle ? (
                                    <div className="space-y-2">
                                        <div className="flex items-center gap-2 px-3 py-2 bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 rounded-lg text-sm font-medium text-primary-800 dark:text-primary-200">
                                            <span className="text-2xs font-bold text-primary-500 uppercase tracking-wide flex-shrink-0">Auto</span>
                                            <span className="truncate">{autoTitle}</span>
                                        </div>
                                        <input autoComplete="off" data-lpignore="true"  className={inp} value={title} onChange={e => setTitle(e.target.value)} placeholder="Override auto-title (optional)" />
                                    </div>
                                ) : (
                                    <input autoComplete="off" data-lpignore="true"  className={inp} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Adeyemi v Okafor — Breach of Contract" />
                                )}
                            </AccordionSection>

                            {/* ── Client ── */}
                            <AccordionSection
                                id="client"
                                isOpen={!!openSections.client}
                                onToggle={toggleSection}
                                title="Client"
                                subtitle="Engagement"
                                icon={<UserIcon className="w-3.5 h-3.5" />}
                                iconBg="bg-indigo-600"
                            >
                                {!isNewClient ? (
                                    <div className="flex gap-2">
                                        <select value={clientId} onChange={e => setClientId(e.target.value)} className={`${inp} flex-1`}>
                                            <option value="">Select existing client...</option>
                                            {contacts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                        <button onClick={() => setIsNewClient(true)} className="px-3 py-2 text-xs font-bold bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors whitespace-nowrap">
                                            + New
                                        </button>
                                    </div>
                                ) : (
                                    <div className="flex gap-2">
                                        <input autoComplete="off" data-lpignore="true"  className={`${inp} flex-1`} value={newClientName} onChange={e => setNewClientName(e.target.value)} placeholder="New client name..." autoFocus />
                                        <button onClick={() => setIsNewClient(false)} className="px-3 py-2 text-xs font-bold bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors">
                                            Pick
                                        </button>
                                    </div>
                                )}
                            </AccordionSection>

                            {/* ── Billing ── */}
                            <AccordionSection
                                id="billing"
                                isOpen={!!openSections.billing}
                                onToggle={toggleSection}
                                title="Billing"
                                subtitle="Fee Structure"
                                icon={<CurrencyDollarIcon className="w-3.5 h-3.5" />}
                                iconBg="bg-emerald-600"
                            >
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className={lbl}>Billing Model</label>
                                        <select value={billingModel} onChange={e => setBillingModel(e.target.value as BillingModel)} className={inp}>
                                            {Object.values(BillingModel).map(b => <option key={b}>{b}</option>)}
                                        </select>
                                    </div>
                                    {(billingModel === BillingModel.FixedFee || billingModel === BillingModel.Retainer) && (
                                        <div>
                                            <label className={lbl}>{billingModel} Amount (₦)</label>
                                            <MoneyInput
                                                value={fixedFeeAmount || ''}
                                                onChange={v => setFixedFeeAmount(v ?? 0)}
                                                currency=""
                                                styleVariant="bare"
                                                inputClassName={inp}
                                                placeholder="0.00"
                                            />
                                        </div>
                                    )}
                                    {billingModel === BillingModel.Percentage && (
                                        <div className="space-y-2 sm:space-y-3 col-span-2">
                                            <div className="grid grid-cols-3 gap-3">
                                                <div>
                                                    <label className={lbl}>Percentage (%)</label>
                                                    <input autoComplete="off" data-lpignore="true"
                                                        type="number"
                                                        className={inp}
                                                        value={billingPercentage || ''}
                                                        onChange={e => setBillingPercentage(parseFloat(e.target.value) || 0)}
                                                        placeholder="2.5"
                                                        step="0.1"
                                                    />
                                                </div>
                                                <div>
                                                    <label className={lbl}>Based On</label>
                                                    <select
                                                        className={inp}
                                                        value={billingBase}
                                                        onChange={e => setBillingBase(e.target.value as any)}
                                                    >
                                                        <option value="Rent">Total Rent</option>
                                                        <option value="Value">Property Value</option>
                                                        <option value="Outcome">Dispute Outcome</option>
                                                        <option value="Custom">Custom Amount</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className={lbl}>Calculated Fee (₦)</label>
                                                    <MoneyInput
                                                        value={fixedFeeAmount || ''}
                                                        onChange={v => setFixedFeeAmount(v ?? 0)}
                                                        currency=""
                                                        styleVariant="bare"
                                                        inputClassName={inp + " font-bold text-primary-600 bg-primary-50/30"}
                                                        placeholder="0.00"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                     {billingModel === BillingModel.Hourly && (
                                         <div>
                                             <label className={lbl}>Hourly Rate (₦)</label>
                                             <MoneyInput
                                                 value={hourlyRate || ''}
                                                 onChange={v => setHourlyRate(v ?? 0)}
                                                 currency=""
                                                 styleVariant="bare"
                                                 inputClassName={inp}
                                             />
                                         </div>
                                     )}
                                </div>
                            </AccordionSection>

                            {/* ── Assigned Team (always rendered — separate section) ── */}
                            <AccordionSection
                                id="assignedTeam"
                                isOpen={!!openSections.assignedTeam}
                                onToggle={toggleSection}
                                title="Assigned Team"
                                subtitle="Matter Access"
                                icon={<UserCircleIcon className="w-3.5 h-3.5" />}
                                iconBg="bg-violet-600"
                                badge={!openSections.assignedTeam ? assignedTeamBadge : undefined}
                            >
                                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                    Select the team members who should have access to this matter. The creating user (<span className="font-semibold text-slate-700 dark:text-zinc-200">{currentUser.name}</span>) is always assigned and cannot be removed.
                                </p>
                                <UserAssignment
                                    allUsers={users}
                                    assignedUserIds={assignedUsers}
                                    onToggle={handleUserToggle}
                                    appMode={AppMode.Multi}
                                />
                            </AccordionSection>

                            {/* ── Drafting Options (Litigation only) ── */}
                            {isLitigation && (
                                <AccordionSection
                                    id="drafting"
                                    isOpen={!!openSections.drafting}
                                    onToggle={toggleSection}
                                    title="Drafting Options"
                                    subtitle="Post-Create Action"
                                    icon={<SparklesIcon className="w-3.5 h-3.5" />}
                                    iconBg="bg-primary-600"
                                >
                                    <label className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-zinc-800/60 rounded-lg border border-slate-100 dark:border-zinc-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">
                                        <input autoComplete="off" data-lpignore="true"  type="checkbox" checked={startDrafting} onChange={e => setStartDrafting(e.target.checked)} className="w-4 h-4 rounded text-primary-600 accent-primary-600" />
                                        <div>
                                            <p className="text-sm font-bold text-slate-800 dark:text-white">Open in DraftPro after creating</p>
                                            <p className="text-xs text-slate-500 dark:text-zinc-400">Jump straight to AI-assisted document drafting</p>
                                        </div>
                                    </label>
                                </AccordionSection>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                {step === 1 && (
                    <div className="flex-shrink-0 px-4 sm:px-6 py-4 border-t border-slate-100 dark:border-zinc-800 flex justify-end gap-3 bg-white dark:bg-zinc-900">
                        <button onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors">
                            Cancel
                        </button>
                        <button
                            onClick={handleSubmit}
                            disabled={isSubmitting}
                            className="px-4 sm:px-6 py-2 text-sm font-bold bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors flex items-center gap-2 shadow-sm"
                        >
                            {isSubmitting ? 'Creating…' : startDrafting ? 'Create & Open DraftPro' : 'Create Matter'}
                        </button>
                    </div>
                )}
            </div>

            {/* V3 (V-MATTER-6): the conflict-review overlay. */}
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
        </div>
    );
};

export default SmartMatterModal;
