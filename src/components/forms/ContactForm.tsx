import React, { useState, useEffect, useMemo } from 'react';
import { Contact, ContactCategory, ContactType, Property, EstateOperationalRole, ContactKycDetails, ContactDutySchedule, PropertyCategory, PropertyStatus } from '../../types';
import { v4 as uuidv4 } from 'uuid';
import { UserCircleIcon, PhoneIcon, MailIcon, MapPinIcon, BriefcaseIcon, GlobeIcon, SaveIcon, XIcon, PlusIcon, InfoIcon, TagIcon, TrashIcon } from '../../constants';
import { Building as BuildingIcon, ShieldCheck as ShieldCheckIcon, Building2 as OfficeBuildingIcon, ChevronRight as ChevronRightIcon, ChevronDown as ChevronDownIcon } from 'lucide-react';
import { inputModern } from '../../utils/formStyles';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../ui/CollapsibleAccordion';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { Button, Input, Select } from '../ui';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { useDataActions } from '../../contexts/DataContext';
import { useProduct } from '../../contexts/ProductContext';
import { getAssistantName } from '../../utils/assistantIdentity';
import { useMatterState } from '../../contexts/MatterContext';
import { useAuth } from '../../contexts/AuthContext';
import { isNativePlatform } from '../../utils/capacitor';
// Governed Nigerian location picker — structured state/LGA/locality captured
// ALONGSIDE the free-text address (never rewrites it); suggestions go to the
// pending review queue and are usable immediately by the submitter.
import NigeriaLocationPicker, { type StructuredLocation } from '../location/NigeriaLocationPicker';
// 2026-12-16 (onboarding/contacts brief §5): clean enterprise category model —
// primary chips + "Others", role-/entity-aware KYC profiles, structured duty
// schedules with the live On-Duty/Closed badge (Africa/Lagos).
import {
  resolveCategoryPicker,
  resolveActiveCategory,
  isOperationalContactCategory,
  getKycFields,
  getCategoryHint,
  getLagosNowParts,
  isOnDuty,
  formatDutyHours,
  minutesToTimeLabel,
  sanitizeDutySchedule,
  DEFAULT_DUTY_SCHEDULE,
  TIME_OPTIONS,
  DUTY_DAY_OPTIONS,
  type KycFieldId,
  type CategoryProduct,
} from '../../utils/contactCategories';
import {
  DEFAULT_COUNTRY,
  NIGERIAN_STATE_OPTIONS,
  addressDisplayLines,
  hasStructuredAddressFields,
  isLgaOfState,
  lgasForState,
  parseStructuredAddress,
  resolveNigerianState,
  serializeStructuredAddress,
  type StructuredAddress,
} from '../../utils/nigeriaAddress';

interface ContactFormProps {
    onAddContact: (contact: Omit<Contact, 'id'>, createPortalAccount: boolean) => void;
    onUpdateContact: (contact: Contact, createPortalAccount: boolean) => void;
    onClose: () => void;
    contactToEdit?: Contact;
    contactCategories: ContactCategory[];
    initialContext?: any;
    isCompact?: boolean;
}

