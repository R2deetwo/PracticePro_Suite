/**
 * Task 90 (Phase 0) — linkParser XSS regression.
 *
 * renderLinksAsHtml runs on the OUTPUT of parseAloaMarkdown, which has
 * already sanitized the HTML. The bi-directional [[label]] expansion then
 * interpolated the raw label into the anchor's data-label attribute and
 * text — AFTER the sanitize step — so a note containing
 * `[[<img src=x onerror=alert(1)>]]` executed in NoteDetails.
 *
 * These tests pin the escaping: attribute-injection payloads must be
 * neutralized in both the data-label attribute and the anchor body, and
 * benign entity labels must still render as clickable links.
 */
import { describe, it, expect } from 'vitest';
import { renderLinksAsHtml } from '../../src/utils/linkParser';

describe('renderLinksAsHtml escaping (Task 90 / Phase 0)', () => {
  it('escapes an attribute-injection payload in the label', () => {
    const out = renderLinksAsHtml('[[<img src=x onerror=alert(1)>]]');
    // The payload must not survive as live markup — no raw tag, no real
    // attribute context. (The escaped TEXT may legitimately contain the
    // characters "onerror=" — they are inert between &lt;…&gt; entities.)
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).toContain('bi-link');
  });

  it('escapes quote-breaking payloads in the data-label attribute', () => {
    const out = renderLinksAsHtml('[[a" onmouseover="alert(2)]]');
    expect(out).not.toMatch(/"[^"]*onmouseover="(?![^"]*&quot)/);
    expect(out).toContain('&quot;');
  });

  it('escapes single-quote payload in the attribute', () => {
    const out = renderLinksAsHtml("[[x' onclick='alert(3)]]");
    expect(out).toContain('&#39;');
    expect(out).not.toContain("onclick='alert");
  });

  it('escapes ampersands so double-escaping cannot smuggle tags back in', () => {
    const out = renderLinksAsHtml('[[&lt;script&gt;]]');
    expect(out).toContain('&amp;lt;script&amp;gt;');
    expect(out).not.toMatch(/<script/);
  });

  it('keeps benign labels as clickable anchors with the label as text', () => {
    const out = renderLinksAsHtml('See [[John Doe v. State]] for details');
    expect(out).toContain('See ');
    expect(out).toContain('<a class="bi-link"');
    expect(out).toContain('data-label="John Doe v. State"');
    expect(out).toContain('>John Doe v. State</a>');
    expect(out).toContain(' for details');
  });

  it('trims surrounding whitespace inside the brackets before escaping', () => {
    const out = renderLinksAsHtml('[[  Matter No. 5  ]]');
    expect(out).toContain('data-label="Matter No. 5"');
  });

  it('leaves content without link markers untouched', () => {
    expect(renderLinksAsHtml('plain text, no links')).toBe('plain text, no links');
  });

  it('returns empty string for empty input', () => {
    expect(renderLinksAsHtml('')).toBe('');
  });

  it('expands multiple links in one body of content', () => {
    const out = renderLinksAsHtml('[[Alpha]] and [[Beta]]');
    expect((out.match(/bi-link/g) || []).length).toBe(2);
    expect(out).toContain('>Alpha</a>');
    expect(out).toContain('>Beta</a>');
  });

  it('does not match unbalanced or nested brackets', () => {
    expect(renderLinksAsHtml('[[unbalanced')).toBe('[[unbalanced');
    expect(renderLinksAsHtml('no markers here')).toBe('no markers here');
  });
});
