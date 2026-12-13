/**
 * Atrium assistant isolation — source-scan contract (2026-12-12).
 *
 * The user-facing boundary the owner re-affirmed after the legal rounds
 * (19-49) rebuilt the Ask|Vox|Court panel WITHOUT product gating:
 *   "independent Atrium workspaces must show no ALOA, no Vox, no Court
 *    Mode anywhere — the assistant is ARIA, property-branded."
 *
 * This suite pins every gate so the boundary cannot regress silently:
 * every surface below renders legal AI features for Vega/Komplete ONLY.
 * Pure Atrium sees one assistant pane branded ARIA via the central
 * naming authority (src/utils/assistantIdentity.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

const read = (rel: string): string =>
  readFileSync(resolvePath(process.cwd(), rel), 'utf8');

describe('naming authority — ARIA is the Atrium assistant', () => {
  it('isProperty resolves to ARIA with a property subtitle', () => {
    const identity = read('src/utils/assistantIdentity.ts');
    expect(identity).toContain("return isProperty ? 'ARIA' : 'ALOA';");
    expect(identity).toContain("'Asset & Revenue Intelligence Assistant'");
  });

  it('the panel and FAB take their name from the authority, never hardcoded', () => {
    const panel = read('src/components/aloa/AloaPanel.tsx');
    const fab = read('src/components/aloa/AloaFAB.tsx');
    expect(panel).toContain('const assistantName = getAssistantName(isProperty);');
    expect(fab).toContain('const assistantName = getAssistantName(isProperty);');
    expect(panel).not.toContain('aria-label="ALOA"');
    expect(fab).not.toContain(`Open ALOA`);
  });
});

describe('AloaPanel — Ask-only in Atrium, Ask|Vox|Court for legal', () => {
  const panel = read('src/components/aloa/AloaPanel.tsx');

  it('legal panes are gated on the product flag', () => {
    expect(panel).toContain('const legalPanesAllowed = !isProperty;');
  });

  it('the Ask|Vox|Court segmented toggle never renders for Atrium', () => {
    expect(panel).toMatch(/\{legalPanesAllowed && \(\s*<SegmentedToggle/);
  });

  it('stale capture/court deep links land on the ARIA chat pane in Atrium', () => {
    expect(panel).toContain("setMode(legalPanesAllowed ? panelInitialMode : 'chat');");
    expect(panel).toMatch(/mode === 'court' && legalPanesAllowed/);
    expect(panel).toMatch(/mode === 'capture' && legalPanesAllowed/);
  });

  it('segment switching can never leave the chat pane in Atrium', () => {
    expect(panel).toContain("if (!legalPanesAllowed && value !== 'chat') return;");
  });

  it('the chat pane gets no Vox/Court entry links in Atrium', () => {
    expect(panel).toContain('onOpenCapture={legalPanesAllowed ? openCaptureMode : undefined}');
    expect(panel).toContain('onOpenCourt={legalPanesAllowed ? openCourtMode : undefined}');
  });
});

describe('AloaFAB — no long-press Vox door in Atrium', () => {
  const fab = read('src/components/aloa/AloaFAB.tsx');

  it('the Vox timer never arms and the callback short-circuits', () => {
    // Both gates exist: openVoxWithAutorecord's early return AND the
    // handlePressStart timer-arm guard — each under a PRODUCT BOUNDARY note.
    const gates = fab.match(/if \(isProperty\) return;/g) || [];
    expect(gates.length).toBeGreaterThanOrEqual(2);
    expect(fab).toContain('// PRODUCT BOUNDARY: no Vox door in pure Atrium');
    expect(fab).toContain('// PRODUCT BOUNDARY: Atrium never arms the long-press Vox timer');
  });
});

describe('Header + BottomNav — no Vox entries in Atrium', () => {
  it('the desktop Vox mic is hidden', () => {
    const header = read('src/components/Header.tsx');
    expect(header).toMatch(/\{!isProperty && \(\s*<div className="relative hidden md:flex">/);
  });

  it('the mobile Vox (quickCapture) tab is filtered out', () => {
    const nav = read('src/components/BottomNav.tsx');
    expect(nav).toContain("if (item.view === 'quickCapture' && !isLegal) return false;");
  });
});

describe('App shell — legal deep links intercepted in Atrium', () => {
  const app = read('src/components/App.tsx');

  it('the capture boot redirect is never honored for Atrium', () => {
    expect(app).toContain("if (preference !== 'capture' || isProperty) return;");
  });

  it('the quickCapture view only renders for legal products', () => {
    expect(app).toContain("if (view === 'quickCapture' && !isProperty)");
  });

  it('an Atrium session on /quick-capture is redirected to the dashboard', () => {
    expect(app).toMatch(/if \(isProperty && view === 'quickCapture'\) \{\s*navigateTo\('dashboard'\);/);
  });
});

describe('VoxTrigger — the inline dictate control never renders in Atrium', () => {
  it('gates on the product flag at the single choke point', () => {
    const trigger = read('src/components/vox/VoxTrigger.tsx');
    expect(trigger).toContain('const { isLegal } = useProduct();');
    expect(trigger).toMatch(/if \(!isLegal\) return null;/);
  });
});

describe('Settings + Help — legal surfaces hidden in Atrium', () => {
  it('the ALOA Vox launch preference is filtered out', () => {
    const display = read('src/components/settings/DisplaySettings.tsx');
    expect(display).toContain("o.value !== 'capture'");
  });

  it('Help legal articles never surface for Atrium (index or search)', () => {
    const help = read('src/components/HelpView.tsx');
    expect(help).toContain("legalOnly: true");
    expect(help).toContain("propertyOnly: true");
    expect(help).toMatch(/!\(s\.legalOnly && !hasLegalFeatures\)/);
    // The legal AI quick-access card copy is product-aware.
    expect(help).toMatch(/isProperty \? `\$\{assistantName\} — your AI assistant, in one place\.`/);
  });
});
