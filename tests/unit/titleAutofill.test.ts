import { describe, expect, it } from 'vitest';
import { deriveTitleFromDescription } from '../../src/utils/titleAutofill';

/**
 * Post-polish round (owner spec 2026-12-16, §6) — the smart
 * description→title derivation shared by EventForm and TaskForm.
 */
describe('deriveTitleFromDescription', () => {
  it('derives the owner\u2019s example: a full hearing-date sentence becomes a concise title', () => {
    expect(
      deriveTitleFromDescription(
        'File brief of arguments and letter applying for a date for the appeal to be heard.',
      ),
    ).toBe('File brief of arguments & letter applying for a date');
  });

  it('keeps a short description as the title, minus the terminal period', () => {
    expect(deriveTitleFromDescription('Serve the claim on the defendant.')).toBe('Serve the claim on the defendant');
  });

  it('strips a leading "Notes:" label a dictated entry often carries', () => {
    expect(deriveTitleFromDescription('Notes: File brief of arguments and letter applying for a date for the appeal to be heard.')).toBe(
      'File brief of arguments & letter applying for a date',
    );
  });

  it('never ends a capped title on a hanging preposition', () => {
    const out = deriveTitleFromDescription(
      'Argue the interlocutory application for stay of execution pending the determination of the appeal at the Court of Appeal in Lagos.',
    );
    expect(out.split(' ').length).toBeLessThanOrEqual(12);
    expect(out).not.toMatch(/(?:\s(?:for|to|of|the|a|an|in|on|at|by|with|from))$/i);
  });

  it('sentence-cases the first letter without touching any other word', () => {
    expect(deriveTitleFromDescription('file brief of arguments.')).toBe('File brief of arguments');
  });

  it('returns empty for empty or label-only input — the caller leaves the field alone', () => {
    expect(deriveTitleFromDescription('')).toBe('');
    expect(deriveTitleFromDescription('   ')).toBe('');
    expect(deriveTitleFromDescription('Notes:')).toBe('');
  });

  it('ignores rich-note tags and whitespace noise', () => {
    expect(deriveTitleFromDescription('<p>File  brief  of  arguments.</p>')).toBe('File brief of arguments');
  });
});

describe('the autofill wiring (source pins)', () => {
  const read = (rel: string): string => require('fs').readFileSync(require('path').resolve(__dirname, '../..', rel), 'utf-8');

  it('EventForm: description typing and Vox streaming both derive the title; a touched title is never clobbered', () => {
    const form = read('src/components/forms/EventForm.tsx');
    expect(form).toContain('deriveTitleFromDescription');
    expect(form).toContain('titleTouchedRef.current = true');
    expect(form).toContain('if (titleTouchedRef.current && title.trim()) return;');
    expect(form).toContain('onText: (text) => { setDescription(text); syncTitleFromDescription(text); }');
  });

  it('TaskForm: the same smart pattern (owner spec §6 — apply across Vox/AI-assisted title+description forms)', () => {
    const form = read('src/components/forms/TaskForm.tsx');
    expect(form).toContain('deriveTitleFromDescription');
    expect(form).toContain('titleTouchedRef.current = true');
    expect(form).toContain('if (titleTouchedRef.current && title.trim()) return;');
  });
});
