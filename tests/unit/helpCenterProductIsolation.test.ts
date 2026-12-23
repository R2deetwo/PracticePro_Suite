/**
 * helpCenterProductIsolation.test.ts — the 2026-12-22 documentation isolation
 * and dark-mode consistency round.
 *
 * Pins:
 *  1. Product boundary in the catalogue: Atrium never sees Vega-only articles
 *     and vice versa; search and category navigation share the same filter.
 *  2. Customer-facing Help copy: no Komplete, no "Three Products in One
 *     Platform", no cross-product comparison, no private backend architecture.
 *  3. Quick-access grid: balanced columns for the actual visible card count (the
 *     old fixed three-column grid left an empty column for pure Atrium).
 *  4. Article typography: a semantic `help-article` layer in index.css.
 *  5. Archive: product-aware copy and theme-aware dark surfaces (no dim-800
 *     background, which resolves to a near-white value in dark themes).
 *  6. PWA: Atrium amber/gold identity, Vega blue, no Komplete branding.
 *  7. WCAG contrast computed on the actual semantic token pairs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    buildHelpSections,
    filterHelpSections,
    helpArticleCount,
    helpCategoryNav,
    quickAccessGridColumns,
} from '../../src/components/HelpView';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const LEGAL_ONLY = [
    'litigation-tracking', 'trust-accounting', 'enterprise-jurisdiction', 'quick-capture-voice',
    'draftpro-editor', 'research-guide', 'aldia-analysis', 'ai-research-mode',
];
const PROPERTY_ONLY = [
    'property-management', 'revenue-engine', 'operations-cadence', 'units-workflows',
    'gate-log-retention', 'security-architecture',
];

const searchSections = (sections: ReturnType<typeof buildHelpSections>, q: string) => {
    const n = q.trim().toLowerCase();
    return sections.filter(s =>
        s.title.toLowerCase().includes(n) ||
        s.subtitle.toLowerCase().includes(n) ||
        s.category.toLowerCase().includes(n) ||
        s.keywords.some(k => k.includes(n)),
    );
};

describe('Help Center — strict product-scoped documentation', () => {
    const sections = buildHelpSections('ALOA');

    it('Atrium sees property documentation and never legal-only articles', () => {
        const visible = filterHelpSections(sections, { hasLegalFeatures: false, hasPropertyFeatures: true });
        const ids = visible.map(s => s.id);
        for (const id of LEGAL_ONLY) expect(ids, `Atrium must not see ${id}`).not.toContain(id);
        for (const id of PROPERTY_ONLY) expect(ids, `Atrium must see ${id}`).toContain(id);
        expect(helpArticleCount({ hasLegalFeatures: false, hasPropertyFeatures: true })).toBe(ids.length);
    });

    it('Vega sees legal documentation and never property-only articles', () => {
        const visible = filterHelpSections(sections, { hasLegalFeatures: true, hasPropertyFeatures: false });
        const ids = visible.map(s => s.id);
        for (const id of PROPERTY_ONLY) expect(ids, `Vega must not see ${id}`).not.toContain(id);
        for (const id of LEGAL_ONLY) expect(ids, `Vega must see ${id}`).toContain(id);
        expect(helpArticleCount({ hasLegalFeatures: true, hasPropertyFeatures: false })).toBe(ids.length);
    });

    it('the cross-product comparison and internal delivery-testing articles are gone', () => {
        const ids = sections.map(s => s.id);
        expect(ids).not.toContain('product-scope');
        expect(ids).not.toContain('comms-testing');
        expect(helpArticleCount({ hasLegalFeatures: true, hasPropertyFeatures: true })).toBe(25);
    });

    it('search respects the product boundary — a hidden article never matches, even by its exact title', () => {
        const atrium = filterHelpSections(sections, { hasLegalFeatures: false, hasPropertyFeatures: true });
        for (const id of LEGAL_ONLY) {
            const article = sections.find(s => s.id === id)!;
            expect(searchSections(atrium, article.title).map(s => s.id), `search must not surface ${id}`).not.toContain(id);
        }
        const vega = filterHelpSections(sections, { hasLegalFeatures: true, hasPropertyFeatures: false });
        for (const id of PROPERTY_ONLY) {
            const article = sections.find(s => s.id === id)!;
            expect(searchSections(vega, article.title).map(s => s.id), `search must not surface ${id}`).not.toContain(id);
        }
    });

    it('category navigation is derived from the visible catalogue and has no empty categories', () => {
        for (const scope of [
            { hasLegalFeatures: false, hasPropertyFeatures: true },
            { hasLegalFeatures: true, hasPropertyFeatures: false },
            { hasLegalFeatures: true, hasPropertyFeatures: true },
        ]) {
            const visible = filterHelpSections(sections, scope);
            const nav = helpCategoryNav(visible);
            expect(nav.length).toBeGreaterThan(0);
            for (const c of nav) {
                expect(c.count).toBeGreaterThan(0);
                expect(c.firstId).toBeTruthy();
                expect(visible.find(s => s.id === c.firstId)?.category).toBe(c.category);
            }
            expect(nav.reduce((sum, c) => sum + c.count, 0)).toBe(visible.length);
        }
    });

    it('quick-access columns match the actual card count (no empty third column on Atrium)', () => {
        expect(quickAccessGridColumns(2)).toContain('md:grid-cols-2');
        expect(quickAccessGridColumns(2)).not.toContain('md:grid-cols-3');
        expect(quickAccessGridColumns(3)).toContain('md:grid-cols-3');
        expect(quickAccessGridColumns(4)).toContain('md:grid-cols-4');
        // Every variant keeps a single-column mobile and two-column tablet fallback.
        for (const n of [2, 3, 4]) {
            expect(quickAccessGridColumns(n)).toContain('grid-cols-1');
            expect(quickAccessGridColumns(n)).toContain('sm:grid-cols-2');
        }
    });
});

describe('Help Center — customer-facing copy isolation', () => {
    const help = read('src/components/HelpView.tsx');

    it('no Komplete, three-product or product-switching explanation remains', () => {
        expect(help).not.toContain('Three Products in One Platform');
        expect(help).not.toContain('Product Scope: Atrium vs Vega vs Komplete');
        expect(help).not.toContain('practicepro komplete');
        expect(help).not.toContain('Atrium / Vega / Komplete');
        expect(help).not.toContain('id="product-scope"');
        expect(help).not.toContain('id="comms-testing"');
        expect(help).not.toMatch(/Vega\/Komplete|Atrium\/Komplete/);
    });

    it('no private backend or delivery-tool architecture is documented for customers', () => {
        expect(help).not.toContain('Convex');
        expect(help).not.toContain('crypto-secure');
        expect(help).not.toContain('Backend Security');
        expect(help).not.toContain('Product Shipping');
        expect(help).not.toContain('Woosh');
        expect(help).not.toContain('Brevo');
        expect(help).not.toContain('GitHub → Actions');
    });

    it('the Getting Started article introduces each product with the required copy', () => {
        expect(help).toContain('What is PracticePro Atrium?');
        expect(help).toContain('PracticePro Atrium is a property management system designed to help property owners, property managers and real estate professionals manage estates, properties, units, residents, leases, rent, service charges, maintenance, communications and estate operations.');
        expect(help).toContain('What is PracticePro Vega?');
        expect(help).toContain('PracticePro Vega is a legal practice management system designed to help law firms manage clients, legal matters, documents, drafting, tasks, court processes, billing, research and legal-office workflows.');
        expect(help).toContain('Initial estate/property setup');
        expect(help).toContain('Initial firm setup');
        expect(help).toContain('Managing estate operations');
        expect(help).toContain('Tasks and court workflows');
        expect(help).toContain('Getting assistance');
    });

    it('the visitor-access article is customer-facing and exposes no internals', () => {
        expect(help).toContain('How visitor passes work');
        expect(help).toContain('Turning visitor access on');
        expect(help).not.toContain('Security Pillars');
        expect(help).not.toContain('Platform Architecture');
        expect(help).not.toContain('Data Isolation (Always Active)');
    });
});

describe('Help Center — reading layout and typography', () => {
    const help = read('src/components/HelpView.tsx');
    const css = read('src/index.css');

    it('uses a readable ~820px article column and a category navigation region', () => {
        expect(help).toContain('max-w-[860px]');
        expect(help).toContain('help-article');
        expect(help).toContain('aria-label="Help categories"');
        expect(help).toContain('Browse categories');
    });

    it('the rendered grid uses the balanced-column helper and never the old fixed three-column class', () => {
        expect(help).toContain('quickAccessGridColumns(hasLegalFeatures ? 3 : 2)');
        expect(help).not.toMatch(/className="grid md:grid-cols-3 gap-6 mb-12"/);
        // The category navigation derives from the visible catalogue.
        expect(help).toContain('helpCategoryNav(productFiltered)');
        expect(help).toContain('aria-label="Help categories"');
    });

    it('article prose resolves through the semantic role layer', () => {
        expect(css).toContain('.help-article p');
        expect(css).toContain('.help-article h4');
        expect(css).toContain('var(--text-body)');
        expect(css).toContain('var(--text-strong)');
        expect(css).toContain('var(--text-muted)');
        expect(css).toContain('.help-article li::marker');
        expect(css).toContain('.help-article code');
        expect(css).toContain('.help-article blockquote');
        expect(css).toContain('.help-article th');
        expect(css).toContain('.dark .help-article a');
    });
});

describe('Archive — product-aware copy and theme-aware surfaces', () => {
    const archive = read('src/components/ArchiveView.tsx');

    it('uses the product-aware empty-state wording', () => {
        expect(archive).toContain('When you archive properties, units, residents, contacts or other items, they will appear here.');
        expect(archive).toContain('When you archive matters, clients, contacts, documents or other items, they will appear here.');
        expect(archive).toContain("isProperty ? 'Property'");
    });

    it('dark surfaces are zinc, never the theme-inverted dim ramp', () => {
        // `--color-dim-800` is 244 244 245 in .dark (a foreground value), so using
        // it as a background produced the reported white card. Pin the fix.
        expect(archive).not.toMatch(/dark:bg-dim-(700|800)/);
        expect(archive).not.toMatch(/dark:border-dim-(600|700)/);
        expect(archive).toContain('dark:bg-zinc-800');
        expect(archive).toContain('dark:border-zinc-700');
        expect(archive).toContain('dark:text-zinc-300');
    });

    it('the empty state carries the product accent and a theme-appropriate border', () => {
        expect(archive).toContain("isProperty ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400'");
        expect(archive).toContain('border-slate-200 dark:border-zinc-700');
        expect(archive).not.toContain('bg-white dark:bg-dim-800');
    });

    it('search and delete copy use the product vocabulary', () => {
        expect(archive).toContain("isProperty ? 'Search by name, type, property...' : 'Search by name, type, matter...'");
        expect(archive).toContain("isProperty ? 'property' : isUnified ? 'property or matter' : 'matter'");
    });
});

describe('PWA — Atrium amber/gold, Vega blue, no Komplete leakage', () => {
    const atrium = JSON.parse(read('public/brand/atrium/manifest.webmanifest'));
    const resident = JSON.parse(read('public/brand/atrium/manifest-resident.webmanifest'));
    const vega = JSON.parse(read('public/brand/vega/manifest.webmanifest'));

    it('Atrium carries its own public identity with an amber/gold theme', () => {
        expect(atrium.name).toBe('PracticePro Atrium');
        expect(atrium.short_name).toBe('Atrium');
        expect(atrium.theme_color).toBe('#D97706');
        expect(resident.theme_color).toBe('#D97706');
        expect(JSON.stringify(atrium)).not.toContain('Komplete');
    });

    it('Vega keeps its blue identity', () => {
        expect(vega.name).toBe('PracticePro Vega');
        expect(vega.theme_color).toBe('#1E3A8A');
    });

    it('the product surface config matches the manifests', () => {
        const surfaces = read('src/config/productSurfaces.ts');
        expect(surfaces).toContain("themeColor: '#D97706'");
        expect(surfaces).toContain("tone: 'text-amber-400 bg-amber-500/10 border-amber-500/20'");
        expect(surfaces).not.toContain("themeColor: '#059669'");
    });
});

// ─── WCAG 2.2 contrast, computed on the actual semantic token values ──────────
function luminance(rgb: [number, number, number]): number {
    const [r, g, b] = rgb.map(v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: [number, number, number], b: [number, number, number]): number {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('WCAG 2.2 AA — computed semantic token contrast', () => {
    // Canonical semantic role values (light = slate ramp on white; dark = zinc
    // ramp on zinc-900), matching index.css and the .dark remap.
    const white: [number, number, number] = [255, 255, 255];
    const zinc900: [number, number, number] = [24, 24, 27];
    const slate700: [number, number, number] = [51, 65, 85];   // --text-body light
    const slate500: [number, number, number] = [100, 116, 139]; // --text-muted light
    const slate900: [number, number, number] = [15, 23, 42];    // --text-strong light
    const primary700: [number, number, number] = [20, 83, 45];   // link light
    const zinc300: [number, number, number] = [212, 212, 216];   // --text-body dark
    const zinc400: [number, number, number] = [161, 161, 170];   // --text-muted dark
    const zinc100: [number, number, number] = [244, 244, 245];   // --text-strong dark
    const primary300: [number, number, number] = [147, 197, 253]; // link dark

    it('light-mode body, muted text and links meet 4.5:1', () => {
        expect(contrast(slate700, white)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(slate500, white)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(primary700, white)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(slate900, white)).toBeGreaterThanOrEqual(3); // large/heading
    });

    it('dark-mode body, muted text and links meet 4.5:1', () => {
        expect(contrast(zinc300, zinc900)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(zinc400, zinc900)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(primary300, zinc900)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(zinc100, zinc900)).toBeGreaterThanOrEqual(3);
    });
});
