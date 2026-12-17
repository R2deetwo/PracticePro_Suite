/**
 * dataPortabilityExport — CSV/ZIP data portability (owner brief 2026-12-15).
 * ─────────────────────────────────────────────────────────────────────────────
 * Lawyers and non-technical users cannot work with raw `.json` dumps, so the
 * Data Portability surface (Settings → Data & Export) exports SPREADSHEETS:
 *
 *   • a single category/table  → one clean `.csv` (matters.csv, contacts.csv,
 *     properties.csv, invoices.csv, tasks.csv, …);
 *   • the full workspace bundle → a `.zip` archive of those categorized CSVs
 *     plus a plain-text README.txt manifest explaining what each file holds.
 *
 * Every CSV carries a UTF-8 BOM (\uFEFF) so Microsoft Excel and Google Sheets
 * open the Naira symbol (₦) and other text cleanly instead of mojibake.
 * Cell building reuses the report suite's RFC-4180 quoting (utils/csvExport).
 *
 * Columns are CURATED per entity (human-readable headers, a stable order,
 * nested values flattened to compact JSON) — not a raw key dump. Values pass
 * through exactly as stored; nothing is computed or invented here.
 */

import JSZip from 'jszip';
import { csvField, downloadCsv } from './csvExport';

/** Render one spreadsheet cell: scalars as-is, objects/arrays as compact JSON. */
export function toCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value);
}

export interface PortabilityColumn {
    /** Human-readable column header. */
    header: string;
    /** Pulls the value from a row (nested paths allowed; unknown → ''). */
    value: (row: any) => unknown;
}

export interface PortabilityEntityDef {
    /** The AppState table key ('matters', 'contacts', …). */
    key: string;
    /** Download filename inside the bundle and for single-category exports. */
    file: string;
    /** Short UI label (single-category buttons, README). */
    label: string;
    /** One-line README description of what the file contains. */
    description: string;
    /** Curated, ordered columns. */
    columns: PortabilityColumn[];
    /** Product gate: 'legal' hides the entity on Atrium, 'property' on Vega. */
    product?: 'legal' | 'property';
}

/** Shorthand: pick a (possibly nested) path, '' when absent. */
const pick = (path: string) => (row: any) => path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), row);

