/**
 * RecordSummaryPane — the Round 4 split view, upgraded (2026-12) into an
 * immediately usable Compare pane.
 *
 * Scope, in one place:
 *   • NON-document records (matters, properties, …) keep the original
 *     read-only summary — unchanged behaviour, no new subscriptions.
 *   • DOCUMENTS now render the actual file in the pane (PDF / DOCX / image /
 *     generated HTML) so two documents can genuinely be read side by side
 *     while the primary document stays in the main view.
 *   • The empty state is no longer passive: three working actions (open tabs,
 *     browse/search the repository, upload a local PDF/DOCX), plus the drop
 *     target that makes "drag a tab here" true.
 *
 * The pane stays presentational: the shell owns the compare target and the
 * document data (already subscribed via the app's own context — no new Convex
 * subscriptions), and this component only renders and reports intents.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, FileUp, FolderOpen, Layers, RotateCcw, Search, X } from 'lucide-react';
import { MAX_SPLIT_RATIO, MIN_SPLIT_RATIO } from './workspacePreferences';
import { Button, Input, Menu, MenuItem, MenuLabel, MenuSeparator } from '../components/ui';
import { FileViewer, useResolvedFileUrl } from '../components/details/DocumentDetailView';
import PdfViewer from '../components/documents/PdfViewer';
import HtmlPagePreview from '../components/documents/HtmlPagePreview';
import { Skeleton } from '../components/ui';

export interface RecordSummary {
  title: string;
  /** The tab strip label this record belongs to (e.g. 'Matters'). */
  appLabel: string;
  rows: Array<[string, string]>;
}

/** A tab in the strip that can be dragged / picked into the Compare pane. */
export interface CompareTabOption {
  key: string;
  title: string;
  isActive: boolean;
}

/** A repository document offered by Browse / Search. */
export interface CompareDocumentOption {
  id: string;
  title: string;
  matterId?: string | null;
  matterTitle?: string | null;
  fileType?: string | null;
  dateFiled?: string | null;
}

/** What the pane should render as the comparison document. */
export interface CompareDocumentContent {
  title: string;
  /** A repository document (already firm-scoped by getFirmData). */
  document?: any;
  /** A temporary local file — never written to the document repository. */
  upload?: { file: File; url: string; name: string };
  /** Generated inline HTML documents (document.content). */
  html?: string | null;
}

