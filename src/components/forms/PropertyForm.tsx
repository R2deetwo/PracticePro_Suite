import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Contact, Property, FileDetails, PropertyStatus, PropertyCategory, ContactType } from '../../types';
import { v4 as uuidv4 } from 'uuid';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataState } from '../../contexts/DataContext';
import { MapPinIcon, CurrencyDollarIcon, UserIcon, CalendarIcon, InfoIcon, XIcon, SaveIcon, SparklesIcon, ZapIcon, PlusIcon, TrashIcon, OfficeBuildingIcon, KeyIcon, GavelIconLarge, CalculatorIcon, CheckCircleIcon } from '../../constants';
import { Home as HomeIcon, Briefcase as BriefcaseIcon, ExternalLink as ExternalLinkIcon, Upload as UploadIcon } from 'lucide-react';
import { inputModern } from '../../utils/formStyles';
import { DEFAULT_MANAGEMENT_FEE_PERCENT } from '../../utils/propertyDefaults';
import NairaSymbol from '../NairaSymbol';
import { formatNumberWithCommas, parseFormattedNumber, normalizeAddress } from '../../utils/formatting';
import { useUI } from '../../contexts/UIContext';
import { useDataActions } from '../../contexts/DataContext';
import { useAuth } from '../../contexts/AuthContext';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useOfflineQueue } from '../../hooks/useOfflineQueue';
import {
    buildPropertyRecord,
    propertyExistsInDb,
    composeTenantName,
    deriveBuildingDescription,
    loadServiceChargeCycle,
    monthlyServiceChargeRate,
    scCycleMonths,
    computeRipplePreview,
    wouldRippleToSibling,
    RIPPLE_GENERAL_FIELDS,
    type UnitRentalInput,
} from '../../utils/propertyPayload';
import { useConfirm } from '../ui/ConfirmDialog';
// Governed Nigerian location picker — structured state/LGA/locality captured
// ALONGSIDE the free-text address (never rewrites it); suggestions go to the
// pending review queue and are usable immediately by the submitter.
import NigeriaLocationPicker, { type StructuredLocation } from '../location/NigeriaLocationPicker';
// PHASE 3 (unsaved-change protection): reuses this form's own formTouched
// ref + confirm() — the SAME single sources of truth — and registers the
// guard so the hosting shell's Escape / backdrop / header close all run the
// "Discard changes?" path instead of silently destroying the session.
import { useUnsavedFormGuard } from '../../overlays/primitives/useUnsavedFormGuard';
import { Select, Input, Textarea, Button } from '../ui';
// C-B SoftGate revival: the mass-creation path is pre-checked against the
// unit ladder BEFORE any row is written, with SoftGateModal at the wall.
import SoftGateModal from '../modals/SoftGateModal';
import { unitCapacity, countFirmUnitsClient, type CapacityView } from '../../utils/capacityGate';
// ROUND E (WAVE E3) — intelligent forms: the validation + duplicate-
// detection brain, extracted pure so every rule is unit-testable.
import { validatePropertyForm, scanForDuplicateUnits, type FormErrors, type UnitErrors } from '../../utils/propertyFormValidation';
import { OnboardUnitLedgerModal } from '../modals/OnboardUnitLedgerModal';
// PHASE 5b — the standard bundle / add-on catalogue / unit opt-in editor.
// Mounts in the fees section once the property has a stable identity.
import ServiceChargePlanEditor from '../atrium/ServiceChargePlanEditor';
import { ServiceChargePeriod } from '../../types';
import { matchResidentContact, planContactSync } from '../../utils/residentContactSync';
// UX-36: the tenancy-ledger status feed — the SAME one the lifecycle panel
// renders from (one reactive query, one source of truth). When the active
// unit has an ACTIVE ledger row, the resident/lease fields in this form
// render read-only with a jump link to the panel.
import { useUnitsTenancyStatus } from '../details/TenancyLifecyclePanel';
import { unitLabelForIndex, isBlockStyleLabel, type UnitNamingScheme } from '../../utils/unitNaming';