export const PORTABILITY_ENTITIES: PortabilityEntityDef[] = [
    {
        key: 'matters',
        file: 'matters.csv',
        label: 'Matters',
        description: 'One row per matter/case: reference, title, court, stage, status, billing setup.',
        product: 'legal',
        columns: [
            { header: 'Reference Number', value: pick('referenceNumber') },
            { header: 'Suit Number', value: pick('suitNumber') },
            { header: 'Title', value: pick('title') },
            { header: 'Type', value: pick('type') },
            { header: 'Sub-category', value: pick('subCategory') },
            { header: 'Client ID', value: pick('clientId') },
            { header: 'Court', value: pick('court') },
            { header: 'Judicial Division', value: pick('judicialDivision') },
            { header: 'Stage', value: pick('stage') },
            { header: 'Status', value: pick('status') },
            { header: 'Next Adjourned Date', value: pick('nextAdjournedDate') },
            { header: 'Presiding Judge', value: pick('presidingJudge') },
            { header: 'Court Room', value: pick('courtRoom') },
            { header: 'Opposing Counsel', value: pick('opposingCounsel') },
            { header: 'Assigned Users', value: (row) => (Array.isArray(row.assignedUsers) ? row.assignedUsers.join('; ') : '') },
            { header: 'Hourly Rate', value: pick('hourlyRate') },
            { header: 'Fixed Fee Amount', value: pick('fixedFeeAmount') },
            { header: 'Billing Model', value: pick('billingModel') },
            { header: 'Created', value: pick('createdAt') },
        ],
    },
    {
        key: 'contacts',
        file: 'contacts.csv',
        label: 'Contacts',
        description: 'Clients, landlords, residents, vendors, opposing counsel — everyone in the address book.',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Email', value: pick('email') },
            { header: 'Phone', value: pick('phone') },
            { header: 'Contact Type', value: pick('contactType') },
            { header: 'Category', value: pick('category') },
            { header: 'Job Title', value: pick('jobTitle') },
            { header: 'Company', value: pick('companyName') },
            { header: 'Address', value: pick('address') },
            { header: 'Website', value: pick('website') },
            { header: 'Identification Number', value: pick('identificationNumber') },
            { header: 'Tax ID', value: pick('taxId') },
            { header: 'Next of Kin', value: pick('nextOfKin') },
            { header: 'Date of Birth', value: pick('dateOfBirth') },
            { header: 'Notes', value: pick('notes') },
            { header: 'Archived', value: (row) => (row.isArchived ? 'Yes' : 'No') },
        ],
    },
    {
        key: 'properties',
        file: 'properties.csv',
        label: 'Properties',
        description: 'One row per property: address, category, status, value and rent-collection mode.',
        product: 'property',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Address', value: pick('address') },
            { header: 'Category', value: pick('category') },
            { header: 'Status', value: pick('status') },
            { header: 'Property Type', value: pick('propertyType') },
            { header: 'Ownership Type', value: pick('ownershipType') },
            { header: 'Value', value: pick('value') },
            { header: 'Rent Collection Mode', value: pick('rentCollectionMode') },
            { header: 'Description', value: pick('description') },
            { header: 'Contact ID', value: pick('contactId') },
            { header: 'Matter ID', value: pick('matterId') },
        ],
    },
    {
        key: 'invoices',
        file: 'invoices.csv',
        label: 'Invoices',
        description: 'Issued invoices with client, matter, status, dates and money totals.',
        columns: [
            { header: 'Invoice Number', value: pick('invoiceNumber') },
            { header: 'Client', value: pick('client.name') },
            { header: 'Matter', value: pick('matter.title') },
            { header: 'Product', value: pick('product') },
            { header: 'Status', value: pick('status') },
            { header: 'Issue Date', value: pick('issueDate') },
            { header: 'Due Date', value: pick('dueDate') },
            { header: 'Paid Date', value: pick('paidDate') },
            { header: 'Subtotal', value: pick('subTotal') },
            { header: 'Tax Amount', value: pick('taxAmount') },
            { header: 'Total', value: pick('total_amount') },
            { header: 'Amount Paid', value: pick('amountPaid') },
            { header: 'Payment Method', value: pick('paymentMethod') },
            { header: 'Provider', value: pick('provider') },
        ],
    },
    {
        key: 'tasks',
        file: 'tasks.csv',
        label: 'Tasks',
        description: 'Every task: status, priority, due date, assignees and matter link.',
        columns: [
            { header: 'Title', value: pick('title') },
            { header: 'Status', value: pick('status') },
            { header: 'Priority', value: pick('priority') },
            { header: 'Due Date', value: pick('dueDate') },
            { header: 'Assigned Users', value: (row) => (Array.isArray(row.assignedUsers) ? row.assignedUsers.join('; ') : '') },
            { header: 'Assignee Type', value: pick('assigneeType') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'Shared With Portal', value: (row) => (row.isSharedWithPortal ? 'Yes' : 'No') },
            { header: 'Created', value: pick('createdAt') },
            { header: 'Description', value: pick('description') },
        ],
    },
    {
        key: 'documents',
        file: 'documents.csv',
        label: 'Documents',
        description: 'Document records: titles, matter/property links, filing dates and litigation status (not the binary files).',
        columns: [
            { header: 'Title', value: pick('title') },
            { header: 'Matter', value: pick('matter.title') },
            { header: 'Property', value: pick('property.title') },
            { header: 'Category ID', value: pick('categoryId') },
            { header: 'Date Filed', value: pick('dateFiled') },
            { header: 'Source', value: pick('source') },
            { header: 'Uploaded By', value: pick('uploadedBy') },
            { header: 'Court Process', value: (row) => (row.isCourtProcess ? 'Yes' : 'No') },
            { header: 'Litigation Status', value: pick('litigationStatus') },
            { header: 'Shared With Client', value: (row) => (row.isSharedWithClient ? 'Yes' : 'No') },
            { header: 'Signature Requested', value: (row) => (row.isSignatureRequested ? 'Yes' : 'No') },
            { header: 'Summary', value: pick('summary') },
        ],
    },
    {
        key: 'events',
        file: 'events.csv',
        label: 'Calendar Events',
        description: 'Calendar events: hearings, deadlines, inspections and meetings.',
        columns: [
            { header: 'Title', value: pick('title') },
            { header: 'Type', value: pick('type') },
            { header: 'Date', value: pick('date') },
            { header: 'End Date', value: pick('endDate') },
            { header: 'Status', value: pick('status') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'Court', value: pick('court') },
            { header: 'Judicial Division', value: pick('judicialDivision') },
            { header: 'Assigned Users', value: (row) => (Array.isArray(row.assignedUsers) ? row.assignedUsers.join('; ') : '') },
            { header: 'Description', value: pick('description') },
        ],
    },
    {
        key: 'timeEntries',
        file: 'time-entries.csv',
        label: 'Time Entries',
        description: 'Billable time: date, matter, duration, rate and invoice link.',
        product: 'legal',
        columns: [
            { header: 'Date', value: pick('date') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'User ID', value: pick('user_id') },
            { header: 'Duration (hours)', value: pick('duration') },
            { header: 'Rate', value: pick('rate') },
            { header: 'Billable', value: (row) => (row.billable ? 'Yes' : 'No') },
            { header: 'Billed In Invoice', value: pick('billedInInvoiceId') },
            { header: 'Description', value: pick('description') },
        ],
    },
    {
        key: 'expenses',
        file: 'expenses.csv',
        label: 'Expenses',
        description: 'Recorded expenses with amounts, deductibility and invoice links.',
        columns: [
            { header: 'Date', value: pick('date') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'Amount', value: pick('amount') },
            { header: 'Billable', value: (row) => (row.isBillable ? 'Yes' : 'No') },
            { header: 'Tax Deductible', value: (row) => (row.taxDeductibility?.isDeductible === true ? 'Yes' : row.taxDeductibility?.isDeductible === false ? 'No' : '') },
            { header: 'Deductibility Reason', value: pick('taxDeductibility.reason') },
            { header: 'Billed In Invoice', value: pick('billedInInvoiceId') },
            { header: 'Description', value: pick('description') },
        ],
    },
    {
        key: 'noteNotebooks',
        file: 'note-notebooks.csv',
        label: 'Note Notebooks',
        description: 'Notebook containers: names, colors and scope.',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Color', value: pick('color') },
            { header: 'Scope', value: pick('scope') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'Core', value: (row) => (row.isCore ? 'Yes' : 'No') },
        ],
    },
    {
        key: 'notePages',
        file: 'note-pages.csv',
        label: 'Note Pages',
        description: 'Note and endorsement content: titles, notebooks, authors and the text itself.',
        columns: [
            { header: 'Title', value: pick('title') },
            { header: 'Notebook ID', value: pick('notebookId') },
            { header: 'Type', value: pick('type') },
            { header: 'Matter ID', value: pick('matterId') },
            { header: 'Property ID', value: pick('propertyId') },
            { header: 'Author ID', value: pick('authorId') },
            { header: 'Created', value: pick('createdAt') },
            { header: 'Updated', value: pick('updatedAt') },
            { header: 'Content', value: pick('content') },
        ],
    },
    {
        key: 'researchNotebooks',
        file: 'research-notebooks.csv',
        label: 'Research Notebooks',
        description: 'Research Studio notebooks.',
        product: 'legal',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Matter ID', value: pick('matterId') },
        ],
    },
    {
        key: 'researchSources',
        file: 'research-sources.csv',
        label: 'Research Sources',
        description: 'Sources added to research notebooks (text, PDF and web).',
        product: 'legal',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Notebook ID', value: pick('notebookId') },
            { header: 'Type', value: pick('type') },
            { header: 'URL', value: pick('url') },
            { header: 'Content', value: pick('content') },
        ],
    },
    {
        key: 'workflows',
        file: 'workflows.csv',
        label: 'Workflows',
        description: 'Stage workflow definitions per matter type.',
        product: 'legal',
        columns: [
            { header: 'Matter Type', value: pick('type') },
            { header: 'Stages', value: (row) => (Array.isArray(row.default?.stages) ? row.default.stages.join(' → ') : '') },
            { header: 'Suggestions', value: pick('default.suggestions') },
        ],
    },
    {
        key: 'checklistTemplates',
        file: 'checklist-templates.csv',
        label: 'Checklist Templates',
        description: 'Reusable checklist templates and their items.',
        product: 'legal',
        columns: [
            { header: 'Name', value: pick('name') },
            { header: 'Items', value: (row) => (Array.isArray(row.items) ? row.items.map((i: any) => i?.text).filter(Boolean).join('; ') : '') },
            { header: 'Relevant Matter Types', value: (row) => (Array.isArray(row.relevantMatterTypes) ? row.relevantMatterTypes.join('; ') : '') },
        ],
    },
];

