/**
 * dataPortabilityExport.test.ts — the CSV/ZIP data-portability contract
 * (owner brief 2026-12-15).
 *
 * Lawyers and non-technical users cannot work with raw .json dumps, so:
 *   • a single category exports as one clean .csv (matters.csv, …);
 *   • the full workspace bundle exports as a .zip of categorized CSVs
 *     plus a plain-text README.txt manifest;
 *   • every CSV carries a UTF-8 BOM so Excel/Google Sheets render the
 *     Naira symbol (₦) and other text cleanly.
 *
 * These tests pin the pure helpers (cell rendering, quoting, curated
 * columns, product filtering, README content) and the source wiring
 * (DataProvider exports the ZIP, the Settings card offers single-category
 * CSV buttons, nothing downloads .json by default anymore).
 */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
    toCell,
    buildEntityCsv,
    entityCsvWithBom,
    buildPortabilityReadme,
    collectPortabilityCategories,
    getPortabilityEntity,
    PORTABILITY_ENTITIES,
} from '../../src/utils/dataPortabilityExport';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = existsSync(join('convex', 'visitorManagement.ts')) ? process.cwd() : join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf-8');

describe('data portability — CSV building', () => {
    it('renders cells honestly: scalars pass through, nulls blank, objects compact JSON', () => {
        expect(toCell('Ada Obi')).toBe('Ada Obi');
        expect(toCell(125000)).toBe('125000');
        expect(toCell(null)).toBe('');
        expect(toCell(undefined)).toBe('');
        expect(toCell({ a: 1 })).toBe('{"a":1}');
        expect(toCell(['x', 'y'])).toBe('["x","y"]');
    });

    it('builds RFC-4180 CSV with CRLF rows and quoted fields (₦, commas, embedded quotes)', () => {
        const def = getPortabilityEntity('invoices')!;
        const csv = buildEntityCsv(def, [
            {
                invoiceNumber: 'INV-001',
                client: { name: 'Ada "AC" Obi' },
                matter: { title: 'Sino Truck Recovery' },
                status: 'Issued',
                total_amount: 1250000,
            },
        ]);
        expect(csv).toContain('Invoice Number,Client,Matter,Product,Status');
        const lines = csv.split('\r\n');
        expect(lines).toHaveLength(2);
        expect(lines[1]).toContain('"Ada ""AC"" Obi"');
        expect(lines[1]).toContain('INV-001');
        expect(lines[1]).toContain('1250000');
    });

    it('every CSV ships with the UTF-8 BOM so Excel opens ₦ cleanly', () => {
        const def = getPortabilityEntity('contacts')!;
        const withBom = entityCsvWithBom(def, [{ name: 'Ada', email: 'ada@example.ng' }]);
        expect(withBom.charCodeAt(0)).toBe(0xfeff);
        expect(withBom.startsWith('\uFEFFName,')).toBe(true);
    });

    it('the entity catalog uses the clean, categorized filenames from the brief', () => {
        const byKey = Object.fromEntries(PORTABILITY_ENTITIES.map((e) => [e.key, e.file]));
        expect(byKey).toMatchObject({
            matters: 'matters.csv',
            contacts: 'contacts.csv',
            properties: 'properties.csv',
            invoices: 'invoices.csv',
            tasks: 'tasks.csv',
            documents: 'documents.csv',
            expenses: 'expenses.csv',
            timeEntries: 'time-entries.csv',
        });
        // Every entity has a README description and at least 2 curated columns.
        for (const e of PORTABILITY_ENTITIES) {
            expect(e.description.length).toBeGreaterThan(10);
            expect(e.columns.length).toBeGreaterThan(1);
        }
    });
});