// ─── AccordionSection (MODULE-LEVEL — outside PropertyForm) ──────────
// CRITICAL: This component MUST be defined outside the PropertyForm render
// function. When defined inside (as a closure), React treats it as a new
// component type on every render, causing all children to unmount/remount
// on every keystroke — which causes input focus loss.
// By defining it at module level with React.memo, the component identity
// is stable across re-renders, preserving DOM focus.
interface AccordionSectionProps {
    id: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    iconBg: string;
    children: React.ReactNode;
    /** Phase 4a — which scope this section edits. Renders the scope chip in
     *  the header so the manager can see at a glance whether a field is a
     *  property-wide setting or a per-unit value. */
    level?: 'property' | 'unit';
    isOpen: boolean;
    onToggle: (id: string) => void;
    /** Optional: called when any input inside this section receives focus
     *  (via Tab key). Enables keyboard focus-driven accordion switching. */
    onFocusSection?: (id: string) => void;
}
const AccordionSectionInner: React.FC<AccordionSectionProps> = ({ id, title, subtitle, icon, iconBg, children, level, isOpen, onToggle, onFocusSection }) => {
    return (
        <div
            className={`rounded-lg border shadow-sm overflow-hidden ${isOpen ? 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700' : 'bg-slate-50/50 dark:bg-zinc-800/30 border-slate-100 dark:border-zinc-700/50'}`}
            // Focus capture: when any child input receives focus (via Tab key),
            // notify the parent so it can auto-expand this section + collapse others.
            // This enables keyboard-driven accordion switching without disrupting
            // manual mouse-click toggles.
            //
            // NOTE: Removed `style={{ willChange: 'height', contain: 'layout style' }}`
            // — CSS containment was unnecessary here and can interfere with pointer
            // events in some browsers. The accordion works fine without it.
            onFocusCapture={onFocusSection ? () => onFocusSection(id) : undefined}
        >
            <button
                type="button"
                tabIndex={0}
                // MOBILE SCROLL FIX (atrium brief §4): no programmatic scroll
                // on expand. The header is by definition visible when the user
                // just clicked it, and on iOS a programmatic smooth scroll
                // CLAIMS the scroll container while in flight — cancelling the
                // user's own touch gesture on the freshly expanded content and
                // reading as a frozen form. Content is conditionally rendered
                // with no max-height clamp, so it grows naturally below.
                onClick={() => {
                    onToggle(id);
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggle(id);
                    }
                }}
                className="w-full flex items-center gap-3 p-2.5 sm:p-3 hover:bg-slate-100/50 dark:hover:bg-zinc-700/30 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500/30"
            >
                <div className={`p-1 ${iconBg} text-white rounded-md shadow-sm flex-shrink-0`}>
                    {icon}
                </div>
                <div className="text-left flex-1 min-w-0">
                    <p className="text-2xs font-bold text-slate-600/70 dark:text-zinc-400 uppercase tracking-widest leading-none mb-0.5">{subtitle}</p>
                    <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">{title}</h3>
                </div>
                {/* Phase 4a — scope chip: property-wide setting vs per-unit value. */}
                {level && (
                    <span className={`flex-shrink-0 hidden sm:inline-flex px-2 py-0.5 rounded-full text-3xs font-black uppercase tracking-widest ${
                        level === 'unit'
                            ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-600 dark:text-primary-300'
                            : 'bg-slate-100 dark:bg-zinc-700/60 text-slate-500 dark:text-zinc-300'
                    }`}>
                        {level === 'unit' ? 'Per unit' : 'Property-level'}
                    </span>
                )}
                <svg className={`w-4 h-4 text-slate-400 transition-transform duration-200 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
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

interface PropertyFormProps {
    contact: Contact;
    propertyToEdit?: Property;
    activeUnitId?: string;
    autoExpandRental?: boolean;
    autoAddUnit?: boolean;
    onSave?: (contactId: string, properties: Property[]) => void;
    onClose: () => void;
}

const PropertyForm: React.FC<PropertyFormProps> = ({ contact, propertyToEdit, activeUnitId, autoExpandRental, autoAddUnit, onSave, onClose }) => {
    const { coreState, isDataLoaded } = useCoreState();
    const { appState } = useDataState();
    const { addItem, updateItem, deleteItem, onAddMatter } = useDataActions();

    // C-B — the unit-ladder gate for this save (mass-creation pre-check).
    const [unitLadderGate, setUnitLadderGate] = useState<CapacityView | null>(null);
    const [capacityNotice, setCapacityNotice] = useState<string | null>(null);
    const { addToast, openModal, navigateTo } = useUI();
    const { currentUser, bearerToken } = useAuth();
    const addLedgerEntry = useMutation(api.sentry.addLedgerEntry);
    const settleUnitPeriods = useMutation(api.sentry.settleUnitPeriods);
    const { queueMutation, isOnline } = useOfflineQueue();
    const { confirm, ConfirmDialog } = useConfirm();

    // Core Fields
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [address, setAddress] = useState(propertyToEdit?.address || '');
    // Structured location (governed directory) — rides the save payload as the
    // optional `location` arg (untyped location arg until convex codegen).
    const [location, setLocation] = useState<StructuredLocation | null>(
        () => (propertyToEdit as any)?.location ?? null
    );
    const [category, setCategory] = useState<Property['category']>(propertyToEdit?.category || PropertyCategory.Tenanted);
    const [propertyType, setPropertyType] = useState<Property['propertyType']>(propertyToEdit?.propertyType || 'Residential');
    // Task 58: heal the legacy mangled description (old saves wrote
    // "Unit 1" or "Complex (Unit 1)" into each unit row) so the manager
    // sees their original building-level text — or a clean empty field.
    const [description, setDescription] = useState(
        () => deriveBuildingDescription(propertyToEdit?.description, propertyToEdit?.rentalDetails?.unitName)
    );
    const [status, setStatus] = useState<Property['status']>(propertyToEdit?.status || PropertyStatus.Occupied);
    const [ownershipType, setOwnershipType] = useState<Property['ownershipType']>(propertyToEdit?.ownershipType || 'managed');
    const [rentCollectionMode, setRentCollectionMode] = useState<Property['rentCollectionMode']>(propertyToEdit?.rentCollectionMode || 'Full (Collect Rent)');
    // ─── CORE SERVICES (Configurable-by-Default) ──────────────────────
    // Per-property service toggles. The manager selects which services
    // are active for this property. Inactive services are grayed out in
    // the Resident Portal with a tooltip. Defaults to all-active.
    const [coreServices, setCoreServices] = useState<{
        serviceCharge: boolean;
        electricity: boolean;
        internet: boolean;
        wasteManagement: boolean;
    }>((propertyToEdit as any)?.coreServices || {
        serviceCharge: true,
        electricity: true,
        internet: true,
        wasteManagement: true,
    });
    const [value, setValue] = useState<number>(propertyToEdit?.value || 0);
    const [managementFee, setManagementFee] = useState<number>(propertyToEdit?.managementFeePercentage ?? DEFAULT_MANAGEMENT_FEE_PERCENT);
    const [numberOfUnits, setNumberOfUnits] = useState<number>(() => {
        if (propertyToEdit) {
            const count = (coreState.properties || []).filter(p => normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address)).length;
            return Math.max(1, count);
        }
        return 1;
    });
    const [unitsInputStr, setUnitsInputStr] = useState(() => {
        if (propertyToEdit) {
            const count = (coreState.properties || []).filter(p => normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address)).length;
            return String(Math.max(1, count));
        }
        return '1';
    });

    // Automation
    const [remindLeaseExpiry, setRemindLeaseExpiry] = useState(propertyToEdit?.automationSettings?.remindLeaseExpiry || false);
    const [remindRentDue, setRemindRentDue] = useState(propertyToEdit?.automationSettings?.remindRentDue || false);
    const [autoCreateMaintenanceTask, setAutoCreateMaintenanceTask] = useState(propertyToEdit?.automationSettings?.autoCreateMaintenanceTask || false);
    // Per-property VMS override — AND-gated with firm-level portal_settings.vmsEnabled.
    // When true AND firm VMS is on, residents of THIS property can generate access codes.
    // When false, residents see "Feature Not Yet Active" even if firm VMS is on.
    const [vmsEnabled, setVmsEnabled] = useState(propertyToEdit?.automationSettings?.vmsEnabled ?? true);
    const [activeUnitIndex, setActiveUnitIndex] = useState(0);
    const [autoSyncUnits, setAutoSyncUnits] = useState(true);
    // R39 — the unit-numbering switch (owner: "A1–A6 / B1–B6 … should be
    // just a flick of a switch"). Auto-detects an estate being edited
    // that already runs block-style labels; new units and a re-label of
    // the tabs follow the selected scheme.
    const [unitNaming, setUnitNaming] = useState<UnitNamingScheme>(() => {
        const first = (propertyToEdit as any)?.rentalDetails?.unitName
            || (propertyToEdit as any)?.units?.[0]?.unitName;
        return isBlockStyleLabel(first) ? 'blocks' : 'sequential';
    });
    const [images, setImages] = useState<FileDetails[]>(propertyToEdit?.images || []);
    const formTouched = React.useRef(false);

    // PHASE 3: one guarded close for every dismissal path — the form's own
    // formTouched ref + confirm() are reused, so there is still exactly one
    // dirty signal and one ConfirmDialog instance.
    const { guardedClose } = useUnsavedFormGuard({ onClose, isSubmitting, dirtyRef: formTouched, confirm });

    // ─── ROUND E (WAVE E3) — INTELLIGENT FORMS ─────────────────────────
    // Inline field errors (form-level + per-unit). Errors render through
    // the ui/ primitives' error contract (aria-invalid + role="alert");
    // each field clears its own error on change. The old form's only
    // guards were two toasts (address + Unit-1 rent) — see handleSubmit.
    const [errors, setErrors] = useState<FormErrors>({});
    const [unitErrors, setUnitErrors] = useState<UnitErrors>({});
    const clearFormError = (field: string) =>
        setErrors(prev => {
            if (!prev[field]) return prev;
            const next = { ...prev };
            delete next[field];
            return next;
        });
    const clearUnitError = (index: number, field: string) =>
        setUnitErrors(prev => {
            if (!prev[index] || !prev[index][field]) return prev;
            const next = { ...prev, [index]: { ...prev[index] } };
            delete next[index][field];
            return next;
        });

    // Minimum Vend / Estate Fees
    const [minimumVendEnabled, setMinimumVendEnabled] = useState(propertyToEdit?.minimumVendEnabled || false);
    const [minimumVendAmount, setMinimumVendAmount] = useState<string>(String(propertyToEdit?.minimumVendAmount || 0));
    const [minimumVendLabel, setMinimumVendLabel] = useState(propertyToEdit?.minimumVendLabel || 'Minimum Vend');

    const [unitsData, setUnitsData] = useState<UnitRentalInput[]>(() => {
        if (propertyToEdit) {
            const allUnits = (coreState.properties || [])
                .filter(p => normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address))
                .map(p => {
                    const rd = p.rentalDetails || ({} as NonNullable<Property['rentalDetails']>);
                    const rent = Number(rd.rentAmount) || 0;
                    let lf = Number(rd.legalFee) || 0;
                    let af = Number(rd.agencyFee) || 0;
                    const legalPct = (rd as any).legalFeePercentage !== undefined ? Number((rd as any).legalFeePercentage) : (rent > 0 && lf ? Math.round((lf / rent) * 100) : 0);
                    const agencyPct = (rd as any).agencyFeePercentage !== undefined ? Number((rd as any).agencyFeePercentage) : (rent > 0 && af ? Math.round((af / rent) * 100) : 0);
                    // Amount-first healing: legacy rows could be saved with a
                    // percentage but a zero amount (the old % input only
                    // recomputed the amount on rent/pct edits). Reconstruct the
                    // amount so the naira input shows what the user meant.
                    if (lf === 0 && legalPct > 0 && rent > 0) lf = Math.round(rent * (legalPct / 100));
                    if (af === 0 && agencyPct > 0 && rent > 0) af = Math.round(rent * (agencyPct / 100));
                    // Task 59: normalize the service charge to ONE figure —
                    // the per-cycle amount (serviceChargeAmount) — with the
                    // legacy monthly rate (serviceCharge) derived from it.
                    const scCycle = loadServiceChargeCycle(rd);
                    return {
                        ...rd,
                        id: p.id,
                        status: p.status || 'Occupied',
                        _id: (p as any)._id,
                        // DECOUPLED: unitName + unitDescription are no longer
                        // seeded from property.description. The property
                        // description is building-level only; unit description
                        // is unit-specific and must remain independent.
                        unitName: rd.unitName || "Unit",
                        unitDescription: (rd as any).unitDescription || '',
                        serviceChargeAmount: scCycle,
                        serviceCharge: monthlyServiceChargeRate(scCycle, (rd as any).serviceChargeFrequency),
                        legalFee: lf,
                        legalFeePercentage: legalPct,
                        agencyFee: af,
                        agencyFeePercentage: agencyPct
                    };
                }) as any[];
            
            if (allUnits.length > 0) return allUnits;
            if (propertyToEdit.rentalDetails) {
                const rd = propertyToEdit.rentalDetails;
                const rent = Number(rd.rentAmount) || 0;
                let lf = Number(rd.legalFee) || 0;
                let af = Number(rd.agencyFee) || 0;
                const legalPct = (rd as any).legalFeePercentage !== undefined ? Number((rd as any).legalFeePercentage) : (rent > 0 && lf ? Math.round((lf / rent) * 100) : 0);
                const agencyPct = (rd as any).agencyFeePercentage !== undefined ? Number((rd as any).agencyFeePercentage) : (rent > 0 && af ? Math.round((af / rent) * 100) : 0);
                // Amount-first healing (see the multi-unit branch above).
                const scCycleSingle = loadServiceChargeCycle(rd);
                if (lf === 0 && legalPct > 0 && rent > 0) lf = Math.round(rent * (legalPct / 100));
                if (af === 0 && agencyPct > 0 && rent > 0) af = Math.round(rent * (agencyPct / 100));
                return [{ 
                    ...rd, 
                    id: propertyToEdit.id, 
                    status: propertyToEdit.status, 
                    _id: (propertyToEdit as any)._id,
                    serviceChargeAmount: scCycleSingle,
                    serviceCharge: monthlyServiceChargeRate(scCycleSingle, rd.serviceChargeFrequency),
                    legalFee: lf,
                    legalFeePercentage: legalPct,
                    agencyFee: af,
                    agencyFeePercentage: agencyPct
                }];
            }
        }
        return [{
            id: uuidv4(),
            unitName: 'Unit 1',
            unitDescription: '',
            rentAmount: 0,
            rentFrequency: 'Monthly',
            leaseStart: '',
            leaseEnd: '',
            tenantName: '',
            occupantTitle: '',
            occupantFirstName: '',
            occupantLastName: '',
            tenantPhone: '',
            tenantEmail: '',
            nextRentReview: '',
            isPeriodicReviewEnabled: false,
            tenancyPeriod: '',
            serviceCharge: 0,
            serviceChargeAmount: 0,
            serviceChargeStatus: 'UNPAID' as const,
            serviceChargeFrequency: 'Monthly' as const,
            outstandingServiceChargeBalance: 0,
            legalFee: 0,
            legalFeePercentage: 0,
            isLegalNA: false,
            agencyFee: 0,
            agencyFeePercentage: 0,
            isAgencyNA: false,
            cautionDeposit: 0,
            isCautionNA: false,
            serviceChargeMonthsInAdvance: 0,
            status: 'Occupied' as PropertyStatus
        }];
    });

    // (Round-4: the % string buffers were removed with the % inputs — the
    //  amount inputs format directly through formatNumberWithCommas.)

    // Jump to the specific unit (when opened from a unit card)
    useEffect(() => {
        if (activeUnitId && unitsData.length > 0) {
            const idx = unitsData.findIndex(u => u.id === activeUnitId || u._id === activeUnitId);
            if (idx >= 0) setActiveUnitIndex(idx);
        }
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // AUTO-ADD UNIT — when triggered from the "+ Add Unit" button on the
    // workspace page, automatically append a new unit tab and select it.
    // Runs once on mount after unitsData is initialized.
    useEffect(() => {
        if (!autoAddUnit) return;
        const newUnitNum = unitsData.length;
        const newUnit: UnitRentalInput = {
            id: `unit-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            unitName: unitLabelForIndex(newUnitNum, unitNaming),
            unitDescription: '',
            rentAmount: 0,
            // E3 defaults harmonization: the seed unit defaults to Monthly
            // but auto-added units defaulted to Annually — same form, two
            // different defaults depending on HOW the unit was added.
            rentFrequency: 'Monthly',
            leaseStart: '',
            leaseEnd: '',
            tenantName: '',
            occupantTitle: '',
            occupantFirstName: '',
            occupantLastName: '',
            tenantPhone: '',
            tenantEmail: '',
            nextRentReview: '',
            isPeriodicReviewEnabled: false,
            tenancyPeriod: '',
            serviceCharge: 0,
            serviceChargeAmount: 0,
            serviceChargeStatus: 'UNPAID' as const,
            serviceChargeFrequency: 'Monthly' as const,
            outstandingServiceChargeBalance: 0,
            legalFee: 0,
            legalFeePercentage: 0,
            isLegalNA: false,
            agencyFee: 0,
            agencyFeePercentage: 0,
            isAgencyNA: false,
            cautionDeposit: 0,
            isCautionNA: false,
            serviceChargeMonthsInAdvance: 0,
            status: 'Vacant' as PropertyStatus,
        };
        setUnitsData(prev => [...prev, newUnit]);
        setNumberOfUnits(prev => prev + 1);
        setUnitsInputStr(String(unitsData.length + 1));
        setActiveUnitIndex(unitsData.length);
        formTouched.current = true;
    }, [autoAddUnit]); // eslint-disable-line react-hooks/exhaustive-deps

    // DYNAMIC ARRAY HYDRATION — re-sync unitsData when coreState.properties
    // changes (e.g., a new unit was added in the background). Previously the
    // modal used a stale useState initializer that only ran once on mount,
    // so newly created units didn't appear in the Lease & Rent Configuration
    // tab until the modal was closed and reopened.
    // GATED behind formTouched: don't clobber unsaved user edits.
    useEffect(() => {
        if (!propertyToEdit) return;
        // GATE: don't clobber unsaved user edits
        if (formTouched.current) return;
        // Only re-sync if the number of units at this address has changed
        const currentUnits = (coreState.properties || [])
            .filter(p => normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address)
                && String(p.status) !== 'Deleted');
        if (currentUnits.length !== unitsData.length) {
            // Rebuild unitsData from the latest coreState
            const refreshedUnits = currentUnits.map(p => {
                const rd = p.rentalDetails || ({} as NonNullable<Property['rentalDetails']>);
                const rent = Number(rd.rentAmount) || 0;
                const lf = Number(rd.legalFee) || 0;
                const af = Number(rd.agencyFee) || 0;
                const legalPct = (rd as any).legalFeePercentage !== undefined ? Number((rd as any).legalFeePercentage) : (rent > 0 && lf ? Math.round((lf / rent) * 100) : 10);
                const agencyPct = (rd as any).agencyFeePercentage !== undefined ? Number((rd as any).agencyFeePercentage) : (rent > 0 && af ? Math.round((af / rent) * 100) : 10);
                return {
                    ...rd,
                    id: p.id,
                    status: p.status || 'Occupied',
                    _id: (p as any)._id,
                    // DECOUPLED: unitName + unitDescription are no longer
                    // seeded from property.description.
                    unitName: rd.unitName || "Unit",
                    unitDescription: (rd as any).unitDescription || '',
                    legalFee: lf,
                    legalFeePercentage: legalPct,
                    agencyFee: af,
                    agencyFeePercentage: agencyPct
                };
            }) as any[];
            if (refreshedUnits.length > 0) {
                setUnitsData(refreshedUnits);
                // Update numberOfUnits to match
                setNumberOfUnits(refreshedUnits.length);
                setUnitsInputStr(String(refreshedUnits.length));
            }
        }
    }, [coreState.properties, propertyToEdit]); // eslint-disable-line react-hooks/exhaustive-deps

    // Keep units array in sync with numberOfUnits
    useEffect(() => {
        setUnitsData(prev => {
            if (prev.length === numberOfUnits) return prev;
            if (numberOfUnits > prev.length) {
                const added = [];
                for (let i = prev.length; i < numberOfUnits; i++) {
                    added.push({
                        id: uuidv4(),
                        unitName: unitLabelForIndex(i, unitNaming),
                        unitDescription: '',
                        rentAmount: 0,
                        rentFrequency: 'Monthly' as const,
                        leaseStart: '',
                        leaseEnd: '',
                        tenantName: '',
                        occupantTitle: '',
                        occupantFirstName: '',
                        occupantLastName: '',
                        tenantPhone: '',
            tenantEmail: '',
                        nextRentReview: '',
                        isPeriodicReviewEnabled: false,
                        tenancyPeriod: '',
                        serviceCharge: 0,
                        serviceChargeAmount: 0,
                        serviceChargeStatus: 'UNPAID' as const,
            serviceChargeFrequency: 'Monthly' as const,
                        outstandingServiceChargeBalance: 0,
                        legalFee: 0,
                        legalFeePercentage: 0,
                        isLegalNA: false,
                        agencyFee: 0,
                        agencyFeePercentage: 0,
                        isAgencyNA: false,
                        cautionDeposit: 0,
                        isCautionNA: false,
                        serviceChargeMonthsInAdvance: 0,
                        status: 'Occupied' as PropertyStatus
                    });
                }
                return [...prev, ...added];
            } else {
                return prev.slice(0, numberOfUnits);
            }
        });
        // R39: unitNaming in deps so units added AFTER a scheme flip carry
        // the new labels (the effect no-ops when lengths already match).
    }, [numberOfUnits, unitNaming]);

    // Dispute Specifics
    const [caseNumber, setCaseNumber] = useState(propertyToEdit?.disputeDetails?.caseNumber || '');
    const [court, setCourt] = useState(propertyToEdit?.disputeDetails?.court || '');
    const [opposingParty, setOpposingParty] = useState(propertyToEdit?.disputeDetails?.opposingParty || '');
    // (Round-4: disputeStatus state removed — it had no input UI and no
    //  readers anywhere; the linked matter owns the dispute's real status.)
    const [linkedMatterId, setLinkedMatterId] = useState(propertyToEdit?.matterId || '');

    // Sale Specifics
    const [listingAgent, setListingAgent] = useState(propertyToEdit?.saleDetails?.listingAgent || '');
    const [targetPrice, setTargetPrice] = useState<number>(propertyToEdit?.saleDetails?.targetPrice || 0);
    const [listingDate, setListingDate] = useState(propertyToEdit?.saleDetails?.listingDate || '');

    // Images
    const [amenities, setAmenities] = useState<string[]>(propertyToEdit?.amenities || []);
    const [newAmenity, setNewAmenity] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);

    const isEditing = !!propertyToEdit;

    // R39 — the numbering switch flipped: re-label every unit tab under
    // the chosen scheme. Immediate and visible in the tabs above; the
    // form is not saved until submit, so an accidental flip is undone by
    // flipping back (or cancelling the form).
    const applyNamingScheme = (scheme: UnitNamingScheme) => {
        setUnitNaming(scheme);
        setUnitsData(prev => prev.map((u, i) => ({ ...u, unitName: unitLabelForIndex(i, scheme) })));
        formTouched.current = true;
    };

    // Generic unit update helper with auto lease-end calculation and percentage calculation
    const updateUnit = (index: number, field: keyof UnitRentalInput, value: any) => {
        setUnitsData(prev => {
            const oldValue = prev[index][field];
            const newUnits = [...prev];
            newUnits[index] = { ...newUnits[index], [field]: value };

            // AMOUNT-FIRST fee model (round-4): the naira amounts are the source
            // of truth; the legacy percentage fields are derived so older
            // readers (letters, placeholder registry) keep working.
            const derivePct = (amount: number, rent: number) =>
                rent > 0 ? Math.round((amount / rent) * 100) : 0;

            // Rent changed → re-derive percentages from the stored amounts.
            if (field === 'rentAmount') {
                const rent = Number(value) || 0;
                newUnits[index].legalFeePercentage = newUnits[index].isLegalNA ? 0 : derivePct(newUnits[index].legalFee || 0, rent);
                newUnits[index].agencyFeePercentage = newUnits[index].isAgencyNA ? 0 : derivePct(newUnits[index].agencyFee || 0, rent);
            }
            // Amount typed → re-derive its percentage.
            if (field === 'legalFee') {
                newUnits[index].legalFeePercentage = newUnits[index].isLegalNA ? 0 : derivePct(Number(value) || 0, newUnits[index].rentAmount || 0);
            }
            if (field === 'agencyFee') {
                newUnits[index].agencyFeePercentage = newUnits[index].isAgencyNA ? 0 : derivePct(Number(value) || 0, newUnits[index].rentAmount || 0);
            }
            // N/A toggled → zero both the amount and its percentage.
            if (field === 'isLegalNA') {
                if (value) { newUnits[index].legalFee = 0; newUnits[index].legalFeePercentage = 0; }
            }
            if (field === 'isAgencyNA') {
                if (value) { newUnits[index].agencyFee = 0; newUnits[index].agencyFeePercentage = 0; }
            }

            // SERVICE CHARGE per-cycle model (Task 59): the form captures ONE
            // figure — the amount per billing cycle — in serviceChargeAmount.
            // The legacy monthly rate (serviceCharge) is derived from it so
            // every existing reader (billing timeline, monitors, portals,
            // message financials) keeps working without changes.
            if (field === 'serviceChargeAmount') {
                newUnits[index].serviceCharge = monthlyServiceChargeRate(Number(value) || 0, newUnits[index].serviceChargeFrequency);
            }
            if (field === 'serviceChargeFrequency') {
                newUnits[index].serviceCharge = monthlyServiceChargeRate(Number(newUnits[index].serviceChargeAmount) || 0, String(value));
            }
            
            // Auto-calculate Lease End Date
            if (field === 'leaseStart' || field === 'rentFrequency' || field === 'tenancyPeriod') {
                const ls = field === 'leaseStart' ? value : newUnits[index].leaseStart;
                const rf = field === 'rentFrequency' ? value : newUnits[index].rentFrequency;
                const tp = field === 'tenancyPeriod' ? value : newUnits[index].tenancyPeriod;

                if (ls && (tp || rf)) {
                    const startDate = new Date(ls);
                    if (!isNaN(startDate.getTime())) {
                        const endDate = new Date(startDate);
                        if (tp) {
                            if (tp === '1 Year') endDate.setFullYear(endDate.getFullYear() + 1);
                            else if (tp === '2 Years') endDate.setFullYear(endDate.getFullYear() + 2);
                            else if (tp === '3 Years') endDate.setFullYear(endDate.getFullYear() + 3);
                            else if (tp === '6 Months') endDate.setMonth(endDate.getMonth() + 6);
                            else if (tp === 'Monthly') endDate.setMonth(endDate.getMonth() + 1);
                        } else {
                            switch (rf) {
                                case 'Annually': endDate.setFullYear(endDate.getFullYear() + 1); break;
                                case 'Bi-Annually': endDate.setMonth(endDate.getMonth() + 6); break;
                                case 'Quarterly': endDate.setMonth(endDate.getMonth() + 3); break;
                                case 'Monthly': endDate.setMonth(endDate.getMonth() + 1); break;
                            }
                        }
                        endDate.setDate(endDate.getDate() - 1);
                        newUnits[index].leaseEnd = endDate.toISOString().split('T')[0];
                    }
                }
            }

            // Smart ripple: If editing Unit 1, copy general fields to other untouched units.
            // Phase 4d: the field list + predicate now live in propertyPayload
            // (RIPPLE_GENERAL_FIELDS / wouldRippleToSibling) so the scope-and-effect
            // preview consults the SAME rule the editor applies. Semantics unchanged.
            if (index === 0 && autoSyncUnits) {
                if ((RIPPLE_GENERAL_FIELDS as readonly string[]).includes(field)) {
                    for (let i = 1; i < newUnits.length; i++) {
                        const targetValue = prev[i][field];
                        // If the other unit had the exact same old value as Unit 1, or was empty/default, it inherits the new value
                        if (wouldRippleToSibling(targetValue, oldValue)) {
                            newUnits[i] = { 
                                ...newUnits[i], 
                                [field]: newUnits[index][field],
                                // Also sync computed absolute fees if they are dependent
                                ...(field === 'rentAmount' || field === 'legalFeePercentage' || field === 'isLegalNA' ? {
                                    legalFee: newUnits[index].legalFee,
                                    legalFeePercentage: newUnits[index].legalFeePercentage,
                                    isLegalNA: newUnits[index].isLegalNA
                                } : {}),
                                ...(field === 'rentAmount' || field === 'agencyFeePercentage' || field === 'isAgencyNA' ? {
                                    agencyFee: newUnits[index].agencyFee,
                                    agencyFeePercentage: newUnits[index].agencyFeePercentage,
                                    isAgencyNA: newUnits[index].isAgencyNA
                                } : {}),
                                ...(field === 'serviceChargeAmount' || field === 'serviceChargeFrequency' ? {
                                    serviceCharge: newUnits[index].serviceCharge,
                                    serviceChargeAmount: newUnits[index].serviceChargeAmount,
                                    serviceChargeFrequency: newUnits[index].serviceChargeFrequency
                                } : {})
                            };
                        }
                    }
                }
            }

            return newUnits;
        });
    };

    const activeUnit = unitsData[activeUnitIndex];

    // Phase 4d — scope-and-effect preview: which units would follow the NEXT
    // edit to Unit 1, computed with the SAME predicate updateUnit applies.
    // Empty unless auto-copy is on AND Unit 1 is the tab being edited.
    const ripplePreview = React.useMemo(
        () => (autoSyncUnits && activeUnitIndex === 0 ? computeRipplePreview(unitsData) : []),
        [unitsData, autoSyncUnits, activeUnitIndex]
    );

    // ─── UX-36: TENANCY WRITE-PATH ──────────────────────────────────
    // Design decision (ratified from the phase-0 audit register): the
    // tenancy lifecycle panel (allocate / renew / transfer / move-out) is
    // the ONE write path for resident + lease fields. Its mutations write
    // the tenancy_ledger AND sync the denormalized rentalDetails snapshot
    // (mergeRd), so the snapshot this form displays can never drift from
    // the ledger again. When the active unit has an ACTIVE ledger row, the
    // resident/lease fields below render read-only with a jump link to the
    // panel. Units WITHOUT a ledger row (new units, units let before the
    // ledger) stay writable here — the panel's allocate/backfill is what
    // creates the ledger row in the first place. Rent/fee MONEY stays
    // form-editable (billing configuration, out of UX-36's scope).
    const tenancyFeedUnits = useMemo(() => (propertyToEdit ? unitsData : []).map(u => ({
        id: String(u.id || ''),
        label: u.unitName || 'Unit',
        unitName: u.unitName || 'Unit',
        status: u.status,
        tenantName: u.tenantName || '',
        tenantPhone: u.tenantPhone || '',
        tenantEmail: (u as any).tenantEmail || '',
        rentAmount: Number(u.rentAmount) || 0,
        rentFrequency: String(u.rentFrequency || ''),
        leaseStart: u.leaseStart || '',
        leaseEnd: u.leaseEnd || '',
    })), [unitsData, propertyToEdit]);
    const tenancyStatus = useUnitsTenancyStatus(coreState.firmDetails?.id || '', tenancyFeedUnits);
    const tenancyLocked = !!(tenancyStatus?.[String(activeUnit?.id ?? '')]?.active);
    // Disabled controls must LOOK disabled (the ui Input forwards the raw
    // attribute; this adds the affordance the design system expects).
    const tenancyLockedInputClass = 'disabled:opacity-60 disabled:cursor-not-allowed';

    // ─── E3 LIVE DUPLICATE DETECTION ─────────────────────────────────
    // Same normalized address + same normalized unit name on a row
    // OUTSIDE this edit session = a duplicate hit. The same-address
    // sibling rows INSIDE the session are the legitimate multi-unit
    // model — never hits. A same-address row under a different owner
    // contact is reported separately (two owners claiming one building).
    // Warning-only: the manager can always save anyway (multi-unit
    // buildings make same-address rows normal; the names disambiguate).
    const duplicateScan = useMemo(() => scanForDuplicateUnits({
        properties: coreState.properties || [],
        address,
        units: unitsData,
        editingIds: propertyToEdit ? [propertyToEdit.id, (propertyToEdit as any)._id] : [],
        ownerContactId: contact?.id ?? null,
    }), [coreState.properties, address, unitsData, propertyToEdit, contact?.id]);

    // ─── E3 RESIDENT LIVE MATCH (no re-entry of known info) ──────────
    // While typing a resident's phone/email, surface the existing Contact
    // the save-time auto-sync WILL match (phone-first, ≥7 digits) — the
    // manager sees the linkage before saving instead of discovering it
    // in the post-save toast. Pure read; no writes.
    const residentMatch = useMemo(() => {
        const u = unitsData[activeUnitIndex];
        if (!u) return null;
        const phone = (u.tenantPhone || '').trim();
        const email = (u.tenantEmail || '').trim();
        if (!phone && !email) return null;
        return matchResidentContact({ contacts: appState.contacts || [], tenantPhone: phone, tenantEmail: email });
    }, [unitsData, activeUnitIndex, appState.contacts]);
    // Task 59: itemised move-in figures. The old single lump-sum "package"
    // total (rent + service charge + one-time fees + refundable deposit)
    // mixed categories that must never be added together; these
    // values feed the itemised Move-in Cost Summary instead.
    const scCycleAmount = Number(activeUnit?.serviceChargeAmount) || 0;
    const scMonthly = monthlyServiceChargeRate(scCycleAmount, activeUnit?.serviceChargeFrequency);
    const scAdvanceMonths = Math.max(0, Math.min(24, Math.round(Number(activeUnit?.serviceChargeMonthsInAdvance) || 0)));
    const scAdvanceAmount = Math.round(scMonthly * scAdvanceMonths);
    const rentAmount = Number(activeUnit?.rentAmount) || 0;
    const rentCollecting = rentCollectionMode !== 'Management Only (No Rent)';
    // Mixed mode (property-management scope, 2026-12-18): rent responsibility
    // is decided PER UNIT via rentalDetails.rentManagement (the per-unit
    // select renders inside the unit rental section below). Default in a
    // mixed property is NOT managed — rent is never billed unless somebody
    // explicitly said this firm collects it for that unit.
    const isMixedRent = rentCollectionMode === 'Mixed (Varies by Unit)';
    const legalFeeAmt = activeUnit?.isLegalNA ? 0 : (Number(activeUnit?.legalFee) || 0);
    const agencyFeeAmt = activeUnit?.isAgencyNA ? 0 : (Number(activeUnit?.agencyFee) || 0);
    const cautionAmt = activeUnit?.isCautionNA ? 0 : (Number(activeUnit?.cautionDeposit) || 0);
    const scActive = coreServices.serviceCharge;
    const rentFreqLabel = activeUnit?.rentFrequency === 'Monthly' ? 'per month'
        : activeUnit?.rentFrequency === 'Quarterly' ? 'per quarter'
        : activeUnit?.rentFrequency === 'Bi-Annually' ? 'every 6 months'
        : 'per annum';
    const anyChargeConfigured =
        (rentCollecting && rentAmount > 0) ||
        (scActive && scCycleAmount > 0) ||
        legalFeeAmt > 0 || agencyFeeAmt > 0 || cautionAmt > 0 ||
        (scActive && scAdvanceMonths > 0 && scMonthly > 0);



    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.onload = () => {
                const newImage: FileDetails = {
                    name: file.name,
                    type: file.type,
                    size: file.size,
                    filePath: `property/${uuidv4()}/${file.name}`,
                    dataUrl: reader.result as string
                };
                setImages(prev => [...prev, newImage]);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleRemoveImage = (index: number) => {
        setImages(prev => prev.filter((_, i) => i !== index));
    };

    const handleAddAmenity = () => {
        if (newAmenity.trim() && !amenities.includes(newAmenity.trim())) {
            setAmenities(prev => [...prev, newAmenity.trim()]);
            setNewAmenity('');
        }
    };

    const handleRemoveAmenity = (amenity: string) => {
        setAmenities(prev => prev.filter(a => a !== amenity));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;

        // ─── ROUND E (WAVE E3) — full-form validation with inline errors.
        // Replaces the two toast guards (address non-empty + Unit-1 rent
        // only): rent is now required on EVERY rent-collecting unit, lease
        // windows must not invert, resident email/phone must be valid when
        // present, and money fields cannot go negative. Errors render on
        // the fields themselves (ui/ error contract); the offending
        // section auto-opens and the first offending unit tab is selected.
        const rentCollectingNow = rentCollectionMode !== 'Management Only (No Rent)';
        const validation = validatePropertyForm({
            address,
            units: unitsData.slice(0, numberOfUnits),
            rentCollecting: rentCollectingNow,
            // Mixed mode: rent is required only where THIS unit is rent-managed.
            rentManagedByUnit: rentCollectionMode === 'Mixed (Varies by Unit)'
                ? unitsData.slice(0, numberOfUnits).map((u: any) => (u as any).rentManagement === 'managed')
                : null,
            isTenanted: category === 'Tenanted Property',
            managementFee,
            minimumVendAmount,
        });
        if (Object.keys(validation.errors).length > 0 || Object.keys(validation.unitErrors).length > 0) {
            setErrors(validation.errors);
            setUnitErrors(validation.unitErrors);
            const firstUnitIdx = Number(Object.keys(validation.unitErrors)[0] ?? NaN);
            if (!Number.isNaN(firstUnitIdx)) {
                setActiveUnitIndex(firstUnitIdx);
                setOpenSections(prev => ({ ...prev, rental: true, primary: false, fees: false }));
            } else if (validation.errors.address) {
                setOpenSections(prev => ({ ...prev, primary: true, rental: false, fees: false }));
            } else if (validation.errors.minimumVendAmount) {
                setOpenSections(prev => ({ ...prev, fees: true, primary: false, rental: false }));
            } else {
                setOpenSections(prev => ({ ...prev, rental: true, primary: false, fees: false }));
            }
            const errorCount = Object.keys(validation.errors).length
                + Object.values(validation.unitErrors).reduce((s, e) => s + Object.keys(e).length, 0);
            addToast(`Please fix ${errorCount} highlighted field${errorCount > 1 ? 's' : ''} before saving.`, { type: 'info', duration: 5000 });
            return;
        }

        const firmId = coreState?.firmDetails?.id || currentUser?.firmId;
        if (!firmId) {
            addToast('Error: Firm identity not established. Please ensure you have completed onboarding.', { type: 'error' });
            return;
        }

        // ─── C-B CAPACITY PRE-CHECK (owner go 2026-12-18) ────────────
        // Each new unit becomes its own property row, and the server gates
        // every row — but a 12-unit building at the 25-unit cap would
        // otherwise die mid-loop with a string of toasts and a half-saved
        // estate. This pre-check stops the save BEFORE any row is written
        // and surfaces the upgrade moment instead. Existing rows are never
        // touched; pure creation-time enforcement.
        const propertiesNow = coreState.properties || [];
        const firmUnitsNow = countFirmUnitsClient(propertiesNow);
        const unitsToCreate = unitsData.slice(0, numberOfUnits).filter(u =>
            !(isEditing && propertyExistsInDb(propertiesNow, u.id, u._id))
        ).length;
        if (unitsToCreate > 0) {
            const ladderView = unitCapacity(coreState.firmDetails as any, firmUnitsNow);
            const projectedTotal = firmUnitsNow + unitsToCreate;
            if (ladderView.cap !== null && projectedTotal > ladderView.cap) {
                setUnitLadderGate({ ...ladderView, count: projectedTotal });
                setCapacityNotice(null);
                return; // isSubmitting was never set — the form stays usable
            }
            if (ladderView.status === 'overage') {
                setCapacityNotice(
                    `Units beyond this plan's ${ladderView.included}-unit included ladder are allowed and tracked — this save takes the portfolio to ${projectedTotal} units (hard stop at ${ladderView.cap}).`
                );
            } else if (ladderView.status === 'soft') {
                setCapacityNotice(
                    `This save approaches the plan's ${ladderView.included}-unit included ladder (${projectedTotal} projected).`
                );
            } else {
                setCapacityNotice(null);
            }
        } else {
            setCapacityNotice(null);
        }

        if (!contact?.id) {
            addToast('Error: Owner ID missing.', { type: 'error' });
            return;
        }

        // Base Object. `location` rides the generic createItem/updateItem data
        // payload (untyped location arg until convex codegen adds it to the
        // properties save mutation's validator).
        const propertyData: Partial<Property> & { location?: StructuredLocation } = {
            firmId,
            contactId: contact.id,
            matterId: linkedMatterId,
            address,
            category,
            propertyType,
            ownershipType,
            description,
            // status: status, // Moved to unit level
            rentCollectionMode,
            // Core Services — per-property Active/Inactive toggles.
            // ALL services are configurable, service charge included — the
            // manager decides which services exist for this property. Turning
            // a service off grays it out in the Resident Portal.
            coreServices,
            value,
            managementFeePercentage: managementFee,
            images,
            amenities,
            automationSettings: {
                remindLeaseExpiry,
                remindRentDue,
                autoCreateMaintenanceTask,
                vmsEnabled
            },
            minimumVendEnabled,
            minimumVendAmount: Number(minimumVendAmount) || 0,
            minimumVendLabel: minimumVendLabel || 'Minimum Vend',
            location: location ?? undefined,
        };

        // Rental Check
        const hasRentalData = (unit: UnitRentalInput) => 
            unit.rentAmount > 0 || 
            unit.leaseStart || 
            unit.leaseEnd || 
            unit.tenantName || 
            (unit.serviceCharge && unit.serviceCharge > 0) ||
            (unit.legalFee && unit.legalFee > 0) ||
            (unit.agencyFee && unit.agencyFee > 0) ||
            (unit.cautionDeposit && unit.cautionDeposit > 0);

        // Dispute Logic
        if (category === 'Disputed Property') {
            propertyData.disputeDetails = {
                caseNumber,
                court,
                opposingParty,
                status: propertyToEdit?.disputeDetails?.status
            };
        }

        // Sale Logic
        if (category === 'Property For Sale') {
            propertyData.saleDetails = {
                listingAgent,
                listingDate,
                targetPrice: targetPrice || value // Fallback to main value if target not set
            };
        }

        setIsSubmitting(true);
        try {
            const isEditing = !!propertyToEdit;
            const currentUnits = unitsData.slice(0, numberOfUnits);
            
            // 1. Process all units in the current form state
            // FIX: Parallelize unit saves with Promise.all instead of sequential
            // awaits. Previously, a 20-unit property took 6-12 seconds because each
            // unit waited for the previous to finish. Now all units save concurrently.
            await Promise.all(currentUnits.map(async (unit) => {
                const unitId = unit.id || `prop_${uuidv4()}`;
                const pd = buildPropertyRecord(unit, propertyData, unitId);

                const existsInDb = propertyExistsInDb(
                    coreState.properties || [],
                    unitId,
                    unit._id
                );
                if (isEditing && existsInDb) {
                    await updateItem('properties', pd, 'Property');
                } else {
                    await addItem('properties', pd, 'Property');
                }

                // Route Caution Deposit to Ledger if applicable
                // FIX: Only add deposit on NEW property creation, not on edits.
                // Previously, editing a property re-created the deposit entry
                // every time, producing duplicate ledger entries.
                const isExistingUnit = isEditing && existsInDb;
                if (!isExistingUnit && !unit.isCautionNA && unit.cautionDeposit && unit.cautionDeposit > 0) {
                    try {
                        // OFFLINE PATH — queue the caution deposit ledger entry.
                        // The property itself will be saved through onSave
                        // (which goes through addItem/updateItem in the
                        // DataContext). If that path fails offline, the user
                        // will see an error from there. The ledger entry at
                        // least survives via the queue.
                        if (!isOnline) {
                            queueMutation({
                                mutationName: 'addLedgerEntry',
                                args: {
                                    firmId,
                                    unitId,
                                    amount: unit.cautionDeposit || 0,
                                    type: 'deposit',
                                    status: 'cleared',
                                    description: `Initial Caution Deposit - ${unit.unitName || 'Unit'}`,
                                    channel: 'Internal Transfer',
                                    userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                                },
                                label: `Caution deposit — ${unit.unitName || 'Unit'} (₦${(unit.cautionDeposit || 0).toLocaleString()})`,
                            });
                        } else {
                            await addLedgerEntry({
                                firmId,
                                unitId,
                                amount: unit.cautionDeposit || 0,
                                type: 'deposit',
                                status: 'cleared',
                                description: `Initial Caution Deposit - ${unit.unitName || 'Unit'}`,
                                channel: 'Internal Transfer',
                                userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                            });
                        }
                    } catch (e) {
                        console.warn('Failed to route caution deposit to ledger:', e);
                    }
                }

                // PHASE 3 — Route settled historical billing periods to the
                // revenue ledger. OnboardUnitLedgerModal ("Settle Historical
                // Ledger") previously only wrote status pills into the unit's
                // rentalDetails.scPeriods/mvPeriods blob — the firm ledger
                // (ledger_entries) never saw the quick-settled revenue.
                // settleUnitPeriods is idempotent (stable key per period), so
                // re-submitting the form never duplicates entries.
                const settledFor = (periods: ServiceChargePeriod[] | undefined, chargeType: 'SC' | 'MV') => {
                    const list = (periods || []).filter(p =>
                        (p.status === 'paid' || p.status === 'late' || p.status === 'advance_paid') &&
                        Number(p.amount || 0) > 0
                    );
                    if (list.length === 0) return;
                    const payload = {
                        firmId,
                        unitId,
                        // Cast: tenantContactId is set on the unit by the
                        // Contacts auto-sync step (not declared on
                        // UnitRentalInput's legacy type).
                        tenantId: (unit as any).tenantContactId || undefined,
                        chargeType,
                        periods: list.map(p => ({
                            index: p.index,
                            dueDate: p.dueDate,
                            status: p.status,
                            amount: Number(p.amount || 0),
                            paidDate: p.paidDate,
                        })),
                        userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                    };
                    if (!isOnline) {
                        queueMutation({
                            mutationName: 'settleUnitPeriods',
                            args: payload,
                            label: `Settled ${list.length} ${chargeType} period${list.length > 1 ? 's' : ''} — ${unit.unitName || 'Unit'}`,
                        });
                    } else {
                        settleUnitPeriods(payload).catch(e =>
                            console.warn('Failed to settle historical periods to ledger:', e)
                        );
                    }
                };
                settledFor(unit.scPeriods, 'SC');
                settledFor(unit.mvPeriods, 'MV');
            }));

            // 2. Handle unit deletions (if numberOfUnits was decreased)
            // E3: CONFIRM before deleting unit rows — lowering the count
            // used to hard-delete the removed units' property rows with no
            // dialog at all. History on the ledger/receipts survives (they
            // key by unit ids, not the row), but the rows vanish from the
            // portfolio — that is a major change and now says so.
            if (isEditing && propertyToEdit) {
                const keptIds = new Set([
                    ...currentUnits.map(u => u.id).filter(Boolean),
                    ...currentUnits.map(u => u._id).filter(Boolean)
                ]);
                const siblingsToRemove = (coreState.properties || [])
                    .filter(p => {
                        const convexId = (p as any)._id;
                        return normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address) &&
                            !keptIds.has(p.id) &&
                            !keptIds.has(convexId);
                    });

                if (siblingsToRemove.length > 0) {
                    const ok = await confirm({
                        title: `Remove ${siblingsToRemove.length} unit row${siblingsToRemove.length > 1 ? 's' : ''}?`,
                        message: `Lowering the unit count deletes the removed units' property rows (${siblingsToRemove.map(p => p.rentalDetails?.unitName || String(p.address || '').split(',')[0]).join(', ')}). Ledger history, receipts and tenancy records are preserved — but the units disappear from the portfolio. Cancel keeps every unit row as-is.`,
                        confirmLabel: 'Remove Units',
                        cancelLabel: 'Keep Units',
                        danger: true,
                    });
                    if (!ok) {
                        // Restore the count to the saved row count so a
                        // cancelled removal doesn't leave the form silently
                        // out of sync with the database.
                        const rowCount = (coreState.properties || []).filter(p =>
                            normalizeAddress(p.address) === normalizeAddress(propertyToEdit.address) &&
                            (p.status as string) !== 'Deleted'
                        ).length;
                        setNumberOfUnits(rowCount);
                        setUnitsInputStr(String(rowCount));
                        return;
                    }
                }

                await Promise.all(siblingsToRemove.map(p =>
                    deleteItem('properties', p.id, 'Property')
                ));
            }

            // 3. Auto-Sync Residents to Central Contacts Database
            // For each unit that has a resident (tenantName or tenantPhone or tenantEmail),
            // check if a Contact with the same phone or email already exists.
            // If exists: link contactId to the unit's rentalDetails.tenantContactId.
            // If not exists: create a new Contact with category='Resident' and link it.
            // This ensures every resident appears in /contacts for unified profiling.
            // Skipped when the user unchecks "Save resident details to Contacts directory".
            //
            // CRITICAL: We build the property patch from the CURRENT unit being
            // iterated (which has the fresh tenantEmail), NOT from coreState.properties
            // (which is a stale snapshot that doesn't have the email just saved).
            // Using the stale snapshot would overwrite the just-saved email with the
            // old/missing value — this was the root cause of the email persistence bug.
            if (saveToContacts) {
            let contactsCreated = 0;
            let contactsLinked = 0;
            let contactsUpdated = 0;
            let syncErrors = 0;
            await Promise.all(currentUnits.map(async (unit) => {
                const tenantName = composeTenantName(unit).trim();
                const tenantPhone = (unit.tenantPhone || '').trim();
                const tenantEmail = (unit.tenantEmail || '').trim();
                if (!tenantName && !tenantPhone && !tenantEmail) return; // No resident data to sync

                const unitId = unit.id || '';
                if (!unitId) return;

                try {
                    // Build a fresh property record from the current unit — this has
                    // the latest tenantEmail, rentAmount, etc. that were just entered.
                    const freshPd = buildPropertyRecord(unit, propertyData, unitId);

                    // Matching policy lives in residentContactSync (phone-first,
                    // property-side categories only — the Bug #3 lineage) and is
                    // unit-tested there.
                    const existingContact = matchResidentContact({
                        contacts: appState.contacts || [],
                        tenantPhone,
                        tenantEmail,
                    });

                    if (existingContact) {
                        // Already-linked re-saves are silent now: the old flow
                        // counted EVERY matching unit as a fresh "link" on
                        // every save — the "three residents linked to the
                        // existing contact" message that fired on unchanged
                        // saves.
                        const alreadyLinked = (unit as any).tenantContactId === existingContact.id;

                        // Push the resident's just-saved details onto an
                        // ALREADY-LINKED contact — the directory used to keep
                        // a resident's old email forever after an edit (portal
                        // invites read that record).
                        const sync = planContactSync({
                            contact: existingContact,
                            alreadyLinked,
                            tenantName,
                            tenantPhone,
                            tenantEmail,
                        });
                        if (sync.needsUpdate) {
                            contactsUpdated++;
                            await updateItem('contacts', {
                                ...existingContact,
                                ...sync.patch,
                            } as any, 'Contact');
                        }

                        if (!alreadyLinked) {
                            contactsLinked++;
                            // Link existing contact to this unit
                            await updateItem('properties', {
                                ...freshPd,
                                rentalDetails: {
                                    ...freshPd.rentalDetails,
                                    tenantContactId: existingContact.id,
                                } as any,
                            }, 'Property');
                        }
                        return;
                    }

                    // No existing contact found — create a new one
                    const newContactData = {
                        firmId,
                        name: tenantName || 'Unknown Resident',
                        phone: tenantPhone,
                        email: tenantEmail,
                        contactType: ContactType.Individual,
                        category: 'Tenant', // Bug #2 fix: use 'Tenant' (in seed list) instead of 'Resident' (not in list)
                        // Link back to the property/unit for traceability
                        properties: [{
                            id: unitId,
                            address: address,
                            unitName: unit.unitName,
                        } as any],
                    };

                    const created = await addItem('contacts', newContactData, 'Contact');
                    if (created) {
                        contactsCreated++;
                        // Bug #4 fix: Use _id (Convex ID) for tenantContactId, not the
                        // client UUID (id) which gets overwritten during Convex merge.
                        const contactId = created._id || created.id;
                        await updateItem('properties', {
                            ...freshPd,
                            rentalDetails: {
                                ...freshPd.rentalDetails,
                                tenantContactId: contactId,
                            } as any,
                        }, 'Property');
                    }
                } catch (syncErr) {
                    syncErrors++;
                    console.warn(`Resident auto-sync failed for unit ${unit.unitName}:`, syncErr);
                }
            }));
            // Bug #1 fix lineage + 2026-09-12: the toast only reports ACTUAL
            // changes (new / newly linked / updated). An unchanged re-save is
            // silent — the old "N resident(s) linked to existing contacts"
            // fired on every save of a property whose residents were already
            // synced, reporting stable state as if something happened.
            if (syncErrors > 0) {
                addToast(`${syncErrors} resident contact(s) failed to sync. Check console for details.`, { type: 'error' });
            } else if (contactsCreated > 0 || contactsLinked > 0 || contactsUpdated > 0) {
                const parts = [
                    contactsCreated > 0 ? `${contactsCreated} added` : '',
                    contactsLinked > 0 ? `${contactsLinked} linked` : '',
                    contactsUpdated > 0 ? `${contactsUpdated} updated` : '',
                ].filter(Boolean);
                addToast(`Resident directory synced — ${parts.join(', ')}.`, { type: 'success' });
            }
            } // end if (saveToContacts)

            // Note: We no longer pass empty [] to onSave — that wipes the contact's property references.
            // Instead, just close the modal. The individual updateItem calls above already persisted each unit.
            // The contact's properties array is a derived/legacy view; wiping it breaks the PropertyDetailView.
            // if (onSave) onSave(contact.id, []);
            onClose();
        } catch (error) {
            console.error("Failed to save property", error);
            addToast("Failed to save property. Please try again.", { type: 'error' });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleConvertToMatter = async () => {
        if (!address) {
            addToast("Please enter an address first.", { type: 'info' });
            return;
        }

        try {
            const matterData = {
                title: `Property Dispute: ${address.split('\n')[0]}`,
                type: 'Real Estate',
                subCategory: 'Property Dispute',
                status: 'Active',
                stage: 'Intake',
                description: `Matter created from property portfolio: ${address}\n\nNotes: ${description}`,
                firmId: coreState?.firmDetails?.id || currentUser?.firmId,
                clientId: contact.id,
                specialtyData: {
                    realEstate: {
                        propertyAddress: address,
                        propertyType: propertyType,
                        currentStatus: status,
                        disputeDetails: {
                            caseNumber,
                            court,
                            opposingParty,
                            status: propertyToEdit?.disputeDetails?.status
                        }
                    }
                }
            };

            const newMatter = await onAddMatter(matterData, { data: contact, createPortal: false });
            if (newMatter) {
                setLinkedMatterId(newMatter.id);
                addToast("Matter created successfully.", { type: 'success' });
                // Optional: navigate to matter detail
                // navigateTo('matterDetail', newMatter.id);
            }
        } catch (e) {
            console.error("Conversion failed:", e);
            addToast("Failed to convert property to matter.", { type: 'error' });
        }
    };

    const commonInputClass = inputModern;
    const labelClass = "block text-xs font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 ml-0.5";

    const isRental = category === 'Tenanted Property';
    const isSale = category === 'Property For Sale';
    const isDisputed = category === 'Disputed Property';


    // ─── Accordion State ──────────────────────────────────────────────
    // Contextual auto-expansion: if opened from a unit card (activeUnitId
    // is set), expand Rental Details. Otherwise, expand Primary Details.
    const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
        if (activeUnitId || autoExpandRental) {
            return { 'rental': true, 'primary': false, 'amenities': false, 'fees': false, 'media': false, 'automation': false };
        }
        return { 'rental': false, 'primary': true, 'amenities': false, 'fees': false, 'media': false, 'automation': false };
    });
    const toggleSection = React.useCallback((id: string) => {
        setOpenSections(prev => ({ ...prev, [id]: !prev[id] }));
    }, []);

    // ─── Keyboard Focus-Driven Accordion Switching ────────────────────────
    // When keyboard focus (Tab key) moves to an input inside a collapsed
    // accordion section, automatically expand that section AND collapse all
    // others — keeping the form clean and single-section focused during
    // sequential keyboard entry.
    //
    // Manual mouse clicks on accordion headers still use toggleSection()
    // (above) which allows custom open/close toggles without restricting
    // multi-expansion.
    const handleSectionFocus = React.useCallback((sectionId: string) => {
        setOpenSections(prev => {
            // If the focused section is already open, no-op (don't disrupt
            // the user mid-typing).
            if (prev[sectionId]) return prev;
            // Open the focused section, close all others.
            const next: Record<string, boolean> = {};
            Object.keys(prev).forEach(key => { next[key] = key === sectionId; });
            return next;
        });
    }, []);

    // ─── Auto-scroll to Rental section when editing from a unit card ──────
    // When the modal opens with activeUnitId or autoExpandRental, the rental
    // accordion auto-expands (via the useState initializer above). This ref +
    // effect scrolls the expanded section into view so the user doesn't have
    // to manually scroll down.
    //
    // CRITICAL: The scroll must happen AFTER:
    //   1. The accordion state is set to expanded (done in useState initializer)
    //   2. The DOM has rendered the expanded content (requires double rAF)
    //   3. The active unit tab has been selected (useEffect at line ~250)
    // We use requestAnimationFrame nested twice to ensure the DOM has fully
    // painted the expanded accordion content before scrolling.
    const rentalSectionRef = useRef<HTMLDivElement>(null);
    // MOBILE SCROLL FIX (atrium brief §4): set by passive interaction handlers
    // on the form — any touch/wheel interaction means the user owns the
    // scroll position and programmatic smooth scrolling must stand down
    // (a late smooth scrollIntoView cancels an in-flight touch gesture on
    // iOS). See the rental reveal guard below.
    const userInteractedRef = useRef(false);

    // OnboardUnitLedgerModal state — opens when user clicks "Settle Historical Ledger"
    const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
    const [ledgerChargeType, setLedgerChargeType] = useState<'SC' | 'MV'>('SC');
    // Save-to-Contacts toggle — default ON. When checked, resident details
    // are auto-synced to the global Contacts directory on save.
    const [saveToContacts, setSaveToContacts] = useState(true);
    useEffect(() => {
        if (!(activeUnitId || autoExpandRental)) return;

        // NOTE: Do NOT call setOpenSections here — the useState initializer
        // already sets rental:true when activeUnitId/autoExpandRental is set.

        // Triple rAF + setTimeout for reliable scroll — the accordion content
        // needs to be fully rendered AND the modal's transition animation
        // needs to complete before scrollIntoView works correctly.
        //
        // MOBILE SCROLL FIX (atrium brief §4): the reveal only runs on the
        // UNTOUCHED path (fresh open / programmatic unit-tab switch). If the
        // user has already touched or scrolled, they own the scroll position.
        if (userInteractedRef.current) return;
        const raf1 = requestAnimationFrame(() => {
            const raf2 = requestAnimationFrame(() => {
                const raf3 = requestAnimationFrame(() => {
                    if (userInteractedRef.current) return;
                    rentalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
                // Also try after a short delay in case the rAF fires too early
                setTimeout(() => {
                    if (userInteractedRef.current) return;
                    rentalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 300);
            });
        });
        return () => cancelAnimationFrame(raf1);
    }, [activeUnitId, autoExpandRental]);

    return (
        <form
            onSubmit={handleSubmit}
            onChange={() => { formTouched.current = true; }}
            onTouchStart={() => { userInteractedRef.current = true; }}
            onWheel={() => { userInteractedRef.current = true; }}
            onKeyDown={(e) => {
                // TASK-58 ENTER GUARD: this form is far too long for implicit
                // submission — an accidental Enter mid-typing used to fire
                // handleSubmit, flipping the view to the rental section and
                // saving half-finished data. Enter inside a text input now
                // does nothing; textareas keep their newline behaviour and
                // buttons/selects keep their native keys. Saving = the button.
                if (e.key === 'Enter') {
                    const t = e.target as HTMLElement | null;
                    if (t && t.tagName === 'INPUT') e.preventDefault();
                }
            }}
            className="flex flex-col gap-4 relative"
        >
            <div className="space-y-2 sm:space-y-3 pb-6">
                {/* ─── SIX-JOB SEQUENCE (Phase 4a) ─────────────────────────
                    The form reads top-to-bottom as six jobs, in the order a
                    manager actually fills it:
                      1 IDENTIFY  — Address & Category        (property-level)
                      2 CHARGE    — Service Charges & Fees    (property-level)
                      3 LEASE     — Lease & Rent Config       (per unit)
                      4 AUTOMATE  — Alerts & VMS              (property-level)
                      5 DOCUMENT  — Photos & Documents        (property-level)
                      6 CONTEXT   — Dispute / Sale details    (conditional)
                    Every section carries a scope chip (Property-level vs
                    Per unit) — the plan's "property-level vs unit-level
                    labels". IDs and error-routing keys are unchanged. */}
                <AccordionSection id="primary" isOpen={openSections.primary} onToggle={toggleSection} title="Address & Category" subtitle="Primary Details" icon={<OfficeBuildingIcon className="w-3.5 h-3.5" />} iconBg="bg-primary-600" level="property">
                    <div className="space-y-2 sm:space-y-3">
                        <div className={`grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-3 sm:gap-4`}>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Address</label>
                                {/* E3: migrated to the ui/ primitive — inline error
                                    contract (aria-invalid + role=alert) replaces the
                                    toast-only guard. */}
                                <Textarea
                                    rows={2}
                                    value={address}
                                    onChange={e => { setAddress(e.target.value); clearFormError('address'); }}
                                    styleVariant="bare"
                                    textareaClassName={`${commonInputClass} resize-none`}
                                    placeholder="Enter the full property address..."
                                    required
                                    error={errors.address}
                                />
                                {/* Structured Nigerian location — governed directory
                                    search + State→Area→Locality + suggestion path.
                                    Sits BESIDE the free-text address above; selecting
                                    here never edits the address text. */}
                                <NigeriaLocationPicker
                                    value={location}
                                    onChange={setLocation}
                                    sessionToken={bearerToken || ''}
                                    compact
                                />
                            </div>
                            {!activeUnitId && (
                            <div className="space-y-2 group">
                                <label className={labelClass}>{isEditing ? 'Add Units' : 'Total Units'}</label>
                                <input autoComplete="off" data-lpignore="true" 
                                    type="text"
                                    inputMode="numeric"
                                    value={unitsInputStr}
                                    onChange={e => {
                                        const raw = e.target.value.replace(/[^0-9]/g, '');
                                        setUnitsInputStr(raw);
                                        const parsed = parseInt(raw, 10);
                                        if (!isNaN(parsed) && parsed >= 1) {
                                            setNumberOfUnits(parsed);
                                        }
                                    }}
                                    onBlur={() => {
                                        // Enforce minimum of 1 when field loses focus
                                        const parsed = parseInt(unitsInputStr, 10);
                                        const safeVal = isNaN(parsed) || parsed < 1 ? 1 : parsed;
                                        setUnitsInputStr(String(safeVal));
                                        setNumberOfUnits(safeVal);
                                    }}
                                    className={commonInputClass}
                                    placeholder="1"
                                />
                            </div>
                            )}
                        </div>

                        {/* ─── E3 LIVE DUPLICATE DETECTION (warning-only) ───────
                            Same address + same unit name on a row outside this
                            edit session. Multi-unit buildings legitimately
                            share addresses — the unit names disambiguate, so
                            this is a check-the-numbers warning, not a block. */}
                        {duplicateScan.duplicateUnits.length > 0 && (
                            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/40 text-2xs leading-relaxed" role="status">
                                <p className="font-bold text-amber-700 dark:text-amber-400">
                                    Possible duplicate unit{duplicateScan.duplicateUnits.length > 1 ? 's' : ''} at this address
                                </p>
                                <p className="text-amber-700/90 dark:text-amber-400/80 mt-0.5">
                                    {duplicateScan.duplicateUnits.map(d => d.existingUnitName).join(', ')} already exist{duplicateScan.duplicateUnits.length === 1 ? 's' : ''} in the portfolio. Check the unit numbers — or save anyway if this is intentional.
                                </p>
                            </div>
                        )}
                        {duplicateScan.otherOwnerRows > 0 && duplicateScan.duplicateUnits.length === 0 && (
                            <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-700 text-2xs leading-relaxed" role="status">
                                <p className="font-bold text-slate-600 dark:text-zinc-300">
                                    {duplicateScan.otherOwnerRows} row{duplicateScan.otherOwnerRows > 1 ? 's' : ''} at this address belong{duplicateScan.otherOwnerRows === 1 ? 's' : ''} to a different owner contact
                                </p>
                                <p className="text-slate-500 dark:text-zinc-400 mt-0.5">
                                    Two owners on one building is usually a data issue — verify the address before saving.
                                </p>
                            </div>
                        )}

                        {!activeUnitId && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                            <div className="space-y-2 group">
                                <label className={labelClass}>Category</label>
                                <select value={category} onChange={e => setCategory(e.target.value as Property['category'])} className={commonInputClass}>
                                    <option value="Tenanted Property">Tenanted / Rental</option>
                                    <option value="Property For Sale">For Sale</option>
                                    <option value="Personal Residence">Personal Residence</option>
                                    <option value="Disputed Property">Disputed Land</option>
                                    <option value="Other">Other</option>
                                </select>
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Portfolio Type</label>
                                <select value={ownershipType} onChange={e => setOwnershipType(e.target.value as Property['ownershipType'])} className={commonInputClass}>
                                    <option value="managed">Managed for Client</option>
                                    <option value="owned">Personal Portfolio</option>
                                </select>
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Collection Mode</label>
                                <Select
                                    value={rentCollectionMode}
                                    onChange={e => setRentCollectionMode(e.target.value as any)}
                                    styleVariant="bare"
                                    selectClassName={commonInputClass}
                                    options={[
                                        { value: 'Full (Collect Rent)', label: 'Full (Collect Rent)' },
                                        { value: 'Management Only (No Rent)', label: 'Management Only (No Rent)' },
                                        { value: 'Mixed (Varies by Unit)', label: 'Mixed (Varies by Unit)' },
                                    ]}
                                />
                                {rentCollectionMode === 'Mixed (Varies by Unit)' && (
                                    <p className="text-3xs text-slate-400 dark:text-zinc-500">
                                        Mixed: rent is collected only for the units you mark as rent-managed (per unit, below). Other units carry service charges and estate duties only.
                                    </p>
                                )}
                            </div>
                            {/* ─── Core Services Toggles ──────────────────────────
                                Per-property Active/Inactive toggles for standard
                                services. Inactive services are grayed out in the
                                Resident Portal with a tooltip. This gives the
                                manager data-driven control over which services
                                appear for residents, without developer intervention. */}
                            <div className="space-y-2 group md:col-span-2">
                                <label className={labelClass}>Core Services</label>
                                <p className="text-3xs text-slate-400 dark:text-zinc-500 mb-2">
                                    Toggle which services are active for this property — every service can be turned off. Inactive services appear grayed out in the Resident Portal.
                                </p>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {([
                                        { key: 'serviceCharge' as const, label: 'Service Charge' },
                                        { key: 'electricity' as const, label: 'Electricity' },
                                        { key: 'internet' as const, label: 'Internet' },
                                        { key: 'wasteManagement' as const, label: 'Waste Mgmt' },
                                    ]).map(service => (
                                        <button
                                            key={service.key}
                                            type="button"
                                            onClick={() => setCoreServices(prev => ({ ...prev, [service.key]: !prev[service.key] }))}
                                            className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                                                coreServices[service.key]
                                                    ? 'bg-primary-50 dark:bg-primary-900/20 border-primary-300 dark:border-primary-700 text-primary-700 dark:text-primary-400'
                                                    : 'bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-400 dark:text-zinc-500'
                                            }`}
                                            title={coreServices[service.key] ? `Deactivate ${service.label} for this property` : `Activate ${service.label} for this property`}
                                        >
                                            <span>{service.label}</span>
                                            <span className={`w-8 h-4 rounded-full relative transition-colors ${coreServices[service.key] ? 'bg-primary-500' : 'bg-slate-300 dark:bg-zinc-600'}`}>
                                                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-transform ${coreServices[service.key] ? 'translate-x-4' : 'translate-x-0.5'}`} />
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Property Type</label>
                                <select value={propertyType} onChange={e => setPropertyType(e.target.value as any)} className={commonInputClass}>
                                    <option value="Residential">Residential</option>
                                    <option value="Commercial">Commercial</option>
                                    <option value="Industrial">Industrial</option>
                                    <option value="Land">Land</option>
                                    <option value="Mixed Use">Mixed Use</option>
                                </select>
                            </div>
                        </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                        {/* Status moved to unit level */}
                        {!isRental && (
                            <div className="space-y-2 group animate-fade-in">
                                <label className={labelClass}>Valuation (<NairaSymbol />)</label>
                                <input autoComplete="off" data-lpignore="true" 
                                    type="text"
                                    value={formatNumberWithCommas(value)}
                                    onChange={e => setValue(parseFormattedNumber(e.target.value))}
                                    className={commonInputClass}
                                    placeholder="0.00"
                                />
                            </div>
                        )}
                        </div>

                        <div className="space-y-2 group">
                            <label className={labelClass}>Property Description <span className="text-slate-300 dark:text-zinc-600 normal-case tracking-normal font-normal">(building-level only)</span></label>
                            <input autoComplete="off" data-lpignore="true"
                                type="text"
                                value={description}
                                onChange={e => setDescription(e.target.value)}
                                className={commonInputClass}
                                placeholder="e.g. 8-Unit Luxury Apartment Complex with Swimming Pool"
                            />
                            <p className="text-3xs text-slate-400 dark:text-zinc-500 px-1">Building or estate-level description only. This does NOT fill individual unit descriptions — those are set independently under Lease & Rent Configuration.</p>
                        </div>
                    </div>
                </AccordionSection>

                {/* SIMPLIFY FIX: Amenities section removed — the amenities list had
                    ZERO readers anywhere in the app (portals read a different
                    per-unit field that this form never populated). Existing data
                    round-trips untouched via propertyToEdit. */}


                {/* 2 · CHARGE — Service Charges & Fees (property-level).
                    Named for the job it does (the property's charge config),
                    not for one toggle inside it. Minimum Vend lives here. */}
                <AccordionSection id="fees" isOpen={openSections.fees} onToggle={toggleSection} title="Service Charges & Fees" subtitle="Fees & Charges" icon={<CalculatorIcon className="w-3.5 h-3.5" />} iconBg="bg-teal-500" level="property">
                    <label className="flex items-start gap-3 p-3 sm:p-4 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-xs cursor-pointer group hover:ring-2 hover:ring-teal-500/20 transition-all">
                        <input autoComplete="off" data-lpignore="true" type="checkbox" checked={minimumVendEnabled} onChange={e => setMinimumVendEnabled(e.target.checked)} className="mt-1 rounded border-slate-200 text-teal-500 focus:ring-teal-500" />
                        <span className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-tight">Enable Minimum Vend Tracking</span>
                    </label>
                    {/* Phase 4b — the section stays for the toggle; everything
                        MV-specific hides while disabled (fields below are
                        conditional, the per-unit MV ledger-settle button is
                        gated, and the move-in summary has no MV row). */}
                    {!minimumVendEnabled && (
                        <p className="text-3xs text-slate-400 dark:text-zinc-500 px-1">
                            Minimum Vend is off — no amount or label shows here, the per-unit MV settle button is hidden, and nothing is billed. Turn the toggle on to configure it.
                        </p>
                    )}
                    {minimumVendEnabled && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 animate-fade-in">
                            <div className="space-y-2 group">
                                <label className={labelClass}>Minimum Vend Amount</label>
                                <div className="relative rounded-lg shadow-xs">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold z-10">₦</span>
                                    <Input autoComplete="off" data-lpignore="true"
                                        type="text"
                                        styleVariant="bare"
                                        inputClassName={`${commonInputClass} pl-8`}
                                        value={formatNumberWithCommas(parseFormattedNumber(minimumVendAmount))}
                                        onChange={e => {
                                            setMinimumVendAmount(String(parseFormattedNumber(e.target.value)));
                                            clearFormError('minimumVendAmount');
                                        }}
                                        placeholder="0.00"
                                        error={errors.minimumVendAmount}
                                    />
                                </div>
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Label</label>
                                <input autoComplete="off" data-lpignore="true"
                                    type="text"
                                    value={minimumVendLabel}
                                    onChange={e => setMinimumVendLabel(e.target.value)}
                                    className={commonInputClass}
                                    placeholder="e.g. Diesel Surcharge, Estate Levy"
                                />
                            </div>
                        </div>
                    )}

                    {/* PHASE 5b — Service Charge Plans & Optional Add-Ons.
                        Only for a SAVED property: plans attach to one stable
                        row (estate identity is address-dedup), so a brand-new
                        form cannot configure them until the first save. */}
                    {isEditing && (propertyToEdit as any)?._id && (coreState?.firmDetails?.id || currentUser?.firmId) && (
                        <ServiceChargePlanEditor
                            property={propertyToEdit}
                            firmId={String((coreState?.firmDetails?.id || currentUser?.firmId))}
                        />
                    )}
                </AccordionSection>

                {/* 3 · LEASE — Lease & Rent Configuration (per unit).
                    Everything inside is a UNIT value — rent, fees, tenants,
                    service charge. Wrapped in a ref div for auto-scroll when
                    the modal opens from a unit card Edit button. */}
                {(isRental || category === 'Personal Residence' || category === 'Other') && (
                    <div ref={rentalSectionRef}>
                    <AccordionSection id="rental" isOpen={openSections.rental} onToggle={toggleSection} title="Lease & Rent Configuration" subtitle="Rental Details" icon={<CalendarIcon className="w-3.5 h-3.5" />} iconBg="bg-primary-600" level="unit">

                        {/* UNIT TABS — always show (even for single unit) + inline Add Unit button */}
                        <div className="flex flex-wrap gap-2 px-1 mb-2 items-center">
                            {unitsData.map((unit, index) => (
                                <div key={unit.id} className="relative group inline-flex">
                                    <button
                                        type="button"
                                        onClick={() => setActiveUnitIndex(index)}
                                        className={`px-4 py-1.5 rounded-l-lg text-xs font-bold transition-all shadow-sm border-r-0 flex items-center gap-1.5 ${
                                            activeUnitIndex === index
                                            ? 'bg-primary-600 text-white border-primary-600 shadow-primary-500/20'
                                            : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-primary-300 dark:hover:border-primary-700/50 hover:bg-primary-50 dark:hover:bg-primary-900/10'
                                        }`}
                                    >
                                        {unit.unitName}
                                        {/* MUTED badge for deactivated units */}
                                        {(unit as any).status === 'Muted' && (
                                            <span className="text-3xs font-black uppercase bg-slate-400 text-white px-1 py-0.5 rounded">MUTED</span>
                                        )}
                                    </button>
                                    {/* INLINE MUTE/UNMUTE button — no more scrolling to bottom of form.
                                        Long-press the small button to mute; click to unmute.
                                        Suppresses click propagation so it doesn't switch active unit. */}
                                    <button
                                        type="button"
                                        title={(unit as any).status === 'Muted' ? `Reactivate ${unit.unitName}` : `Mute ${unit.unitName} (hide from workspace)`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            const muted = (unit as any).status !== 'Muted';
                                            updateUnit(index, 'status' as any, muted ? 'Muted' : 'Vacant');
                                            // R4.1: the muted timestamp is the canonical marker; the
                                            // legacy status string stays in sync for older readers.
                                            updateUnit(index, 'mutedAt' as any, muted ? Date.now() : undefined);
                                            formTouched.current = true;
                                        }}
                                        className={`px-2 py-1.5 rounded-r-lg text-xs font-bold transition-all shadow-sm border flex items-center ${
                                            (unit as any).status === 'Muted'
                                                ? 'bg-emerald-100 dark:bg-emerald-900/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-200 dark:hover:bg-emerald-900/50'
                                                : 'bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-400 dark:text-zinc-500 hover:bg-slate-200 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300'
                                        } ${activeUnitIndex === index ? 'border-l-0' : ''}`}
                                    >
                                        {(unit as any).status === 'Muted' ? (
                                            // Reactivate icon (play)
                                            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path d="M6 4l10 6-10 6V4z"/></svg>
                                        ) : (
                                            // Mute icon (pause / bell-off)
                                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072M12 6.253v13.494m0-13.494l-3.5 3.5H5.5v6.494h3l3.5 3.5V6.253z" />
                                            </svg>
                                        )}
                                    </button>
                                </div>
                            ))}
                            {/* INLINE ADD UNIT button — appends a new unit tab immediately */}
                            <button
                                type="button"
                                onClick={() => {
                                    const newUnitNum = unitsData.length;
                                    const newUnit: UnitRentalInput = {
                                        id: `unit-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                        unitName: unitLabelForIndex(newUnitNum, unitNaming),
                                        unitDescription: '',
                                        rentAmount: 0,
                                        // E3 defaults harmonization (matches the seed + the
                                        // auto-add effect — was 'Annually' here).
                                        rentFrequency: 'Monthly',
                                        leaseStart: '',
                                        leaseEnd: '',
                                        tenantName: '',
                                        occupantTitle: '',
                                        occupantFirstName: '',
                                        occupantLastName: '',
                                        tenantPhone: '',
            tenantEmail: '',
                                        nextRentReview: '',
                                        isPeriodicReviewEnabled: false,
                                        tenancyPeriod: '',
                                        serviceCharge: 0,
                                        serviceChargeAmount: 0,
                                        serviceChargeStatus: 'UNPAID' as const,
            serviceChargeFrequency: 'Monthly' as const,
                                        outstandingServiceChargeBalance: 0,
                                        legalFee: 0,
                                        legalFeePercentage: 0,
                                        isLegalNA: false,
                                        agencyFee: 0,
                                        agencyFeePercentage: 0,
                                        isAgencyNA: false,
                                        cautionDeposit: 0,
                                        isCautionNA: false,
                                        serviceChargeMonthsInAdvance: 0,
                                        status: 'Vacant' as PropertyStatus,
                                    };
                                    setUnitsData(prev => [...prev, newUnit]);
                                    setNumberOfUnits(prev => prev + 1);
                                    setUnitsInputStr(String(unitsData.length + 1));
                                    setActiveUnitIndex(unitsData.length);
                                    formTouched.current = true;
                                }}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm border border-dashed border-primary-300 dark:border-primary-700/50 text-primary-600 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-900/20 hover:border-primary-500 flex items-center gap-1"
                                title="Add a new unit"
                            >
                                <PlusIcon className="w-3 h-3" /> Add Unit
                            </button>

                            {/* R39 — the unit-numbering switch (owner: “A1–A6 /
                                B1–B6 … should be just a flick of a switch”):
                                flip the scheme, every tab re-labels; new units
                                follow it. Unit names stay editable one by one
                                in the field below. */}
                            <div className="flex items-center gap-1.5 ml-auto pl-2">
                                <span className="text-3xs font-black uppercase tracking-widest text-slate-400 dark:text-zinc-500">Numbering</span>
                                <div className="w-[132px]">
                                    <Select
                                        styleVariant="bare"
                                        selectClassName="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-bold text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer"
                                        aria-label="Unit numbering scheme"
                                        value={unitNaming}
                                        onChange={(e) => applyNamingScheme(e.target.value as UnitNamingScheme)}
                                        options={[
                                            { value: 'sequential', label: 'Unit 1, 2, 3…' },
                                            { value: 'blocks', label: 'A1–A6, B1–B6…' },
                                        ]}
                                    />
                                </div>
                            </div>
                        </div>

                        {unitsData.length > 1 && (
                            <div className="flex items-center gap-3 px-1 mb-4 mt-2">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input 
                                        type="checkbox" 
                                        checked={autoSyncUnits} 
                                        onChange={e => setAutoSyncUnits(e.target.checked)} 
                                        className="rounded border-slate-200 text-primary-600 dark:text-primary-300 focus:ring-primary-500 w-4 h-4" 
                                    />
                                    <span className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                                        Copy Unit 1 fields to other units automatically
                                    </span>
                                </label>
                            </div>
                        )}

                        {/* Phase 4e — the two scopes of auto-copy, stated explicitly.
                            Future units ALWAYS seed from Unit 1 (that is the seeding
                            behaviour, not the toggle); the toggle only governs whether
                            EXISTING units follow edits. No behaviour change — the
                            choice is now legible instead of implied. */}
                        {unitsData.length > 1 && (
                            <div className="mx-1 mb-2 px-1 text-2xs leading-relaxed text-slate-400 dark:text-zinc-500">
                                <p><span className="font-bold text-slate-500 dark:text-zinc-400">New units</span> always start from Unit 1's details — automatic, regardless of this switch.</p>
                                <p><span className="font-bold text-slate-500 dark:text-zinc-400">Existing units</span> follow Unit 1 edits only while this is ON — and only where they still match Unit 1 or its defaults (preview below).</p>
                            </div>
                        )}

                        {/* Phase 4d — scope-and-effect safeguard: the blast radius of
                            the NEXT Unit 1 edit, computed with the same predicate the
                            editor applies, shown BEFORE it applies. */}
                        {unitsData.length > 1 && ripplePreview.length > 0 && (
                            <div className="mx-1 mb-4 p-2.5 rounded-lg bg-primary-50/60 dark:bg-primary-900/10 border border-primary-100 dark:border-primary-900/30 text-2xs leading-relaxed animate-fade-in" role="status">
                                <p className="font-bold text-primary-700 dark:text-primary-300">
                                    Auto-copy preview — editing Unit 1 now also updates {ripplePreview.length} other unit{ripplePreview.length === 1 ? '' : 's'}:
                                </p>
                                <p className="text-slate-500 dark:text-zinc-400 mt-0.5">
                                    {ripplePreview.map(r => `${r.unitName}: ${r.families.join(', ')}`).join(' · ')}
                                </p>
                                <p className="text-slate-400 dark:text-zinc-500 mt-0.5">
                                    Units holding their own value keep it — only fields still matching Unit 1 (or still on their defaults) follow. Turn auto-copy off to stop the ripple.
                                </p>
                            </div>
                        )}

                        <div className="space-y-3 sm:space-y-4 pt-1 animate-fade-in" key={unitsData[activeUnitIndex]?.id || activeUnitIndex}>
                            {/* R39 — the unit's own name/number, editable at last
                                (owner: letters + numbers like A1 / B14 "should be
                                just a flick of a switch"). Drives the tab label, the
                                ledgers, the residents' bills and the portals. */}
                            <div className="space-y-2 group">
                                <label className={labelClass}>Unit Name / Number</label>
                                <Input
                                    autoComplete="off"
                                    data-lpignore="true"
                                    type="text"
                                    styleVariant="bare"
                                    inputClassName={commonInputClass}
                                    value={unitsData[activeUnitIndex].unitName || ''}
                                    onChange={e => updateUnit(activeUnitIndex, 'unitName', e.target.value)}
                                    placeholder="e.g. A1, B14, Flat 3, Shop 2"
                                />
                                <p className="text-3xs text-slate-400 dark:text-zinc-500 px-1">Letters and numbers both welcome — this label is what the ledger, the bills and the resident&rsquo;s portal show. Prefer block numbering? Use the Numbering switch above.</p>
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Unit Description <span className="text-slate-300 dark:text-zinc-600 normal-case tracking-normal font-normal">(structural notes — not the unit number)</span></label>
                                <input autoComplete="off" data-lpignore="true"
                                    type="text"
                                    value={unitsData[activeUnitIndex].unitDescription || ''}
                                    onChange={e => updateUnit(activeUnitIndex, 'unitDescription', e.target.value)}
                                    className={commonInputClass}
                                    placeholder="e.g. Ground Floor Corner Unit with Terrace"
                                />
                                <p className="text-3xs text-slate-400 dark:text-zinc-500 px-1">Structural features or notes (e.g. "Penthouse Suite", "3-Bedroom with BQ"). The unit&rsquo;s name/number is set in the field above.</p>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                {/* BRIEF #2: Management-Only Unit Validation
                                    When rentCollectionMode is 'Management Only (No Rent)', hide the
                                    Rent Amount and Rent Frequency fields entirely. This prevents
                                    users from entering redundant financial data for properties
                                    where the firm only manages (doesn't collect rent).
                                    The existing `isManagementOnly` pattern is already used in
                                    PropertyDetailView, PropertyTrackingView, and LeaseProgressBars. */}
                                {rentCollectionMode === 'Management Only (No Rent)' ? (
                                    <div className="md:col-span-2 p-4 rounded-lg bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-700">
                                        <div className="flex items-start gap-3">
                                            <svg className="w-5 h-5 text-slate-400 dark:text-zinc-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                            </svg>
                                            <div>
                                                <p className="text-sm font-bold text-slate-700 dark:text-zinc-300">Management Only — No Rent Collection</p>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                                    Rent fields are hidden because this property is set to Management Only mode.
                                                    You manage this property but do not collect rent from residents.
                                                    Change the Collection Mode above to "Full (Collect Rent)" to enable rent tracking.
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                ) : isMixedRent ? (
                                    <>
                                        {/* Mixed mode: the PER-UNIT rent decision.
                                            Default is NOT managed — a rent figure is
                                            only asked for where this firm actually
                                            collects rent for this unit. */}
                                        <div className="space-y-2 group">
                                            <label className={labelClass}>Rent Management (This Unit)</label>
                                            <Select
                                                value={(unitsData[activeUnitIndex] as any).rentManagement === 'managed' ? 'managed' : 'not_managed'}
                                                onChange={e => updateUnit(activeUnitIndex, 'rentManagement' as any, e.target.value)}
                                                styleVariant="bare"
                                                selectClassName={commonInputClass}
                                                options={[
                                                    { value: 'not_managed', label: 'Estate management only (rent not collected)' },
                                                    { value: 'managed', label: 'This firm collects rent for this unit' },
                                                ]}
                                            />
                                        </div>
                                        {(unitsData[activeUnitIndex] as any).rentManagement === 'managed' ? (
                                            <>
                                                <div className="space-y-2 group">
                                                    <label className={labelClass}>Rent Amount (<NairaSymbol />)</label>
                                                    <Input autoComplete="off" data-lpignore="true"
                                                        type="text"
                                                        styleVariant="bare"
                                                        inputClassName={commonInputClass}
                                                        value={formatNumberWithCommas(unitsData[activeUnitIndex].rentAmount)}
                                                        onChange={e => {
                                                            updateUnit(activeUnitIndex, 'rentAmount', parseFormattedNumber(e.target.value));
                                                            clearUnitError(activeUnitIndex, 'rentAmount');
                                                        }}
                                                        placeholder="0.00"
                                                        error={unitErrors[activeUnitIndex]?.rentAmount}
                                                    />
                                                </div>
                                                <div className="space-y-2 group">
                                                    <label className={labelClass}>Rent Frequency</label>
                                                    <select value={unitsData[activeUnitIndex].rentFrequency} onChange={e => updateUnit(activeUnitIndex, 'rentFrequency', e.target.value)} className={commonInputClass}>
                                                        <option value="Monthly">Monthly</option>
                                                        <option value="Annually">Per Annum</option>
                                                        <option value="Bi-Annually">Bi-Annually</option>
                                                        <option value="Quarterly">Quarterly</option>
                                                    </select>
                                                </div>
                                            </>
                                        ) : (
                                            <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900/40 p-3">
                                                <p className="text-sm font-bold text-slate-700 dark:text-zinc-300">Estate management only — no rent collected</p>
                                                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                                    Rent is handled by the landlord or another agent. Tenancy, occupancy, service charges and maintenance all stay fully available; no rent amount is required and no rent balance is shown for this unit.
                                                </p>
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        <div className="space-y-2 group">
                                            <label className={labelClass}>Rent Amount (<NairaSymbol />)</label>
                                            {/* E3: ui/ primitive — rent is validated on EVERY
                                                unit now (the old guard checked Unit 1 only). */}
                                            <Input autoComplete="off" data-lpignore="true"
                                                type="text"
                                                styleVariant="bare"
                                                inputClassName={commonInputClass}
                                                value={formatNumberWithCommas(unitsData[activeUnitIndex].rentAmount)}
                                                onChange={e => {
                                                    updateUnit(activeUnitIndex, 'rentAmount', parseFormattedNumber(e.target.value));
                                                    clearUnitError(activeUnitIndex, 'rentAmount');
                                                }}
                                                placeholder="0.00"
                                                error={unitErrors[activeUnitIndex]?.rentAmount}
                                            />
                                        </div>
                                        <div className="space-y-2 group">
                                            <label className={labelClass}>Rent Frequency</label>
                                            <select value={unitsData[activeUnitIndex].rentFrequency} onChange={e => updateUnit(activeUnitIndex, 'rentFrequency', e.target.value)} className={commonInputClass}>
                                                <option value="Monthly">Monthly</option>
                                                <option value="Annually">Per Annum</option>
                                                <option value="Bi-Annually">Bi-Annually</option>
                                                <option value="Quarterly">Quarterly</option>
                                            </select>
                                        </div>
                                    </>
                                )}
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Unit Status</label>
                                    <select value={unitsData[activeUnitIndex].status} onChange={e => updateUnit(activeUnitIndex, 'status', e.target.value)} className={commonInputClass}>
                                        <option value="Occupied">Occupied</option>
                                        <option value="Vacant">Vacant</option>
                                        <option value="Listed">Listed on Market</option>
                                        <option value="Maintenance">Under Maintenance</option>
                                        <option value="Sold">Sold</option>
                                    </select>
                                </div>
                            </div>

                            {/* ── SERVICE CHARGE (recurring estate charge) ─────────────
                                Task 59 rework. The old pairing — a monthly-rate
                                field next to a manual per-period total — made
                                the manager do the estate's arithmetic with two
                                ambiguous figures side by side. Now ONE amount is
                                captured per billing cycle (Amount + "Billed how
                                often"), and the monthly rate is derived for every
                                downstream reader (billing timeline, monitors,
                                portals, message financials). Estates that demand
                                service charge months in advance now say so
                                explicitly instead of hiding it in a "total due". */}
                            <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/10 p-3 sm:p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-2xs font-black text-amber-800 dark:text-amber-500 uppercase tracking-widest leading-none">Service Charge</p>
                                        <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md leading-relaxed">Recurring estate charge for shared services — diesel, water, security, cleaning, maintenance. Billed separately from rent.</p>
                                    </div>
                                    <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 text-3xs font-black uppercase tracking-widest">Recurring</span>
                                </div>

                                {coreServices.serviceCharge ? (
                                    <>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                            <div className="space-y-2 group">
                                                <label className={labelClass}>Service Charge Amount (<NairaSymbol />)</label>
                                                <div className="relative rounded-lg shadow-xs">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">₦</span>
                                                    <input autoComplete="off" data-lpignore="true"
                                                        type="text"
                                                        value={formatNumberWithCommas(activeUnit.serviceChargeAmount || 0)}
                                                        onChange={e => updateUnit(activeUnitIndex, 'serviceChargeAmount', parseFormattedNumber(e.target.value))}
                                                        className={`${commonInputClass} pl-8`}
                                                        placeholder="0.00"
                                                    />
                                                </div>
                                                <p className="text-3xs text-slate-400 pl-1">The amount on each bill (not a grand total)</p>
                                            </div>
                                            <div className="space-y-2 group">
                                                <label className={labelClass}>Billed How Often</label>
                                                <select
                                                    value={activeUnit.serviceChargeFrequency || 'Monthly'}
                                                    onChange={e => updateUnit(activeUnitIndex, 'serviceChargeFrequency', e.target.value as 'Annually' | 'Bi-Annually' | 'Quarterly' | 'Monthly')}
                                                    className={commonInputClass}
                                                >
                                                    <option value="Monthly">Monthly</option>
                                                    <option value="Quarterly">Quarterly (every 3 months)</option>
                                                    <option value="Bi-Annually">Bi-Annually (every 6 months)</option>
                                                    <option value="Annually">Annually</option>
                                                </select>
                                                {Number(activeUnit.serviceChargeAmount) > 0 ? (
                                                    <p className="text-3xs text-slate-400 pl-1">
                                                        Each bill: ₦{Number(activeUnit.serviceChargeAmount).toLocaleString('en-NG')} every {scCycleMonths(activeUnit.serviceChargeFrequency) === 1 ? 'month' : `${scCycleMonths(activeUnit.serviceChargeFrequency)} months`} — that is ₦{monthlyServiceChargeRate(Number(activeUnit.serviceChargeAmount) || 0, activeUnit.serviceChargeFrequency).toLocaleString('en-NG')} per month.
                                                    </p>
                                                ) : (
                                                    <p className="text-3xs text-slate-400 pl-1">How often a bill is raised (default: Monthly)</p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                            <div className="space-y-2 group">
                                                <label className={labelClass}>Payment Status</label>
                                                <select
                                                    value={activeUnit.serviceChargeStatus || 'UNPAID'}
                                                    onChange={e => updateUnit(activeUnitIndex, 'serviceChargeStatus', e.target.value as 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID')}
                                                    className={commonInputClass}
                                                >
                                                    <option value="UNPAID">Unpaid</option>
                                                    <option value="PARTIALLY_PAID">Partially Paid</option>
                                                    <option value="PAID_FULLY">Paid Fully</option>
                                                </select>
                                            </div>
                                            {activeUnit.serviceChargeStatus === 'PARTIALLY_PAID' && (
                                                <div className="space-y-2 group animate-fade-in">
                                                    <label className={labelClass}>Outstanding Balance</label>
                                                    <div className="relative rounded-lg shadow-xs">
                                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">₦</span>
                                                        <input autoComplete="off" data-lpignore="true"
                                                            type="text"
                                                            value={formatNumberWithCommas(activeUnit.outstandingServiceChargeBalance || 0)}
                                                            onChange={e => updateUnit(activeUnitIndex, 'outstandingServiceChargeBalance', parseFormattedNumber(e.target.value))}
                                                            className={`${commonInputClass} pl-8`}
                                                            placeholder="0.00"
                                                        />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 items-end">
                                            <div className="space-y-2 group">
                                                <label className={labelClass}>Months Payable in Advance</label>
                                                <input autoComplete="off" data-lpignore="true"
                                                    type="number"
                                                    min={0}
                                                    max={24}
                                                    step={1}
                                                    value={String(activeUnit.serviceChargeMonthsInAdvance ?? 0)}
                                                    onChange={e => updateUnit(activeUnitIndex, 'serviceChargeMonthsInAdvance', Math.max(0, Math.min(24, Math.round(parseFormattedNumber(e.target.value) || 0))))}
                                                    className={commonInputClass}
                                                    placeholder="0"
                                                />
                                                {scAdvanceMonths > 0 && scMonthly > 0 ? (
                                                    <p className="text-3xs text-amber-600 dark:text-amber-400 pl-1 font-semibold">Residents pay ₦{scAdvanceAmount.toLocaleString('en-NG')} upfront at move-in — covers {scAdvanceMonths} month{scAdvanceMonths === 1 ? '' : 's'} of service charge.</p>
                                                ) : (
                                                    <p className="text-3xs text-slate-400 pl-1">0 = pay each cycle as it falls due. Some estates demand months upfront (e.g. 6) — set it here so it is enforced at move-in.</p>
                                                )}
                                            </div>
                                        </div>

                                        {/* ── Settle Historical Ledger ──────────────────────
                                            Quick-settle button for onboarding existing tenants. Opens
                                            the OnboardUnitLedgerModal where the user can bulk-mark all
                                            historical billing periods as Paid On Time / Paid Late /
                                            Outstanding, plus add advance pre-paid periods. */}
                                        {activeUnit.leaseStart && (Number(activeUnit.serviceChargeAmount) > 0 || Number(activeUnit.serviceCharge) > 0) && (
                                            <div className="flex flex-wrap gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => { setLedgerChargeType('SC'); setLedgerModalOpen(true); }}
                                                    className="px-3 py-1.5 text-2xs font-bold bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 rounded-lg border border-emerald-200 dark:border-emerald-800/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 transition-colors flex items-center gap-1.5"
                                                >
                                                    <CheckCircleIcon className="w-3 h-3" />
                                                    Settle SC Historical Ledger
                                                </button>
                                                {minimumVendEnabled && Number(minimumVendAmount) > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => { setLedgerChargeType('MV'); setLedgerModalOpen(true); }}
                                                        className="px-3 py-1.5 text-2xs font-bold bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 rounded-lg border border-blue-200 dark:border-blue-800/40 hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors flex items-center gap-1.5"
                                                    >
                                                        <CheckCircleIcon className="w-3 h-3" />
                                                        Settle MV Historical Ledger
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <div className="flex items-start gap-3 p-3 bg-white/60 dark:bg-zinc-800/40 rounded-lg border border-dashed border-amber-300 dark:border-amber-900/40">
                                        <InfoIcon className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
                                        <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                            Service charge is <span className="font-bold">turned off</span> for this property under Core Services (Address &amp; Category). Any figures already saved are kept but not billed. Turn it back on there to configure this unit's charge.
                                        </p>
                                    </div>
                                )}
                            </div>

                            {/* ── MOVE-IN FEES (one-time, non-refundable) ───────────────
                                Professional fees charged once at lease commencement.
                                Deliberately separated from recurring charges and from
                                the refundable caution deposit — three different kinds
                                of money, three different cards. Phase 4c: legal + agency + caution now
                                share ONE group card, so one-off money can never sit beside the
                                recurring charge at the same visual level. */}
                            {/* Phase 4c — the one-off & refundable group. */}
                            <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-700/60 bg-white/40 dark:bg-zinc-900/40 p-3 sm:p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-2xs font-black text-slate-700 dark:text-zinc-200 uppercase tracking-widest leading-none">Move-in &amp; One-off Fees</p>
                                        <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md leading-relaxed">Everything charged once when a new resident signs — plus the refundable deposit. Not part of the unit's running costs.</p>
                                    </div>
                                    <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-300 text-3xs font-black uppercase tracking-widest">One-off &amp; refundable</span>
                                </div>
                            <div className="rounded-xl border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/40 dark:bg-sky-950/10 p-3 sm:p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-2xs font-black text-sky-800 dark:text-sky-500 uppercase tracking-widest leading-none">Professional Fees</p>
                                        <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md leading-relaxed">One-time fees charged at lease commencement. Non-refundable.</p>
                                    </div>
                                    <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 text-3xs font-black uppercase tracking-widest">One-time</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                    <div className="space-y-2 group">
                                        <div className="flex items-center justify-between mb-1">
                                            <label className={labelClass}>Legal Fee (<NairaSymbol />)</label>
                                            <label className="flex items-center gap-1.5 cursor-pointer group/na">
                                                <input type="checkbox" checked={unitsData[activeUnitIndex].isLegalNA} onChange={e => updateUnit(activeUnitIndex, 'isLegalNA', e.target.checked)} className="rounded border-slate-200 text-primary-600 dark:text-primary-300 focus:ring-primary-500 w-3 h-3" />
                                                <span className="text-2xs font-bold text-slate-400 group-hover/na:text-slate-600 uppercase tracking-tight">N/A</span>
                                            </label>
                                        </div>
                                        {/* Amount-first input — users think in naira, not
                                            percentages. The derived % of rent is a hint. */}
                                        <div className="relative rounded-lg shadow-xs">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">₦</span>
                                            <input autoComplete="off" data-lpignore="true"
                                                type="text"
                                                disabled={unitsData[activeUnitIndex].isLegalNA}
                                                value={unitsData[activeUnitIndex].isLegalNA ? 'N/A' : formatNumberWithCommas(unitsData[activeUnitIndex].legalFee || 0)}
                                                onChange={e => updateUnit(activeUnitIndex, 'legalFee', parseFormattedNumber(e.target.value))}
                                                className={`${commonInputClass} ${unitsData[activeUnitIndex].isLegalNA ? 'bg-slate-50 dark:bg-zinc-800/50 text-slate-400 border-dashed opacity-70' : ''} pl-8 pr-20`}
                                                placeholder="0.00"
                                            />
                                            {!unitsData[activeUnitIndex].isLegalNA && rentCollecting && (unitsData[activeUnitIndex].legalFee || 0) > 0 && (unitsData[activeUnitIndex].rentAmount || 0) > 0 && (
                                                <div className="absolute right-3 top-2.5 text-2xs font-bold text-slate-400 dark:text-zinc-500 pointer-events-none">
                                                    {Math.round(((unitsData[activeUnitIndex].legalFee || 0) / (unitsData[activeUnitIndex].rentAmount || 1)) * 100)}% of rent
                                                </div>
                                            )}
                                        </div>
                                        <p className="text-3xs text-slate-400 pl-1">Tenancy agreement drafting &amp; vetting</p>
                                    </div>
                                    <div className="space-y-2 group">
                                        <div className="flex items-center justify-between mb-1">
                                            <label className={labelClass}>Agency Fee (<NairaSymbol />)</label>
                                            <label className="flex items-center gap-1.5 cursor-pointer group/na">
                                                <input type="checkbox" checked={unitsData[activeUnitIndex].isAgencyNA} onChange={e => updateUnit(activeUnitIndex, 'isAgencyNA', e.target.checked)} className="rounded border-slate-200 text-primary-600 dark:text-primary-300 focus:ring-primary-500 w-3 h-3" />
                                                <span className="text-2xs font-bold text-slate-400 group-hover/na:text-slate-600 uppercase tracking-tight">N/A</span>
                                            </label>
                                        </div>
                                        {/* Amount-first input (see Legal Fee note). */}
                                        <div className="relative rounded-lg shadow-xs">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">₦</span>
                                            <input autoComplete="off" data-lpignore="true"
                                                type="text"
                                                disabled={unitsData[activeUnitIndex].isAgencyNA}
                                                value={unitsData[activeUnitIndex].isAgencyNA ? 'N/A' : formatNumberWithCommas(unitsData[activeUnitIndex].agencyFee || 0)}
                                                onChange={e => updateUnit(activeUnitIndex, 'agencyFee', parseFormattedNumber(e.target.value))}
                                                className={`${commonInputClass} ${unitsData[activeUnitIndex].isAgencyNA ? 'bg-slate-50 dark:bg-zinc-800/50 text-slate-400 border-dashed opacity-70' : ''} pl-8 pr-20`}
                                                placeholder="0.00"
                                            />
                                            {!unitsData[activeUnitIndex].isAgencyNA && rentCollecting && (unitsData[activeUnitIndex].agencyFee || 0) > 0 && (unitsData[activeUnitIndex].rentAmount || 0) > 0 && (
                                                <div className="absolute right-3 top-2.5 text-2xs font-bold text-slate-400 dark:text-zinc-500 pointer-events-none">
                                                    {Math.round(((unitsData[activeUnitIndex].agencyFee || 0) / (unitsData[activeUnitIndex].rentAmount || 1)) * 100)}% of rent
                                                </div>
                                            )}
                                        </div>
                                        <p className="text-3xs text-slate-400 pl-1">Letting &amp; sourcing commission</p>
                                    </div>
                                </div>
                            </div>

                            {/* ── CAUTION DEPOSIT (refundable) ──────────────────────────
                                The residents' own money held as security — never income,
                                never a fee. Refunded at lease end less deductions. */}
                            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/10 p-3 sm:p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-2xs font-black text-emerald-800 dark:text-emerald-500 uppercase tracking-widest leading-none">Caution Deposit</p>
                                        <p className="text-3xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md leading-relaxed">Held against damage beyond fair wear and tear. Refunded at lease end less any deductions — the resident's money, not income.</p>
                                    </div>
                                    <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 text-3xs font-black uppercase tracking-widest">Refundable</span>
                                </div>
                                <div className="space-y-2 group">
                                    <div className="flex items-center justify-between mb-1">
                                        <label className={labelClass}>Caution Deposit (<NairaSymbol />)</label>
                                        <label className="flex items-center gap-1.5 cursor-pointer group/na">
                                            <input type="checkbox" checked={unitsData[activeUnitIndex].isCautionNA} onChange={e => updateUnit(activeUnitIndex, 'isCautionNA', e.target.checked)} className="rounded border-slate-200 text-primary-600 dark:text-primary-300 focus:ring-primary-500 w-3 h-3" />
                                            <span className="text-2xs font-bold text-slate-400 group-hover/na:text-slate-600 uppercase tracking-tight">N/A</span>
                                        </label>
                                    </div>
                                    <input autoComplete="off" data-lpignore="true"
                                        type="text"
                                        disabled={unitsData[activeUnitIndex].isCautionNA}
                                        value={unitsData[activeUnitIndex].isCautionNA ? 'N/A' : formatNumberWithCommas(unitsData[activeUnitIndex].cautionDeposit || 0)}
                                        onChange={e => updateUnit(activeUnitIndex, 'cautionDeposit', parseFormattedNumber(e.target.value))}
                                        className={`${commonInputClass} ${unitsData[activeUnitIndex].isCautionNA ? 'bg-slate-50 dark:bg-zinc-800/50 text-slate-400 border-dashed opacity-70' : ''}`}
                                        placeholder="0.00"
                                    />
                                </div>
                                </div>
                            </div>

                            {/* ── MOVE-IN COST SUMMARY (itemised) ────────────────────────
                                Replaces the old lump-sum package card, which summed
                                rent + service charge + one-time fees + a refundable
                                deposit into one meaningless number (and labelled the lot
                                "Per Month" / "Per Annum"). Charges are now listed by
                                category; recurring items keep their own periodicity.
                                Deliberately no lump-sum total. */}
                            <div className="p-3 sm:p-4 bg-slate-50 dark:bg-zinc-800/50 rounded-xl border border-slate-200 dark:border-zinc-700/60 space-y-2.5">
                                <div>
                                    <p className="text-2xs font-black text-slate-600 dark:text-zinc-300 uppercase tracking-widest leading-none">Move-in Cost Summary</p>
                                    <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-1">What a new resident pays when the lease starts, listed by category. Items are not added together — they are different kinds of money.</p>
                                </div>
                                {anyChargeConfigured ? (
                                    <div className="space-y-1.5">
                                        {rentCollecting && rentAmount > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-primary-500 flex-shrink-0" />
                                                    Rent
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-400">recurring</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{rentAmount.toLocaleString('en-NG')} <span className="text-3xs font-semibold text-slate-400">{rentFreqLabel}</span></span>
                                            </div>
                                        )}
                                        {scActive && scCycleAmount > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" />
                                                    Service charge
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-400">recurring</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{scCycleAmount.toLocaleString('en-NG')} <span className="text-3xs font-semibold text-slate-400">every {scCycleMonths(activeUnit?.serviceChargeFrequency) === 1 ? 'month' : `${scCycleMonths(activeUnit?.serviceChargeFrequency)} months`}</span></span>
                                            </div>
                                        )}
                                        {scActive && scAdvanceMonths > 0 && scAdvanceAmount > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" />
                                                    Service charge advance ({scAdvanceMonths} month{scAdvanceMonths === 1 ? '' : 's'})
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-400">one-time</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{scAdvanceAmount.toLocaleString('en-NG')}</span>
                                            </div>
                                        )}
                                        {legalFeeAmt > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 flex-shrink-0" />
                                                    Legal fee
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-400">one-time</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{legalFeeAmt.toLocaleString('en-NG')}</span>
                                            </div>
                                        )}
                                        {agencyFeeAmt > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 flex-shrink-0" />
                                                    Agency fee
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-400">one-time</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{agencyFeeAmt.toLocaleString('en-NG')}</span>
                                            </div>
                                        )}
                                        {cautionAmt > 0 && (
                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-2 min-w-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                                                    Caution deposit
                                                    <span className="text-3xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">refundable</span>
                                                </span>
                                                <span className="font-bold text-slate-700 dark:text-zinc-200 whitespace-nowrap">₦{cautionAmt.toLocaleString('en-NG')}</span>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <p className="text-xs text-slate-400 dark:text-zinc-500 italic">No charges configured for this unit yet.</p>
                                )}
                            </div>

                            {/* UX-36 — THE LOCK NOTICE. When this unit has an
                                active tenancy ledger row, the resident/lease
                                fields below are read-only: the lifecycle panel
                                is the write path (it writes the ledger AND
                                syncs this form's snapshot), so editing here
                                could only reintroduce the drift the audit
                                found. One affordance: jump to the panel. */}
                            {tenancyLocked && (
                                <div className="md:col-span-2 mb-1 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/30" role="note">
                                    <div className="flex items-start gap-2.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0 mt-1.5" />
                                        <div className="min-w-0 flex-grow">
                                            <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                                                This unit has an active tenancy record
                                            </p>
                                            <p className="text-2xs text-amber-700/90 dark:text-amber-400/90 mt-0.5">
                                                Resident and lease changes are made from the tenancy panel — the ledger is the record this form follows. Renewals, transfers and move-outs all happen there.
                                            </p>
                                            <div className="mt-2">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        onClose();
                                                        navigateTo('propertyDetail', propertyToEdit!.id, { tab: 'units', targetUnit: String(activeUnit?.id ?? '') });
                                                    }}
                                                >
                                                    Manage tenancy in Units tab →
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                                <div className="space-y-2 group col-span-1 md:col-span-2">
                                    <label className={labelClass}>Resident Name</label>
                                    {/* SIMPLIFY FIX: the 11-option Title select was removed —
                                        a decision users don't need to make. First + Last
                                        name compose tenantName; existing titles round-trip. */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        {/* E3: migrated to ui/ primitives (same composition
                                            semantics — the name fields still compose
                                            tenantName on every keystroke). */}
                                        <Input autoComplete="off" data-lpignore="true"
                                            type="text"
                                            styleVariant="bare"
                                            inputClassName={`${commonInputClass} ${tenancyLockedInputClass} min-w-0 w-full`}
                                            disabled={tenancyLocked}
                                            value={unitsData[activeUnitIndex].occupantFirstName || ''}
                                            onChange={e => {
                                                const firstName = e.target.value;
                                                updateUnit(activeUnitIndex, 'occupantFirstName', firstName);
                                                const u = unitsData[activeUnitIndex];
                                                updateUnit(activeUnitIndex, 'tenantName', [u.occupantTitle, firstName, u.occupantLastName].filter(Boolean).join(' '));
                                            }}
                                            placeholder="First Name"
                                        />
                                        <Input autoComplete="off" data-lpignore="true"
                                            type="text"
                                            styleVariant="bare"
                                            inputClassName={`${commonInputClass} ${tenancyLockedInputClass} min-w-0 w-full`}
                                            disabled={tenancyLocked}
                                            value={unitsData[activeUnitIndex].occupantLastName || ''}
                                            onChange={e => {
                                                const lastName = e.target.value;
                                                updateUnit(activeUnitIndex, 'occupantLastName', lastName);
                                                const u = unitsData[activeUnitIndex];
                                                updateUnit(activeUnitIndex, 'tenantName', [u.occupantTitle, u.occupantFirstName, lastName].filter(Boolean).join(' '));
                                            }}
                                            placeholder="Last Name"
                                        />
                                    </div>
                                    {!unitsData[activeUnitIndex].occupantFirstName && !unitsData[activeUnitIndex].occupantLastName && unitsData[activeUnitIndex].tenantName && (
                                        <p className="text-2xs text-amber-600 dark:text-amber-400 mt-1">Current legacy name: {unitsData[activeUnitIndex].tenantName} (Please fill first/last name to update)</p>
                                    )}
                                </div>
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Resident Phone</label>
                                    <Input autoComplete="off" data-lpignore="true" type="tel" styleVariant="bare" inputClassName={`${commonInputClass} ${tenancyLockedInputClass}`}
                                        disabled={tenancyLocked}
                                        value={unitsData[activeUnitIndex].tenantPhone}
                                        onChange={e => {
                                            updateUnit(activeUnitIndex, 'tenantPhone', e.target.value);
                                            clearUnitError(activeUnitIndex, 'tenantPhone');
                                        }}
                                        placeholder="+234..."
                                        error={unitErrors[activeUnitIndex]?.tenantPhone}
                                    />
                                </div>
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Resident Email <span className="text-slate-300 dark:text-zinc-600 normal-case tracking-normal font-normal">(required for portal invite)</span></label>
                                    <Input autoComplete="off" data-lpignore="true" type="email" styleVariant="bare" inputClassName={`${commonInputClass} ${tenancyLockedInputClass}`}
                                        disabled={tenancyLocked}
                                        value={unitsData[activeUnitIndex].tenantEmail || ''}
                                        onChange={e => {
                                            updateUnit(activeUnitIndex, 'tenantEmail', e.target.value);
                                            clearUnitError(activeUnitIndex, 'tenantEmail');
                                        }}
                                        placeholder="resident@example.com"
                                        error={unitErrors[activeUnitIndex]?.tenantEmail}
                                    />
                                </div>
                                {/* E3 RESIDENT LIVE MATCH — the contact the save-time
                                    auto-sync WILL link to, surfaced before saving (the
                                    owner brief's "never re-enter known info" affordance). */}
                                {residentMatch && (
                                    <div className="md:col-span-2 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-100 dark:border-emerald-900/30 text-2xs text-emerald-700 dark:text-emerald-400" role="status">
                                        Matches <span className="font-bold">{residentMatch.name}</span> in the Contacts directory — saving links this unit to that contact (no duplicate resident is created).
                                    </div>
                                )}
                            </div>

                            {/* Save to Contacts toggle — default ON. When checked, the
                                resident's details are auto-synced to the global Contacts
                                directory on save, creating/updating a contact record with
                                category='Resident' linked to this property + unit. */}
                            <label className="flex items-center gap-2 cursor-pointer mt-2 select-none">
                                <input
                                    type="checkbox"
                                    checked={saveToContacts}
                                    onChange={e => setSaveToContacts(e.target.checked)}
                                    className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 w-4 h-4"
                                />
                                <span className="text-xs font-semibold text-slate-600 dark:text-zinc-400">
                                    Save resident details to Contacts directory
                                </span>
                            </label>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Lease Start</label>
                                    <Input autoComplete="off" data-lpignore="true" type="date" styleVariant="bare" inputClassName={`${commonInputClass} ${tenancyLockedInputClass}`}
                                        disabled={tenancyLocked}
                                        value={unitsData[activeUnitIndex].leaseStart}
                                        onChange={e => {
                                            updateUnit(activeUnitIndex, 'leaseStart', e.target.value);
                                            clearUnitError(activeUnitIndex, 'leaseStart');
                                            clearUnitError(activeUnitIndex, 'leaseEnd');
                                        }}
                                    />
                                </div>
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Tenancy Period</label>
                                    <select 
                                        className={`${commonInputClass} ${tenancyLockedInputClass}`} 
                                        disabled={tenancyLocked}
                                        value={unitsData[activeUnitIndex].tenancyPeriod || ''} 
                                        onChange={e => updateUnit(activeUnitIndex, 'tenancyPeriod', e.target.value)}
                                    >
                                        <option value="">Manual Entry</option>
                                        <option value="1 Year">1 Year</option>
                                        <option value="2 Years">2 Years</option>
                                        <option value="3 Years">3 Years</option>
                                        <option value="6 Months">6 Months</option>
                                        <option value="Monthly">Monthly / Rolling</option>
                                    </select>
                                </div>
                                <div className="space-y-2 group">
                                    <label className={labelClass}>Lease End</label>
                                    <Input autoComplete="off" data-lpignore="true" type="date" styleVariant="bare" inputClassName={`${commonInputClass} ${tenancyLockedInputClass}`}
                                        disabled={tenancyLocked}
                                        value={unitsData[activeUnitIndex].leaseEnd}
                                        onChange={e => {
                                            updateUnit(activeUnitIndex, 'leaseEnd', e.target.value);
                                            clearUnitError(activeUnitIndex, 'leaseEnd');
                                        }}
                                        error={unitErrors[activeUnitIndex]?.leaseEnd}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 items-end">
                                {activeUnitIndex === 0 && ownershipType !== 'owned' && ( // Management fee is property-level, only show it once
                                    <div className="space-y-2 group">
                                        <label className={labelClass}>Management Fee (%)</label>
                                        <div className="flex bg-white dark:bg-zinc-800 p-1.5 rounded-lg ring-1 ring-slate-200 dark:ring-zinc-700 shadow-sm">
                                            <Input autoComplete="off" data-lpignore="true"
                                                type="number"
                                                styleVariant="bare"
                                                inputClassName="flex-grow bg-transparent border-none text-sm font-bold text-primary-600 dark:text-primary-300 focus:ring-0 placeholder:text-slate-300"
                                                value={managementFee}
                                                onChange={e => {
                                                    setManagementFee(parseFloat(e.target.value) || 0);
                                                    clearFormError('managementFee');
                                                }}
                                                max={100}
                                                placeholder="0"
                                                error={errors.managementFee}
                                            />
                                            <span className="px-3 text-2xs font-black text-slate-400 uppercase tracking-widest border-l border-slate-100 dark:border-zinc-700 flex items-center">%</span>
                                        </div>
                                    </div>
                                )}

                                {/* SIMPLIFY FIX: "Enable Periodic Review" + "Next Rent
                                    Review" removed — nextRentReview had no reader anywhere
                                    (the one import of its PDF generator was dead). Fields
                                    round-trip untouched for existing properties. */}
                            </div>

                            {/* MUTE / DEACTIVATE UNIT toggle — replaces hard delete.
                                Muted units are hidden from the workspace grid but
                                remain in the Edit Modal with a MUTED badge.
                                Preserves sequential integrity and ledger history.
                                NOTE: You can also mute inline from the unit tab strip above. */}
                            <div className="flex items-center justify-between p-3 sm:p-4 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-100 dark:border-zinc-800 mt-3">
                                <div>
                                    <p className="text-xs font-bold text-slate-600 dark:text-zinc-300">
                                        {(unitsData[activeUnitIndex] as any).status === 'Muted' ? 'Unit Muted' : 'Mute Unit'}
                                    </p>
                                    <p className="text-3xs text-slate-400 dark:text-zinc-500 mt-0.5">
                                        {(unitsData[activeUnitIndex] as any).status === 'Muted'
                                            ? 'Hidden from workspace. Ledger history preserved. Use the green play button on the unit tab above to reactivate.'
                                            : 'Hide from daily workspace without deleting. History preserved. You can also mute inline via the bell-off icon on the unit tab above.'}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const muted = (unitsData[activeUnitIndex] as any).status !== 'Muted';
                                        updateUnit(activeUnitIndex, 'status' as any, muted ? 'Muted' : 'Vacant');
                                        // R4.1: canonical mutedAt marker written alongside the legacy string.
                                        updateUnit(activeUnitIndex, 'mutedAt' as any, muted ? Date.now() : undefined);
                                        formTouched.current = true;
                                    }}
                                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                                        (unitsData[activeUnitIndex] as any).status === 'Muted'
                                            ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-200 dark:hover:bg-emerald-900/50'
                                            : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-300 dark:hover:bg-zinc-600'
                                    }`}
                                >
                                    {(unitsData[activeUnitIndex] as any).status === 'Muted' ? 'Unmute / Reactivate' : 'Mute / Pause'}
                                </button>
                            </div>
                        </div>
                    </AccordionSection>
                    </div>
                )}

                {/* 4 · AUTOMATE — Alerts, maintenance tasks & VMS (property-level). */}
                <AccordionSection id="automation" isOpen={openSections.automation} onToggle={toggleSection} title="Automation" subtitle="Alerts & VMS" icon={<ZapIcon className="w-3.5 h-3.5" />} iconBg="bg-amber-500" level="property">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                        <label className="flex items-start gap-3 p-3 sm:p-4 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-xs cursor-pointer group hover:ring-2 hover:ring-amber-500/20 transition-all">
                            <input autoComplete="off" data-lpignore="true"  type="checkbox" checked={remindLeaseExpiry} onChange={e => setRemindLeaseExpiry(e.target.checked)} className="mt-1 rounded border-slate-200 text-amber-500 dark:text-amber-400 focus:ring-amber-500" />
                            <span className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-tight">Lease Expiry Alerts</span>
                        </label>
                        {/* SIMPLIFY FIX: "Rent Due Alerts" checkbox removed —
                            automationSettings.remindRentDue was written here but
                            never read anywhere. Lease expiry + maintenance
                            automations (which ARE read) remain. */}
                        <label className="flex items-start gap-3 p-3 sm:p-4 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-xs cursor-pointer group hover:ring-2 hover:ring-amber-500/20 transition-all">
                            <input autoComplete="off" data-lpignore="true"  type="checkbox" checked={autoCreateMaintenanceTask} onChange={e => setAutoCreateMaintenanceTask(e.target.checked)} className="mt-1 rounded border-slate-200 text-amber-500 dark:text-amber-400 focus:ring-amber-500" />
                            <span className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-tight">Maintenance Tasks</span>
                        </label>
                    </div>
                    {/* Per-property VMS toggle — AND-gated with firm-level portal_settings.vmsEnabled */}
                    <div className="mt-4 p-4 bg-emerald-50/30 dark:bg-emerald-900/5 rounded-2xl border border-emerald-100 dark:border-emerald-900/20">
                        <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-3 flex-1 min-w-0">
                                <input autoComplete="off" data-lpignore="true" type="checkbox" checked={vmsEnabled} onChange={e => setVmsEnabled(e.target.checked)} className="mt-1 rounded border-emerald-200 text-emerald-500 focus:ring-emerald-500" />
                                <div>
                                    <span className="text-xs font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-tight block">Enable Visitor Management System (VMS) & Access Codes</span>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
                                        When enabled, residents of this property can generate 6-digit access codes
                                        for their visitors. Also requires firm-level VMS to be enabled in Portal Access Settings.
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </AccordionSection>

                {/* 5 · DOCUMENT — Photos & Documents (property-level). */}
                <AccordionSection id="media" isOpen={openSections.media} onToggle={toggleSection} title="Photos & Documents" subtitle="Media" icon={<UploadIcon className="w-3.5 h-3.5" />} iconBg="bg-slate-600" level="property">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline flex items-center gap-2"
                        >
                            Upload Files
                        </button>
                        <input autoComplete="off" data-lpignore="true" 
                            type="file"
                            ref={fileInputRef}
                            onChange={handleFileUpload}
                            className="hidden"
                            accept="image/*,application/pdf"
                        />

                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 sm:gap-4">
                        {images.length > 0 ? images.map((img, idx) => (
                            <div key={idx} className="relative group aspect-square rounded-2xl border border-slate-100 dark:border-zinc-800 overflow-hidden bg-slate-50 dark:bg-zinc-900 shadow-sm">
                                {img.type.startsWith('image/') ? (
                                    <img src={img.dataUrl} alt="Prop" className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" />
                                ) : (
                                    <div className="w-full h-full flex flex-col items-center justify-center text-2xs font-black text-slate-400 uppercase tracking-widest">
                                        <OfficeBuildingIcon className="w-6 h-6 mb-1 opacity-20" />
                                        PDF DOC
                                    </div>
                                )}
                                <button
                                    type="button"
                                    onClick={() => handleRemoveImage(idx)}
                                    className="absolute top-2 right-2 p-1.5 bg-rose-500 text-white rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shadow-sm"
                                >
                                    <TrashIcon className="w-3 h-3" />
                                </button>
                            </div>
                        )) : (
                            <div className="col-span-full py-8 sm:py-12 border-2 border-dashed border-slate-100 dark:border-zinc-800 rounded-3xl text-center">
                                <OfficeBuildingIcon className="w-8 h-8 mx-auto text-slate-200 dark:text-zinc-800 mb-2" />
                                <p className="text-2xs font-black text-slate-400 uppercase tracking-widest">No photos yet</p>
                            </div>
                        )}
                    </div>
                </AccordionSection>

                {/* 6 · CONTEXT — conditional property status (disputed / for sale).
                    Rendered last: these describe the property's legal posture,
                    not its daily operation. */}

                {/* Dispute Details */}
                {isDisputed && (
                    <div className="p-3 sm:p-4 bg-rose-50/50 dark:bg-rose-900/10 rounded-lg border border-rose-100 dark:border-rose-900 shadow-sm space-y-2 sm:space-y-3 animate-fade-in">
                        <div className="flex items-center gap-4 px-1">
                            <div className="p-1.5 bg-rose-600 text-white rounded-lg shadow-sm ring-2 ring-rose-500/10">
                                <GavelIconLarge className="w-3.5 h-3.5" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-2xs font-bold text-rose-600/70 uppercase tracking-widest leading-none mb-0.5">Legal</p>
                                <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Dispute Details</h3>
                            </div>
                            <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-700/60 text-slate-500 dark:text-zinc-300 text-3xs font-black uppercase tracking-widest">Property-level</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                            <div className="space-y-2 group">
                                <label className={labelClass}>Court</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" value={court} onChange={e => setCourt(e.target.value)} className={commonInputClass} placeholder="e.g. Lagos High Court" />
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Suit Number</label>
                                <input autoComplete="off" data-lpignore="true"  type="text" value={caseNumber} onChange={e => setCaseNumber(e.target.value)} className={commonInputClass} placeholder="LD/..." />
                            </div>
                        </div>
                        <div className="space-y-2 group">
                            <label className={labelClass}>Adverse Party</label>
                            <input autoComplete="off" data-lpignore="true"  type="text" value={opposingParty} onChange={e => setOpposingParty(e.target.value)} className={commonInputClass} placeholder="Full Name / Legal Entity" />
                        </div>

                        {/* Matter Link Section */}
                        <div className="pt-4 border-t border-rose-200 dark:border-rose-800 mt-2 space-y-2 sm:space-y-3">
                            <label className={labelClass}>Linked Matter (Dispute)</label>
                            {linkedMatterId ? (
                                <div className="flex items-center justify-between p-3 bg-white dark:bg-zinc-800 rounded-lg border border-rose-200 dark:border-zinc-700 shadow-sm">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2 bg-rose-100 text-rose-600 rounded-lg">
                                            <BriefcaseIcon className="w-4 h-4" />
                                        </div>
                                        <div>
                                            <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">
                                                {(appState.matters || []).find(m => m.id === linkedMatterId)?.title || 'Matter Not Found'}
                                            </p>
                                            <p className="text-2xs text-slate-500 uppercase tracking-tight">Connected for Legal Management</p>
                                        </div>
                                    </div>
                                    <button 
                                        type="button"
                                        onClick={() => navigateTo('matterDetail', linkedMatterId)}
                                        className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                    >
                                        <ExternalLinkIcon className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                <div className="flex flex-col sm:flex-row gap-3">
                                    <select 
                                        value={linkedMatterId} 
                                        onChange={e => setLinkedMatterId(e.target.value)}
                                        className={`${commonInputClass} flex-1`}
                                    >
                                        <option value="">-- Link to Existing Matter --</option>
                                        {(appState.matters || []).filter((m: any) => m.clientId === contact.id).map((m: any) => (
                                            <option key={m.id} value={m.id}>{m.title}</option>
                                        ))}
                                    </select>
                                    <button 
                                        type="button"
                                        onClick={handleConvertToMatter}
                                        className="flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 text-white text-xs font-semibold rounded-lg hover:bg-rose-700 transition-all whitespace-nowrap shadow-sm shadow-rose-500/20"
                                    >
                                        <BriefcaseIcon className="w-3.5 h-3.5" />
                                        Convert to Matter
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Sale Details */}
                {isSale && (
                    <div className="p-3 sm:p-4 bg-blue-50 dark:bg-blue-950/40/50 dark:bg-blue-900/10 rounded-lg border border-blue-100 dark:border-blue-900 shadow-sm space-y-2 sm:space-y-3 animate-fade-in">
                        <div className="flex items-center gap-4 px-1">
                            <div className="p-1.5 bg-blue-600 text-white rounded-lg shadow-sm ring-2 ring-blue-500/10">
                                <CalculatorIcon className="w-3.5 h-3.5" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-2xs font-bold text-blue-600 dark:text-blue-400/70 uppercase tracking-widest leading-none mb-0.5">Sale Details</p>
                                <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Listing Info</h3>
                            </div>
                            <span className="flex-shrink-0 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-700/60 text-slate-500 dark:text-zinc-300 text-3xs font-black uppercase tracking-widest">Property-level</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                            <div className="space-y-2 group">
                                <label className={labelClass}>Target Price (<NairaSymbol />)</label>
                                <input autoComplete="off" data-lpignore="true" 
                                    type="text"
                                    value={formatNumberWithCommas(targetPrice)}
                                    onChange={e => setTargetPrice(parseFormattedNumber(e.target.value))}
                                    className={commonInputClass}
                                    placeholder="0.00"
                                />
                            </div>
                            <div className="space-y-2 group">
                                <label className={labelClass}>Listing Date</label>
                                <input autoComplete="off" data-lpignore="true"  type="date" value={listingDate} onChange={e => setListingDate(e.target.value)} className={commonInputClass} />
                            </div>
                        </div>
                        {/* SIMPLIFY FIX: Listing Agent removed — saleDetails.listingAgent
                            was written but never read anywhere. Target price + listing
                            date (both read downstream) remain. */}
                    </div>
                )}

            </div>

            {/* MOBILE SCROLL FIX (atrium brief §4): -mx-3/px-3 now match the
                ModalShell body's mobile padding (px-3 py-3) — the old -mx-4
                created an 8px horizontal overflow inside the scroll
                container, giving iOS odd elastic scroll bounds. */}
            {/* C-B — the 80%/overage notice for this save (non-blocking). */}
            {capacityNotice && (
                <div className="mx-1 mb-1 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/40 text-2xs leading-relaxed" role="status">
                    <p className="font-bold text-amber-700 dark:text-amber-400">Capacity note</p>
                    <p className="text-amber-700/80 dark:text-amber-400/80 mt-0.5">{capacityNotice}</p>
                </div>
            )}

            <div className="sticky -bottom-4 sm:-bottom-5 -mx-3 sm:-mx-6 px-3 sm:px-6 pt-4 pb-4 sm:pb-5 bg-white dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap-reverse sm:justify-end gap-2 sm:gap-3 z-50 mt-4 rounded-b-2xl">
                <button type="button" onClick={() => { if (guardedClose()) onClose(); }} className="flex-1 sm:flex-none px-6 sm:px-10 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-xs font-semibold rounded-lg sm:rounded-2xl hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2">
                    <XIcon className="w-4 h-4" /> Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="flex-1 sm:flex-none px-8 sm:px-12 py-2.5 bg-primary-600 text-white text-xs font-semibold rounded-lg sm:rounded-2xl shadow-2xl shadow-primary-500/30 hover:bg-primary-700 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50">
                    <SaveIcon className="w-4 h-4" /> Save Property
                </button>
            </div>
            {ConfirmDialog}

            {/* OnboardUnitLedgerModal — opened by "Settle Historical Ledger" buttons.
                Lets the user bulk-settle past billing periods during onboarding. */}
            {ledgerModalOpen && (
                <OnboardUnitLedgerModal
                    unit={{
                        ...(propertyToEdit || {}),
                        rentalDetails: {
                            leaseStart: activeUnit.leaseStart,
                            leaseEnd: activeUnit.leaseEnd,
                            rentFrequency: activeUnit.rentFrequency,
                            serviceChargeAmount: Number(activeUnit.serviceChargeAmount) || Number(activeUnit.serviceCharge) || 0,
                            serviceCharge: Number(activeUnit.serviceCharge) || 0,
                            scPeriods: activeUnit.scPeriods,
                            mvPeriods: activeUnit.mvPeriods,
                        } as any,
                        minimumVendEnabled,
                        minimumVendAmount: Number(minimumVendAmount) || 0,
                    } as Property}
                    chargeType={ledgerChargeType}
                    onClose={() => setLedgerModalOpen(false)}
                    onApply={(updatedPeriods: ServiceChargePeriod[]) => {
                        const periodsKey = ledgerChargeType === 'SC' ? 'scPeriods' : 'mvPeriods';
                        updateUnit(activeUnitIndex, periodsKey as any, updatedPeriods);
                        // Auto-update aggregate SC status
                        if (ledgerChargeType === 'SC') {
                            const allSettled = updatedPeriods.every(p => p.status === 'paid' || p.status === 'advance_paid');
                            const anyUnsettled = updatedPeriods.some(p =>
                                p.status === 'outstanding' || (p.status === 'late' && !p.paidDate)
                            );
                            let aggregate: 'PAID_FULLY' | 'PARTIALLY_PAID' | 'UNPAID' = 'UNPAID';
                            if (allSettled) aggregate = 'PAID_FULLY';
                            else if (anyUnsettled && updatedPeriods.some(p => p.status === 'paid' || p.status === 'advance_paid')) aggregate = 'PARTIALLY_PAID';
                            else if (anyUnsettled) aggregate = 'UNPAID';
                            else aggregate = 'PARTIALLY_PAID';
                            updateUnit(activeUnitIndex, 'serviceChargeStatus', aggregate);
                        }
                    }}
                />
            )}

            {/* C-B — SoftGateModal: the unit-ladder wall for this save. */}
            {unitLadderGate && unitLadderGate.target && (
                <SoftGateModal
                    trigger={unitLadderGate.trigger}
                    targetPlan={unitLadderGate.target.plan}
                    monthlyPrice={unitLadderGate.target.monthlyPrice}
                    annualPrice={unitLadderGate.target.annualPrice}
                    featureUnlocked={unitLadderGate.target.featureUnlocked}
                    onClose={() => setUnitLadderGate(null)}
                />
            )}
        </form>
    );
};

export default PropertyForm;