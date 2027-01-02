// @vitest-environment jsdom
/**
 * roleRoundTrip.test.ts — the `data-role` attribute must survive the editor.
 *
 * The AST renderer and the free-form classifier stamp `data-role` on every
 * paragraph; the DOCX writer and the print CSS resolve their spacing from
 * it. If the TipTap paragraph extension dropped the attribute on load, the
 * role (and therefore the Word spacing) would be lost between save and
 * export. These tests pin the parseHTML/renderHTML contract of the
 * LineHeight extension's role attribute.
 */
import { describe, it, expect } from 'vitest';
import { LineHeight } from '../../../src/components/documents/tiptap/extensions/LineHeight';

function roleAttribute() {
  const config = (LineHeight as any).config;
  const groups = config.addGlobalAttributes.call(LineHeight);
  const group = groups.find((g: any) => g.attributes && g.attributes.role);
  if (!group) throw new Error('role attribute not registered');
  return group.attributes.role;
}

describe('data-role round-trip through the paragraph extension', () => {
  it('registers the role attribute on paragraphs and headings', () => {
    const config = (LineHeight as any).config;
    const groups = config.addGlobalAttributes.call(LineHeight);
    const group = groups.find((g: any) => g.attributes && g.attributes.role);
    expect(group.types).toEqual(expect.arrayContaining(['paragraph', 'heading']));
  });

  it('reads data-role from a loaded paragraph', () => {
    const el = document.createElement('p');
    el.setAttribute('data-role', 'jurat');
    expect(roleAttribute().parseHTML(el)).toBe('jurat');
  });

  it('renders data-role back onto the paragraph', () => {
    expect(roleAttribute().renderHTML({ role: 'signature' })).toEqual({ 'data-role': 'signature' });
    expect(roleAttribute().renderHTML({ role: null })).toEqual({});
  });

  it('round-trips a role through element → attribute → element', () => {
    const el = document.createElement('p');
    el.setAttribute('data-role', 'blockQuote');
    const parsed = roleAttribute().parseHTML(el);
    const rendered = roleAttribute().renderHTML({ role: parsed });
    const out = document.createElement('p');
    for (const [k, v] of Object.entries(rendered)) out.setAttribute(k, String(v));
    expect(out.getAttribute('data-role')).toBe('blockQuote');
  });
});
