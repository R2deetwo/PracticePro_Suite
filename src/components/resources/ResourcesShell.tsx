import React, { useState, useRef } from 'react';
import { DocumentIcon, ShieldCheckIcon, SparklesIcon, ArrowLeftIcon } from '../../constants';
import { sanitize } from '../../utils/sanitization';
import { ProductMark } from '../marketing/brand/ProductMarks';
import { useProductBranding } from '../marketing/brand/useProductBranding';

/**
 * ResourcesShell — the shared LAYOUT for the two product-separated
 * Resources pages (owner spec 2026-12-12):
 *
 *   /atrium/resources  → AtriumResourcesPage  (property management ONLY)
 *   /resources and
 *   /vega/resources    → LegalResourcesPage    (legal practice ONLY)
 *
 * Chunk 1 of that spec retires the shared audience switcher (the
 * "Law-Firms / Property-Managers" product toggle) and the cross-product
 * What's-New filter for good:
 * there is NO product toggle in this shell, and NO product-switching
 * prop. Each page passes its own, fully-separated content arrays; this
 * module owns only the chrome (header, tabs, hero, cards, CTA, footer).
 *
 * The public Resources page must ALWAYS render in light mode, regardless
 * of:
 *   - the user's system `prefers-color-scheme: dark` setting
 *   - the saved per-user `practicepro_theme_u:<email>` value in localStorage
 *     (see inline script in index.html that toggles `html.dark`)
 *
 * Two safeguards (unchanged from the single-page era):
 *   1. No Tailwind `dark:` variant classes appear in this file.
 *   2. The root container sets `colorScheme: 'light'` via inline style,
 *      the W3C-standard way to tell the browser this subtree should
 *      always render with light-mode defaults.
 *
 * R47 — THE PAGE BELONGS TO THE PRODUCT: the header, hero, content, CTA
 * and footer all speak the PRODUCT's name (Vega / Atrium); PracticePro
 * appears only as the builder's credit at the bottom.
 */

export type ResourcesProduct = 'vega' | 'atrium';

export interface WhitePaper {
    id: string;
    tag: string;
    tagColor: string;
    title: string;
    summary: string;
    readTime: string;
    content: string;
}

export interface Guide {
    id: string;
    title: string;
    description: string;
    tag: string;
    readTime: string;
    content: string;
}

export interface ComplianceDoc {
    icon: React.ReactNode;
    title: string;
    description: string;
    badge: string;
    badgeColor: string;
}

export interface WhatsNewItem {
    label: string;
    body: string;
    badge?: string;
}

export interface WhatsNewRelease {
    version: string;
    date: string;
    title: string;
    /** Audience tags — the product surfaces the release touched. */
    audience: string[];
    category: 'feature' | 'improvement' | 'fix' | 'security';
    items: WhatsNewItem[];
}

// ─── MARKDOWN RENDERER (shared, unchanged) ───────────────────────────────────

type Block =
    | { type: 'h2'; text: string }
    | { type: 'h3'; text: string }
    | { type: 'bullets'; items: string[] }
    | { type: 'numbered'; items: string[] }
    | { type: 'table'; rows: string[][] }
    | { type: 'paragraph'; text: string }
    | { type: 'spacer' };

function parseContent(raw: string): Block[] {
    const lines = raw.split('\n');
    const blocks: Block[] = [];
    let i = 0;

    const applyInline = (text: string) =>
        text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

    while (i < lines.length) {
        const line = lines[i];

        if (line.startsWith('## ')) {
            blocks.push({ type: 'h2', text: line.slice(3).trim() });
            i++; continue;
        }
        if (line.startsWith('### ')) {
            blocks.push({ type: 'h3', text: line.slice(4).trim() });
            i++; continue;
        }
        // Table block — collect all consecutive | lines
        if (line.startsWith('|')) {
            const tableLines: string[] = [];
            while (i < lines.length && lines[i].startsWith('|')) {
                tableLines.push(lines[i]);
                i++;
            }
            // Filter separator rows and parse cells
            const rows = tableLines
                .filter(l => !l.replace(/[\|\-\:\s]/g, '').trim() === false
                    && !/^[\|\-\:\s]+$/.test(l))
                .map(l =>
                    l.split('|')
                        .map(c => c.trim())
                        .filter((_, ci, arr) => ci > 0 && ci < arr.length - 1)
                );
            if (rows.length > 0) blocks.push({ type: 'table', rows });
            continue;
        }
        // Bullet list block
        if (line.startsWith('- ')) {
            const items: string[] = [];
            while (i < lines.length && lines[i].startsWith('- ')) {
                items.push(applyInline(lines[i].slice(2).trim()));
                i++;
            }
            blocks.push({ type: 'bullets', items });
            continue;
        }
        // Numbered list block
        if (/^\d+\.\s/.test(line)) {
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s/.test(lines[i])) {
                items.push(applyInline(lines[i].replace(/^\d+\.\s/, '').trim()));
                i++;
            }
            blocks.push({ type: 'numbered', items });
            continue;
        }
        if (line.trim() === '') {
            blocks.push({ type: 'spacer' });
            i++; continue;
        }
        blocks.push({ type: 'paragraph', text: applyInline(line.trim()) });
        i++;
    }
    return blocks;
}

