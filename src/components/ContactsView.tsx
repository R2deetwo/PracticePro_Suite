
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Contact, ContactCategory, ModalType } from '../types';
import { useUI } from '../contexts/UIContext';
import { useCoreState } from '../contexts/CoreContext';
import { useMatterState } from '../contexts/MatterContext';
import { useDataActions } from '../contexts/DataContext';
import { useDataState } from '../contexts/DataContext';
import { useTerminology } from '../contexts/ProductContext';
// SIMPLIFY FIX: GoogleIcon import removed — the Google Contacts sync button
// was removed from the UI in a prior session; the icon import was orphaned.
import { PlusIcon, ContactsIcon, SearchIcon, RevertIcon } from '../constants';
import { useHighlight } from '../hooks/useHighlight';
import EmptyState from './EmptyState';
import { ContactsSkeleton } from './ui/Skeleton';
import { useKeyboardNavigation } from '../hooks/useKeyboardNavigation';
// CONTACTS TOOLKIT (rebuilt): import/export + per-row quick actions.
import { Button, Menu, MenuItem } from './ui';
import ContactImportModal from './modals/ContactImportModal';
import { copyToClipboard } from '../utils/clipboard';
import { normaliseNgPhone } from '../utils/ngPhone';
import { whatsappShareUrl } from '../utils/whatsappShare';
import { draftsToCsv, draftsToVCard, type ContactDraft } from '../utils/contactsImport';
import { Phone, Mail, MessageCircle, Copy, Upload, Download } from 'lucide-react';

/** Shared blob-download for the CSV/vCard exports. */
function downloadContactsFile(text: string, filename: string, mime: string): void {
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

/** Map a contact doc into the ContactDraft shape the exporters consume. */
function contactToExportDraft(contact: Contact, index: number): ContactDraft {
    return {
        sourceRow: index + 1,
        fullName: contact.name || '',
        organization: contact.companyName || undefined,
        title: contact.jobTitle || undefined,
        emails: contact.email ? [contact.email] : [],
        // Original stored text stays the `original`; normalised E.164 rides
        // alongside — exports never rewrite the stored number.
        phones: contact.phone ? [{ original: contact.phone, normalized: normaliseNgPhone(contact.phone) }] : [],
        address: contact.address || undefined,
        note: contact.notes || undefined,
        url: contact.website || undefined,
        issues: [],
    };
}

const ContactCard: React.FC<{ contact: Contact, onViewDetails: (id: string) => void, isActive?: boolean, isSelected?: boolean, index: number }> = React.memo(({ contact, onViewDetails, isActive, isSelected, index }) => {
    const { addToast } = useUI();
    // Robust checks for null/undefined values to prevent crashes
    if (!contact) return null;

    const displayName = contact.name || 'Unknown Contact';
    const initials = displayName.slice(0, 2).toUpperCase();
    const hasPhone = !!contact.phone;
    const hasEmail = !!contact.email;
    const whatsappHref = hasPhone
        ? whatsappShareUrl(contact.phone || contact.whatsappNumber || '', `Hello ${displayName}, `)
        : null;

    // Quick-action feedback rides the view's shared toast system.
    const copy = async (value: string | undefined, label: string) => {
        const ok = await copyToClipboard(value);
        addToast(ok ? `${label} copied.` : `Could not copy the ${label.toLowerCase()}.`, { type: ok ? 'success' : 'error' });
    };

    const stop = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); };

    return (
        <div
            id={`contact-item-${index}`}
            data-item-id={contact.id}
            onClick={() => onViewDetails(contact.id)}
            className={`
            flex items-center justify-between p-3.5 rounded-lg cursor-pointer transition-all duration-200 group border-b border-slate-50 dark:border-zinc-800 last:border-0 min-h-[48px]
            ${isActive ? 'bg-primary-50 dark:bg-primary-900/20' : 'hover:bg-slate-50 dark:hover:bg-zinc-800/50'}
            ${isSelected ? 'ring-2 ring-inset ring-primary-500 bg-primary-50/50' : ''}
        `}
        >
            <div className="flex items-center gap-3 min-w-0">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white bg-gradient-to-br from-slate-400 to-slate-500 uppercase flex-shrink-0`}>
                    {initials}
                </div>
                <div className="min-w-0">
                    <h3 className={`font-semibold text-sm truncate ${isActive ? 'text-primary-700 dark:text-primary-300' : 'text-slate-900 dark:text-white'}`}>{displayName}</h3>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">{contact.email || contact.phone || 'No contact info'}</p>
                </div>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
                {/* Quick actions (rebuilt): call / WhatsApp / email / copy phone —
                    hidden when the data is missing; taps never open the detail view. */}
                {hasPhone && (
                    <a
                        href={`tel:${(contact.phone || '').replace(/\s+/g, '')}`}
                        onClick={stop}
                        aria-label={`Call ${displayName}`}
                        title={`Call ${displayName}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                    >
                        <Phone className="w-3.5 h-3.5" />
                    </a>
                )}
                {whatsappHref && (
                    <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={stop}
                        aria-label={`WhatsApp ${displayName}`}
                        title={`WhatsApp ${displayName}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                    >
                        <MessageCircle className="w-3.5 h-3.5" />
                    </a>
                )}
                {hasEmail && (
                    <a
                        href={`mailto:${contact.email}`}
                        onClick={stop}
                        aria-label={`Email ${displayName}`}
                        title={`Email ${displayName}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-slate-100 dark:hover:bg-zinc-700/60 transition-colors"
                    >
                        <Mail className="w-3.5 h-3.5" />
                    </a>
                )}
                {hasPhone && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={`Copy phone number for ${displayName}`}
                        title="Copy phone"
                        onClick={(e: React.MouseEvent) => { stop(e); void copy(contact.phone, 'Phone number'); }}
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
                    >
                        <Copy className="w-3.5 h-3.5" />
                    </Button>
                )}
                <span className="px-2 py-0.5 text-2xs font-medium rounded-full bg-slate-100 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                    {contact.category || 'General'}
                </span>
            </div>
        </div>
    )
});

