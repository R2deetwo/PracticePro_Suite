/**
 * sampleData — clearly fictitious dataset generator.
 * ===========================================================================
 * The advisory is explicit: sample data must never copy a real workspace
 * record, must be internally consistent, and must carry a verified
 * provenance marker so the purge can remove only what the generator created.
 *
 * Every identity here is obviously synthetic ("Sample …"), every email uses
 * the reserved `demo.example` domain, and every phone uses a clearly
 * non-production pattern. Records reference each other through natural keys
 * (contact email, matter reference, property name) so the import pipeline can
 * resolve the relationships after creation.
 */

import {
  SAMPLE_PROVENANCE,
  entitiesForProduct,
  importableEntities,
  type PortabilityEntity,
} from './entityRegistry';
import type { XlsxSheet } from './xlsxWriter';
import { META_SHEET_NAME, WORKBOOK_SCHEMA_VERSION } from './entityRegistry';
import { displayValue, recordIdOf } from './columnValues';

const DEMO_DOMAIN = 'demo.example';

const CONTACTS = [
  { name: 'Sample Client One', email: `client.one@${DEMO_DOMAIN}`, phone: '08000000001', contactType: 'Client', category: 'Individual', address: '1 Sample Close, Lagos' },
  { name: 'Sample Client Two', email: `client.two@${DEMO_DOMAIN}`, phone: '08000000002', contactType: 'Client', category: 'Corporate', companyName: 'Sample Client Two Ltd' },
  { name: 'Sample Landlord', email: `landlord@${DEMO_DOMAIN}`, phone: '08000000003', contactType: 'Landlord', category: 'Individual' },
  { name: 'Sample Vendor', email: `vendor@${DEMO_DOMAIN}`, phone: '08000000004', contactType: 'Vendor', category: 'Corporate' },
  { name: 'Sample Opposing Counsel', email: `counsel@${DEMO_DOMAIN}`, phone: '08000000005', contactType: 'Opposing Counsel', companyName: 'Sample Counsel Chambers' },
  { name: 'Sample Resident', email: `resident@${DEMO_DOMAIN}`, phone: '08000000006', contactType: 'Resident', category: 'Individual' },
];

const MATTERS = [
  { referenceNumber: 'SAMPLE/MAT/001', title: 'Sample Matter — Contract Review', type: 'Civil', status: 'Active', stage: 'Pleadings', court: 'Sample High Court', clientId: CONTACTS[0].email },
  { referenceNumber: 'SAMPLE/MAT/002', title: 'Sample Matter — Tenancy Dispute', type: 'Civil', status: 'Active', stage: 'Filing', court: 'Sample High Court', clientId: CONTACTS[1].email },
  { referenceNumber: 'SAMPLE/MAT/003', title: 'Sample Matter — Debt Recovery', type: 'Civil', status: 'Closed', stage: 'Judgment', court: 'Sample High Court', clientId: CONTACTS[2].email },
];

const PROPERTIES = [
  { name: 'Sample Estate One', address: '2 Sample Avenue, Lagos', category: 'Residential', status: 'Occupied', propertyType: 'Detached House', ownershipType: 'Freehold', value: 125000000, rentCollectionMode: 'Monthly', contactId: CONTACTS[2].email },
  { name: 'Sample Estate Two', address: '3 Sample Avenue, Lagos', category: 'Commercial', status: 'Partially Occupied', propertyType: 'Office Block', ownershipType: 'Leasehold', value: 240000000, rentCollectionMode: 'Quarterly', contactId: CONTACTS[2].email },
  { name: 'Sample Estate Three', address: '4 Sample Avenue, Abuja', category: 'Residential', status: 'Vacant', propertyType: 'Terrace', ownershipType: 'Freehold', value: 98000000, rentCollectionMode: 'Monthly' },
];

const TASKS = [
  { title: 'Sample Task — Review Lease', status: 'Pending', priority: 'Medium', dueDate: '2026-01-15', matterId: MATTERS[0].referenceNumber },
  { title: 'Sample Task — File Motion', status: 'Pending', priority: 'High', dueDate: '2026-01-20', matterId: MATTERS[1].referenceNumber },
  { title: 'Sample Task — Serve Process', status: 'Pending', priority: 'High', dueDate: '2026-01-25', matterId: MATTERS[0].referenceNumber },
  { title: 'Sample Task — Inspection', status: 'Pending', priority: 'Low', dueDate: '2026-02-01' },
  { title: 'Sample Task — Rent Review', status: 'Pending', priority: 'Medium', dueDate: '2026-02-05' },
];

