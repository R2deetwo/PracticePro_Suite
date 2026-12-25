/**
 * entityRegistry — the ONE shared catalog for PracticePro data portability.
 * ===========================================================================
 * Why one catalog (data-portability upgrade, 2026-12-23):
 *   CSV export, XLSX export, blank templates, sample workbooks, local backups
 *   and the import validator all describe the same records. Previously the
 *   CSV/ZIP path carried its own 15 definitions with display-only accessors
 *   and no field names, so it could not be reused for import and could not
 *   export a record identifier (the README cross-reference claim was false).
 *
 *   This module is the authoritative source. It keeps the human-readable
 *   headers, curated order, product gating and filenames that the existing
 *   CSV/ZIP export and its tests rely on, and adds what a workbook contract
 *   needs: a stable column key, a stored field path, a kind, importability,
 *   required flags and a natural key.
 *
 *   Legacy CSV/ZIP still renders through `src/utils/dataPortabilityExport.ts`,
 *   which adapts these definitions to its `(header, value)` shape. New code
 *   uses this catalog directly. Do not add a second catalog.
 *
 * RULES
 *   - Money stays in the application's stored shape (integer kobo in the
 *     financial model). The portability layer never computes money.
 *   - Binary attachments are never columns. Document *metadata* is portable;
 *     the file bytes are not.
 *   - Columns marked `derived` are display conveniences built from related
 *     records (e.g. invoice client name) and are never importable.
 *   - `importable: false` on a column means the field exists on the record
 *     but must not be written by an import (financial/tax sub-objects etc.).
 */

export type LegacyProductGate = 'legal' | 'property';

export type ColumnKind =
  | 'text' | 'number' | 'money' | 'date' | 'boolean' | 'enum' | 'reference' | 'json';

/** How the legacy CSV/ZIP renderer turns a stored value into a cell. */
export type ColumnFormat =
  | 'text'
  | 'yes-no'
  | 'join'
  | 'arrow-join'
  | 'checklist-items'
  | 'deductible-three-state';

export interface PortabilityColumn {
  /** Stable machine key (workbook headers are matched by header OR key). */
  key: string;
  /** Human-readable header — the string users see in Excel/Sheets. */
  header: string;
  /** Stored field path ('title', 'client.name', 'taxDeductibility.reason'). */
  field: string;
  kind?: ColumnKind;
  format?: ColumnFormat;
  /** Required in an import template / validated before commit. */
  required?: boolean;
  /** false = never written by an import even on an importable entity. */
  importable?: boolean;
  /** true = display-only (built from related records); never importable. */
  derived?: boolean;
  /** Allowed values when kind === 'enum'. */
  enum?: readonly string[];
  /** Free-text hint shown in the template's second row (optional). */
  hint?: string;
}

export type NaturalKeyNormalize = 'email' | 'phone' | 'text';

export interface NaturalKeySpec {
  field: string;
  normalize: NaturalKeyNormalize;
  /** Second candidate checked only when the primary value is empty. */
  fallbackField?: string;
}

export interface PortabilityEntity {
  /** AppState table key AND Convex table name ('matters', 'contacts', …). */
  key: string;
  /** Legacy CSV filename (kept byte-for-byte for the ZIP contract). */
  file: string;
  label: string;
  description: string;
  /** Excel sheet name (<= 31 chars, invalid path chars stripped). */
  sheetName: string;
  /** Product gate for the legacy CSV/ZIP catalog. */
  product?: LegacyProductGate;
  columns: PortabilityColumn[];
  /** Whether an import may write this entity. */
  importable: boolean;
  /** Stable matching key used to turn a duplicate import into an update. */
  naturalKey?: NaturalKeySpec;
}

const col = (
  key: string,
  header: string,
  field: string,
  extra: Partial<PortabilityColumn> = {},
): PortabilityColumn => ({ key, header, field, ...extra });