interface SplitViewPaneProps {
  summary: RecordSummary | null;
  ratio: number;
  onRatioChange: (ratio: number) => void;
  onClose: () => void;
  onSwap: () => void;
  userId?: string | null;
  /** Document (or local upload) to render in the pane. */
  compareDocument?: CompareDocumentContent | null;
  /** Eligible open tabs for the "Select from Open Tabs" picker. */
  openTabs?: CompareTabOption[];
  /** Repository documents for Browse / Search. */
  documents?: CompareDocumentOption[];
  onSelectTab?: (key: string) => void;
  onSelectDocument?: (id: string) => void;
  onUploadFile?: (file: File) => void;
  onClearCompare?: () => void;
  onDropTabKey?: (key: string) => void;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const isSupportedUpload = (file: File): boolean =>
  file.type === 'application/pdf' ||
  file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
  /\.docx$/i.test(file.name);

// ─── Document body ───────────────────────────────────────────────────────────
const CompareDocumentBody: React.FC<{ content: CompareDocumentContent }> = ({ content }) => {
  const file = content.document?.file;
  const resolved = useResolvedFileUrl(file, content.document?.id);
  const [failed, setFailed] = useState(false);

  if (content.html) {
    return (
      <div className="h-full overflow-y-auto custom-scrollbar">
        <HtmlPagePreview html={content.html} title={content.title} bare />
      </div>
    );
  }

  if (content.upload) {
    if (failed) {
      return <UnreadableDocument message={`"${content.upload.name}" could not be rendered for comparison.`} />;
    }
    return (
      <div className="h-full min-h-0">
        {content.upload.file.type === 'application/pdf' ? (
          <PdfViewer fileUrl={content.upload.url} title={content.upload.name} floatingToolbar />
        ) : (
          <FileViewer
            file={{
              name: content.upload.name,
              type: content.upload.file.type,
              size: content.upload.file.size,
              dataUrl: content.upload.url,
            }}
          />
        )}
      </div>
    );
  }

  if (!file) {
    return <UnreadableDocument message="This document has no previewable file or content." />;
  }

  if (file.type === 'application/pdf') {
    if (resolved.preparing) {
      return (
        <div className="p-4 space-y-3" aria-busy="true" aria-live="polite">
          <p className="text-2xs text-slate-400 dark:text-zinc-500">Preparing PDF…</p>
          <Skeleton className="h-40 w-full" />
        </div>
      );
    }
    return (
      <div className="h-full min-h-0">
        <PdfViewer fileUrl={resolved.src} title={content.title} floatingToolbar />
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto custom-scrollbar">
      <FileViewer file={file} rawUrl={resolved.activeUrl} />
    </div>
  );
};

const UnreadableDocument: React.FC<{ message: string }> = ({ message }) => (
  <div className="flex h-full items-center justify-center px-6 text-center">
    <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">{message}</p>
  </div>
);

// ─── Pane ─────────────────────────────────────────────────────────────────────
export const RecordSummaryPane: React.FC<SplitViewPaneProps> = ({
  summary, ratio, onRatioChange, onClose, onSwap,
  compareDocument = null, openTabs = [], documents = [],
  onSelectTab, onSelectDocument, onUploadFile, onClearCompare, onDropTabKey,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragging = React.useRef(false);
  const [dragOver, setDragOver] = useState(false);

  // Picker surfaces (existing Menu primitive — no new dialog system).
  const tabsButtonRef = useRef<HTMLButtonElement>(null);
  const browseButtonRef = useRef<HTMLButtonElement>(null);
  const [tabsMenuOpen, setTabsMenuOpen] = useState(false);
  const [browseMenuOpen, setBrowseMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const onMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging.current || !containerRef.current) return;
    const rect = containerRef.current.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const pct = ((rect.right - e.clientX) / rect.width) * 100;
    onRatioChange(Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, pct)));
  }, [onRatioChange]);

  const stopDrag = useCallback(() => { dragging.current = false; }, []);

  useEffect(() => {
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', stopDrag);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', stopDrag);
    };
  }, [onMouseMove, stopDrag]);

  // Browse/Search results: same-matter documents first, then most recently
  // filed. Search matches title (and matter title where present).
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = !q
      ? documents
      : documents.filter((d) =>
          d.title.toLowerCase().includes(q) ||
          (d.matterTitle ? d.matterTitle.toLowerCase().includes(q) : false));
    return [...filtered]
      .sort((a, b) => {
        const aDate = a.dateFiled || '';
        const bDate = b.dateFiled || '';
        return bDate.localeCompare(aDate);
      })
      .slice(0, 25);
  }, [documents, query]);

  const acceptUpload = (file: File) => {
    setUploadError(null);
    if (!isSupportedUpload(file)) {
      setUploadError('Only PDF and DOCX files can be used for comparison.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('That file is larger than 10 MB. Try a smaller PDF or DOCX.');
      return;
    }
    onUploadFile?.(file);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) acceptUpload(file);
    e.target.value = '';
  };

  const closeMenus = () => { setTabsMenuOpen(false); setBrowseMenuOpen(false); setQuery(''); };

  const hasContent = !!compareDocument;
  const eligibleTabs = openTabs.filter((t) => !t.isActive);

  // The THREE working compare actions (Select from Open Tabs / Browse /
  // Upload) as ONE reusable cluster. RENDER FIX (2026-12-20 owner brief,
  // work item G): the cluster used to exist ONLY in the empty state — and
  // the pane follows the most recent other record tab whenever one is open,
  // so "Select from Open Tabs" was unreachable EXACTLY when it could list
  // something. The same cluster now also renders under the record summary
  // (same buttons, same menus, same refs — never a second system). Only one
  // instance is mounted at a time, so the shared refs stay unambiguous.
  const pickerCluster = (
    <>
      <div className="flex w-full max-w-[220px] flex-col gap-1.5">
        <Button
          ref={tabsButtonRef}
          size="sm"
          variant="secondary"
          onClick={() => { setUploadError(null); setTabsMenuOpen(true); }}
        >
          <Layers className="h-3.5 w-3.5" />
          Select from Open Tabs
        </Button>
        <Button
          ref={browseButtonRef}
          size="sm"
          variant="secondary"
          onClick={() => { setUploadError(null); setBrowseMenuOpen(true); }}
        >
          <Search className="h-3.5 w-3.5" />
          Browse / Search Documents
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp className="h-3.5 w-3.5" />
          Upload Comparison File
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          onChange={handleFileInput}
          aria-label="Upload a PDF or DOCX file to compare"
        />
      </div>
      {uploadError && (
        <p role="alert" className="text-2xs text-rose-600 dark:text-rose-400 max-w-[220px]">{uploadError}</p>
      )}
    </>
  );

  return (
    <div
      ref={containerRef}
      style={{ width: `${ratio}%` }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('text/plain')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const key = e.dataTransfer.getData('text/plain');
        if (key) onDropTabKey?.(key);
      }}
      className="relative hidden lg:flex flex-col min-w-0 border-l border-slate-200/70 dark:border-zinc-800/80 bg-white/70 dark:bg-zinc-950/40 backdrop-blur-sm"
    >
      {/* Drag handle strip */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize split pane"
        onMouseDown={() => { dragging.current = true; }}
        className="absolute left-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary-400/40 transition-colors"
      />

      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-zinc-800/80 px-4 py-2.5">
        <div className="min-w-0">
          <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
            {hasContent ? 'Compare · Document' : summary ? `Compare · ${summary.appLabel}` : 'Compare'}
          </p>
          <p className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate mt-0.5">
            {hasContent ? compareDocument!.title : summary?.title}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {summary && !hasContent && (
            <button
              type="button"
              onClick={onSwap}
              aria-label="Swap this record into the main view"
              title="Swap — open this record in the main view"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-primary-600 dark:hover:text-primary-400"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close split pane"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 dark:hover:text-zinc-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="relative flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        {hasContent ? (
          <CompareDocumentBody content={compareDocument!} />
        ) : summary ? (
          <div className="flex h-full flex-col overflow-y-auto custom-scrollbar">
            <div className="p-4">
              <dl className="space-y-3">
                {summary.rows.map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-3">
                    <dt className="text-2xs font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 shrink-0 pt-0.5">{label}</dt>
                    <dd className="text-xs text-slate-700 dark:text-zinc-200 text-right leading-snug break-words">{value || '—'}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {/* Same three compare actions as the empty state — reachable even
                while the pane follows a record tab (work item G render fix). */}
            <div className="mt-auto border-t border-slate-200/70 dark:border-zinc-800/80 px-4 py-4 flex flex-col items-center gap-3 text-center">
              <p className="text-2xs font-bold uppercase tracking-widest text-slate-400 dark:text-zinc-500">
                Compare a document alongside
              </p>
              {pickerCluster}
              <p className="text-2xs text-slate-400 dark:text-zinc-500">Drag a tab here or pick a document.</p>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 py-6 text-center">
            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed max-w-[240px]">
              Pick another document to read side-by-side with the main view.
            </p>
            {pickerCluster}
            <p className="text-2xs text-slate-400 dark:text-zinc-500">Drag a tab here or pick a document.</p>
          </div>
        )}

        {dragOver && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-primary-600/10 dark:bg-primary-400/10 border-2 border-dashed border-primary-400/60">
            <p className="text-xs font-bold text-primary-700 dark:text-primary-300">Drop to compare</p>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-zinc-800/80 px-4 py-1.5">
        {hasContent ? (
          <>
            <p className="text-2xs text-slate-400 dark:text-zinc-500 truncate">
              {compareDocument!.upload ? 'Temporary file — not saved to the repository' : 'Drag the edge to resize'}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              {/* Work item G (2026-12-20): the tab picker must be reachable
                  while a comparison is pinned — the pane auto-follows the most
                  recent document tab and renders IT, so without this control
                  "Select from Open Tabs" was unreachable exactly when it could
                  list something. Same Menu, same intent → not a second system.
                  The cluster's copy of tabsButtonRef is unmounted in this
                  state, so the shared anchor is unambiguous. */}
              {eligibleTabs.length > 0 && (
                <Button
                  size="sm"
                  variant="bare"
                  ref={tabsButtonRef}
                  onClick={() => { setUploadError(null); setTabsMenuOpen(true); }}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Tabs
                </Button>
              )}
              <Button
                size="sm"
                variant="bare"
                ref={browseButtonRef}
                onClick={() => setBrowseMenuOpen(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Replace
              </Button>
              <Button size="sm" variant="bare" onClick={() => onClearCompare?.()}>
                Clear
              </Button>
            </div>
          </>
        ) : (
          <p className="text-2xs text-slate-400 dark:text-zinc-500">Drag the edge to resize · Esc to close</p>
        )}
      </div>

      {/* Open tabs picker */}
      <Menu anchorRef={tabsButtonRef} open={tabsMenuOpen} onClose={closeMenus} align="end" minWidth={220} ariaLabel="Open document tabs">
        <MenuLabel>Open document tabs</MenuLabel>
        {eligibleTabs.length === 0 ? (
          <>
            <p className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No other document tab is open</p>
            <MenuSeparator />
            <MenuItem icon={<Search className="h-3.5 w-3.5" />} onClick={() => { setTabsMenuOpen(false); setBrowseMenuOpen(true); }}>
              Browse documents…
            </MenuItem>
          </>
        ) : (
          eligibleTabs.map((tab) => (
            <MenuItem
              key={tab.key}
              icon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={() => { setTabsMenuOpen(false); onSelectTab?.(tab.key); }}
            >
              {tab.title}
            </MenuItem>
          ))
        )}
      </Menu>

      {/* Browse / search picker */}
      <Menu anchorRef={browseButtonRef} open={browseMenuOpen} onClose={closeMenus} align="end" minWidth={260} maxWidth={320} ariaLabel="Browse documents to compare">
        <MenuLabel>Browse documents</MenuLabel>
        <div className="px-1 pb-1">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by document or matter title"
            styleVariant="bare"
            aria-label="Search documents to compare"
          />
        </div>
        <MenuSeparator />
        {results.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No matching documents</p>
        ) : (
          results.map((doc) => (
            <MenuItem
              key={doc.id}
              icon={<FolderOpen className="h-3.5 w-3.5" />}
              description={[doc.matterTitle, doc.dateFiled].filter(Boolean).join(' · ') || undefined}
              onClick={() => { setBrowseMenuOpen(false); onSelectDocument?.(doc.id); }}
            >
              {doc.title}
            </MenuItem>
          ))
        )}
      </Menu>
    </div>
  );
};

export default RecordSummaryPane;