const EVENTS = [
  { title: 'Sample Hearing', type: 'Hearing', date: '2026-01-18', status: 'Scheduled', matterId: MATTERS[0].referenceNumber, court: 'Sample High Court' },
  { title: 'Sample Inspection', type: 'Inspection', date: '2026-01-22', status: 'Scheduled' },
  { title: 'Sample Client Meeting', type: 'Meeting', date: '2026-01-28', status: 'Scheduled', matterId: MATTERS[1].referenceNumber },
];

const TIME_ENTRIES = [
  { date: '2026-01-05', matterId: MATTERS[0].referenceNumber, duration: 1.5, rate: 50000, billable: true, description: 'Sample time entry — contract review' },
  { date: '2026-01-06', matterId: MATTERS[1].referenceNumber, duration: 2, rate: 50000, billable: true, description: 'Sample time entry — tenancy advice' },
  { date: '2026-01-07', matterId: MATTERS[0].referenceNumber, duration: 0.5, rate: 50000, billable: false, description: 'Sample time entry — internal review' },
];

const EXPENSES = [
  { date: '2026-01-05', matterId: MATTERS[0].referenceNumber, amount: 15000, isBillable: true, description: 'Sample expense — filing fee' },
  { date: '2026-01-09', matterId: MATTERS[1].referenceNumber, amount: 8500, isBillable: false, description: 'Sample expense — travel' },
];

const SAMPLE_RECORDS: Record<string, Record<string, unknown>[]> = {
  contacts: CONTACTS,
  matters: MATTERS,
  properties: PROPERTIES,
  tasks: TASKS,
  events: EVENTS,
  timeEntries: TIME_ENTRIES,
  expenses: EXPENSES,
};

/** Entities that can carry sample rows for a product. */
export function sampleEntities(product?: string): PortabilityEntity[] {
  return importableEntities().filter((entity) => entitiesForProduct(product).includes(entity));
}

/** Fictitious rows for one entity (empty when the entity has no sample set). */
export function sampleRecordsFor(entity: PortabilityEntity): Record<string, unknown>[] {
  return (SAMPLE_RECORDS[entity.key] ?? []).map((row) => ({ ...row }));
}

function metaRows(product?: string): string[][] {
  return [
    ['schemaVersion', String(WORKBOOK_SCHEMA_VERSION)],
    ['productScope', product ?? ''],
    ['exportedAt', new Date().toISOString()],
    ['exportMode', 'sample'],
    ['formatVersion', '1'],
    ['sampleProvenance', SAMPLE_PROVENANCE],
    ['notice', 'Fictitious sample data. Importing it creates marked records that can be purged from Settings.'],
  ];
}

/** Build a sample workbook: _meta + one sheet per importable entity. */
export function buildSampleSheets(product?: string): XlsxSheet[] {
  const sheets: XlsxSheet[] = [
    { name: META_SHEET_NAME, headers: ['Field', 'Value'], rows: metaRows(product) },
  ];
  for (const entity of sampleEntities(product)) {
    const records = sampleRecordsFor(entity);
    if (records.length === 0) continue;
    sheets.push({
      name: entity.sheetName,
      headers: ['Record ID', ...entity.columns.map((c) => c.header)],
      rows: records.map((record) => ['', ...entity.columns.map((c) => displayValue(c, record))]),
    });
  }
  return sheets;
}

/** Sheet rows for an existing-state export (shared by export and backup). */
export function entitySheetsFor(
  state: Record<string, any[]>,
  entities: PortabilityEntity[],
): XlsxSheet[] {
  const sheets: XlsxSheet[] = [];
  for (const entity of entities) {
    const rows = (state[entity.key] ?? []) as any[];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    sheets.push({
      name: entity.sheetName,
      headers: ['Record ID', ...entity.columns.map((c) => c.header)],
      rows: rows.map((row) => [recordIdOf(row), ...entity.columns.map((c) => displayValue(c, row))]),
    });
  }
  return sheets;
}