const ContactListContent: React.FC<{
    contacts: Contact[];
    contactCategories: ContactCategory[];
    openModal: () => void;
    onViewDetails: (id: string) => void;
    activeCategory: string;
    onCategoryChange: (category: string) => void;
    selectedId?: string | null;
    contactsLabel?: string;
}> = ({ contacts, contactCategories, openModal, onViewDetails, activeCategory, onCategoryChange, selectedId, contactsLabel }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    useHighlight(containerRef, 'contacts');
    const { coreState, isDataLoaded } = useCoreState();
    const { openModal: openQuickLook, addToast, currentHistoryEntry } = useUI();
    // Default to 'Contacts' if not passed (back-compat).
    const label = contactsLabel || 'Contacts';
    const [searchTerm, setSearchTerm] = useState('');
    // CONTACTS TOOLKIT (rebuilt): the CSV/vCard import flow + the export
    // dropdown operate on the CURRENTLY FILTERED list.
    const [importOpen, setImportOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const exportAnchorRef = useRef<HTMLDivElement>(null);

    // ROUND 53 (Sent tab "Manage recipient" fallback): navigating to Contacts
    // with { contactsSearch: "<recipient>" } prefills the search box, so an
    // unlinked recipient from Messages → Sent lands on a filtered list —
    // find their existing record or add a new contact to link them.
    useEffect(() => {
        const prefill = (currentHistoryEntry as any)?.context?.contactsSearch;
        if (typeof prefill === 'string' && prefill.trim()) {
            setSearchTerm(prefill.trim());
        }
    }, [currentHistoryEntry]);

    const filteredContacts = useMemo(() => {
        const safeContacts = contacts || [];
        // FILTER OUT ARCHIVED CONTACTS (Aug 2026): Soft-deleted contacts
        // (isArchived: true) stay in the database so their matters/properties
        // keep resolving, but they should NOT appear in the active contacts
        // list. The user can restore archived contacts from the archive view.
        let list = safeContacts.filter(c => !c.isArchived);
        list = activeCategory === 'All' ? list : list.filter(c => c.category === activeCategory);

        if (searchTerm) {
            const lowerSearch = searchTerm.toLowerCase();
            list = list.filter(c =>
                (c.name || '').toLowerCase().includes(lowerSearch) ||
                (c.email || '').toLowerCase().includes(lowerSearch) ||
                (c.phone || '').toLowerCase().includes(lowerSearch) ||
                (String(c.phone || '').replace(/\D/g, '').endsWith(lowerSearch.replace(/\D/g, '')) && lowerSearch.replace(/\D/g, '').length >= 7)
            );
        }

        return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }, [contacts, activeCategory, searchTerm]);

    // ── EXPORT (CSV / vCard) — the currently filtered contacts, mapped to
    // the ContactDraft shape the contactsImport exporters consume.
    const exportFiltered = (format: 'csv' | 'vcf') => {
        setExportOpen(false);
        if (filteredContacts.length === 0) {
            addToast('No contacts in the current view to export.', { type: 'info' });
            return;
        }
        const drafts = filteredContacts.map(contactToExportDraft);
        const stamp = new Date().toISOString().slice(0, 10);
        if (format === 'csv') {
            downloadContactsFile(draftsToCsv(drafts), `${label.toLowerCase()}-${stamp}.csv`, 'text/csv');
        } else {
            downloadContactsFile(draftsToVCard(drafts), `${label.toLowerCase()}-${stamp}.vcf`, 'text/vcard');
        }
        addToast(`Exported ${drafts.length} ${label.toLowerCase()} as ${format === 'csv' ? 'CSV' : 'vCard'}.`, { type: 'success' });
    };

    const categoriesForFilter = ['All', ...contactCategories.map(c => c.name)];

    // Keyboard Navigation
    const { selectedIndex } = useKeyboardNavigation({
        itemCount: filteredContacts.length,
        onEnter: (index) => onViewDetails(filteredContacts[index].id),
        onSpace: (index) => {
            openQuickLook('quickLook', null, { item: filteredContacts[index], type: 'Contact' });
        }
    });

    // SIMPLIFY FIX: dead onSyncClick Google-sync handler removed (the button
    // that called it no longer exists).

    useEffect(() => {
        if (selectedIndex >= 0) {
            const element = document.getElementById(`contact-item-${selectedIndex}`);
            if (element) {
                element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
        }
    }, [selectedIndex]);

    // CHUNK 5: the active filter pill must NEVER hide/drop its label — the
    // pill strip is a no-scrollbar overflow row, so auto-scroll the selected
    // pill into view whenever the category changes.
    const pillsRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const activePill = pillsRef.current?.querySelector('[data-active="true"]');
        if (activePill) {
            activePill.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        }
    }, [activeCategory]);

    if (!isDataLoaded) return <ContactsSkeleton />;

    return (
        <div ref={containerRef} className="flex flex-col h-full bg-white dark:bg-zinc-900 border-r border-slate-200 dark:border-zinc-800">
            {/* Header Section — flat px-4: this view lives in a ~340–440px
                master pane, where the old sm:px-6 lg:px-8 viewport paddings
                over-indented the header/search/pills relative to the content
                edge. Header, search and pills now share ONE left edge. */}
            <div className="sticky top-0 z-30 glass flex-shrink-0 py-2.5 px-4 shadow-sm border-b border-slate-100 dark:border-zinc-800">
                {/* HEADER ACTION ROW — flex-wrap is the law here: the master
                    pane is a fixed 320–440px splitter pane with overflow-hidden,
                    and title (sm:text-3xl) + Export + Import + New measure
                    slightly wider than the pane's inner box at the default xl
                    width, which cropped the right edge of the New button.
                    When the row doesn't fit, the action group now wraps onto
                    its own line under the title instead of clipping. */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-4">
                    <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">{label}</h2>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                        {/* Export dropdown — CSV / vCard for the filtered list */}
                        <div ref={exportAnchorRef} className="relative">
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                aria-label={`Export ${label.toLowerCase()}`}
                                aria-haspopup="menu"
                                aria-expanded={exportOpen || undefined}
                                disabled={filteredContacts.length === 0}
                                onClick={() => setExportOpen(prev => !prev)}
                                className="min-h-[40px] text-xs font-bold"
                                icon={Download}
                            >
                                Export
                            </Button>
                            <Menu
                                anchorRef={exportAnchorRef}
                                open={exportOpen}
                                onClose={() => setExportOpen(false)}
                                ariaLabel={`Export ${label.toLowerCase()}`}
                                align="end"
                            >
                                <MenuItem
                                    icon={<Download />}
                                    description="Spreadsheet-friendly"
                                    onClick={() => exportFiltered('csv')}
                                >
                                    Export CSV
                                </MenuItem>
                                <MenuItem
                                    icon={<Download />}
                                    description="Importable into phone / email apps"
                                    onClick={() => exportFiltered('vcf')}
                                >
                                    Export vCard
                                </MenuItem>
                            </Menu>
                        </div>
                        {/* Import (rebuilt): CSV / vCard / native pick flow */}
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-label={`Import ${label.toLowerCase()}`}
                            onClick={() => setImportOpen(true)}
                            className="min-h-[40px] text-xs font-bold"
                            icon={Upload}
                        >
                            Import
                        </Button>
                        {/* New Contact — same footprint as the Export/Import
                            buttons beside it (min-h-[40px], px-3): it used to
                            be the row's widest element and the one that got
                            cropped when the row overflowed the pane. */}
                        <button
                            onClick={openModal}
                            className="px-3 py-1.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-opacity shadow-sm flex items-center gap-2 text-xs font-bold min-h-[40px] flex-shrink-0"
                        >
                            <PlusIcon className="w-4 h-4" /> New
                        </button>
                    </div>
                </div>

                <div className="relative mb-3">
                    <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input autoComplete="off" data-lpignore="true"
                        type="text"
                        placeholder={`Search ${label.toLowerCase()}…`}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all"
                    />
                </div>

                <div ref={pillsRef} className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {categoriesForFilter.map(category => (
                        <button key={category} onClick={() => onCategoryChange(category)}
                            data-active={category === activeCategory || undefined}
                            className={`${category === activeCategory ? 'bg-primary-600 text-white shadow-sm' : 'text-slate-500 bg-slate-100 dark:bg-zinc-800 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700'} whitespace-nowrap px-3 py-1 rounded-full text-xs font-bold transition-all flex-shrink-0`}>
                            {category}
                        </button>
                    ))}
                </div>
            </div>

            <div className="flex-grow overflow-y-auto scroll-smooth-ios custom-scrollbar px-4 pt-2 pb-nav">
                {filteredContacts.length > 0 ? (
                    <div className="space-y-0.5">
                        {filteredContacts.map((contact, index) => (
                            <ContactCard
                                key={contact.id}
                                contact={contact}
                                onViewDetails={onViewDetails}
                                isActive={contact.id === selectedId}
                                isSelected={index === selectedIndex}
                                index={index}
                            />
                        ))}
                    </div>
                ) : (
                    <EmptyState
                        title={`No ${label}`}
                        description={searchTerm ? "No matches found." : "Your list is empty."}
                        icon={<ContactsIcon />}
                        actionLabel={!searchTerm ? `Add ${label.replace(/s$/, '')}` : undefined}
                        onAction={!searchTerm ? openModal : undefined}
                    />
                )}
            </div>

            {/* CONTACTS TOOLKIT (rebuilt): the import wizard — CSV/vCard/native
                pick, column mapping, duplicate review, sequential create. */}
            <ContactImportModal
                open={importOpen}
                onClose={() => setImportOpen(false)}
                existingContacts={contacts || []}
                onCompleted={() => addToast('Contact list refreshed.', { type: 'info' })}
            />

        </div>
    );
};

const ContactsView: React.FC = () => {
    const { matterState } = useMatterState();
    const { coreState } = useCoreState();
    const { openModal, navigateTo, selectedId, currentHistoryEntry, updateCurrentHistoryEntry } = useUI();
    // Product-aware terminology: 'Clients' for Vega, 'Residents' for Atrium,
    // 'Contacts' for Komplete (covers all three: owners, residents, legal clients).
    const terminology = useTerminology();
    const contactsLabel = terminology.clients;

    const activeContactCategory = currentHistoryEntry.activeContactCategory || 'All';
    const onContactCategoryChange = (cat: string) => updateCurrentHistoryEntry({ activeContactCategory: cat });

    return (
        <div className="h-full flex flex-col w-full">
            <ContactListContent
                contacts={matterState.contacts}
                contactCategories={coreState.contactCategories}
                openModal={() => openModal('newContact')}
                onViewDetails={(id) => navigateTo('contactDetail', id)}
                activeCategory={activeContactCategory}
                onCategoryChange={onContactCategoryChange}
                selectedId={selectedId}
                contactsLabel={contactsLabel}
            />
        </div>
    );
};

export default ContactsView;

