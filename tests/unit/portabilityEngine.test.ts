/**
 * @vitest-environment jsdom
 * portabilityEngine.test.ts — the shared engine contract: CSV parsing,
 * formula safety, XLSX round-trip, templates, live export and local backup.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCsv, toCsv, neutralizeFormula, stripBom } from '../../src/portability/csv';
import { buildXlsx } from '../../src/portability/xlsxWriter';
import { readXlsx } from '../../src/portability/xlsxReader';
import { buildTemplateSheets, buildLiveSheets, buildBackupSheets, datedFilename } from '../../src/portability/exportService';
import { buildSampleWorkbook, SAMPLE_PROVENANCE } from '../../src/portability';
import { buildEntityCsv, getPortabilityEntity } from '../../src/utils/dataPortabilityExport';

describe('portability — CSV parsing and formula safety', () => {
    it('parses RFC-4180 with escaped quotes, CRLF and a trailing newline', () => {
        const parsed = parseCsv('Name,Email\r\n"Ada ""AC"" Obi",ada@example.ng\r\nTunde,tunde@example.ng\r\n');
        expect(parsed.headers).toEqual(['Name', 'Email']);
        expect(parsed.rows).toHaveLength(2);
        expect(parsed.rows[0]).toEqual(['Ada "AC" Obi', 'ada@example.ng']);
    });

    it('strips a BOM and rejects an unterminated quoted field', () => {
        expect(stripBom('\uFEFFName,Email').startsWith('Name')).toBe(true);
        expect(() => parseCsv('"unterminated,foo')).toThrow(/unterminated/i);
    });

    it('neutralises formula triggers only in string cells', () => {
        expect(neutralizeFormula('=SUM(1,2)')).toBe("'=SUM(1,2)");
        expect(neutralizeFormula('-1000')).toBe("'-1000");
        expect(neutralizeFormula(1250000)).toBe(1250000);
        const csv = toCsv(['Name', 'Amount'], [['=HYPERLINK("x")', 1500]]);
        expect(csv).toContain("'=HYPERLINK");
        expect(csv).toContain('1500');
    });

    it('the legacy CSV export also neutralises dangerous cells', () => {
        const csv = buildEntityCsv(getPortabilityEntity('contacts')!, [{ name: '=2+2', email: 'a@b.ng' }]);
        expect(csv).toContain("'=2+2");
    });
});

describe('portability — XLSX round-trip', () => {
    it('writes inline strings, numbers, booleans and reads them back', async () => {
        const blob = await buildXlsx([{
            name: 'Contacts',
            headers: ['Record ID', 'Name', 'Value', 'Archived'],
            rows: [['c1', 'Ada Obi', 1250000, false], ['c2', '=SUM(A1:A2)', 0, true], [null, '', null, null]],
        }]);
        const workbook = await readXlsx(await blob.arrayBuffer());
        expect(workbook.sheets).toHaveLength(1);
        const sheet = workbook.sheets[0];
        expect(sheet.name).toBe('Contacts');
        expect(sheet.headers).toEqual(['Record ID', 'Name', 'Value', 'Archived']);
        expect(sheet.rows[0]).toEqual(['c1', 'Ada Obi', '1250000', '0']);
        expect(sheet.rows[1][1]).toBe('=SUM(A1:A2)');
        expect(sheet.rows[1][2]).toBe('0');
        expect(sheet.rows[1][3]).toBe('1');
    });

    it('rejects a non-workbook buffer and caps oversized files', async () => {
        await expect(readXlsx(new ArrayBuffer(8))).rejects.toThrow(/valid .xlsx|too large/i);
        await expect(readXlsx(new ArrayBuffer(16 * 1024 * 1024))).rejects.toThrow(/too large/i);
    });
});

describe('portability — workbook surfaces', () => {
    const state = {
        contacts: [{ id: 'c1', name: 'Ada Obi', email: 'ada@example.ng', isArchived: true }],
        properties: [{ id: 'p1', name: 'Lekki House', value: 125000000 }],
    };

    it('blank templates carry headers only and a template manifest', () => {
        const sheets = buildTemplateSheets('legal', ['contacts']);
        expect(sheets[0].name).toBe('_meta');
        expect(sheets[0].rows.map((row) => row[0])).toContain('exportMode');
        expect(sheets[0].rows.find((row) => row[0] === 'exportMode')?.[1]).toBe('template');
        const contacts = sheets.find((sheet) => sheet.name === 'Contacts')!;
        expect(contacts.headers[0]).toBe('Record ID');
        expect(contacts.rows).toHaveLength(0);
    });

    it('a live export includes a Record ID column, values and coverage', () => {
        const sheets = buildLiveSheets(state, { product: 'unified', firmName: 'Obi & Partners', mode: 'live' }, []);
        const meta = sheets[0];
        expect(meta.rows.find((row) => row[0] === 'exportMode')?.[1]).toBe('live');
        expect(meta.rows.find((row) => row[0] === 'coverage')?.[1]).toContain('2 tables');
        const contacts = sheets.find((sheet) => sheet.name === 'Contacts')!;
        expect(contacts.headers[0]).toBe('Record ID');
        expect(contacts.rows[0][0]).toBe('c1');
        expect(contacts.rows[0][contacts.headers.indexOf('Archived')]).toBe('Yes');
    });

    it('a local backup records the last cloud sync and staleness honestly', () => {
        const sheets = buildBackupSheets(state, {
            product: 'legal',
            firmName: 'Obi & Partners',
            mode: 'backup',
            lastCloudSyncAt: '2026-12-22T10:00:00.000Z',
            stale: true,
        }, []);
        const meta = sheets[0].rows;
        expect(meta.find((row) => row[0] === 'exportMode')?.[1]).toBe('backup');
        expect(meta.find((row) => row[0] === 'lastCloudSyncAt')?.[1]).toBe('2026-12-22T10:00:00.000Z');
        expect(meta.find((row) => row[0] === 'stale')?.[1]).toBe('Yes');
        expect(meta.find((row) => row[0] === 'notice')?.[1]).toMatch(/never calls a Convex snapshot/i);
    });

    it('the sample workbook is clearly fictitious and carries provenance', () => {
        const sheets = buildSampleWorkbook('legal');
        const meta = sheets[0].rows;
        expect(meta.find((row) => row[0] === 'exportMode')?.[1]).toBe('sample');
        expect(meta.find((row) => row[0] === 'sampleProvenance')?.[1]).toBe(SAMPLE_PROVENANCE);
        const contacts = sheets.find((sheet) => sheet.name === 'Contacts')!;
        const emailIndex = contacts.headers.indexOf('Email');
        expect(contacts.rows.every((row) => String(row[emailIndex]).endsWith('@demo.example'))).toBe(true);
        expect(contacts.rows.every((row) => row[0] === '')).toBe(true);
    });

    it('dated filenames are stable and unique per day', () => {
        expect(datedFilename('practicepro-backup')).toMatch(/^practicepro-backup-\d{4}-\d{2}-\d{2}\.xlsx$/);
    });

    it('a local backup never calls Convex snapshot or export infrastructure', () => {
        const source = readFileSync('src/portability/exportService.ts', 'utf8');
        expect(source).not.toMatch(/api\.backups|runBackup|npx convex export/i);
        expect(source).toContain('never calls a Convex snapshot export');
    });
});