export const PORTABILITY_CATALOG: PortabilityEntity[] = [
  {
    key: 'matters',
    file: 'matters.csv',
    label: 'Matters',
    description: 'One row per matter/case: reference, title, court, stage, status, billing setup.',
    sheetName: 'Matters',
    product: 'legal',
    importable: true,
    naturalKey: { field: 'referenceNumber', normalize: 'text' },
    columns: [
      col('referenceNumber', 'Reference Number', 'referenceNumber', { required: true }),
      col('suitNumber', 'Suit Number', 'suitNumber'),
      col('title', 'Title', 'title', { required: true }),
      col('type', 'Type', 'type'),
      col('subCategory', 'Sub-category', 'subCategory'),
      col('clientId', 'Client ID', 'clientId', { kind: 'reference' }),
      col('court', 'Court', 'court'),
      col('judicialDivision', 'Judicial Division', 'judicialDivision'),
      col('stage', 'Stage', 'stage'),
      col('status', 'Status', 'status', { kind: 'enum', enum: ['Active', 'Closed', 'Archived'] }),
      col('nextAdjournedDate', 'Next Adjourned Date', 'nextAdjournedDate', {
        kind: 'date',
        // SOLE-WRITER RULE: matters.nextAdjournedDate is written only by the
        // proceedings transaction. It stays exportable, never importable.
        importable: false,
      }),
      col('presidingJudge', 'Presiding Judge', 'presidingJudge'),
      col('courtRoom', 'Court Room', 'courtRoom'),
      col('opposingCounsel', 'Opposing Counsel', 'opposingCounsel'),
      col('assignedUsers', 'Assigned Users', 'assignedUsers', { kind: 'json', format: 'join' }),
      col('hourlyRate', 'Hourly Rate', 'hourlyRate', { kind: 'money' }),
      col('fixedFeeAmount', 'Fixed Fee Amount', 'fixedFeeAmount', { kind: 'money' }),
      col('billingModel', 'Billing Model', 'billingModel'),
      col('createdAt', 'Created', 'createdAt', { kind: 'date' }),
    ],
  },
  {
    key: 'contacts',
    file: 'contacts.csv',
    label: 'Contacts',
    description: 'Clients, landlords, residents, vendors, opposing counsel — everyone in the address book.',
    sheetName: 'Contacts',
    importable: true,
    naturalKey: { field: 'email', normalize: 'email', fallbackField: 'phone' },
    columns: [
      col('name', 'Name', 'name', { required: true }),
      col('email', 'Email', 'email', { kind: 'text' }),
      col('phone', 'Phone', 'phone', { kind: 'text' }),
      col('contactType', 'Contact Type', 'contactType'),
      col('category', 'Category', 'category'),
      col('jobTitle', 'Job Title', 'jobTitle'),
      col('companyName', 'Company', 'companyName'),
      col('address', 'Address', 'address'),
      col('website', 'Website', 'website'),
      col('identificationNumber', 'Identification Number', 'identificationNumber'),
      col('taxId', 'Tax ID', 'taxId'),
      col('nextOfKin', 'Next of Kin', 'nextOfKin'),
      col('dateOfBirth', 'Date of Birth', 'dateOfBirth', { kind: 'date' }),
      col('notes', 'Notes', 'notes'),
      col('isArchived', 'Archived', 'isArchived', { kind: 'boolean', format: 'yes-no' }),
    ],
  },
  {
    key: 'properties',
    file: 'properties.csv',
    label: 'Properties',
    description: 'One row per property: address, category, status, value and rent-collection mode.',
    sheetName: 'Properties',
    product: 'property',
    importable: true,
    naturalKey: { field: 'name', normalize: 'text' },
    columns: [
      col('name', 'Name', 'name', { required: true }),
      col('address', 'Address', 'address'),
      col('category', 'Category', 'category'),
      col('status', 'Status', 'status'),
      col('propertyType', 'Property Type', 'propertyType'),
      col('ownershipType', 'Ownership Type', 'ownershipType'),
      col('value', 'Value', 'value', { kind: 'money' }),
      col('rentCollectionMode', 'Rent Collection Mode', 'rentCollectionMode'),
      col('description', 'Description', 'description'),
      col('contactId', 'Contact ID', 'contactId', { kind: 'reference' }),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
    ],
  },
  {
    key: 'invoices',
    file: 'invoices.csv',
    label: 'Invoices',
    description: 'Issued invoices with client, matter, status, dates and money totals.',
    sheetName: 'Invoices',
    // Financial rows are never imported through the portability path: invoice
    // numbers are issued server-side by an atomic sequence and money figures
    // are recomputed by the invoice fence. Importing them would bypass both.
    importable: false,
    columns: [
      col('invoiceNumber', 'Invoice Number', 'invoiceNumber'),
      col('clientName', 'Client', 'client.name', { derived: true }),
      col('matterTitle', 'Matter', 'matter.title', { derived: true }),
      col('product', 'Product', 'product'),
      col('status', 'Status', 'status'),
      col('issueDate', 'Issue Date', 'issueDate', { kind: 'date' }),
      col('dueDate', 'Due Date', 'dueDate', { kind: 'date' }),
      col('paidDate', 'Paid Date', 'paidDate', { kind: 'date' }),
      col('subTotal', 'Subtotal', 'subTotal', { kind: 'money' }),
      col('taxAmount', 'Tax Amount', 'taxAmount', { kind: 'money' }),
      col('totalAmount', 'Total', 'total_amount', { kind: 'money' }),
      col('amountPaid', 'Amount Paid', 'amountPaid', { kind: 'money' }),
      col('paymentMethod', 'Payment Method', 'paymentMethod'),
      col('provider', 'Provider', 'provider'),
    ],
  },
  {
    key: 'tasks',
    file: 'tasks.csv',
    label: 'Tasks',
    description: 'Every task: status, priority, due date, assignees and matter link.',
    sheetName: 'Tasks',
    importable: true,
    columns: [
      col('title', 'Title', 'title', { required: true }),
      col('status', 'Status', 'status'),
      col('priority', 'Priority', 'priority'),
      col('dueDate', 'Due Date', 'dueDate', { kind: 'date' }),
      col('assignedUsers', 'Assigned Users', 'assignedUsers', { kind: 'json', format: 'join' }),
      col('assigneeType', 'Assignee Type', 'assigneeType'),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('isSharedWithPortal', 'Shared With Portal', 'isSharedWithPortal', { kind: 'boolean', format: 'yes-no' }),
      col('createdAt', 'Created', 'createdAt', { kind: 'date' }),
      col('description', 'Description', 'description'),
    ],
  },
  {
    key: 'documents',
    file: 'documents.csv',
    label: 'Documents',
    description: 'Document records: titles, matter/property links, filing dates and litigation status (not the binary files).',
    sheetName: 'Documents',
    // Document metadata is exportable but not importable: rows reference file
    // storage objects that an import cannot recreate.
    importable: false,
    columns: [
      col('title', 'Title', 'title'),
      col('matterTitle', 'Matter', 'matter.title', { derived: true }),
      col('propertyTitle', 'Property', 'property.title', { derived: true }),
      col('categoryId', 'Category ID', 'categoryId'),
      col('dateFiled', 'Date Filed', 'dateFiled', { kind: 'date' }),
      col('source', 'Source', 'source'),
      col('uploadedBy', 'Uploaded By', 'uploadedBy'),
      col('isCourtProcess', 'Court Process', 'isCourtProcess', { kind: 'boolean', format: 'yes-no' }),
      col('litigationStatus', 'Litigation Status', 'litigationStatus'),
      col('isSharedWithClient', 'Shared With Client', 'isSharedWithClient', { kind: 'boolean', format: 'yes-no' }),
      col('isSignatureRequested', 'Signature Requested', 'isSignatureRequested', { kind: 'boolean', format: 'yes-no' }),
      col('summary', 'Summary', 'summary'),
    ],
  },
  {
    key: 'events',
    file: 'events.csv',
    label: 'Calendar Events',
    description: 'Calendar events: hearings, deadlines, inspections and meetings.',
    sheetName: 'Calendar Events',
    importable: true,
    columns: [
      col('title', 'Title', 'title', { required: true }),
      col('type', 'Type', 'type'),
      col('date', 'Date', 'date', { kind: 'date' }),
      col('endDate', 'End Date', 'endDate', { kind: 'date' }),
      col('status', 'Status', 'status'),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('court', 'Court', 'court'),
      col('judicialDivision', 'Judicial Division', 'judicialDivision'),
      col('assignedUsers', 'Assigned Users', 'assignedUsers', { kind: 'json', format: 'join' }),
      col('description', 'Description', 'description'),
    ],
  },
  {
    key: 'timeEntries',
    file: 'time-entries.csv',
    label: 'Time Entries',
    description: 'Billable time: date, matter, duration, rate and invoice link.',
    sheetName: 'Time Entries',
    product: 'legal',
    importable: true,
    columns: [
      col('date', 'Date', 'date', { kind: 'date' }),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('userId', 'User ID', 'user_id', { kind: 'reference' }),
      col('duration', 'Duration (hours)', 'duration', { kind: 'number' }),
      col('rate', 'Rate', 'rate', { kind: 'money' }),
      col('billable', 'Billable', 'billable', { kind: 'boolean', format: 'yes-no' }),
      col('billedInInvoiceId', 'Billed In Invoice', 'billedInInvoiceId', { kind: 'reference' }),
      col('description', 'Description', 'description'),
    ],
  },
  {
    key: 'expenses',
    file: 'expenses.csv',
    label: 'Expenses',
    description: 'Recorded expenses with amounts, deductibility and invoice links.',
    sheetName: 'Expenses',
    importable: true,
    columns: [
      col('date', 'Date', 'date', { kind: 'date' }),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('amount', 'Amount', 'amount', { kind: 'money' }),
      col('isBillable', 'Billable', 'isBillable', { kind: 'boolean', format: 'yes-no' }),
      col('taxDeductible', 'Tax Deductible', 'taxDeductibility.isDeductible', {
        format: 'deductible-three-state', importable: false,
      }),
      col('deductibilityReason', 'Deductibility Reason', 'taxDeductibility.reason', { importable: false }),
      col('billedInInvoiceId', 'Billed In Invoice', 'billedInInvoiceId', { kind: 'reference' }),
      col('description', 'Description', 'description'),
    ],
  },
  {
    key: 'noteNotebooks',
    file: 'note-notebooks.csv',
    label: 'Note Notebooks',
    description: 'Notebook containers: names, colors and scope.',
    sheetName: 'Note Notebooks',
    importable: false,
    columns: [
      col('name', 'Name', 'name'),
      col('color', 'Color', 'color'),
      col('scope', 'Scope', 'scope'),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('isCore', 'Core', 'isCore', { kind: 'boolean', format: 'yes-no' }),
    ],
  },
  {
    key: 'notePages',
    file: 'note-pages.csv',
    label: 'Note Pages',
    description: 'Note and endorsement content: titles, notebooks, authors and the text itself.',
    sheetName: 'Note Pages',
    importable: false,
    columns: [
      col('title', 'Title', 'title'),
      col('notebookId', 'Notebook ID', 'notebookId', { kind: 'reference' }),
      col('type', 'Type', 'type'),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
      col('propertyId', 'Property ID', 'propertyId', { kind: 'reference' }),
      col('authorId', 'Author ID', 'authorId', { kind: 'reference' }),
      col('createdAt', 'Created', 'createdAt', { kind: 'date' }),
      col('updatedAt', 'Updated', 'updatedAt', { kind: 'date' }),
      col('content', 'Content', 'content'),
    ],
  },
  {
    key: 'researchNotebooks',
    file: 'research-notebooks.csv',
    label: 'Research Notebooks',
    description: 'Research Studio notebooks.',
    sheetName: 'Research Notebooks',
    product: 'legal',
    importable: false,
    columns: [
      col('name', 'Name', 'name'),
      col('matterId', 'Matter ID', 'matterId', { kind: 'reference' }),
    ],
  },
  {
    key: 'researchSources',
    file: 'research-sources.csv',
    label: 'Research Sources',
    description: 'Sources added to research notebooks (text, PDF and web).',
    sheetName: 'Research Sources',
    product: 'legal',
    importable: false,
    columns: [
      col('name', 'Name', 'name'),
      col('notebookId', 'Notebook ID', 'notebookId', { kind: 'reference' }),
      col('type', 'Type', 'type'),
      col('url', 'URL', 'url'),
      col('content', 'Content', 'content'),
    ],
  },
  {
    key: 'workflows',
    file: 'workflows.csv',
    label: 'Workflows',
    description: 'Stage workflow definitions per matter type.',
    sheetName: 'Workflows',
    product: 'legal',
    importable: false,
    columns: [
      col('type', 'Matter Type', 'type'),
      col('defaultStages', 'Stages', 'default.stages', { format: 'arrow-join' }),
      col('defaultSuggestions', 'Suggestions', 'default.suggestions'),
    ],
  },
  {
    key: 'checklistTemplates',
    file: 'checklist-templates.csv',
    label: 'Checklist Templates',
    description: 'Reusable checklist templates and their items.',
    sheetName: 'Checklist Templates',
    product: 'legal',
    importable: false,
    columns: [
      col('name', 'Name', 'name'),
      col('items', 'Items', 'items', { format: 'checklist-items' }),
      col('relevantMatterTypes', 'Relevant Matter Types', 'relevantMatterTypes', { format: 'join' }),
    ],
  },
];

