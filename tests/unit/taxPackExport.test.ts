import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildTaxPackXlsx } from '../../src/utils/taxPackExport';

describe('tax pack XLSX export', () => {
  it('creates a readable workbook with multiple sheets, integer amounts and escaped evidence', async () => {
    const blob = await buildTaxPackXlsx([
      { name: 'Entries', headers: ['reference', 'amount_kobo'], rows: [{ reference: 'Invoice <A&B>', amount_kobo: 12345 }] },
      { name: 'Rules', headers: ['source'], rows: [{ source: 'Act & regulation' }] },
    ]);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const workbook = await zip.file('xl/workbook.xml')!.async('string');
    const entries = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(workbook).toContain('name="Entries"');
    expect(workbook).toContain('name="Rules"');
    expect(entries).toContain('Invoice &lt;A&amp;B&gt;');
    expect(entries).toContain('<v>12345</v>');
  });
});
