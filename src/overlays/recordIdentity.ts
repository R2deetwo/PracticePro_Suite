/**
 * recordIdentity — the context subtitle under an overlay's task title
 * (Phase 3, form-anatomy pass).
 *
 * The interaction standard's anatomy: an overlay header carries the TASK
 * title ("Edit Matter") PLUS the record identity — which record this is.
 * A user with three "Edit Matter" tabs open must never guess which one
 * they are typing into. This helper turns the modal type + editing id +
 * the workspace state lists into ONE muted identity line, shared by the
 * registry path (ModalLayer → ModalShell subtitle) and the dock path
 * (DockedModal → ModalShell subtitle) so both presentations answer the
 * same question identically.
 *
 * Defensive by contract: every lookup is optional-chained and the helper
 * returns undefined whenever the record is not found — the header simply
 * renders the title alone. Never throws, never guesses from labels.
 */

export interface RecordIdentityLists {
    matters?: any[];
    properties?: any[];
    contacts?: any[];
    tasks?: any[];
    events?: any[];
    documents?: any[];
    invoices?: any[];
}

const trim = (s: unknown): string | undefined => {
    if (typeof s !== 'string') return undefined;
    const t = s.trim();
    return t.length > 0 ? t : undefined;
};

/** "Smith v. ACME Ltd · Suit No: LD/1234/25 · Client: Chukwudi Obi" */
function matterIdentity(matter: any, contacts?: any[]): string | undefined {
    if (!matter) return undefined;
    const parts: string[] = [];
    const title = trim(matter.title);
    if (title) parts.push(title);
    const suit = trim(matter.suitNumber);
    if (suit) parts.push(`Suit No: ${suit}`);
    const clientId = matter.clientId ?? matter.client?.id;
    const client = clientId && contacts ? contacts.find((c: any) => c?.id === clientId || (c as any)?._id === clientId) : undefined;
    const clientName = trim(client?.name);
    if (clientName) parts.push(`Client: ${clientName}`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** "20 Westsyde Drive · Managed · Owner: Chukwudi Obi" */
function propertyIdentity(property: any, contacts?: any[]): string | undefined {
    if (!property) return undefined;
    const parts: string[] = [];
    const name = trim(property.name) || trim(property.address);
    if (name) parts.push(name);
    const ownership = trim(property.ownershipType);
    if (ownership) parts.push(ownership.charAt(0).toUpperCase() + ownership.slice(1));
    const owner = property.contactId && contacts ? contacts.find((c: any) => c?.id === property.contactId || (c as any)?._id === property.contactId) : undefined;
    const ownerName = trim(owner?.name);
    if (ownerName) parts.push(`Owner: ${ownerName}`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** "Chukwudi Obi · Client · Landlord for 20 Westsyde Drive" (category only when role-relevant) */
function contactIdentity(contact: any): string | undefined {
    if (!contact) return undefined;
    const parts: string[] = [];
    const name = trim(contact.name);
    if (name) parts.push(name);
    const category = trim(contact.category);
    if (category && category.toLowerCase() !== 'other') parts.push(category);
    const company = trim(contact.companyName);
    if (company && company !== name) parts.push(company);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

function taskIdentity(task: any, matters?: any[]): string | undefined {
    if (!task) return undefined;
    const parts: string[] = [];
    const title = trim(task.title);
    if (title) parts.push(title);
    const matter = task.matterId && matters ? matters.find((m: any) => m?.id === task.matterId || (m as any)?._id === task.matterId) : undefined;
    const matterTitle = trim(matter?.title);
    if (matterTitle) parts.push(`Matter: ${matterTitle}`);
    const due = trim(task.dueDate);
    if (due) {
        try {
            parts.push(`Due ${new Date(due).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`);
        } catch { /* unparsable date — skip it, never throw for a subtitle */ }
    }
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

function eventIdentity(event: any): string | undefined {
    if (!event) return undefined;
    const parts: string[] = [];
    const title = trim(event.title);
    if (title) parts.push(title);
    const date = trim(event.date);
    if (date) {
        try {
            parts.push(new Date(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
        } catch { /* skip */ }
    }
    const court = trim(event.court);
    if (court) parts.push(court);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

function documentIdentity(doc: any): string | undefined {
    if (!doc) return undefined;
    const parts: string[] = [];
    const title = trim(doc.title);
    if (title) parts.push(title);
    const matterTitle = trim(doc.matter?.title);
    if (matterTitle) parts.push(`Matter: ${matterTitle}`);
    const propertyTitle = trim(doc.property?.title);
    if (propertyTitle) parts.push(`Property: ${propertyTitle}`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

function invoiceIdentity(invoice: any): string | undefined {
    if (!invoice) return undefined;
    const parts: string[] = [];
    const number = trim(invoice.invoiceNumber);
    if (number) parts.push(number);
    const clientName = trim(invoice.client?.name);
    if (clientName) parts.push(clientName);
    return parts.length > 0 ? parts.join(' · ') : undefined;
}

/**
 * Resolve the identity line for a modal type. Unknown modal types return
 * undefined (title-only header) — the helper only speaks where it has real
 * data, never inventing a subtitle.
 */
export function computeRecordSubtitle(
    modalType: string | null | undefined,
    editingId: string | null | undefined,
    lists: RecordIdentityLists,
): string | undefined {
    if (!modalType || !editingId) return undefined;
    const { matters, properties, contacts, tasks, events, documents, invoices } = lists;
    const byId = (list: any[] | undefined, id: string) =>
        Array.isArray(list) ? list.find((x: any) => x?.id === id || (x as any)?._id === id) : undefined;

    switch (modalType) {
        case 'editMatter':
            return matterIdentity(byId(matters, editingId), contacts);
        case 'editProperty':
            return propertyIdentity(byId(properties, editingId), contacts);
        case 'editContact':
            return contactIdentity(byId(contacts, editingId));
        case 'newProperty':
            // ModalLayer's contract: for newProperty, editingId carries the
            // OWNER contact id (the owner was picked before the form opens).
            // The identity line answers "which owner am I creating for".
            return contactIdentity(byId(contacts, editingId));
        case 'editTask':
            return taskIdentity(byId(tasks, editingId), matters);
        case 'editEvent':
            return eventIdentity(byId(events, editingId));
        case 'editDocument':
        case 'renameDocument':
            return documentIdentity(byId(documents, editingId));
        case 'editInvoice':
            return invoiceIdentity(byId(invoices, editingId));
        default:
            return undefined;
    }
}
