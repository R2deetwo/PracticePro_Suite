/**
 * ContactImportModal — CSV / vCard / native contact import, rebuilt.
 *
 * FIVE-STEP FLOW (owner brief):
 *   1. FILE SELECT — .csv/.vcf (plus 'Download CSV template'), and on native
 *      builds 'Pick from phone contacts' (USER-driven pickContact — never a
 *      bulk address-book read; permission is requested only on tap).
 *   2. COLUMN MAPPING — parseCsvContacts + autoMapColumns with per-field
 *      override Selects (vCard skips this — drafts come pre-structured).
 *   3. DUPLICATE REVIEW — detectDuplicates against the firm's existing
 *      contacts; duplicates DEFAULT TO SKIP, never auto-overwrite.
 *   4. CONFIRM — rows are created sequentially through the SAME
 *      addItem('contacts', …) path ContactForm uses (createItem), failures
 *      collected without aborting the batch.
 *   5. REPORT — buildImportReport + the collected issues, then close.
 *
 * Nigerian phone numbers keep their ORIGINAL text as the stored phone and
 * carry the normalised E.164 alongside (contactsImport contract) — the
 * originals are never rewritten by an import.
 *
 * All parsing/mapping/dedupe logic lives in src/utils/contactsImport.ts.
 */

import React, { useState, useMemo, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Contact, ContactType } from '../../types';
import { useUI } from '../../contexts/UIContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { canUseNativeContacts } from '../../utils/capacitor';
import { normaliseNgPhone } from '../../utils/ngPhone';
import {
    parseCsvContacts,
    parseVCardContacts,
    autoMapColumns,
    mapRowsToDrafts,
    detectDuplicates,
    buildImportReport,
    CONTACTS_CSV_TEMPLATE,
    type ContactDraft,
} from '../../utils/contactsImport';
import { Button, Input, Select, Badge } from '../ui';
import {
    Upload,
    Download,
    Smartphone,
    FileSpreadsheet,
    AlertTriangle,
    CheckCircle2,
    Loader2,
    X,
    ChevronLeft,
    Users,
} from 'lucide-react';

export interface ContactImportModalProps {
    open: boolean;
    onClose(): void;
    /** The firm's current contacts — the duplicate-review reference set. */
    existingContacts: Contact[];
    /** Fired after a successful import (before close) so the list refreshes. */
    onCompleted?(): void;
}

type ImportStep = 'select' | 'map' | 'duplicates' | 'report';

/** Target fields a source column can map onto (contactsImport contract). */
const TARGET_FIELDS: Array<{ key: string; label: string; required?: boolean }> = [
    { key: 'fullName', label: 'Full name', required: true },
    { key: 'firstName', label: 'First name' },
    { key: 'lastName', label: 'Last name' },
    { key: 'organization', label: 'Organisation' },
    { key: 'title', label: 'Job title' },
    { key: 'emails', label: 'Email' },
    { key: 'phones', label: 'Phone' },
    { key: 'address', label: 'Address' },
    { key: 'note', label: 'Notes' },
    { key: 'url', label: 'Website' },
];

/**
 * autoMapColumns' direction is target→header by contract; if an implementation
 * ever returns header→target (values are target names), invert it here so the
 * override Selects always display target→header.
 */
function normalizeAutoMap(auto: Record<string, string>): Record<string, string> {
    const entries = Object.entries(auto || {});
    if (entries.length === 0) return {};
    const valuesAreTargets = entries.every(([, v]) => TARGET_FIELDS.some(f => f.key === v));
    if (!valuesAreTargets) return auto;
    const inverted: Record<string, string> = {};
    for (const [header, target] of entries) {
        if (TARGET_FIELDS.some(f => f.key === target) && !inverted[target]) inverted[target] = header;
    }
    return inverted;
}

