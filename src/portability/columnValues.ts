/**
 * columnValues — one renderer for every portability surface.
 * ===========================================================================
 * The legacy CSV/ZIP adapter and the new XLSX writer both need to turn a
 * stored record into a display cell. Keeping the rule here means the CSV a
 * user downloaded in 2026 and the XLSX they download tomorrow show the same
 * values (booleans as Yes/No, arrays joined, nested display paths resolved).
 */

import type { PortabilityColumn } from './entityRegistry';

/** Resolve a dotted path ('client.name') against a row; '' when absent. */
export function pick(row: any, path: string): unknown {
  if (!row) return undefined;
  return path.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), row);
}

export function recordIdOf(row: any): string {
  if (!row) return '';
  const id = row.id ?? row._id;
  return id == null ? '' : String(id);
}

/** Display value for a column (used by CSV and XLSX exports/templates). */
export function displayValue(column: PortabilityColumn, row: any): unknown {
  const raw = pick(row, column.field);
  switch (column.format) {
    case 'yes-no':
      return raw ? 'Yes' : 'No';
    case 'join': {
      if (Array.isArray(raw)) return raw.filter((v) => v != null && v !== '').join('; ');
      return '';
    }
    case 'arrow-join': {
      if (Array.isArray(raw)) return raw.filter((v) => v != null && v !== '').join(' → ');
      return '';
    }
    case 'checklist-items': {
      if (Array.isArray(raw)) {
        return raw.map((item: any) => (item && typeof item === 'object' ? item.text : item)).filter(Boolean).join('; ');
      }
      return '';
    }
    case 'deductible-three-state': {
      if (raw === true) return 'Yes';
      if (raw === false) return 'No';
      return '';
    }
    default:
      return raw;
  }
}