export const RECORD_ID_COLUMN: PortabilityColumn = {
  key: 'recordId',
  header: 'Record ID',
  field: 'id',
  kind: 'reference',
  required: false,
  importable: true,
  hint: 'Leave blank for a new record. An existing PracticePro record ID updates that record.',
};

export const SAMPLE_PROVENANCE = 'practicepro-sample-generator-v1';
export const SAMPLE_MARKER_FIELD = 'isSampleData';
export const SAMPLE_PROVENANCE_FIELD = 'sampleProvenance';

export const WORKBOOK_SCHEMA_VERSION = 1;
export const META_SHEET_NAME = '_meta';

export function getPortabilityEntityByKey(key: string): PortabilityEntity | undefined {
  return PORTABILITY_CATALOG.find((e) => e.key === key);
}

export function getPortabilityEntityBySheet(sheetName: string): PortabilityEntity | undefined {
  return PORTABILITY_CATALOG.find((e) => e.sheetName === sheetName);
}

export function importableEntities(): PortabilityEntity[] {
  return PORTABILITY_CATALOG.filter((e) => e.importable);
}

export function isImportableColumn(column: PortabilityColumn): boolean {
  return column.importable !== false && !column.derived;
}

/** The fields an import may write for an entity (server and client use this shape). */
export function importableFields(entity: PortabilityEntity): string[] {
  return entity.columns.filter(isImportableColumn).map((c) => c.field);
}

export function entitiesForProduct(product?: string): PortabilityEntity[] {
  const normalized =
    product === 'vega' ? 'legal'
      : product === 'atrium' ? 'property'
        : (product as 'legal' | 'property' | 'unified' | undefined);
  return PORTABILITY_CATALOG.filter((def) => {
    if (!def.product) return true;
    if (def.product === 'legal') return normalized === 'legal' || normalized === 'unified' || normalized === undefined;
    return normalized === 'property' || normalized === 'unified' || normalized === undefined;
  });
}

/** Workbook sheet name sanitisation (Excel limits: <=31 chars, no []:*?/\ ). */
export function safeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
}