/** Download `text` as a file (template + exports share this path). */
function downloadTextFile(text: string, filename: string, mime: string): void {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Map one native (Capacitor pickContact) payload onto the ContactDraft shape. */
function nativeContactToDraft(
    contact: import('@capacitor-community/contacts').ContactPayload,
    sourceRow: number
): ContactDraft {
    const issues: string[] = [];
    const nameParts = [contact.name?.given, contact.name?.middle, contact.name?.family].filter(Boolean) as string[];
    const fullName = (contact.name?.display || nameParts.join(' ') || contact.organization?.company || '').trim();
    const emails = (contact.emails || []).map(e => (e.address || '').trim()).filter(Boolean);
    const phones = (contact.phones || [])
        .map(p => ({ original: (p.number || '').trim(), normalized: normaliseNgPhone(p.number) }))
        .filter(p => p.original);
    const addr = contact.postalAddresses?.[0];
    const address = addr
        ? [addr.street, addr.neighborhood, addr.city, addr.region, addr.postcode, addr.country]
              .filter(Boolean)
              .join(', ')
        : undefined;
    if (!fullName) issues.push('No name on the selected contact card.');
    if (emails.length === 0 && phones.length === 0) issues.push('No phone or email on the selected contact card.');
    return {
        sourceRow,
        fullName,
        firstName: contact.name?.given || undefined,
        lastName: contact.name?.family || undefined,
        organization: contact.organization?.company || undefined,
        title: contact.organization?.jobTitle || undefined,
        emails,
        phones,
        address: address || undefined,
        note: contact.note || undefined,
        url: contact.urls?.[0] || undefined,
        issues,
    };
}

const STEP_LABELS: Array<{ id: ImportStep; label: string }> = [
    { id: 'select', label: 'File' },
    { id: 'map', label: 'Map columns' },
    { id: 'duplicates', label: 'Review duplicates' },
    { id: 'report', label: 'Report' },
];

export const ContactImportModal: React.FC<ContactImportModalProps> = ({
    open,
    onClose,
    existingContacts,
    onCompleted,
}) => {
    const { addToast } = useUI();
    const { coreState } = useCoreState();
    const { addItem } = useDataActions();
    const nativeAvailable = canUseNativeContacts();

    const [step, setStep] = useState<ImportStep>('select');
    const [fileName, setFileName] = useState('');
    const [headers, setHeaders] = useState<string[]>([]);
    const [rows, setRows] = useState<Record<string, string>[]>([]);
    const [mapping, setMapping] = useState<Record<string, string>>({});
    const [parseIssues, setParseIssues] = useState<string[]>([]);
    const [drafts, setDrafts] = useState<ContactDraft[]>([]);
    const [sourceLabel, setSourceLabel] = useState<'csv' | 'vcf' | 'native'>('csv');
    const [dupes, setDupes] = useState<Map<number, { matchOn: string; matchedName: string }>>(new Map());
    const [decisions, setDecisions] = useState<Record<number, 'create' | 'skip'>>({});
    const [creating, setCreating] = useState(false);
    const [created, setCreated] = useState(0);
    const [progressTotal, setProgressTotal] = useState(0);
    const [report, setReport] = useState<{ text: string; issues: string[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [nativeBusy, setNativeBusy] = useState(false);
    const nativeRowCounter = useRef(0);

    const firmId = coreState.firmDetails?.id || '';
    const categoryName =
        coreState.contactCategories.find(c => c.name === 'Client')?.name ||
        coreState.contactCategories[0]?.name ||
        'General';

    const reset = () => {
        setStep('select');
        setFileName('');
        setHeaders([]);
        setRows([]);
        setMapping({});
        setParseIssues([]);
        setDrafts([]);
        setDupes(new Map());
        setDecisions({});
        setCreating(false);
        setCreated(0);
        setProgressTotal(0);
        setReport(null);
        setError(null);
        setSourceLabel('csv');
    };

    const handleClose = () => {
        reset();
        onClose();
    };

    if (!open) return null;

    // ─── Step 1: file selection ───────────────────────────────────────────
    const handleFileSelected = async (file: File) => {
        setError(null);
        try {
            const text = await file.text();
            const isVcf = file.name.toLowerCase().endsWith('.vcf');
            setFileName(file.name);
            if (isVcf) {
                const { drafts: vcfDrafts, issues } = parseVCardContacts(text);
                setSourceLabel('vcf');
                setDrafts(vcfDrafts);
                setParseIssues(issues);
                enterDuplicateReview(vcfDrafts);
            } else {
                const parsed = parseCsvContacts(text);
                setSourceLabel('csv');
                setHeaders(parsed.headers);
                setRows(parsed.rows);
                setParseIssues(parsed.issues);
                setMapping(normalizeAutoMap(autoMapColumns(parsed.headers)));
                setDrafts([]);
                setStep('map');
            }
        } catch (e: any) {
            setError(e?.message || 'Could not read that file — try a .csv or .vcf export.');
        }
    };

    const downloadTemplate = () => {
        downloadTextFile(CONTACTS_CSV_TEMPLATE, 'practicepro-contacts-template.csv', 'text/csv');
        addToast('CSV template downloaded — fill it in and import it back.', { type: 'info' });
    };

    // ─── Native pick (Android) — USER selects each contact ────────────────
    const handleNativePick = async () => {
        setNativeBusy(true);
        setError(null);
        try {
            // Dynamic import keeps the plugin out of the web bundle entirely.
            const mod = await import('@capacitor-community/contacts');
            const Contacts = mod.Contacts;
            let perm = await Contacts.checkPermissions();
            if (perm.contacts !== 'granted' && perm.contacts !== 'limited') {
                perm = await Contacts.requestPermissions();
            }
            if (perm.contacts !== 'granted' && perm.contacts !== 'limited') {
                setError(
                    'Contact permission was declined — nothing was read from your phone. You can import from a CSV or vCard file instead.'
                );
                return;
            }
            // pickContact = the USER picks one contact in the native sheet.
            // Bulk reads (getContacts) are deliberately never used here.
            const result = await Contacts.pickContact({
                projection: {
                    name: true,
                    organization: true,
                    note: true,
                    phones: true,
                    emails: true,
                    urls: true,
                    postalAddresses: true,
                },
            });
            const draft = nativeContactToDraft(result.contact, ++nativeRowCounter.current);
            setSourceLabel('native');
            setDrafts(prev => {
                const next = [...prev, draft];
                return next;
            });
            addToast(`${draft.fullName || 'Contact'} added to the import review.`, { type: 'success' });
        } catch (e: any) {
            // User cancelled the native sheet or the picker failed — not fatal.
            const msg = String(e?.message || '');
            if (!/cancel/i.test(msg)) {
                setError(
                    'Could not open the phone contacts picker — import from a CSV or vCard file instead.'
                );
            }
        } finally {
            setNativeBusy(false);
        }
    };

    const enterDuplicateReview = (incoming: ContactDraft[]) => {
        const existing = (existingContacts || []).map(c => ({
            id: c.id,
            fullName: c.name,
            emails: c.email ? [c.email] : [],
            phones: c.phone && normaliseNgPhone(c.phone) ? [{ normalized: normaliseNgPhone(c.phone) }] : [],
        }));
        const matches = detectDuplicates(incoming, existing);
        const dupeMap = new Map<number, { matchOn: string; matchedName: string }>();
        for (const m of matches) {
            const existingContact = existing[m.existingIndex ?? -1];
            if (!dupeMap.has(m.draftIndex)) {
                dupeMap.set(m.draftIndex, {
                    matchOn: m.matchOn,
                    matchedName: existingContact?.fullName || 'existing contact',
                });
            }
        }
        const nextDecisions: Record<number, 'create' | 'skip'> = {};
        incoming.forEach((_, idx) => {
            nextDecisions[idx] = dupeMap.has(idx) ? 'skip' : 'create';
        });
        setDupes(dupeMap);
        setDecisions(nextDecisions);
        setStep('duplicates');
    };

    // ─── Step 2: mapping → live preview ───────────────────────────────────
    const mapped = useMemo(() => {
        if (sourceLabel !== 'csv' || rows.length === 0) return { drafts: [] as ContactDraft[], issues: [] as string[] };
        return mapRowsToDrafts(rows, mapping);
    }, [sourceLabel, rows, mapping]);

    const proceedFromMapping = () => {
        if (mapped.drafts.length === 0) {
            setError('Nothing mapped yet — map at least the full name (and a phone or email) column.');
            return;
        }
        setDrafts(mapped.drafts);
        setParseIssues(mapped.issues);
        enterDuplicateReview(mapped.drafts);
    };

    // ─── Step 4: sequential creation through the ContactForm create path ──
    const runImport = async () => {
        const toCreate = drafts.filter((_, idx) => decisions[idx] === 'create');
        setProgressTotal(toCreate.length);
        setCreating(true);
        setError(null);
        let createdCount = 0;
        let skippedCount = drafts.length - toCreate.length;
        let failedCount = 0;
        const issues: string[] = [...parseIssues];
        for (const draft of toCreate) {
            if (!firmId) {
                failedCount = toCreate.length - createdCount;
                issues.push('Workspace identity missing — no rows could be created.');
                break;
            }
            if (!draft.fullName?.trim() && draft.emails.length === 0 && draft.phones.length === 0) {
                failedCount += 1;
                issues.push(`Row ${draft.sourceRow}: skipped — no name, email or phone.`);
                continue;
            }
            if (draft.issues.length > 0) issues.push(`Row ${draft.sourceRow}: ${draft.issues.join(' ')}`);
            const name = draft.fullName?.trim() || draft.emails[0] || `Imported contact (row ${draft.sourceRow})`;
            const primaryPhone = draft.phones[0]?.original || '';
            const primaryPhoneNormalized = draft.phones[0]?.normalized || '';
            // Same contact-create path ContactForm uses: addItem('contacts', …)
            // → myFunctions.createItem (server duplicate fence still applies —
            // a rejected row is collected as a failure, the batch continues).
            const payload = {
                id: uuidv4(),
                firmId,
                name,
                email: draft.emails[0] || '',
                phone: primaryPhone,
                address: draft.address || '',
                contactType: draft.organization ? ContactType.Company : ContactType.Individual,
                category: categoryName,
                jobTitle: draft.title || undefined,
                companyName: draft.organization || undefined,
                website: draft.url || undefined,
                notes: draft.note || '',
                properties: [],
                whatsappNumber: primaryPhoneNormalized || undefined,
            };
            try {
                await addItem('contacts', payload, payload.name);
                createdCount += 1;
                setCreated(createdCount);
            } catch (e: any) {
                failedCount += 1;
                issues.push(`"${name}": ${e?.message || 'create failed'}`);
            }
        }
        const text = buildImportReport(createdCount, 0, skippedCount, failedCount, issues);
        setReport({ text, issues });
        setCreating(false);
        setStep('report');
        if (createdCount > 0) {
            addToast(`Imported ${createdCount} contact${createdCount === 1 ? '' : 's'}.`, { type: 'success' });
        }
    };

    const finish = () => {
        if (report && created > 0) onCompleted?.();
        handleClose();
    };

    const stepIndex = STEP_LABELS.findIndex(s => s.id === step);

    return (
        <div className="fixed inset-0 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ zIndex: 3000 }} role="dialog" aria-modal="true" aria-label="Import contacts">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={creating ? undefined : handleClose} aria-hidden="true" />
            <div className="relative w-full sm:max-w-2xl max-h-[92vh] flex flex-col bg-white dark:bg-zinc-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-700 overflow-hidden">
                {/* Header + step indicator */}
                <div className="flex-shrink-0 px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-zinc-800">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <Users className="w-4 h-4 text-primary-600 dark:text-primary-400 flex-shrink-0" aria-hidden="true" />
                            <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">Import contacts</h2>
                        </div>
                        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="Close import" disabled={creating} onClick={handleClose}>
                            <X className="w-4 h-4" />
                        </Button>
                    </div>
                    <div className="mt-2.5 flex items-center gap-1.5">
                        {STEP_LABELS.map((s, i) => (
                            <div key={s.id} className="flex items-center gap-1.5 min-w-0">
                                <span
                                    className={`px-2 py-0.5 rounded-full text-2xs font-bold whitespace-nowrap ${
                                        i === stepIndex
                                            ? 'bg-primary-600 text-white'
                                            : i < stepIndex
                                                ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400'
                                                : 'bg-slate-100 dark:bg-zinc-800 text-slate-400'
                                    }`}
                                >
                                    {i + 1}. {s.label}
                                </span>
                                {i < STEP_LABELS.length - 1 && <span className="text-slate-300 dark:text-zinc-600 text-2xs">→</span>}
                            </div>
                        ))}
                    </div>
                </div>

                {/* Body */}
                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-4 sm:px-5 py-4">
                    {error && (
                        <div className="mb-3 rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-900/20 px-3 py-2.5 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-600 dark:text-amber-400 flex-shrink-0" aria-hidden="true" />
                            <p className="text-xs text-amber-800 dark:text-amber-300">{error}</p>
                        </div>
                    )}

                    {step === 'select' && (
                        <div className="space-y-4">
                            <p className="text-sm text-slate-600 dark:text-zinc-300">
                                Import from a <strong>CSV</strong> or <strong>vCard (.vcf)</strong> export. Your phones keep their
                                original formatting — numbers are normalised for WhatsApp/call actions without rewriting what you stored.
                            </p>
                            <Input
                                type="file"
                                accept=".csv,.vcf,text/csv,text/vcard"
                                aria-label="Choose a contacts CSV or vCard file"
                                styleVariant="bare"
                                inputClassName="w-full text-xs text-slate-600 dark:text-zinc-300 file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-primary-600 file:text-white file:text-xs file:font-bold file:cursor-pointer"
                                onChange={e => {
                                    const file = (e.target as HTMLInputElement).files?.[0];
                                    if (file) void handleFileSelected(file);
                                }}
                            />
                            <button
                                type="button"
                                onClick={downloadTemplate}
                                className="inline-flex items-center gap-1.5 text-xs font-bold text-primary-600 dark:text-primary-400 hover:underline"
                            >
                                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                Download CSV template
                            </button>
                            {nativeAvailable && (
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-zinc-800/40 p-3">
                                    <p className="text-xs font-bold text-slate-600 dark:text-zinc-300 uppercase tracking-wider mb-1">
                                        From this device
                                    </p>
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mb-2.5">
                                        You pick each contact yourself — the app never reads your whole address book. Permission is
                                        requested only when you tap.
                                    </p>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            loading={nativeBusy}
                                            disabled={nativeBusy}
                                            icon={nativeBusy ? Loader2 : Smartphone}
                                            onClick={() => void handleNativePick()}
                                        >
                                            Pick from phone contacts
                                        </Button>
                                        {drafts.length > 0 && sourceLabel === 'native' && (
                                            <Button
                                                type="button"
                                                variant="primary"
                                                size="sm"
                                                onClick={() => enterDuplicateReview(drafts)}
                                            >
                                                Review {drafts.length} picked contact{drafts.length === 1 ? '' : 's'} →
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            )}
                            {drafts.length > 0 && sourceLabel === 'native' && (
                                <ul className="space-y-1.5">
                                    {drafts.map(d => (
                                        <li key={d.sourceRow} className="text-xs text-slate-600 dark:text-zinc-300 flex items-center gap-2">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" aria-hidden="true" />
                                            <span className="font-semibold">{d.fullName || '(no name)'}</span>
                                            <span className="text-slate-400">{d.phones[0]?.original || d.emails[0] || ''}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {step === 'map' && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                <p className="text-xs text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span className="font-semibold">{fileName}</span> · {rows.length} row{rows.length === 1 ? '' : 's'}
                                </p>
                                <Button type="button" variant="ghost" size="sm" onClick={() => { reset(); }}>
                                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Choose another file
                                </Button>
                            </div>
                            <div className="space-y-2.5">
                                {TARGET_FIELDS.map(field => (
                                    <Select
                                        key={field.key}
                                        label={`${field.label}${field.required ? ' *' : ''}`}
                                        value={mapping[field.key] || ''}
                                        onChange={e => setMapping(prev => ({ ...prev, [field.key]: e.target.value }))}
                                        options={[
                                            { value: '', label: '— Not imported —' },
                                            ...headers.map(h => ({ value: h, label: h })),
                                        ]}
                                        selectClassName="text-xs sm:text-sm py-2"
                                    />
                                ))}
                            </div>
                            {parseIssues.length > 0 && (
                                <div className="rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-900/20 px-3 py-2">
                                    <p className="text-2xs font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest mb-1">Parser notes</p>
                                    <ul className="list-disc list-inside text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
                                        {parseIssues.slice(0, 8).map((iss, i) => <li key={i}>{iss}</li>)}
                                    </ul>
                                </div>
                            )}
                            {mapped.drafts.length > 0 && (
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 overflow-hidden">
                                    <p className="px-3 py-2 text-2xs font-black text-slate-400 uppercase tracking-widest bg-slate-50 dark:bg-zinc-800">
                                        Preview · first {Math.min(3, mapped.drafts.length)} of {mapped.drafts.length}
                                    </p>
                                    {mapped.drafts.slice(0, 3).map(d => (
                                        <div key={d.sourceRow} className="px-3 py-2 border-t border-slate-100 dark:border-zinc-800 text-xs">
                                            <span className="font-semibold text-slate-800 dark:text-zinc-100">{d.fullName || '(no name)'}</span>
                                            <span className="text-slate-400 ml-2">{d.phones[0]?.original || ''}</span>
                                            <span className="text-slate-400 ml-2">{d.emails[0] || ''}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {step === 'duplicates' && (
                        <div className="space-y-3">
                            <p className="text-xs text-slate-500 dark:text-zinc-400">
                                Rows matched against your existing contacts are set to <strong>skip</strong> by default — nothing is
                                overwritten automatically. Switch a row to <strong>create</strong> if you really want both.
                            </p>
                            <div className="space-y-2">
                                {drafts.map((d, idx) => {
                                    const dupe = dupes.get(idx);
                                    return (
                                        <div
                                            key={`${d.sourceRow}-${idx}`}
                                            className={`rounded-lg border px-3 py-2.5 ${dupe ? 'border-amber-300 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-900/10' : 'border-slate-200 dark:border-zinc-700'}`}
                                        >
                                            <div className="flex items-start justify-between gap-2 flex-wrap">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                                        {d.fullName || '(no name)'}
                                                    </p>
                                                    <p className="text-xs text-slate-400 truncate">
                                                        {[d.phones[0]?.original, d.emails[0], d.organization].filter(Boolean).join(' · ') || 'no details'}
                                                    </p>
                                                    {dupe && (
                                                        <p className="text-2xs text-amber-700 dark:text-amber-400 mt-1 flex items-center gap-1.5">
                                                            <Badge tone="warning" size="xs">matches on {dupe.matchOn}</Badge>
                                                            {dupe.matchedName}
                                                        </p>
                                                    )}
                                                    {d.issues.length > 0 && (
                                                        <p className="text-2xs text-slate-400 mt-1">{d.issues.join(' ')}</p>
                                                    )}
                                                </div>
                                                <Select
                                                    aria-label={`Decision for ${d.fullName || 'row'}`}
                                                    value={decisions[idx] || 'create'}
                                                    onChange={e =>
                                                        setDecisions(prev => ({ ...prev, [idx]: e.target.value as 'create' | 'skip' }))
                                                    }
                                                    options={[
                                                        { value: 'create', label: 'Create new' },
                                                        { value: 'skip', label: 'Skip' },
                                                    ]}
                                                    selectClassName="text-xs py-1.5 w-36"
                                                    containerClassName="flex-shrink-0"
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {step === 'report' && report && (
                        <div className="space-y-3">
                            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-900/20 px-3 py-3 flex items-start gap-2">
                                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" aria-hidden="true" />
                                <p className="text-sm text-emerald-900 dark:text-emerald-200 font-medium whitespace-pre-wrap">{report.text}</p>
                            </div>
                            {report.issues.length > 0 && (
                                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 px-3 py-2">
                                    <p className="text-2xs font-black text-slate-400 uppercase tracking-widest mb-1.5">Issues</p>
                                    <ul className="list-disc list-inside text-xs text-slate-600 dark:text-zinc-300 space-y-0.5 max-h-40 overflow-y-auto custom-scrollbar">
                                        {report.issues.map((iss, i) => <li key={i}>{iss}</li>)}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex-shrink-0 px-4 sm:px-5 py-3 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-zinc-900">
                    <p className="text-2xs text-slate-400">
                        {creating && progressTotal > 0 ? `Creating ${created}/${progressTotal}…` : ''}
                    </p>
                    <div className="flex items-center gap-2">
                        {step === 'duplicates' && !creating && (
                            <Button type="button" variant="secondary" size="sm" onClick={() => setStep(sourceLabel === 'csv' ? 'map' : 'select')}>
                                Back
                            </Button>
                        )}
                        {step === 'map' && (
                            <Button type="button" variant="primary" size="sm" onClick={proceedFromMapping}>
                                Continue to duplicates ({mapped.drafts.length})
                            </Button>
                        )}
                        {step === 'duplicates' && (
                            <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={creating}
                                disabled={creating}
                                onClick={() => void runImport()}
                            >
                                {creating
                                    ? `Importing ${created}/${progressTotal}…`
                                    : `Import ${Object.values(decisions).filter(d => d === 'create').length} contact${Object.values(decisions).filter(d => d === 'create').length === 1 ? '' : 's'}`}
                            </Button>
                        )}
                        {step === 'report' && (
                            <Button type="button" variant="primary" size="sm" onClick={finish}>
                                Done
                            </Button>
                        )}
                        {step === 'select' && (
                            <Button type="button" variant="secondary" size="sm" onClick={handleClose}>
                                Cancel
                            </Button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ContactImportModal;