function renderBlocks(blocks: Block[]) {
    return blocks.map((block, i) => {
        switch (block.type) {
            case 'h2':
                return <h2 key={i} className="text-lg font-bold text-slate-900 mt-8 mb-3 pb-2 border-b border-slate-100">{block.text}</h2>;
            case 'h3':
                return <h3 key={i} className="text-base font-semibold text-slate-800 mt-5 mb-2">{block.text}</h3>;
            case 'bullets':
                return (
                    <ul key={i} className="mb-4 space-y-1.5 list-disc list-inside">
                        {block.items.map((item, j) => (
                            <li key={j} className="text-sm text-slate-600 leading-relaxed"
                                dangerouslySetInnerHTML={{ __html: sanitize(item) }} />
                        ))}
                    </ul>
                );
            case 'numbered':
                return (
                    <ol key={i} className="mb-4 space-y-1.5 list-decimal list-inside">
                        {block.items.map((item, j) => (
                            <li key={j} className="text-sm text-slate-600 leading-relaxed"
                                dangerouslySetInnerHTML={{ __html: sanitize(item) }} />
                        ))}
                    </ol>
                );
            case 'table':
                return (
                    <div key={i} className="my-5 rounded-lg overflow-hidden border border-slate-200">
                        <table className="w-full text-sm border-collapse">
                            <thead>
                                <tr className="bg-slate-100">
                                    {block.rows[0]?.map((cell, j) => (
                                        <th key={j} className="px-4 py-2.5 text-left text-xs font-bold text-slate-700 uppercase tracking-wide border-b border-slate-200">
                                            {cell}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {block.rows.slice(1).map((row, j) => (
                                    <tr key={j} className={j % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                                        {row.map((cell, k) => (
                                            <td key={k} className="px-4 py-2.5 text-slate-600 border-b border-slate-100 last:border-b-0">
                                                {k === row.length - 1 && (cell === 'Yes' || cell === 'No') ? (
                                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-bold uppercase tracking-wider ${cell === 'Yes' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                                                        {cell}
                                                    </span>
                                                ) : cell}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                );
            case 'paragraph':
                return <p key={i} className="text-sm text-slate-600 leading-relaxed mb-3"
                    dangerouslySetInnerHTML={{ __html: sanitize(block.text) }} />;
            case 'spacer':
                return <div key={i} className="my-1" />;
            default:
                return null;
        }
    });
}

// ─── CARD COMPONENTS (shared) ────────────────────────────────────────────────

const WhitePaperCard: React.FC<{ paper: WhitePaper; product: ResourcesProduct }> = ({ paper, product }) => {
    const [expanded, setExpanded] = useState(false);

    const handlePrint = () => {
        const printWindow = window.open('', '_blank');
        if (!printWindow) return;
        printWindow.document.write(`
            <html><head><title>${paper.title}</title>
            <style>
                body { font-family: Georgia, serif; max-width: 700px; margin: 40px auto; color: #1a202c; line-height: 1.8; }
                h1 { font-size: 28px; margin-bottom: 8px; }
                h2 { font-size: 20px; margin-top: 32px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
                h3 { font-size: 16px; }
                p { margin-bottom: 16px; }
                ul { margin-bottom: 16px; padding-left: 20px; }
                ol { margin-bottom: 16px; padding-left: 20px; }
                table { width: 100%; border-collapse: collapse; margin: 20px 0; }
                th { background: #f7fafc; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
                th, td { border: 1px solid #e2e8f0; padding: 8px 12px; text-align: left; font-size: 14px; }
                .meta { color: #718096; font-size: 14px; margin-bottom: 32px; }
                .builtby { color: #94a3b8; font-size: 11px; margin-top: 48px; border-top: 1px solid #e2e8f0; padding-top: 12px; }
                @media print { body { margin: 0; } }
            </style></head>
            <body>
                <h1>${paper.title}</h1>
                <p class="meta">${product === 'vega' ? 'Vega · Legal Tech Research' : 'Atrium · PropTech Research'} · ${paper.readTime}</p>
                ${paper.content
                    .replace(/## (.*)/g, '<h2>$1</h2>')
                    .replace(/### (.*)/g, '<h3>$1</h3>')
                    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                    .replace(/\n- (.*)/g, '<li>$1</li>')
                    .replace(/\n\n/g, '</p><p>')
                    .replace(/^/, '<p>').replace(/$/, '</p>')}
                <p class="builtby">Built by PracticePro Systems Ltd · Lagos, Nigeria</p>
            </body></html>`);
        printWindow.document.close();
        printWindow.focus();
        setTimeout(() => printWindow.print(), 500);
    };

    return (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden hover:shadow-xl transition-all duration-300">
            <div className="p-7">
                <div className="flex items-start justify-between gap-4 mb-4">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-2xs font-bold uppercase tracking-widest border ${paper.tagColor}`}>
                        {paper.tag}
                    </span>
                    <span className="text-xs text-slate-400 whitespace-nowrap">{paper.readTime}</span>
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-3 leading-snug">{paper.title}</h3>
                <p className="text-sm text-slate-500 leading-relaxed">{paper.summary}</p>
            </div>

            <div className="px-7 pb-6 flex gap-3">
                <button
                    onClick={() => setExpanded(!expanded)}
                    className="flex-1 py-2.5 rounded-lg font-semibold text-sm bg-slate-900 text-white hover:opacity-90 transition-all"
                >
                    {expanded ? 'Collapse' : 'Read Paper'}
                </button>
                <button
                    onClick={handlePrint}
                    className="py-2.5 px-4 rounded-lg font-semibold text-sm border border-slate-200 text-slate-600 hover:bg-slate-50 transition-all flex items-center gap-2"
                    title="Print or save as PDF"
                >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    PDF
                </button>
            </div>

            {expanded && (
                <div className="border-t border-slate-100 px-7 py-6">
                    {renderBlocks(parseContent(paper.content))}
                </div>
            )}
        </div>
    );
};

const GuideCard: React.FC<{ guide: Guide }> = ({ guide }) => {
    const [expanded, setExpanded] = useState(false);

    return (
        <div className={`bg-white border border-slate-200 rounded-2xl overflow-hidden hover:shadow-lg transition-all duration-300 flex flex-col ${expanded && 'md:col-span-2'}`}>
            <div className="p-6 flex-1 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-2xs font-bold px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 uppercase tracking-wider">{guide.tag}</span>
                    <span className="text-xs text-slate-400 whitespace-nowrap">{guide.readTime}</span>
                </div>
                <h3 className="font-bold text-slate-900 text-sm">{guide.title}</h3>
                <p className="text-xs text-slate-500 leading-relaxed max-w-[280px] sm:max-w-none">{guide.description}</p>
            </div>

            <div className="px-6 pb-5 flex gap-3">
                <button
                    onClick={() => setExpanded(!expanded)}
                    className="flex-1 py-2 rounded-lg font-semibold text-xs border border-slate-200 text-slate-700 hover:bg-slate-50 transition-all text-center"
                >
                    {expanded ? 'Hide Guide' : 'Read Guide'}
                </button>
            </div>

            {expanded && (
                <div className="border-t border-slate-100 px-6 py-5">
                    {renderBlocks(parseContent(guide.content))}
                </div>
            )}
        </div>
    );
};

const WhatsNewEntryCard: React.FC<{ entry: WhatsNewRelease }> = ({ entry }) => {
    const categoryColors: Record<string, string> = {
        feature: 'bg-atrium-emerald/10 text-emerald-700',
        improvement: 'bg-blue-100 text-blue-700',
        fix: 'bg-amber-100 text-amber-700',
        security: 'bg-rose-100 text-rose-700',
    };
    return (
        <div className="bg-white border border-slate-200 rounded-2xl p-6">
            <div className="flex items-start justify-between mb-3">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-bold text-slate-900 text-base">{entry.title}</h3>
                        <span className="text-2xs font-mono text-slate-400">{entry.version}</span>
                    </div>
                    <span className="text-xs text-slate-400">{entry.date}</span>
                </div>
                <div className="flex items-center gap-2">
                    {/* AUDIT REMEDIATION P0.4 (2026-12-18): 'komplete' audience
                        tags are historical release data, but rendering them as
                        public badges exposed Komplete as a current public
                        product — it is internal-only (owner decision D3).
                        Historical entries keep their data; the Komplete chip
                        is simply not rendered on the public page. */}
                    {entry.audience.filter(a => a !== 'komplete').map(a => (
                        <span key={a} className={`text-2xs font-bold uppercase px-1.5 py-0.5 rounded ${
                            a === 'vega' ? 'bg-amber-100 text-amber-600' :
                            a === 'atrium' ? 'bg-atrium-emerald/10 text-emerald-700' :
                            'bg-violet-100 text-violet-600'
                        }`}>{a}</span>
                    ))}
                    <span className={`px-2 py-1 text-2xs font-bold uppercase rounded-full ${categoryColors[entry.category]}`}>{entry.category}</span>
                </div>
            </div>
            <ul className="space-y-2 text-sm text-slate-600">
                {entry.items.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                        <span className="text-primary-500 mt-0.5">•</span>
                        <span>
                            <strong className="text-slate-800">{item.label}</strong> — {item.body}
                            {item.badge && <span className="ml-1 text-xs px-1.5 py-0.5 rounded bg-primary-100 text-primary-600 font-bold">{item.badge}</span>}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
};

/** Applies the PRODUCT's document identity (favicon + title) while
 *  mounted, and hands the document back to the company brand on unmount
 *  (R47). Rendered ONLY on the public routes — the in-app shell already
 *  carries the firm's product identity via useAppProductIdentity, and a
 *  direct useProductBranding(product, false) call would clobber it. */
const ProductIdentity: React.FC<{ product: ResourcesProduct }> = ({ product }) => {
    useProductBranding(product, true);
    return null;
};

// ─── THE SHELL ───────────────────────────────────────────────────────────────

export interface ResourcesShellProps {
    product: ResourcesProduct;
    onBack: () => void;
    onPrivacyClick: () => void;
    onTermsClick: () => void;
    onCookieClick?: () => void;
    onDPAClick?: () => void;
    /** R47: apply the PRODUCT's document identity (favicon + title) while
     *  this page is mounted. Passed on the public routes. */
    applyDocumentIdentity?: boolean;
    onStartTrial?: () => void;
    onContactSales?: () => void;
    onUsageClick?: () => void;
    onPortalTermsClick?: () => void;
    papers: WhitePaper[];
    guides: Guide[];
    complianceDocs: ComplianceDoc[];
    whatsNew: WhatsNewRelease[];
    heroIntro: string;
    papersBlurb: string;
    guidesBlurb: string;
    securityBlurb?: string;
    trialLine: string;
}

export const ResourcesShell: React.FC<ResourcesShellProps> = ({
    product, onBack, onPrivacyClick, onTermsClick, onCookieClick, onDPAClick,
    applyDocumentIdentity, onStartTrial, onContactSales, onUsageClick, onPortalTermsClick,
    papers, guides, complianceDocs, whatsNew,
    heroIntro, papersBlurb, guidesBlurb, securityBlurb, trialLine,
}) => {
    const isVega = product === 'vega';
    const productDisplay = isVega ? 'Vega' : 'Atrium';
    const [activeTab, setActiveTab] = useState<'whatsnew' | 'papers' | 'guides' | 'compliance' | 'legal'>('whatsnew');
    const [showBackToTop, setShowBackToTop] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const productBadge = isVega
        ? 'bg-amber-100 text-amber-700'
        : 'bg-atrium-emerald/10 text-emerald-700';

    const tabs = [
        { key: 'whatsnew' as const, label: "What's New" },
        { key: 'papers' as const, label: 'White Papers' },
        { key: 'guides' as const, label: 'Guides' },
        { key: 'compliance' as const, label: 'Security' },
        { key: 'legal' as const, label: 'Legal' },
    ];

    const handleScroll = () => {
        if (scrollRef.current) setShowBackToTop(scrollRef.current.scrollTop > 400);
    };
    const scrollToTop = () => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

    const sectionHeading = (iconBg: string, icon: React.ReactNode, title: string, blurb: string) => (
        <div className="flex items-center gap-3 mb-8">
            <div className={`w-8 h-8 rounded-lg ${iconBg} flex items-center justify-center`}>
                {icon}
            </div>
            <div>
                <h2 className="text-xl font-bold text-slate-900">
                    {title}
                    <span className={`ml-2 text-2xs px-1.5 py-0.5 rounded font-bold ${productBadge}`}>{isVega ? 'VEGA' : 'ATRIUM'}</span>
                </h2>
                <p className="text-sm text-slate-500">{blurb}</p>
            </div>
        </div>
    );

    return (
        <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="h-[100dvh] overflow-y-auto bg-slate-50 text-slate-900 font-sans"
            style={{ colorScheme: 'light' }}
            data-resources-root
        >
            {/* R47: on the public routes, the tab carries the product's
                identity — Atrium's favicon and title on /atrium/resources,
                Vega's on /vega/resources. */}
            {applyDocumentIdentity && <ProductIdentity product={product} />}
            {/* Header — sticky at the very top */}
            <div className="bg-white border-b border-slate-200 sticky top-0 z-30">
                <div className="container mx-auto px-4 sm:px-6 h-16 flex items-center gap-3 sm:gap-4">
                    <button onClick={onBack} className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-900 transition-colors shrink-0">
                        <ArrowLeftIcon className="w-4 h-4" />
                        <span className="hidden sm:inline">Back</span>
                    </button>
                    <div className="h-4 w-px bg-slate-200 shrink-0" />
                    <div className="flex items-center gap-2 min-w-0">
                        {/* R47: the page belongs to the PRODUCT — the header
                            carries the product's own mark and name. */}
                        <ProductMark product={product} className="h-5 w-5 shrink-0" />
                        <span className="font-bold text-slate-900 truncate">{productDisplay}</span>
                        <span className="text-slate-400 shrink-0">/</span>
                        <span className="text-slate-600 font-medium flex items-center min-w-0">
                            <span className="truncate">Resources</span>
                            <span className={`text-2xs ml-2 px-1.5 py-0.5 rounded font-bold tracking-wider shrink-0 ${productBadge}`}>
                                {isVega ? 'VEGA' : 'ATRIUM'}
                            </span>
                        </span>
                    </div>
                </div>
                {/* Sticky tab bar — sits below the header so users can switch
                    tabs without scrolling back to the top. The inset right
                    shadow cues the horizontal scroll at phone widths (the
                    tabs overflow to a swipe there). */}
                <div className="border-t border-slate-100 bg-white/80 backdrop-blur-sm">
                    <div className="container mx-auto px-4 sm:px-6">
                        <div className="flex gap-1 overflow-x-auto no-scrollbar" role="tablist" style={{ boxShadow: 'inset -14px 0 12px -12px rgba(15,23,42,0.18)' }}>
                            {tabs.map(tab => (
                                <button
                                    key={tab.key}
                                    onClick={() => { setActiveTab(tab.key); scrollToTop(); }}
                                    role="tab"
                                    aria-selected={activeTab === tab.key}
                                    className={`px-4 py-3 text-sm font-bold whitespace-nowrap border-b-2 transition-colors ${
                                        activeTab === tab.key
                                            ? `${isVega ? 'border-amber-500 text-amber-600' : 'border-atrium-emerald text-emerald-700'}`
                                            : 'border-transparent text-slate-500 hover:text-slate-900'
                                    }`}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            <div className="container mx-auto px-4 sm:px-6 py-10 sm:py-16 max-w-5xl">

                {/* Page Hero — product content only. The product toggle is
                    RETIRED (owner spec 2026-12-12): the shared audience
                    switcher is gone — each product has its own page and URL,
                    and no way to cross into the other's content. */}
                <div className="flex flex-col sm:items-start justify-between gap-6 mb-10 sm:mb-12">
                    <div className="min-w-0">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-2xs font-bold uppercase tracking-widest border bg-primary-50 text-primary-700 border-primary-200 mb-4">
                            <SparklesIcon className="w-3 h-3" />
                            Knowledge Base
                        </span>
                        <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-slate-900 mb-3">Resources & Documentation</h1>
                        <p className="text-base sm:text-lg text-slate-500 max-w-2xl leading-relaxed">
                            {heroIntro}
                        </p>
                    </div>
                </div>

                {/* What's New — this product's releases only, pre-filtered at
                    the data layer: no cross-product filter buttons. */}
                {activeTab === 'whatsnew' && (
                <section className="mb-16">
                    {sectionHeading(
                        'bg-primary-600',
                        <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>,
                        "What's New",
                        'Latest updates and major feature releases',
                    )}
                    <div className="space-y-6">
                        {whatsNew.map((entry, idx) => (
                            <WhatsNewEntryCard key={idx} entry={entry} />
                        ))}
                        {whatsNew.length === 0 && (
                            <div className="text-center py-12 text-slate-400 text-sm">
                                No updates recorded yet.
                            </div>
                        )}
                    </div>
                </section>
                )}

                {/* White Papers */}
                {activeTab === 'papers' && (
                <section className="mb-16">
                    {sectionHeading(
                        'bg-slate-900',
                        <DocumentIcon className="w-4 h-4 text-white" />,
                        'White Papers',
                        papersBlurb,
                    )}
                    <div className="grid md:grid-cols-1 gap-5">
                        {papers.map(paper => <WhitePaperCard key={paper.id} paper={paper} product={product} />)}
                    </div>
                </section>
                )}

                {/* Compliance & Security */}
                {activeTab === 'compliance' && (
                <section className="mb-16">
                    {sectionHeading(
                        'bg-indigo-600',
                        <ShieldCheckIcon className="w-4 h-4 text-white" />,
                        'Security & Compliance',
                        securityBlurb || 'Our formal compliance posture and security documentation',
                    )}
                    <div className="grid md:grid-cols-2 gap-4">
                        {complianceDocs.map((doc, i) => (
                            <div key={i} className="bg-white border border-slate-200 rounded-2xl p-6 flex gap-4">
                                <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center flex-shrink-0">
                                    {doc.icon}
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 mb-2">
                                        <span className={`text-2xs font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${doc.badgeColor}`}>{doc.badge}</span>
                                    </div>
                                    <h3 className="font-bold text-slate-900 text-sm mb-1">{doc.title}</h3>
                                    <p className="text-xs text-slate-500 leading-relaxed">{doc.description}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
                )}

                {/* Product Guides */}
                {activeTab === 'guides' && (
                <section className="mb-16">
                    {sectionHeading(
                        'bg-atrium-emerald',
                        <SparklesIcon className="w-4 h-4 text-white" />,
                        'Product Guides',
                        guidesBlurb,
                    )}
                    <div className="grid md:grid-cols-2 gap-4 items-start">
                        {guides.map((guide, i) => (
                            <GuideCard key={i} guide={guide} />
                        ))}
                    </div>
                </section>
                )}

                {/* Legal Notices */}
                {activeTab === 'legal' && (
                <section className="mb-16">
                    {sectionHeading(
                        'bg-slate-700',
                        <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>,
                        'Legal Notices',
                        `Governing documents for your use of ${productDisplay}`,
                    )}
                    <div className="grid sm:grid-cols-2 gap-4">
                        {/* Privacy Policy */}
                        <button
                            onClick={onPrivacyClick}
                            className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                        >
                            <div className="flex items-start gap-4">
                                <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center flex-shrink-0">
                                    <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <h3 className="font-bold text-slate-900 text-sm">Privacy Policy</h3>
                                        <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </div>
                                    <p className="text-xs text-slate-500 leading-relaxed">How we collect, use, and protect your personal data under the NDPA 2023.</p>
                                </div>
                            </div>
                        </button>
                        {/* Terms of Service */}
                        <button
                            onClick={onTermsClick}
                            className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                        >
                            <div className="flex items-start gap-4">
                                <div className="w-10 h-10 rounded-lg bg-violet-50 border border-violet-100 flex items-center justify-center flex-shrink-0">
                                    <svg className="w-5 h-5 text-violet-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <h3 className="font-bold text-slate-900 text-sm">Terms of Service</h3>
                                        <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </div>
                                    <p className="text-xs text-slate-500 leading-relaxed">The rules and conditions that govern your use of the platform.</p>
                                </div>
                            </div>
                        </button>
                        {/* Cookie Policy */}
                        <button
                            onClick={onCookieClick}
                            className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                        >
                            <div className="flex items-start gap-4">
                                <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-100 flex items-center justify-center flex-shrink-0">
                                    <svg className="w-5 h-5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" /></svg>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <h3 className="font-bold text-slate-900 text-sm">Cookie Policy</h3>
                                        <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </div>
                                    <p className="text-xs text-slate-500 leading-relaxed">What cookies we use, why, and how to control them — in plain English.</p>
                                </div>
                            </div>
                        </button>
                        {/* Data Processing Agreement */}
                        <button
                            onClick={onDPAClick}
                            className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                        >
                            <div className="flex items-start gap-4">
                                <div className="w-10 h-10 rounded-lg bg-atrium-emerald/10 border border-atrium-emerald/20 flex items-center justify-center flex-shrink-0">
                                    <svg className="w-5 h-5 text-emerald-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" /></svg>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <h3 className="font-bold text-slate-900 text-sm">Data Processing Agreement</h3>
                                        <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </div>
                                    <p className="text-xs text-slate-500 leading-relaxed">How we process and safeguard personal data on your behalf.</p>
                                </div>
                            </div>
                        </button>
                        {/* Usage Policy (optional — only render if handler provided) */}
                        {onUsageClick && (
                            <button
                                onClick={onUsageClick}
                                className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                            >
                                <div className="flex items-start gap-4">
                                    <div className="w-10 h-10 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center flex-shrink-0">
                                        <svg className="w-5 h-5 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <h3 className="font-bold text-slate-900 text-sm">Usage Policy</h3>
                                            <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                        </div>
                                        <p className="text-xs text-slate-500 leading-relaxed">Acceptable use rules — what you can and can't do on the platform.</p>
                                    </div>
                                </div>
                            </button>
                        )}
                        {/* Portal Terms of Use (optional — only render if handler provided) */}
                        {onPortalTermsClick && (
                            <button
                                onClick={onPortalTermsClick}
                                className="text-left bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:border-slate-300 transition-all duration-300 group"
                            >
                                <div className="flex items-start gap-4">
                                    <div className="w-10 h-10 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center flex-shrink-0">
                                        <svg className="w-5 h-5 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <h3 className="font-bold text-slate-900 text-sm">Portal Terms of Use</h3>
                                            <svg className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                        </div>
                                        <p className="text-xs text-slate-500 leading-relaxed">Terms for {isVega ? 'clients' : 'residents'} using the {isVega ? 'Client' : "Residents'"} Portal.</p>
                                    </div>
                                </div>
                            </button>
                        )}
                    </div>
                </section>
                )}

                {/* CTA Footer */}
                <div className="mt-12 mb-8 p-8 sm:p-10 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-800 border border-slate-700 text-center">
                    <h3 className="text-xl sm:text-2xl font-bold text-white mb-2">Ready to get started?</h3>
                    <p className="text-slate-300 text-sm mb-6 max-w-md mx-auto">
                        {trialLine}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3 justify-center">
                        <button
                            onClick={() => (onStartTrial || onBack)()}
                            className="px-6 py-3 rounded-md bg-white text-slate-900 text-sm font-bold hover:bg-slate-100 transition-colors shadow-lg"
                        >
                            Start Free Trial
                        </button>
                        <button
                            onClick={() => (onContactSales || onBack)()}
                            className="px-6 py-3 rounded-md border border-slate-600 text-white text-sm font-bold hover:bg-white/10 transition-colors"
                        >
                            Talk to Sales
                        </button>
                    </div>
                </div>

                {/* Footer — R47: the product's name carries the page;
                    PracticePro appears as the builder's credit. */}
                <p className="text-center text-xs text-slate-400">
                    {productDisplay} is built by PracticePro Systems Ltd · © {new Date().getFullYear()} · Lagos, Nigeria.
                </p>
            </div>

            {/* Back to Top Button — floats above the viewport. Mobile: sits
                above the bottom nav, desktop: classic bottom-right corner. */}
            {showBackToTop && (
                <button
                    onClick={scrollToTop}
                    className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] right-4 md:bottom-6 md:right-6 z-30 w-12 h-12 rounded-full bg-slate-900 text-white shadow-lg flex items-center justify-center hover:scale-110 transition-transform"
                    aria-label="Back to top"
                >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
                </button>
            )}
        </div>
    );
};
