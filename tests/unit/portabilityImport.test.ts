/**
 * @vitest-environment jsdom
 * portabilityImport.test.ts — dry-run validation and the change plan:
 * the guardrails that stop a bad or duplicate import before any write.
 */
import { describe, expect, it } from 'vitest';
import { parseCsvImport, validateImport } from '../../src/portability/importService';
import { buildImportPlan } from '../../src/portability/plan';

const contactsCsv = (rows: string[]) => ['Name,Email,Phone', ...rows].join('\r\n');

describe('portability import — parsing', () => {
    it('parses a CSV as one entity sheet with a manifest', () => {
        const parsed = parseCsvImport(contactsCsv(['Ada Obi,ada@example.ng,08012345678']), 'contacts');
        expect(parsed.format).toBe('csv');
        expect(parsed.entity?.key).toBe('contacts');
        expect(parsed.workbook.sheets.map((sheet) => sheet.name)).toEqual(['_meta', 'Contacts']);
        expect(parsed.workbook.meta?.exportMode).toBe('live');
    });

    it('rejects an empty CSV', () => {
        expect(() => parseCsvImport('', 'contacts')).toThrow(/empty/i);
    });
});

describe('portability import — validation', () => {
    it('accepts a clean contacts sheet', () => {
        const parsed = parseCsvImport(contactsCsv(['Ada Obi,ada@example.ng,08012345678']), 'contacts');
        const validation = validateImport(parsed, { product: 'legal', existingState: {} });
        expect(validation.ok).toBe(true);
        expect(validation.issues.filter((issue) => issue.level === 'error')).toHaveLength(0);
        expect(validation.entities[0].rows).toHaveLength(1);
    });

    it('rejects an unexpected header and a missing required column', () => {
        const badHeader = parseCsvImport('Full Name,Email\nAda,ada@example.ng', 'contacts');
        expect(validateImport(badHeader, { product: 'legal', existingState: {} }).issues.some(
            (issue) => issue.code === 'unexpected-column' && issue.level === 'error',
        )).toBe(true);

        const missing = parseCsvImport('Email,Phone\nada@example.ng,08012345678', 'contacts');
        expect(validateImport(missing, { product: 'legal', existingState: {} }).issues.some(
            (issue) => issue.code === 'missing-column' && issue.level === 'error',
        )).toBe(true);
    });

    it('rejects an invalid enum before commit', () => {
        const matters = parseCsvImport(
            'Reference Number,Title,Status\nMAT/001,Sample Matter,Definitely Not A Status',
            'matters',
        );
        const validation = validateImport(matters, { product: 'legal', existingState: {} });
        expect(validation.ok).toBe(false);
        expect(validation.issues.some((issue) => issue.code === 'invalid-value' && issue.column === 'Status')).toBe(true);
    });

    it('rejects duplicate natural keys inside one file', () => {
        const parsed = parseCsvImport(contactsCsv([
            'Ada Obi,ada@example.ng,08012345678',
            'Ada Again,ada@example.ng,08012345679',
        ]), 'contacts');
        const validation = validateImport(parsed, { product: 'legal', existingState: {} });
        expect(validation.ok).toBe(false);
        expect(validation.issues.some((issue) => issue.code === 'duplicate-natural-key')).toBe(true);
    });

    it('rejects an ambiguous email match instead of guessing', () => {
        const parsed = parseCsvImport(contactsCsv(['Ada Obi,ada@example.ng,08012345678']), 'contacts');
        const validation = validateImport(parsed, {
            product: 'legal',
            existingState: {
                contacts: [
                    { id: 'c1', email: 'ada@example.ng', name: 'Ada One' },
                    { id: 'c2', email: 'ada@example.ng', name: 'Ada Two' },
                ],
            },
        });
        expect(validation.issues.some((issue) => issue.code === 'ambiguous-natural-key' || issue.code === 'ambiguous-reference' || issue.code === 'duplicate-natural-key')).toBe(true);
    });
});