/** Look up an entity definition by its AppState table key. */
export function getPortabilityEntity(key: string): PortabilityEntityDef | undefined {
    return PORTABILITY_ENTITIES.find((e) => e.key === key);
}

/** Build the CSV body (header row + data rows, RFC-4180, CRLF). No BOM. */
export function buildEntityCsv(def: PortabilityEntityDef, rows: unknown[]): string {
    const lines = [def.columns.map((c) => csvField(c.header)).join(',')];
    for (const row of rows || []) {
        lines.push(def.columns.map((c) => csvField(toCell(c.value(row)))).join(','));
    }
    return lines.join('\r\n');
}

/** CSV with the UTF-8 BOM — the exact bytes that ship inside the ZIP. */
export function entityCsvWithBom(def: PortabilityEntityDef, rows: unknown[]): string {
    return `\uFEFF${buildEntityCsv(def, rows)}`;
}

/** Single-category export: download one clean `.csv` (e.g. matters.csv). */
export function downloadEntityCsv(key: string, rows: unknown[]): void {
    const def = getPortabilityEntity(key);
    if (!def) throw new Error(`Unknown export category: ${key}`);
    downloadCsv(def.file, buildEntityCsv(def, rows));
}

export interface PortabilityBundleMeta {
    firmName?: string;
    firmId?: string;
    product?: string;
    exportedBy?: string;
}