const ContactForm: React.FC<ContactFormProps> = ({ onAddContact, onUpdateContact, onClose, contactToEdit, contactCategories, initialContext, isCompact }) => {
    const { coreState, isDataLoaded } = useCoreState();
    const { addToast, openModal, navigateTo } = useUI();
    const dataHandlers = useDataActions();
    // Session bearer for the governed location picker's convex calls.
    const { bearerToken } = useAuth();
    // Product-aware flags. Previously this form hardcoded
    // `product === 'legal' || product === 'vega'` which MISSED 'unified' (Komplete).
    // Komplete firms need BOTH legal and property contact categories.
    const { isLegal, isProperty: isPropertyFirm, isUnified, hasPropertyFeatures, hasLegalFeatures } = useProduct();
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');

    // ── V3 (V-MATTER-5/16): duplicate awareness while typing ─────────────
    // Email is the primary identity — an existing contact with the same
    // email BLOCKS the save (the server fence enforces the same rule; this
    // is the friendly early version). Phone and name matches are WARNINGS
    // only: different people share numbers, and names coincide.
    const { matterState } = useMatterState();
    const duplicateCheck = React.useMemo(() => {
        const key = (s?: string) => (s || '').trim().toLowerCase();
        const digits = (s?: string) => (s || '').replace(/\D/g, '');
        const others = matterState.contacts.filter(c => c.id !== contactToEdit?.id);
        const emailMatch = key(email)
            ? others.find(c => key(c.email) === key(email))
            : undefined;
        const phoneMatches = digits(phone).length >= 7
            ? others.filter(c => digits(c.phone).length >= 7 && digits(c.phone) === digits(phone))
            : [];
        const nameMatches = key(name)
            ? others.filter(c => key(c.name) === key(name))
            : [];
        return { emailMatch, phoneMatches, nameMatches };
    }, [matterState.contacts, email, phone, name, contactToEdit]);
    // ── STRUCTURED ADDRESS (2026-12-23, Part A) ───────────────────────────
    // The address is collected field-by-field (street / area / city / state /
    // LGA / postal code / country) and stored through the seven-line contract
    // in utils/nigeriaAddress.ts. Legacy free-text addresses are preserved
    // verbatim in `legacyAddress` until the user deliberately replaces them.
    const [streetAddress, setStreetAddress] = useState('');
    const [areaDistrict, setAreaDistrict] = useState('');
    const [cityTown, setCityTown] = useState('');
    const [addressState, setAddressState] = useState('');
    const [addressLga, setAddressLga] = useState('');
    const [postalCode, setPostalCode] = useState('');
    const [addressCountry, setAddressCountry] = useState('');
    // The original free-text address of a legacy record. Kept until the user
    // fills a structured field; clearing every field keeps this value.
    const [legacyAddress, setLegacyAddress] = useState('');
    // Structured location (governed directory) — rides the save payload as the
    // optional `location` arg (untyped location arg until convex codegen).
    const [location, setLocation] = useState<StructuredLocation | null>(
        () => (contactToEdit as any)?.location ?? null
    );
    const [contactType, setContactType] = useState<ContactType>(ContactType.Individual);
    const [category, setCategory] = useState<string>(contactCategories.find(c => c.name === 'Client')?.id || contactCategories[0]?.id || '');
    const [jobTitle, setJobTitle] = useState('');
    const [companyName, setCompanyName] = useState('');
    const [website, setWebsite] = useState('');
    const [notes, setNotes] = useState('');

    const [isAddingCategory, setIsAddingCategory] = useState(false);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [isSavingCategory, setIsSavingCategory] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const [identificationNumber, setIdentificationNumber] = useState('');
    const [taxId, setTaxId] = useState('');
    const [nextOfKin, setNextOfKin] = useState('');
    const [dateOfBirth, setDateOfBirth] = useState('');
    const [rcNumber, setRcNumber] = useState('');
    const [dateOfIncorporation, setDateOfIncorporation] = useState('');
    // ─── 2026-12-16 (owner brief §2): estate operational role-holding ───
    // A contact can BE an estate's PM / FM / CSO / gatehouse / maintenance
    // lead for ONE estate, with the details residents need to reach them.
    const [operationalRole, setOperationalRole] = useState<EstateOperationalRole | ''>('');
    const [operationalEstateId, setOperationalEstateId] = useState('');
    const [contactWhatsapp, setContactWhatsapp] = useState('');
    const [showInResidentDirectory, setShowInResidentDirectory] = useState(false);

    // ─── 2026-12-16 (onboarding/contacts brief §5) ──────────────────────
    // Role-aware KYC extras (structured, category-driven), the structured
    // duty schedule (live On-Duty/Closed badge), the explicit property /
    // facility association, the "Others" category popover, the explicit
    // estate-ops toggle, and the inline estate creator for the empty-
    // estate state.
    const [kyc, setKyc] = useState<ContactKycDetails>({});
    const [dutySchedule, setDutySchedule] = useState<ContactDutySchedule>(DEFAULT_DUTY_SCHEDULE);
    const [facilityPropertyId, setFacilityPropertyId] = useState('');
    const [showOthersMenu, setShowOthersMenu] = useState(false);
    const [showEstateOpsToggle, setShowEstateOpsToggle] = useState(false);
    const [legacyDutyHours, setLegacyDutyHours] = useState('');
    const [inlineEstateOpen, setInlineEstateOpen] = useState(false);
    const [inlineEstateName, setInlineEstateName] = useState('');
    const [inlineEstateAddress, setInlineEstateAddress] = useState('');
    const [isCreatingEstate, setIsCreatingEstate] = useState(false);
    const [inlineEstates, setInlineEstates] = useState<{ value: string; label: string }[]>([]);
    // Live clock (Africa/Lagos) for the On-Duty / Closed badge — refreshed
    // every minute; only ticks while the estate-ops section is relevant.
    const [lagosNow, setLagosNow] = useState(() => getLagosNowParts());
    useEffect(() => {
        const t = window.setInterval(() => setLagosNow(getLagosNowParts()), 60000);
        return () => window.clearInterval(t);
    }, []);

    const [pickerSupport, setPickerSupport] = useState<{ isSupported: boolean; availableProperties: string[] }>({
        isSupported: false,
        availableProperties: []
    });

    const isEditing = !!contactToEdit;

    /**
     * Load a stored address into the structured fields. A structured record
     * (the seven-line contract) repopulates every field; a legacy free-text
     * address is kept in `legacyAddress` and leaves the fields blank so the
     * user can fill them deliberately. Nothing is discarded on load.
     * Returns the parsed record so the governed location picker can be
     * pre-synced when it holds nothing yet.
     */
    const loadAddressFromRaw = (raw?: string | null): StructuredAddress | null => {
        const parsed = parseStructuredAddress(raw);
        if (parsed) {
            setStreetAddress(parsed.street);
            setAreaDistrict(parsed.area);
            setCityTown(parsed.city);
            setAddressState(parsed.state);
            setAddressLga(parsed.lga);
            setPostalCode(parsed.postalCode);
            setAddressCountry(parsed.country || '');
            setLegacyAddress('');
            return parsed;
        }
        setStreetAddress('');
        setAreaDistrict('');
        setCityTown('');
        setAddressState('');
        setAddressLga('');
        setPostalCode('');
        setAddressCountry('');
        setLegacyAddress((raw || '').trim());
        return null;
    };

    /** Build the structured field set from the current form state. */
    const collectStructuredAddress = (): StructuredAddress => ({
        street: streetAddress,
        area: areaDistrict,
        city: cityTown,
        state: addressState,
        lga: addressLga,
        postalCode: postalCode,
        country: addressCountry,
    });

    /**
     * State → LGA dependency. Changing the State clears an LGA that does not
     * belong to the newly selected state (the dropdown is re-filtered); the
     * LGA is kept only when it is valid for the new state.
     */
    const handleAddressStateChange = (nextState: string) => {
        setAddressState(nextState);
        if (!nextState || !isLgaOfState(nextState, addressLga)) {
            setAddressLga('');
        }
    };

    // --- EFFECT: ALOA Form Update Listener ---
    useEffect(() => {
        const handleAloaUpdate = (e: any) => {
            const data = e.detail;
            if (!data) return;

            if (data.name !== undefined) setName(data.name);
            if (data.email !== undefined) setEmail(data.email);
            if (data.phone !== undefined) setPhone(data.phone);
            if (data.contactType !== undefined) setContactType(data.contactType);
            if (data.category !== undefined) setCategory(data.category);
            if (data.companyName !== undefined) setCompanyName(data.companyName);
            if (data.jobTitle !== undefined) setJobTitle(data.jobTitle);
            
            addToast(`${getAssistantName(isPropertyFirm)} updated the contact details.`, { type: 'info' });
        };

        window.addEventListener('aloa_update_form', handleAloaUpdate);
        return () => window.removeEventListener('aloa_update_form', handleAloaUpdate);
    }, [addToast]);

    useEffect(() => {
        // CHUNK 5: import works on BOTH desktop (Chromium Web Contact Picker
        // API) and mobile/APK (Capacitor Contacts plugin — the WebView has no
        // navigator.contacts, so support is declared via isNativePlatform()).
        if ('contacts' in navigator && 'ContactsManager' in window) {
            (navigator as any).contacts.getProperties().then((props: string[]) => {
                setPickerSupport({
                    isSupported: true,
                    availableProperties: props
                });
            }).catch(() => { /* picker probe failed — leave unsupported */ });
        } else if (isNativePlatform()) {
            setPickerSupport({ isSupported: true, availableProperties: [] });
        }
    }, []);

    const handlePickContact = async () => {
        try {
            // ─── Native (APK) path: Capacitor Contacts plugin ───
            if (isNativePlatform()) {
                const { Contacts } = await import('@capacitor-community/contacts');
                const perm = await Contacts.requestPermissions();
                if (perm.contacts && perm.contacts !== 'granted') {
                    addToast('Contact permission denied — enable it in app settings to import.', { type: 'error' });
                    return;
                }
                const { contact } = await Contacts.pickContact({
                    projection: {
                        name: true,
                        emails: true,
                        phones: true,
                        urls: true,
                        postalAddresses: true,
                        organization: true,
                    },
                });
                // Map every available field; OPTIONAL fields (website,
                // company, job title, address) are only applied when the
                // device contact actually carries them — never forced.
                // Post-polish §7: when EDITING, each field lands only when
                // it is still EMPTY — the import pulls missing details, it
                // never clobbers what the user already recorded.
                if (contact.name?.display && (!isEditing || !name.trim())) setName(contact.name.display);
                if (contact.emails?.[0]?.address && (!isEditing || !email.trim())) setEmail(contact.emails[0].address!);
                if (contact.phones?.[0]?.number && (!isEditing || !phone.trim())) setPhone(contact.phones[0].number!);
                if (contact.urls && contact.urls.length > 0 && contact.urls[0] && (!isEditing || !website.trim())) setWebsite(String(contact.urls[0]));
                const addr = contact.postalAddresses?.[0];
                if (addr) {
                    // Device address parts land only in EMPTY structured fields
                    // (edit mode never clobbers a recorded address).
                    if (!isEditing || !streetAddress.trim()) setStreetAddress(addr.street || '');
                    if (!isEditing || !cityTown.trim()) setCityTown(addr.city || '');
                    if (addr.region && (!isEditing || !addressState)) {
                        const resolved = resolveNigerianState(addr.region);
                        if (resolved) setAddressState(resolved.key);
                    }
                    if (addr.country && (!isEditing || !addressCountry)) setAddressCountry(addr.country);
                    setLegacyAddress('');
                }
                if (contact.organization?.company && (!isEditing || !companyName.trim())) setCompanyName(contact.organization.company);
                if (contact.organization?.jobTitle && (!isEditing || !jobTitle.trim())) setJobTitle(contact.organization.jobTitle);
                addToast(isEditing ? 'Imported missing details from device (existing values kept).' : 'Contact details imported from device.', { type: 'success' });
                return;
            }

            // ─── Web path: Chromium Contact Picker API ───
            const props = ['name', 'email', 'tel', 'address'].filter(
                p => pickerSupport.availableProperties.includes(p)
            );

            const contacts = await (navigator as any).contacts.select(props, { multiple: false });

            if (contacts && contacts.length > 0) {
                const contact = contacts[0];
                // Same no-clobber rule on edit as the native path.
                if (contact.name && contact.name.length > 0 && (!isEditing || !name.trim())) setName(contact.name[0]);
                if (contact.email && contact.email.length > 0 && (!isEditing || !email.trim())) setEmail(contact.email[0]);
                if (contact.tel && contact.tel.length > 0 && (!isEditing || !phone.trim())) setPhone(contact.tel[0]);
                if (contact.address && contact.address.length > 0) {
                    const addr = contact.address[0];
                    if (!isEditing || !streetAddress.trim()) setStreetAddress(addr.addressLine || '');
                    if (!isEditing || !cityTown.trim()) setCityTown(addr.city || '');
                    if (addr.country && (!isEditing || !addressCountry)) setAddressCountry(addr.country);
                    setLegacyAddress('');
                }
                addToast(isEditing ? "Imported missing details from device (existing values kept)." : "Contact details imported from device.", { type: 'success' });
            }
        } catch (error) {
            console.error('Contact picker error:', error);
            addToast('Could not import from device contacts.', { type: 'error' });
        }
    };

    useEffect(() => {
        if (isEditing && contactToEdit) {
            setName(contactToEdit.name || '');
            setEmail(contactToEdit.email || '');
            setPhone(contactToEdit.phone || '');
            const parsedAddress = loadAddressFromRaw(contactToEdit.address || '');
            // Pre-sync the governed location picker ONLY when it holds nothing
            // yet, so a structured record round-trips into both surfaces.
            if (parsedAddress && !((contactToEdit as any)?.location)) {
                const resolvedState = resolveNigerianState(parsedAddress.state);
                setLocation(parsedAddress.state || parsedAddress.lga || parsedAddress.area
                    ? {
                        country: parsedAddress.country || undefined,
                        stateKey: resolvedState?.key,
                        stateName: resolvedState?.name,
                        lgaName: parsedAddress.lga || undefined,
                        locality: parsedAddress.area || undefined,
                    }
                    : null);
            } else {
                setLocation((contactToEdit as any)?.location ?? null);
            }
            setContactType(contactToEdit.contactType || ContactType.Individual);
            setJobTitle(contactToEdit.jobTitle || '');
            setCompanyName(contactToEdit.companyName || '');
            setWebsite(contactToEdit.website || '');
            setNotes(contactToEdit.notes || '');
            
            const matchingCat = contactCategories.find(c => c.name.toLowerCase() === contactToEdit.category?.toLowerCase());
            if (matchingCat) setCategory(matchingCat.id);
            else if (contactToEdit.category) setCategory(contactToEdit.category);

            if (contactToEdit.contactType === ContactType.Company) {
                setRcNumber(contactToEdit.identificationNumber || '');
                setDateOfIncorporation(contactToEdit.dateOfBirth || '');
            } else {
                setIdentificationNumber(contactToEdit.identificationNumber || '');
                setDateOfBirth(contactToEdit.dateOfBirth || '');
                setNextOfKin(contactToEdit.nextOfKin || '');
            }
            setTaxId(contactToEdit.taxId || '');
            // Estate operational role (owner brief §2)
            setOperationalRole((contactToEdit.operationalRole || '') as EstateOperationalRole | '');
            setOperationalEstateId(contactToEdit.operationalEstateId || '');
            setContactWhatsapp(contactToEdit.whatsappNumber || '');
            setShowInResidentDirectory(contactToEdit.showInResidentDirectory === true);
            // 2026-12-16 (brief §5): structured duty schedule / role-aware KYC
            // extras / property association. A legacy free-text duty note is
            // surfaced once so the structured pickers visibly replace it.
            setDutySchedule(sanitizeDutySchedule(contactToEdit.dutySchedule) || DEFAULT_DUTY_SCHEDULE);
            setLegacyDutyHours(!contactToEdit.dutySchedule && contactToEdit.dutyHours ? contactToEdit.dutyHours : '');
            setKyc({ ...(contactToEdit.kycDetails || {}) });
            setFacilityPropertyId(contactToEdit.facilityPropertyId || '');
        } else {
            // Apply initial context (e.g. preset category from lead)
            const context = initialContext;
            if (context?.category) {
                const matchingCat = contactCategories.find(c => c.name.toLowerCase() === context.category.toLowerCase());
                if (matchingCat) setCategory(matchingCat.id);
            }
        }
    }, [isEditing, contactToEdit, initialContext, contactCategories]);

    // 2026-12-16 (owner brief §2): the estate a contact's operational role
    // binds to — the same distinct-estate grouping the operations workspace
    // uses (one representative per address), so the role lands on the SAME
    // estate id the Operations page and the Residents' Portal read.
    const estateOptions = useMemo(() => {
        const props: any[] = (coreState.properties || []);
        const byKey = new Map<string, any>();
        for (const prop of props) {
            if (!prop?._id && !prop?.id) continue;
            const key = String(prop.address || prop.name || prop._id || prop.id).toLowerCase().trim();
            if (!byKey.has(key)) byKey.set(key, prop);
        }
        return [...byKey.values()].map(prop => ({
            value: String(prop._id ?? prop.id),
            label: String(prop.name || prop.address || prop.title || 'Estate'),
        }));
    }, [coreState.properties]);

    // Estates created inline via the empty-state "+ Create Estate" mini-form
    // merge into the same option list (the DataProvider sync may lag a beat).
    const allEstateOptions = useMemo(() => {
        const seen = new Set(estateOptions.map(e => e.value));
        return [...estateOptions, ...inlineEstates.filter(i => !seen.has(i.value))];
    }, [estateOptions, inlineEstates]);

    // ─── CATEGORY MODEL (brief §5.1): primary chips + "Others" popover ───
    const categoryProduct: CategoryProduct = isUnified ? 'unified' : (isPropertyFirm ? 'property' : 'legal');
    const categoryPicker = useMemo(
        () => resolveCategoryPicker(contactCategories, categoryProduct),
        [contactCategories, categoryProduct],
    );
    const activeCategory = useMemo(
        () => resolveActiveCategory(category, contactCategories),
        [category, contactCategories],
    );
    const isPrimaryActive = !!activeCategory && categoryPicker.primaries.some(p => p.key === activeCategory.key);
    const isOtherActive = !!activeCategory && !isPrimaryActive;

    // ─── ROLE-AWARE KYC (brief §5.2): fields follow category + entity ────
    const kycEntity: 'individual' | 'company' = contactType === ContactType.Company ? 'company' : 'individual';
    const kycFields = getKycFields(activeCategory?.key ?? 'other', kycEntity);

    // ─── ESTATE-OPS VISIBILITY (brief §5.3): NEVER auto-shown for
    // Landlord / ordinary contacts — only for operational categories,
    // contacts that already hold a role, or an explicit user toggle. ─────
    const isOperationalCategory = isOperationalContactCategory(activeCategory);
    const showEstateOps = hasPropertyFeatures && (
        isOperationalCategory ||
        (isEditing && !!contactToEdit?.operationalRole) ||
        showEstateOpsToggle
    );
    // Landlord-only view: a lightweight "property association" block (§5.6)
    // — NOT the estate-operations-role section.
    const showLandlordAssociation = hasPropertyFeatures && !showEstateOps && activeCategory?.key === 'landlord';
    // Live On-Duty / Closed badge (§5.5) — computed on the Africa/Lagos clock.
    const onDutyNow = isOnDuty(dutySchedule, lagosNow);
    const dutySummary = formatDutyHours(dutySchedule);

    const setKycField = (id: keyof ContactKycDetails, value: string) => {
        setKyc(prev => ({ ...prev, [id]: value }));
    };

    // KYC grid value/onChange routing — core identity fields keep their
    // existing state slots (identificationNumber / dateOfBirth / taxId /
    // nextOfKin / rcNumber / dateOfIncorporation); category-specific extras
    // live in the structured kycDetails object.
    const kycFieldValue = (id: KycFieldId): string => {
        switch (id) {
            case 'nin': return identificationNumber;
            case 'dob': return dateOfBirth;
            case 'tin': return taxId;
            case 'nok': return nextOfKin;
            case 'rc': return rcNumber;
            case 'incorp': return dateOfIncorporation;
            case 'emergency': return kyc.emergencyContact || '';
            case 'occupation': return kyc.occupation || '';
            case 'titleRef': return kyc.titleVerificationRef || '';
            case 'remittance': return kyc.remittanceDetails || '';
            case 'trade': return kyc.tradeCategory || '';
            case 'settlement': return kyc.settlementDetails || '';
            case 'sla': return kyc.slaInsurance || '';
            case 'certification': return kyc.certification || '';
            case 'ministry': return kyc.ministry || '';
            case 'department': return kyc.department || '';
            default: return '';
        }
    };
    const kycFieldSetter = (id: KycFieldId, v: string) => {
        switch (id) {
            case 'nin': setIdentificationNumber(v); break;
            case 'dob': setDateOfBirth(v); break;
            case 'tin': setTaxId(v); break;
            case 'nok': setNextOfKin(v); break;
            case 'rc': setRcNumber(v); break;
            case 'incorp': setDateOfIncorporation(v); break;
            case 'emergency': setKycField('emergencyContact', v); break;
            case 'occupation': setKycField('occupation', v); break;
            case 'titleRef': setKycField('titleVerificationRef', v); break;
            case 'remittance': setKycField('remittanceDetails', v); break;
            case 'trade': setKycField('tradeCategory', v); break;
            case 'settlement': setKycField('settlementDetails', v); break;
            case 'sla': setKycField('slaInsurance', v); break;
            case 'certification': setKycField('certification', v); break;
            case 'ministry': setKycField('ministry', v); break;
            case 'department': setKycField('department', v); break;
        }
    };

    // ─── INLINE ESTATE CREATION (brief §5.4): the empty-estate escape ────
    const handleInlineCreateEstate = async () => {
        if (!inlineEstateName.trim()) {
            addToast('Give the estate a name first.', { type: 'info' });
            return;
        }
        setIsCreatingEstate(true);
        try {
            const payload = {
                firmId: coreState.firmDetails.id,
                name: inlineEstateName.trim(),
                address: inlineEstateAddress.trim() || inlineEstateName.trim(),
                category: PropertyCategory.Other,
                status: PropertyStatus.Occupied,
                ownershipType: 'managed',
            };
            const result = await dataHandlers.addItem('properties', payload, payload.name);
            const newId = (result as any)?.id || result;
            if (newId) {
                setInlineEstates(prev => [...prev, { value: String(newId), label: payload.name }]);
                setOperationalEstateId(String(newId));
                setInlineEstateOpen(false);
                setInlineEstateName('');
                setInlineEstateAddress('');
                addToast(`Estate "${payload.name}" created — linked to this contact.`, { type: 'success' });
            }
        } catch (e) {
            addToast('Could not create the estate — save the contact and add it from Properties.', { type: 'error' });
        } finally {
            setIsCreatingEstate(false);
        }
    };

    const handleAddProperty = () => {
        if (!isEditing) {
            addToast("Please save the contact first before registering properties.", { type: 'info' });
            return;
        }
        openModal('newProperty', contactToEdit.id);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        // SIMPLIFY FIX: only the Name is required. Many Nigerian client records
        // are WhatsApp-first (phone only, no email) — blocking contact creation
        // on email forced dummy emails into the DB. Portal invites already gate
        // on email separately (the channel falls back to WhatsApp/SMS).
        if (!name) {
            addToast('Please enter a name.', { type: 'info' });
            return;
        }
        // V3 (V-MATTER-5): email is the primary identity — refuse a save that
        // would mint a duplicate (the server fence enforces the same rule on
        // every creation path; this catches it with a useful message).
        if (duplicateCheck.emailMatch) {
            addToast(
                `A contact with this email already exists: "${duplicateCheck.emailMatch.name}". Select the existing contact instead of creating a duplicate.`,
                { type: 'error', duration: 8000 }
            );
            return;
        }
        
        // Structured-address fence: an LGA must belong to the selected state.
        // The dropdown enforces it, but imports / stale state are re-checked.
        const structuredAddress = collectStructuredAddress();
        if (structuredAddress.lga && !isLgaOfState(structuredAddress.state, structuredAddress.lga)) {
            addToast('The selected LGA does not belong to the selected state — please re-select it.', { type: 'error' });
            return;
        }
        // Blank fields + a legacy address = keep the original verbatim. Only a
        // deliberate edit replaces it; nothing is silently discarded.
        const hasAddressContent = hasStructuredAddressFields(structuredAddress);
        const nextAddress = hasAddressContent
            ? serializeStructuredAddress({
                  ...structuredAddress,
                  // Nigerian practice default: a partially filled address is
                  // completed with Nigeria unless another country was typed.
                  country: structuredAddress.country || DEFAULT_COUNTRY,
              })
            : legacyAddress;

        setIsSaving(true);
        try {
            let categoryName = contactCategories.find(c => c.id === category)?.name;
            
            // Handle fallback categories if they weren't in the DB
            if (!categoryName) {
                categoryName = category; // If it's a string from the fallback options
            }
            
            const finalIdNumber = contactType === ContactType.Company ? rcNumber : identificationNumber;

            // Role-aware KYC extras (brief §5.2): only non-empty structured
            // fields are persisted; ordinary contacts carry no kycDetails.
            const kycExtras: ContactKycDetails = {};
            for (const [k, v] of Object.entries(kyc)) {
                if (typeof v === 'string' && v.trim()) (kycExtras as any)[k] = v.trim();
            }

            // `location` rides the contact payload (untyped location arg until
            // convex codegen adds it to the contacts save mutation's validator).
            const contactData: Omit<Contact, 'id'> & { location?: StructuredLocation } = {
                firmId: coreState.firmDetails.id,
                name,
                email,
                phone,
                address: nextAddress,
                contactType,
                category: categoryName,
                // Department/Title (government officials) and other job-title
                // contexts now persist from the KYC grid via kyc.department.
                jobTitle: kyc.department?.trim() || jobTitle || undefined,
                companyName: contactType === ContactType.Individual ? companyName : undefined,
                website,
                notes,
                properties: isEditing ? (contactToEdit.properties || []) : [],
                identificationNumber: finalIdNumber,
                taxId,
                nextOfKin: contactType === ContactType.Individual ? nextOfKin : undefined,
                dateOfBirth: contactType === ContactType.Individual ? dateOfBirth : dateOfIncorporation,
                // Estate operational role (owner brief §2): one role on one
                // estate; clearing the role clears the estate binding and the
                // directory flag with it, so a stale role can never linger.
                operationalRole: operationalRole || undefined,
                operationalEstateId: operationalRole ? (operationalEstateId || undefined) : undefined,
                whatsappNumber: contactWhatsapp || undefined,
                // Structured schedule (brief §5.5) drives the live On-Duty /
                // Closed badge; dutyHours stays the human-readable rendering
                // the Residents' Portal directory already displays.
                dutySchedule: operationalRole ? dutySchedule : undefined,
                dutyHours: operationalRole ? (dutySummary || undefined) : undefined,
                showInResidentDirectory: operationalRole ? showInResidentDirectory : false,
                // Role-aware KYC extras + explicit property/facility
                // association (brief §5.2/§5.6). facilityPropertyId is a
                // directory/operations binding ONLY — it never grants app
                // access (authentication flows through verified users).
                kycDetails: Object.keys(kycExtras).length > 0 ? kycExtras : undefined,
                facilityPropertyId: !operationalRole && facilityPropertyId ? facilityPropertyId : undefined,
                location: location ?? undefined,
            };

            if (isEditing && contactToEdit) {
                await onUpdateContact({ ...contactToEdit, ...contactData }, false);
                onClose();
            } else {
                await onAddContact(contactData, false);
                // Note: onAddContact in ModalManager already transitions or closes the modal, so we do not call onClose() here.
            }
        } catch (error) {
            console.error("Failed to save contact:", error);
            addToast("Failed to save contact.", { type: 'error' });
        } finally {
            setIsSaving(false);
        }
    };

    const handleCreateNewCategory = async () => {
        if (!newCategoryName.trim()) return;
        setIsSavingCategory(true);
        try {
            const newCat = {
                firmId: coreState.firmDetails.id,
                name: newCategoryName.trim()
            };
            // addItem returns the ID or the object with ID
            const result = await dataHandlers.addItem('contactCategories', newCat, newCat.name);
            const newId = (result as any)?.id || result;
            if (newId) {
                setCategory(newId as string);
                setIsAddingCategory(false);
                setNewCategoryName('');
                addToast(`Category "${newCategoryName}" added successfully.`, { type: 'success' });
            }
        } catch (e) {
            addToast("Failed to add category.", { type: 'error' });
        } finally {
            setIsSavingCategory(false);
        }
    };

    // inputModern is now imported at top level
    const commonInputClass = inputModern + " group-hover:ring-primary-300 dark:group-hover:ring-primary-800";
    const labelClass = "block text-xs font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 ml-0.5";
    const gridClass = isCompact ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2";

    // 2026-09-17 (repeat complaint fix — "the footer panel doesn't reach the
    // bottom of the modal"): restructured to the same pattern MatterForm uses
    // after its own footer fix (docs/worklog 2026-08 Task 9):
    //   - form: flex flex-col h-full — fills the modal/drawer body exactly
    //   - fields: flex-1 min-h-0 overflow-y-auto — the ONLY scroll container
    //   - footer: flex-shrink-0 sibling — always pinned to the bottom edge
    // The old layout was `flex flex-col gap-3 -m-2` + `sticky bottom-0`
    // footer + a pb-20 dead zone. The -m-2 only cancelled 8px of the modal
    // body's 12/20/24px padding (so the footer floated inset with gaps
    // below it — the objects the user kept seeing under Cancel/Create
    // Contact), and in the ALOA docked drawer (whose body has NO padding)
    // it pulled the form 8px outside the scroll box, clipping every edge.
    // Context-aware via isCompact: DockedModal (isCompact) body is unpadded
    // → the form supplies its own px/pt; ModalLayer's ModalShell body is
    // padded px-3 py-3 sm:px-6 sm:py-5 → exact negative margins cancel it.
    const bodyPadClass = isCompact ? 'px-4 sm:px-5 pt-4' : '-mt-3 sm:-mt-5';
    const footerPadClass = isCompact ? 'px-4 sm:px-5 pt-4' : '-mx-3 -mb-3 sm:-mx-6 sm:-mb-5 px-3 pt-3 sm:px-6 sm:pt-4';

    return (
        <form onSubmit={handleSubmit} className="flex flex-col h-full">
            {/* V3 (V-MATTER-5/16): live duplicate awareness. */}
            {(duplicateCheck.emailMatch || duplicateCheck.phoneMatches.length > 0 || duplicateCheck.nameMatches.length > 0) && (
                <div className="mb-3 space-y-1.5">
                    {duplicateCheck.emailMatch && (
                        <div className="p-2.5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
                            <strong>Same email as “{duplicateCheck.emailMatch.name}”.</strong> A contact with this email already exists — select the existing contact instead of creating a duplicate.
                        </div>
                    )}
                    {duplicateCheck.phoneMatches.length > 0 && (
                        <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg text-xs text-amber-800 dark:text-amber-300">
                            <strong>Shared phone number</strong> with {duplicateCheck.phoneMatches.map(c => c.name).join(', ')}. Different people can share a number — save only if this is really a different person.
                        </div>
                    )}
                    {duplicateCheck.nameMatches.length > 0 && (
                        <div className="p-2.5 bg-slate-50 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs text-slate-600 dark:text-zinc-400">
                            <strong>Same name</strong> as {duplicateCheck.nameMatches.map(c => c.name).join(', ')}. A matching name alone is not evidence of a duplicate — verify before saving (or merge from the contact's detail page).
                        </div>
                    )}
                </div>
            )}
            <div className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-2 sm:space-y-3 pb-4 ${bodyPadClass}`}>
                {/* Entity definition header */}
                <div className="p-3 sm:p-4 bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 shadow-sm space-y-3">
                    <div className="flex items-center gap-3 sm:gap-4 mb-2 px-1">
                        <div className="p-1.5 bg-primary-600 text-white rounded-lg shadow-sm ring-2 ring-primary-500/10">
                            <UserCircleIcon className="w-3.5 h-3.5" />
                        </div>
                        <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">General info</h3>
                        {/* Post-polish round (2026-12-16, owner spec §7): the
                            phone-book import is offered when ADDING *and when
                            EDITING* a contact — on edit it only fills fields
                            that are still empty, so nothing the user already
                            recorded is clobbered. */}
                        {pickerSupport.isSupported && (
                            <button
                                type="button"
                                onClick={handlePickContact}
                                className="ml-auto px-4 py-2 bg-primary-600 text-white text-3xs font-black uppercase tracking-wide-label rounded-lg shadow-md shadow-primary-600/25 hover:bg-primary-700 active:scale-95 transition-all flex items-center gap-2"
                            >
                                <PhoneIcon className="w-3.5 h-3.5" />
                                <span>Import from Device</span>
                            </button>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div className="space-y-2 group">
                            <label className={labelClass}>Type</label>
                            <div className="inline-flex gap-1 bg-slate-50 dark:bg-zinc-900/50 p-0.5 rounded-lg ring-1 ring-slate-200 dark:ring-zinc-700">
                                <button type="button" onClick={() => setContactType(ContactType.Individual)} className={`px-2.5 py-1 text-3xs font-black uppercase tracking-widest rounded-md transition-all ${contactType === ContactType.Individual ? 'bg-white dark:bg-zinc-800 text-primary-600 dark:text-primary-300 shadow-sm ring-1 ring-slate-100 dark:ring-zinc-700' : 'text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 dark:hover:text-zinc-400'}`}>Individual</button>
                                <button type="button" onClick={() => setContactType(ContactType.Company)} className={`px-2.5 py-1 text-3xs font-black uppercase tracking-widest rounded-md transition-all ${contactType === ContactType.Company ? 'bg-white dark:bg-zinc-800 text-primary-600 dark:text-primary-300 shadow-sm ring-1 ring-slate-100 dark:ring-zinc-700' : 'text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 dark:hover:text-zinc-400'}`}>Corporate</button>
                            </div>
                        </div>
                        <div className="space-y-2 group">
                            <div className="flex justify-between items-center px-1">
                                <label htmlFor="contactCategory" className={labelClass}>Category</label>
                                {!isAddingCategory && (
                                    <button 
                                        type="button" 
                                        onClick={() => setIsAddingCategory(true)}
                                        className="text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline mb-1.5"
                                    >
                                        + Add New
                                    </button>
                                )}
                            </div>
                            
                            {isAddingCategory ? (
                                <div className="flex gap-2">
                                    <input autoComplete="off" data-lpignore="true" 
                                        type="text" 
                                        value={newCategoryName}
                                        onChange={e => setNewCategoryName(e.target.value)}
                                        placeholder="Category Name"
                                        className={`${commonInputClass} flex-grow`}
                                        autoFocus
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleCreateNewCategory();
                                            }
                                            if (e.key === 'Escape') setIsAddingCategory(false);
                                        }}
                                    />
                                    <button 
                                        type="button"
                                        onClick={handleCreateNewCategory}
                                        disabled={isSavingCategory || !newCategoryName.trim()}
                                        className="px-4 py-2 bg-primary-600 text-white rounded-lg text-xs font-bold hover:bg-primary-700 disabled:opacity-50"
                                    >
                                        {isSavingCategory ? '...' : 'Save'}
                                    </button>
                                    <button 
                                        type="button"
                                        onClick={() => setIsAddingCategory(false)}
                                        className="p-2 text-slate-400 hover:text-rose-500 transition-colors"
                                    >
                                        <XIcon className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                /* 2026-12-16 (brief §5.1): PRIMARY CATEGORIES UPFRONT
                                    + "Others" expansion — Landlord, Facility Manager,
                                    Tenant, Vendor, Agent sit upfront on property
                                    firms (Client / Lawyer / Opposing Counsel /
                                    Witness on Vega); specialised categories
                                    (Government Official / Agency, Guarantor, Next
                                    of Kin, External Counsel / Inspector, …) and
                                    firm-created categories are revealed on demand
                                    under Others. The old single <select> dumped
                                    every category — primary or specialised — into
                                    one undifferentiated dropdown. */
                                <div className="space-y-1.5">
                                    <div className="flex flex-wrap gap-1.5">
                                        {categoryPicker.primaries.map(rc => (
                                            <Button
                                                key={rc.key}
                                                variant="bare"
                                                onClick={() => { setCategory(rc.value); setShowOthersMenu(false); }}
                                                className={`px-3 py-1.5 text-2xs font-bold rounded-full border-2 transition-all ${activeCategory?.key === rc.key ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-500'}`}
                                            >
                                                {rc.label}
                                            </Button>
                                        ))}
                                        <div className="relative">
                                            <Button
                                                variant="bare"
                                                onClick={() => setShowOthersMenu(v => !v)}
                                                aria-expanded={showOthersMenu}
                                                className={`px-3 py-1.5 text-2xs font-bold rounded-full border-2 transition-all inline-flex items-center gap-1 ${isOtherActive ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-500'}`}
                                            >
                                                {isOtherActive && activeCategory ? activeCategory.label : 'Others'}
                                                <ChevronDownIcon className={`w-3 h-3 transition-transform ${showOthersMenu ? 'rotate-180' : ''}`} />
                                            </Button>
                                            {showOthersMenu && (
                                                <div className="absolute left-0 top-full mt-1 w-72 max-h-60 overflow-y-auto custom-scrollbar rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 shadow-xl z-20 p-1.5">
                                                    {categoryPicker.others.length === 0 && (
                                                        <p className="text-2xs text-slate-400 px-2.5 py-2">No additional categories — use + Add New.</p>
                                                    )}
                                                    {categoryPicker.others.map(rc => (
                                                        <Button
                                                            key={`${rc.key}-${rc.value}`}
                                                            variant="bare"
                                                            onClick={() => { setCategory(rc.value); setShowOthersMenu(false); }}
                                                            className={`w-full text-left justify-start px-2.5 py-2 text-2xs font-semibold rounded-lg transition-colors ${activeCategory?.value === rc.value ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'}`}
                                                        >
                                                            {rc.label}
                                                        </Button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    {getCategoryHint(activeCategory?.key ?? null) && (
                                        <p className="text-2xs text-slate-400 dark:text-zinc-500 ml-1 leading-snug">{getCategoryHint(activeCategory?.key ?? null)}</p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                        <div className="space-y-2 group">
                            <label htmlFor="contactName" className={labelClass}>{contactType === ContactType.Company ? 'Company Name' : 'Full Name'}</label>
                            <input autoComplete="off" data-lpignore="true"  type="text" id="contactName" value={name} onChange={e => setName(e.target.value)} className={commonInputClass} placeholder={contactType === ContactType.Individual ? "e.g. Adewale Olanrewaju" : "e.g. Zenith Legal Holdings"} required autoFocus />
                        </div>
                        <div className="space-y-2 group">
                            <label htmlFor="contactEmail" className={labelClass}>Email Address</label>
                            <div className="relative">
                                <MailIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                                <input autoComplete="off" data-lpignore="true"  type="email" id="contactEmail" value={email} onChange={e => setEmail(e.target.value)} className={`${commonInputClass} pl-11`} placeholder="name@domain.com (optional)" />
                            </div>
                        </div>
                    </div>

                    <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                        <div className="space-y-2 group">
                            <label htmlFor="contactPhone" className={labelClass}>Phone</label>
                            <div className="relative">
                                <PhoneIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                                <input autoComplete="off" data-lpignore="true"  type="tel" id="contactPhone" value={phone} onChange={e => setPhone(e.target.value)} className={`${commonInputClass} pl-11`} placeholder="+234..." />
                            </div>
                        </div>
                        <div className="space-y-2 group">
                            <label htmlFor="contactWebsite" className={labelClass}>Website</label>
                            <div className="relative">
                                <GlobeIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                                <input autoComplete="off" data-lpignore="true"  type="url" id="contactWebsite" value={website} onChange={e => setWebsite(e.target.value)} className={`${commonInputClass} pl-11`} placeholder="https://..." />
                            </div>
                        </div>
                    </div>

                    <div className="space-y-2 group">
                        <div className="flex items-center gap-2">
                            <MapPinIcon className="w-3.5 h-3.5 text-slate-400" />
                            <span className={labelClass}>Address</span>
                        </div>
                        {legacyAddress && (
                            <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg text-xs text-amber-800 dark:text-amber-300">
                                <span className="font-bold">Existing address on record:</span>{' '}
                                <span className="whitespace-pre-wrap">{addressDisplayLines(legacyAddress)}</span>
                                <span className="block mt-1 text-amber-700/80 dark:text-amber-400/80">
                                    Fill the fields below to replace it. Leaving every field empty keeps this original address unchanged.
                                </span>
                            </div>
                        )}
                        <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                            <div className={`space-y-2 group ${isCompact ? '' : 'md:col-span-2'}`}>
                                <label htmlFor="contactStreet" className={labelClass}>Street address</label>
                                <input autoComplete="off" data-lpignore="true" type="text" id="contactStreet" value={streetAddress} onChange={e => setStreetAddress(e.target.value)} className={commonInputClass} placeholder="e.g. 12 Marina Road, Plot 10 Block A" />
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactArea" className={labelClass}>Estate / Area / District</label>
                                <input autoComplete="off" data-lpignore="true" type="text" id="contactArea" value={areaDistrict} onChange={e => setAreaDistrict(e.target.value)} className={commonInputClass} placeholder="e.g. Ikoyi, GRA" />
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactCity" className={labelClass}>City / Town</label>
                                <input autoComplete="off" data-lpignore="true" type="text" id="contactCity" value={cityTown} onChange={e => setCityTown(e.target.value)} className={commonInputClass} placeholder="e.g. Lagos" />
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactState" className={labelClass}>State</label>
                                <select id="contactState" value={addressState} onChange={e => handleAddressStateChange(e.target.value)} className={commonInputClass}>
                                    <option value="">Select state</option>
                                    {NIGERIAN_STATE_OPTIONS.map(state => (
                                        <option key={state.value} value={state.value}>{state.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactLga" className={labelClass}>LGA</label>
                                <select
                                    id="contactLga"
                                    value={addressLga}
                                    onChange={e => setAddressLga(e.target.value)}
                                    disabled={!addressState}
                                    className={`${commonInputClass} ${!addressState ? 'opacity-60 cursor-not-allowed' : ''}`}
                                >
                                    <option value="">{addressState ? 'Select LGA (optional)' : 'Select a state first'}</option>
                                    {lgasForState(addressState).map(lga => (
                                        <option key={lga} value={lga}>{lga}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactPostalCode" className={labelClass}>Postal code <span className="font-medium text-slate-400">(optional)</span></label>
                                <input autoComplete="off" data-lpignore="true" type="text" id="contactPostalCode" value={postalCode} onChange={e => setPostalCode(e.target.value)} className={commonInputClass} placeholder="e.g. 100001" />
                            </div>
                            <div className="space-y-2 group">
                                <label htmlFor="contactCountry" className={labelClass}>Country</label>
                                <input autoComplete="off" data-lpignore="true" type="text" id="contactCountry" value={addressCountry} onChange={e => setAddressCountry(e.target.value)} className={commonInputClass} placeholder="Nigeria" />
                            </div>
                        </div>
                        <p className="text-2xs text-slate-400 dark:text-zinc-500 ml-1 leading-snug">
                            Select a state to load its LGAs. Changing the state clears an LGA that does not belong to it.
                        </p>
                        {/* Structured Nigerian location — governed directory search
                            + State→Area→Locality + suggestion path. Sits BELOW the
                            structured fields above; selecting here never edits the
                            address fields. */}
                        <NigeriaLocationPicker
                            value={location}
                            onChange={setLocation}
                            sessionToken={bearerToken || ''}
                            compact
                        />
                    </div>
                </div>

                {/* Additional Detail Sections */}
                <div className="px-0 sm:px-1">
                    <Accordion type="single" className="space-y-2 sm:space-y-3">
                        <AccordionItem value="kyc_details" className="bg-slate-50/50 dark:bg-zinc-800/30 border border-slate-100 dark:border-zinc-700/50 rounded-lg overflow-hidden transition-all duration-300">
                            <AccordionTrigger className="px-4 sm:px-8 py-3 sm:py-5 hover:no-underline hover:bg-slate-100/50 dark:hover:bg-zinc-800/50 transition-colors">
                                <div className="flex items-center gap-3 sm:gap-4">
                                    <div className="p-1.5 bg-emerald-600 text-white rounded-lg shadow-sm ring-2 ring-emerald-500/10">
                                        <ShieldCheckIcon className="w-4 h-4" />
                                    </div>
                                    <div className="text-left">
                                        <h3 className="text-sm sm:text-base font-black text-slate-800 dark:text-white tracking-tight">Compliance & KYC</h3>
                                    </div>
                                </div>
                            </AccordionTrigger>
                            <AccordionContent className="px-4 sm:px-8 pb-4 sm:pb-8 pt-2">
                                {/* 2026-12-16 (brief §5.2): ROLE- & ENTITY-AWARE KYC —
                                    only the compliance fields relevant to the selected
                                    category (+ individual vs corporate entity) render.
                                    No blanket fields: tenants/guarantors get ID +
                                    occupation + guarantor + emergency contact; landlords
                                    get title verification + remittance details; vendors
                                    get trade/settlement/SLA (never personal DOB/NIN on a
                                    company); FMs/agents get agency certification only;
                                    government officials get ministry/department ONLY —
                                    never personal DOB or NIN. Ordinary contacts show a
                                    quiet "nothing needed" hint instead of empty fields. */}
                                {kycFields === null ? (
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                        No compliance fields needed for this category — add anything specific in Notes below.
                                    </p>
                                ) : kycFields.length === 0 ? (
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                        No compliance fields needed for this entity type.
                                    </p>
                                ) : (
                                    <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
                                        {kycFields.map(f => (
                                            <div key={f.id} className={`space-y-2 group ${f.wide ? 'md:col-span-2' : ''}`}>
                                                <label className={labelClass}>{f.label}</label>
                                                <Input
                                                    styleVariant="modern"
                                                    inputClassName="group-hover:ring-primary-300 dark:group-hover:ring-primary-800"
                                                    type={f.type === 'date' ? 'date' : f.type === 'tel' ? 'tel' : 'text'}
                                                    value={kycFieldValue(f.id)}
                                                    onChange={e => kycFieldSetter(f.id, e.target.value)}
                                                    placeholder={f.placeholder}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </AccordionContent>
                        </AccordionItem>

                        {/* Property Portfolio — only shown for firms with property features
                            (Atrium + Komplete). Previously this was shown to ALL firms including
                            Vega-only law firms, where it was meaningless. */}
                        {hasPropertyFeatures && (
                        <AccordionItem value="properties" className="bg-slate-50/50 dark:bg-zinc-800/30 border border-slate-100 dark:border-zinc-700/50 rounded-lg overflow-hidden transition-all duration-300">
                            <AccordionTrigger className="px-4 sm:px-8 py-3 sm:py-5 hover:no-underline hover:bg-slate-100/50 dark:hover:bg-zinc-800/50 transition-colors">
                                <div className="flex items-center gap-3 sm:gap-4">
                                    <div className="p-2 sm:p-2.5 bg-amber-600 text-white rounded-lg sm:rounded-2xl shadow-sm ring-2 sm:ring-4 ring-amber-500/10">
                                        <OfficeBuildingIcon className="w-4 h-4" />
                                    </div>
                                    <div className="text-left">
                                        <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">Property portfolio</h3>
                                    </div>
                                </div>
                            </AccordionTrigger>
                            <AccordionContent className="px-4 sm:px-8 pb-4 sm:pb-8 pt-2">
                                {!isEditing ? (
                                    <div className="text-center py-8 sm:py-12 bg-white/50 dark:bg-zinc-900/50 rounded-lg sm:rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-700">
                                        <OfficeBuildingIcon className="w-10 h-10 sm:w-12 sm:h-12 text-slate-300 mx-auto mb-3 sm:mb-4 opacity-50" />
                                        <p className="text-2xs text-slate-400 font-extrabold uppercase tracking-wide-label mb-2 px-4 sm:px-6">Portfolio management requires a saved contact</p>
                                        <p className="text-2xs text-slate-500 mb-4 sm:mb-6 px-4 sm:px-8">Save this contact first to enable property registration.</p>
                                        <button type="button" disabled className="inline-flex items-center gap-2 sm:gap-3 text-xs font-semibold bg-slate-200 dark:bg-zinc-700 text-slate-400 px-6 sm:px-8 py-2.5 sm:py-3 rounded-lg sm:rounded-2xl cursor-not-allowed">
                                            <PlusIcon className="w-4 h-4" /> Register New Property
                                        </button>
                                    </div>
                                ) : (
                                    <div className="space-y-4 sm:space-y-6">
                                        <div className="flex justify-between items-center px-2">
                                            <span className="text-2xs font-black text-slate-400 uppercase tracking-widest">Property Portfolio</span>
                                            <button type="button" onClick={handleAddProperty} className="text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline">+ Register New Property</button>
                                        </div>

                                        {(contactToEdit.properties || []).length > 0 ? (
                                            <div className="grid grid-cols-1 gap-3">
                                                {(contactToEdit.properties || []).map((prop) => (
                                                    <div key={prop.id} onClick={() => { onClose(); navigateTo('propertyDetail', prop.id); }} className="group p-4 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm hover:border-primary-300 dark:hover:border-primary-800 transition-all cursor-pointer flex items-center justify-between">
                                                        <div className="flex items-center gap-4">
                                                            <div className="p-2 bg-slate-50 dark:bg-zinc-800 rounded-lg text-slate-400 group-hover:text-primary-500 group-hover:bg-primary-50 dark:hover:bg-primary-900/30 dark:group-hover:bg-primary-900/20 transition-colors">
                                                                <OfficeBuildingIcon className="w-5 h-5" />
                                                            </div>
                                                            <div>
                                                                <p className="text-sm font-bold text-slate-700 dark:text-zinc-200 line-clamp-1">{prop.address}</p>
                                                                <p className="text-2xs font-medium text-slate-500 dark:text-zinc-500 uppercase tracking-wider">{prop.category} • {prop.status}</p>
                                                            </div>
                                                        </div>
                                                        <ChevronRightIcon className="w-4 h-4 text-slate-300 group-hover:text-primary-400 group-hover:translate-x-1 transition-all" />
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="text-center py-6 sm:py-10 bg-slate-50/50 dark:bg-zinc-900/50 rounded-lg sm:rounded-2xl border-2 border-dashed border-slate-200 dark:border-zinc-700">
                                                <p className="text-xs text-slate-400 font-bold mb-3 sm:mb-4">No properties registered yet</p>
                                                <button type="button" onClick={handleAddProperty} className="text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline">+ Map First Property</button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </AccordionContent>
                        </AccordionItem>
                        )}

                        {/* ─── Estate operations role (owner brief §2, 2026-12-16;
                                brief §5.3/§5.4/§5.5/§5.6 polish) ────────────────
                                CONDITIONAL VISIBILITY: never auto-shown for a
                                Landlord or ordinary contact — only operational
                                categories (FM / caretaker / PM-like), contacts
                                that already hold a role, or an explicit toggle.
                                Carries the structured duty schedule (live
                                On-Duty/Closed badge, Africa/Lagos), the
                                empty-estate escape (+ Create Estate inline),
                                and the contact-vs-account auth separation. */}
                        {hasPropertyFeatures && showEstateOps && (
                        <AccordionItem value="estate-role" className="bg-slate-50/50 dark:bg-zinc-800/30 border border-slate-100 dark:border-zinc-700/50 rounded-lg overflow-hidden transition-all duration-300">
                            <AccordionTrigger className="px-4 sm:px-8 py-3 sm:py-5 hover:no-underline hover:bg-slate-100/50 dark:hover:bg-zinc-800/50 transition-colors">
                                <div className="flex items-center gap-3 sm:gap-4">
                                    <div className="p-2 sm:p-2.5 bg-emerald-600 text-white rounded-lg sm:rounded-2xl shadow-sm ring-2 sm:ring-4 ring-emerald-500/10">
                                        <ShieldCheckIcon className="w-4 h-4" />
                                    </div>
                                    <div className="text-left">
                                        <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">Estate operations role</h3>
                                    </div>
                                    {/* LIVE STATUS (brief §5.5): On Duty / Closed badge,
                                        computed from the structured schedule against the
                                        Africa/Lagos clock (refreshes every minute). */}
                                    {operationalRole && (
                                        <span className={`ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-2xs font-black uppercase tracking-widest border flex-shrink-0 ${dutySchedule.alwaysOn || onDutyNow ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 border-slate-200 dark:border-zinc-700'}`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${dutySchedule.alwaysOn || onDutyNow ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                            {dutySchedule.alwaysOn ? 'On duty · 24/7' : onDutyNow ? 'On duty now' : 'Closed · Off duty'}
                                        </span>
                                    )}
                                </div>
                            </AccordionTrigger>
                            <AccordionContent className="px-4 sm:px-8 pb-4 sm:pb-8 pt-2">
                                <div className="space-y-4">
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                        Give this contact a duty on one estate. Internal staff see them on the Estate Operations
                                        page for call-outs and escalations; residents see them in their portal's Estate
                                        Directory only when the switch below is on. Notes and everything else on this record
                                        stay internal — the directory publishes the role block only.
                                    </p>

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <Select
                                            label="Operational role"
                                            value={operationalRole}
                                            onChange={(e) => setOperationalRole(e.target.value as EstateOperationalRole | '')}
                                            options={[
                                                { value: '', label: 'None — ordinary contact' },
                                                { value: 'pm', label: 'Property Manager (PM)' },
                                                { value: 'fm', label: 'Facilities Manager (FM)' },
                                                { value: 'cso', label: 'Chief Security Officer (CSO)' },
                                                { value: 'gatehouse', label: 'Gatehouse' },
                                                { value: 'maintenance', label: 'Maintenance Lead' },
                                            ]}
                                            styleVariant="modern"
                                        />
                                        {operationalRole && allEstateOptions.length > 0 && (
                                            <Select
                                                label="Estate"
                                                value={operationalEstateId}
                                                onChange={(e) => setOperationalEstateId(e.target.value)}
                                                placeholder="— choose the estate —"
                                                options={allEstateOptions}
                                                styleVariant="modern"
                                            />
                                        )}
                                    </div>

                                    {/* EMPTY ESTATE STATE (brief §5.4): never dead-end
                                        the user on "— choose the estate —" when no
                                        estate exists yet — explain, allow saving with a
                                        pending/unassigned link, and offer a quick inline
                                        + Create Estate. */}
                                    {operationalRole && allEstateOptions.length === 0 && (
                                        <div className="rounded-md border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-900/20 p-3 space-y-2">
                                            <p className="text-xs font-bold text-amber-800 dark:text-amber-300">No estate exists yet</p>
                                            <p className="text-2xs text-amber-700 dark:text-amber-400 leading-relaxed">
                                                You haven't created a property or estate in this workspace yet. Save this contact
                                                with the role unassigned and link the estate once it's created — or create one right here.
                                            </p>
                                            <Button
                                                variant="bare"
                                                onClick={() => setInlineEstateOpen(v => !v)}
                                                className="inline-flex items-center gap-1 text-2xs font-black text-primary-600 dark:text-primary-300 uppercase tracking-widest hover:underline"
                                            >
                                                <PlusIcon className="w-3 h-3" /> {inlineEstateOpen ? 'Hide estate form' : 'Create Estate'}
                                            </Button>
                                            {inlineEstateOpen && (
                                                <div className="space-y-2 pt-1">
                                                    <Input
                                                        styleVariant="modern"
                                                        label="Estate name"
                                                        type="text"
                                                        value={inlineEstateName}
                                                        onChange={(e) => setInlineEstateName(e.target.value)}
                                                        placeholder="e.g. Victoria Garden Court"
                                                    />
                                                    <Input
                                                        styleVariant="modern"
                                                        label="Address (optional)"
                                                        type="text"
                                                        value={inlineEstateAddress}
                                                        onChange={(e) => setInlineEstateAddress(e.target.value)}
                                                        placeholder="Street / area / city"
                                                    />
                                                    <Button
                                                        variant="primary"
                                                        loading={isCreatingEstate}
                                                        disabled={!inlineEstateName.trim()}
                                                        onClick={handleInlineCreateEstate}
                                                        className="px-3 py-2 text-2xs font-black uppercase tracking-widest"
                                                    >
                                                        Create Estate
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {operationalRole && (
                                        <>
                                            {/* STRUCTURED DUTY SCHEDULE (brief §5.5): day chips
                                                + start/end time selectors (defaults 8:00 AM –
                                                6:00 PM) + an explicit 24/7 emergencies toggle.
                                                The free-text "Duty hours" input is gone — the
                                                schedule renders the readable dutyHours string
                                                the directory shows, and drives the live badge. */}
                                            <div className="rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 space-y-3">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">Duty days &amp; hours</p>
                                                    <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-2xs font-black uppercase tracking-widest border ${dutySchedule.alwaysOn || onDutyNow ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 border-slate-200 dark:border-zinc-700'}`}>
                                                        <span className={`w-1.5 h-1.5 rounded-full ${dutySchedule.alwaysOn || onDutyNow ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                                        {dutySchedule.alwaysOn ? 'On duty · 24/7' : onDutyNow ? 'On duty now' : 'Closed · Off duty'}
                                                    </span>
                                                </div>
                                                {legacyDutyHours && (
                                                    <p className="text-2xs text-amber-700 dark:text-amber-400 leading-relaxed">
                                                        Previous availability note: &ldquo;{legacyDutyHours}&rdquo; — pick the schedule below to replace it.
                                                    </p>
                                                )}
                                                {!dutySchedule.alwaysOn && (
                                                    <>
                                                        <div className="flex flex-wrap gap-1.5">
                                                            {DUTY_DAY_OPTIONS.map(d => {
                                                                const active = dutySchedule.days.includes(d.value);
                                                                return (
                                                                    <Button
                                                                        key={d.value}
                                                                        variant="bare"
                                                                        onClick={() => setDutySchedule(s => ({
                                                                            ...s,
                                                                            days: active ? s.days.filter(x => x !== d.value) : [...s.days, d.value],
                                                                        }))}
                                                                        className={`px-2.5 py-1 text-2xs font-bold rounded-full border-2 transition-all ${active ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-slate-300'}`}
                                                                    >
                                                                        {d.label}
                                                                    </Button>
                                                                );
                                                            })}
                                                        </div>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                            <Select
                                                                label="Duty starts"
                                                                value={String(dutySchedule.startMinutes)}
                                                                onChange={(e) => setDutySchedule(s => ({ ...s, startMinutes: Number(e.target.value) }))}
                                                                options={TIME_OPTIONS.map(t => ({ value: String(t.value), label: t.label }))}
                                                                styleVariant="modern"
                                                            />
                                                            <Select
                                                                label="Duty ends"
                                                                value={String(dutySchedule.endMinutes)}
                                                                onChange={(e) => setDutySchedule(s => ({ ...s, endMinutes: Number(e.target.value) }))}
                                                                options={TIME_OPTIONS.map(t => ({ value: String(t.value), label: t.label }))}
                                                                styleVariant="modern"
                                                            />
                                                        </div>
                                                    </>
                                                )}
                                                <div className="flex items-center justify-between gap-3">
                                                    <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300">24/7 emergencies — reachable around the clock</span>
                                                    <ToggleSwitch
                                                        checked={dutySchedule.alwaysOn}
                                                        onChange={(v) => setDutySchedule(s => ({ ...s, alwaysOn: v }))}
                                                        label="24/7 emergencies — reachable around the clock"
                                                    />
                                                </div>
                                                <p className="text-2xs text-slate-400 dark:text-zinc-500 leading-snug">
                                                    {dutySummary || 'Pick duty days and hours — this availability shows to residents.'} · Lagos time
                                                </p>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                <Input
                                                    label="WhatsApp number"
                                                    type="tel"
                                                    value={contactWhatsapp}
                                                    onChange={(e) => setContactWhatsapp(e.target.value)}
                                                    placeholder="0803 000 0000"
                                                    styleVariant="modern"
                                                />
                                            </div>

                                            {/* AUTH SEPARATION (brief §5.6): a contact card is
                                                NOT an account. Facility/workspace privileges
                                                only exist when linked to a verified user. */}
                                            <p className="text-2xs text-slate-500 dark:text-zinc-400 leading-relaxed flex gap-1.5">
                                                <InfoIcon className="w-3 h-3 mt-0.5 flex-shrink-0 text-slate-400" />
                                                <span>
                                                    Saving this contact <strong>never creates an app login or grants workspace access</strong> —
                                                    contact records and authenticated accounts stay strictly separate. Facility/workspace
                                                    privileges apply only when this person is linked to an already signed-up, verified
                                                    workspace user (invite them from <strong>Settings → Team</strong>, then link from their profile).
                                                </span>
                                            </p>

                                            <div className="flex items-start justify-between gap-3 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3">
                                                <div className="min-w-0">
                                                    <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">Show in the Residents' Portal Estate Directory</p>
                                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                                                        Residents see this name, role, phone, WhatsApp, email and duty hours — one tap
                                                        to call or message. Turn off to keep the role internal only.
                                                    </p>
                                                </div>
                                                <ToggleSwitch
                                                    checked={showInResidentDirectory}
                                                    onChange={setShowInResidentDirectory}
                                                    label="Show in the Residents' Portal Estate Directory"
                                                />
                                            </div>
                                        </>
                                    )}
                                </div>
                            </AccordionContent>
                        </AccordionItem>
                        )}

                        {/* ─── Landlord property association (brief §5.6) ─────────
                            NOT the estate-operations-role section — a lightweight
                            binding of "Landlord FOR THIS property" vs external/
                            general, so the landlord appears properly in that
                            property's operations and directory. Still never an
                            app account. */}
                        {hasPropertyFeatures && showLandlordAssociation && (
                        <AccordionItem value="property-association" className="bg-slate-50/50 dark:bg-zinc-800/30 border border-slate-100 dark:border-zinc-700/50 rounded-lg overflow-hidden transition-all duration-300">
                            <AccordionTrigger className="px-4 sm:px-8 py-3 sm:py-5 hover:no-underline hover:bg-slate-100/50 dark:hover:bg-zinc-800/50 transition-colors">
                                <div className="flex items-center gap-3 sm:gap-4">
                                    <div className="p-2 sm:p-2.5 bg-amber-600 text-white rounded-lg sm:rounded-2xl shadow-sm ring-2 sm:ring-4 ring-amber-500/10">
                                        <BuildingIcon className="w-4 h-4" />
                                    </div>
                                    <div className="text-left">
                                        <h3 className="text-sm font-black text-slate-800 dark:text-white tracking-tight">Property association</h3>
                                    </div>
                                </div>
                            </AccordionTrigger>
                            <AccordionContent className="px-4 sm:px-8 pb-4 sm:pb-8 pt-2">
                                <div className="space-y-3">
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                        Mark which property this landlord is attached to — they then appear in that property's
                                        operations and directory context as its owner. Leave it as <strong>General / external</strong>
                                        if the landlord is not tied to one specific property.
                                    </p>
                                    <Select
                                        label="Property association"
                                        value={facilityPropertyId}
                                        onChange={(e) => setFacilityPropertyId(e.target.value)}
                                        placeholder="General / external (not estate-specific)"
                                        options={allEstateOptions}
                                        styleVariant="modern"
                                    />
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 leading-relaxed flex gap-1.5">
                                        <InfoIcon className="w-3 h-3 mt-0.5 flex-shrink-0 text-slate-400" />
                                        <span>
                                            This is a directory and operations link only — it <strong>never creates an app login</strong>.
                                            The landlord accesses the Residents' Portal only through their own invited, verified account.
                                        </span>
                                    </p>
                                </div>
                            </AccordionContent>
                        </AccordionItem>
                        )}

                        {/* QUIET EXPLICIT TOGGLE (brief §5.3): any contact can still be
                            marked as estate operations staff on demand — but the section
                            itself stays out of the way for Landlord / ordinary contacts. */}
                        {hasPropertyFeatures && !showEstateOps && !showLandlordAssociation && (
                            <div className="px-1 py-1">
                                <Button
                                    variant="bare"
                                    onClick={() => setShowEstateOpsToggle(true)}
                                    className="text-2xs font-black text-slate-400 hover:text-primary-600 dark:hover:text-primary-300 uppercase tracking-widest transition-colors inline-flex items-center gap-1"
                                >
                                    <PlusIcon className="w-3 h-3" /> Mark as estate operations staff
                                </Button>
                            </div>
                        )}
                    </Accordion>
                </div>
            </div>

            <div className={`flex-shrink-0 z-20 pb-safe-extra bg-white dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 shadow-[0_-4px_12px_-4px_rgba(0,0,0,0.1)] flex flex-wrap-reverse sm:justify-end gap-2 sm:gap-3 ${footerPadClass}`}>
                <button type="button" onClick={onClose} disabled={isSaving} className="flex-1 sm:flex-none px-6 sm:px-10 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-xs font-semibold rounded-lg sm:rounded-2xl hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2 disabled:opacity-55">
                    <XIcon className="w-4 h-4" /> Cancel
                </button>
                <button type="submit" disabled={isSaving} className="flex-1 sm:flex-none px-8 sm:px-12 py-2.5 bg-primary-600 text-white text-xs font-semibold rounded-lg sm:rounded-2xl shadow-2xl shadow-primary-500/30 hover:bg-primary-700 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-55">
                    <SaveIcon className="w-4 h-4" /> {isSaving ? 'Saving...' : (isEditing ? 'Save Changes' : 'Create Contact')}
                </button>
            </div>
        </form>
    );
};

export default ContactForm;