describe('portability import — change plan', () => {
    it('creates new records and resolves a contact email reference', () => {
        const parsed = parseCsvImport(
            'Reference Number,Title,Client ID\nMAT/001,Sample Matter,ada@example.ng',
            'matters',
        );
        const existingState = { contacts: [{ id: 'c1', email: 'ada@example.ng', name: 'Ada Obi' }] };
        const validation = validateImport(parsed, { product: 'legal', existingState });
        expect(validation.ok).toBe(true);
        const plan = buildImportPlan(validation, existingState);
        expect(plan.created).toBe(1);
        expect(plan.entities[0].rows[0].action).toBe('create');
        expect(plan.entities[0].rows[0].data.clientId).toBe('c1');
    });

    it('updates an existing record through its natural key', () => {
        const parsed = parseCsvImport(contactsCsv(['Ada Obi Updated,ada@example.ng,08012345678']), 'contacts');
        const existingState = { contacts: [{ id: 'c1', email: 'ada@example.ng', name: 'Ada Obi', phone: '08012345678' }] };
        const validation = validateImport(parsed, { product: 'legal', existingState });
        const plan = buildImportPlan(validation, existingState);
        expect(plan.updated).toBe(1);
        expect(plan.entities[0].rows[0].action).toBe('update');
        expect(plan.entities[0].rows[0].recordId).toBe('c1');
        expect(plan.entities[0].rows[0].data.name).toBe('Ada Obi Updated');
    });

    it('skips an unchanged row instead of rewriting it', () => {
        const parsed = parseCsvImport(contactsCsv(['Ada Obi,ada@example.ng,08012345678']), 'contacts');
        const existingState = { contacts: [{ id: 'c1', email: 'ada@example.ng', name: 'Ada Obi', phone: '08012345678' }] };
        const validation = validateImport(parsed, { product: 'legal', existingState });
        const plan = buildImportPlan(validation, existingState);
        expect(plan.skipped).toBe(1);
        expect(plan.entities[0].rows[0].action).toBe('skip');
    });

    it('uses an explicit Record ID when it exists, and warns when it does not', () => {
        const parsed = parseCsvImport('Record ID,Name,Email\nc1,Ada Renamed,ada@example.ng', 'contacts');
        const existingState = { contacts: [{ id: 'c1', email: 'ada@example.ng', name: 'Ada Obi' }] };
        const validation = validateImport(parsed, { product: 'legal', existingState });
        const plan = buildImportPlan(validation, existingState);
        expect(plan.updated).toBe(1);

        const ghost = parseCsvImport('Record ID,Name,Email\ndoes-not-exist,New Person,new@example.ng', 'contacts');
        const ghostPlan = buildImportPlan(validateImport(ghost, { product: 'legal', existingState }), existingState);
        expect(ghostPlan.created).toBe(1);
        expect(ghostPlan.issues.some((issue) => issue.code === 'record-id-not-found')).toBe(true);
    });

    it('marks only created sample records with the provenance marker', () => {
        const parsed = parseCsvImport(contactsCsv(['Sample Person,sample@demo.example,08000000001']), 'contacts');
        parsed.workbook.meta = { ...(parsed.workbook.meta ?? {}), exportMode: 'sample' };
        const validation = validateImport(parsed, { product: 'legal', existingState: {} });
        const plan = buildImportPlan(validation, {});
        expect(plan.sample).toBe(true);
        expect(plan.entities[0].rows[0].data.isSampleData).toBe(true);
        expect(plan.entities[0].rows[0].data.sampleProvenance).toBe('practicepro-sample-generator-v1');
    });

    it('ignores the proceedings-owned Next Adjourned Date column instead of writing it', () => {
        const parsed = parseCsvImport(
            'Reference Number,Title,Next Adjourned Date\nMAT/001,Sample Matter,2026-02-01',
            'matters',
        );
        const validation = validateImport(parsed, { product: 'legal', existingState: {} });
        expect(validation.issues.some((issue) => issue.code === 'export-only-column' && issue.column === 'Next Adjourned Date')).toBe(true);
        const plan = buildImportPlan(validation, {});
        expect(plan.entities[0].rows[0].data.nextAdjournedDate).toBeUndefined();
    });
});