/** The categories included in a bundle: product-appropriate, non-empty tables. */
export function collectPortabilityCategories(
    state: Record<string, any>,
    product?: string,
): Array<{ def: PortabilityEntityDef; rows: unknown[] }> {
    // Firm records carry either the capability names (legal/property/unified)
    // or the brand names (vega/atrium) — normalize to the capability set.
    const normalized =
        product === 'vega' ? 'legal'
        : product === 'atrium' ? 'property'
        : (product as 'legal' | 'property' | 'unified' | undefined);
    return PORTABILITY_ENTITIES.filter((def) => {
        if (!def.product) return true;
        if (def.product === 'legal') return normalized === 'legal' || normalized === 'unified' || normalized === undefined;
        return normalized === 'property' || normalized === 'unified' || normalized === undefined;
    })
        .map((def) => ({ def, rows: (state as any)[def.key] || [] }))
        .filter(({ rows }) => Array.isArray(rows) && rows.length > 0);
}

/** The README.txt manifest shipped at the root of the bundle. */
export function buildPortabilityReadme(
    categories: Array<{ def: PortabilityEntityDef; rows: unknown[] }>,
    meta: PortabilityBundleMeta,
): string {
    const exportedAt = new Date();
    const lines: string[] = [
        'PRACTICEPRO DATA EXPORT',
        '=======================',
        `Exported: ${exportedAt.toISOString()}`,
        meta.firmName ? `Firm: ${meta.firmName}` : '',
        meta.firmId ? `Firm ID: ${meta.firmId}` : '',
        meta.product ? `Product: ${meta.product}` : '',
        meta.exportedBy ? `Exported by: ${meta.exportedBy}` : '',
        '',
        'This archive contains your workspace data as categorized CSV',
        'spreadsheets. The files are UTF-8 with a BOM, so they open cleanly',
        'in Microsoft Excel and Google Sheets (Naira amounts and text render',
        'correctly). Empty categories are omitted.',
        '',
        'FILES',
        '-----',
    ].filter((l) => l !== '');
    for (const { def, rows } of categories) {
        lines.push(`${def.file} (${rows.length} row${rows.length === 1 ? '' : 's'}) — ${def.description}`);
    }
    lines.push(
        '',
        'NOTES',
        '-----',
        '• Values are exported exactly as stored in PracticePro.',
        '• Identifiers (e.g. Matter ID, Client ID) reference the IDs shown in',
        '  the app and let you cross-reference rows across files.',
        '• This export is a snapshot for your records — restoring it back',
        '  into PracticePro is not an automated process.',
    );
    return lines.join('\r\n');
}

/** Full workspace bundle: a `.zip` of categorized CSVs + README.txt. */
export async function downloadPortabilityZip(
    state: Record<string, any>,
    meta: PortabilityBundleMeta,
): Promise<string> {
    const categories = collectPortabilityCategories(state, meta.product);
    const zip = new JSZip();
    zip.file('README.txt', buildPortabilityReadme(categories, meta));
    for (const { def, rows } of categories) {
        zip.file(def.file, entityCsvWithBom(def, rows));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const filename = `practicepro-export-${new Date().toISOString().split('T')[0]}.zip`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return filename;
}