describe('data portability — bundle composition', () => {
    const state = {
        matters: [{ id: 'm1', title: 'Divorce', court: 'Lagos High Court' }],
        properties: [{ id: 'p1', address: '12 Lekki Phase 1' }],
        contacts: [],
        invoices: [{ invoiceNumber: 'INV-9' }],
    };

    it('includes only non-empty tables, filtered by product', () => {
        // Vega (legal): no properties; empty contacts omitted.
        const vega = collectPortabilityCategories(state, 'vega');
        expect(vega.map((c) => c.def.key)).toEqual(['matters', 'invoices']);
        // Atrium (property): no matters.
        const atrium = collectPortabilityCategories(state, 'atrium');
        expect(atrium.map((c) => c.def.key)).toEqual(['properties', 'invoices']);
        // Komplete (unified): both.
        const komplete = collectPortabilityCategories(state, 'unified');
        expect(komplete.map((c) => c.def.key)).toEqual(['matters', 'properties', 'invoices']);
    });

    it('the README manifest names every file, its row count and what it contains', () => {
        const categories = collectPortabilityCategories(state, 'unified');
        const readme = buildPortabilityReadme(categories, {
            firmName: 'Obi & Partners',
            product: 'unified',
            exportedBy: 'founder@obi.ng',
        });
        expect(readme).toContain('PRACTICEPRO DATA EXPORT');
        expect(readme).toContain('Firm: Obi & Partners');
        expect(readme).toContain('matters.csv (1 row)');
        expect(readme).toContain('properties.csv (1 row)');
        expect(readme).toContain('invoices.csv (1 row)');
        expect(readme).not.toContain('contacts.csv');
        // Plain text, CRLF lines.
        expect(readme).toContain('\r\n');
    });
});

describe('data portability — the ZIP bundle is a real archive of CSVs + README', () => {
    it('zips the categorized CSVs with BOMs and the README.txt manifest', async () => {
        // Reimplement the zip assembly with the same public helpers the
        // download path uses (downloadPortabilityZip itself triggers a
        // browser download — document/URL are unavailable in Node).
        const state = {
            matters: [{ referenceNumber: 'PP/2026/001', title: 'Sino Truck Recovery', court: 'Lagos' }],
            invoices: [{ invoiceNumber: 'INV-001', client: { name: 'Ada Obi' }, total_amount: 750000 }],
        };
        const categories = collectPortabilityCategories(state, 'legal');
        const zip = new JSZip();
        zip.file('README.txt', buildPortabilityReadme(categories, { firmName: 'Obi & Partners' }));
        for (const { def, rows } of categories) {
            zip.file(def.file, entityCsvWithBom(def, rows));
        }
        const blob = await zip.generateAsync({ type: 'blob' });
        const loaded = await JSZip.loadAsync(await blob.arrayBuffer());

        const readme = await loaded.file('README.txt')!.async('string');
        expect(readme).toContain('PRACTICEPRO DATA EXPORT');

        const matters = await loaded.file('matters.csv')!.async('string');
        expect(matters.charCodeAt(0)).toBe(0xfeff);
        expect(matters).toContain('PP/2026/001');
        expect(matters).toContain('Sino Truck Recovery');

        const invoices = await loaded.file('invoices.csv')!.async('string');
        expect(invoices.charCodeAt(0)).toBe(0xfeff);
        expect(invoices).toContain('Ada Obi');
        expect(invoices).toContain('750000');

        // No raw JSON dump inside the bundle (JSZip returns null for absent).
        expect(loaded.file('practicepro-export.json')).toBeNull();
        expect(Object.keys(loaded.files).every((name) => name.endsWith('.csv') || name === 'README.txt')).toBe(true);
    });
});

describe('data portability — source wiring (no raw .json by default)', () => {
    it('DataProvider exports the ZIP bundle and the single-category CSVs', () => {
        const provider = read('src/contexts/DataProvider.tsx');
        expect(provider).toContain('downloadPortabilityZip');
        expect(provider).toContain('downloadEntityCsv');
        expect(provider).toContain('handleExportCategory');
        // The old raw-JSON dump path is gone.
        expect(provider).not.toContain("type: 'application/json'");
        expect(provider).not.toContain('practicepro-export-${new Date().toISOString().split(\'T\')[0]}.json');
    });

    it('the Data & Export card offers single-category CSV downloads and an honest ZIP description', () => {
        const card = read('src/components/settings/DataManagementSettings.tsx');
        expect(card).toContain('handleExportCategory');
        expect(card).toContain('singleExportCategories');
        expect(card).toContain('matters.csv, contacts.csv, invoices.csv');
        expect(card).toContain('README.txt');
        // No promise of a JSON backup file.
        expect(card).not.toContain('JSON backup file');
    });
});
