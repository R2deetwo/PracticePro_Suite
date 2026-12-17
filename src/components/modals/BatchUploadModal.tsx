
import React, { useState, useEffect } from 'react';
import { Button } from '../ui';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions, useDataState } from '../../contexts/DataContext';
import { useUI } from '../../contexts/UIContext';
import { useAuth } from '../../contexts/AuthContext';
import { useMatterState } from '../../contexts/MatterContext';
import { CheckCircleIcon, UploadIcon, DocumentIcon, DismissIcon, RevertIcon, SparklesIcon } from '../../constants';
import { FileDetails } from '../../types';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { uploadBlobToConvex, surfaceUploadError } from '../../utils/convexUpload';
import { Select } from '../ui/Select';

interface BatchUploadModalProps {
  files?: File[];
  context?: { matterId?: string, categoryId?: string, matterTitle?: string };
  onClose: () => void;
}

type UploadStatus = 'pending' | 'uploading' | 'completed' | 'failed';

interface FileUploadState {
  file: File;
  status: UploadStatus;
  error?: string;
  progress: number;
  // V-DOC (status honesty): the created document's id — the handle through
  // which this row tracks the REAL ALDIA signal (documents.analysisState)
  // instead of faking an instant 'Indexed' flip.
  documentId?: string;
}

const BatchUploadModal: React.FC<BatchUploadModalProps> = ({ files: initialFiles, context, onClose }) => {
  const { matterState } = useMatterState();
  const { coreState } = useCoreState();
  const { handleAddDocumentAndAnalyze, handleRunDocumentAnalysis } = useDataActions();
  // V-DOC (status honesty): the firm's documents live in the DataProvider
  // state (fed by the Convex subscriptions) — the same source every other
  // analysis-status subscriber renders from.
  const { appState } = useDataState();
  const documents = appState.documents;
  const { addToast } = useUI();
  const { currentUser, bearerToken } = useAuth();
  // V4 (V-DOC-5): batch uploads go to Convex storage — records carry a
  // storageId, not a base64 data URL.
  const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);

  const [uploads, setUploads] = useState<FileUploadState[]>([]);
  // Documents whose analysis the user explicitly re-ran from this modal —
  // shown as 'Analyzing…' until the retry settles (complete/failed).
  const [retryingDocIds, setRetryingDocIds] = useState<Set<string>>(new Set());
  const [isProcessing, setIsProcessing] = useState(false);
  const [isCourtProcess, setIsCourtProcess] = useState(false);
  // UX-23: the category is EXPLICIT when the caller did not force one and
  // there is no matter context to file under. The old silent 'cat_clients'
  // default misfiled every matter-less vault upload into Clients.
  const [chosenCategoryId, setChosenCategoryId] = useState('');
  const categoryRequired = !context?.categoryId && !context?.matterId;
  const categories = coreState.documentCategories || [];

  // MAX File Size Check (10MB)
  const MAX_FILE_SIZE = 10 * 1024 * 1024;

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0) {
      setUploads(initialFiles.map(file => ({
        file,
        status: 'pending',
        progress: 0
      })));
    }
  }, [initialFiles]);

  useEffect(() => {
    if (uploads.length > 0 && !isProcessing) {
      const hasPending = uploads.some(u => u.status === 'pending');
      // UX-23: the queue never starts until the required category is chosen —
      // choosing it re-triggers this effect and starts the queue.
      const gated = categoryRequired && !chosenCategoryId;
      if (hasPending && !gated) {
        processQueue();
      }
    }
  }, [uploads, isProcessing, categoryRequired, chosenCategoryId]);

  const processQueue = async () => {
    setIsProcessing(true);

    // Find next pending
    const index = uploads.findIndex(u => u.status === 'pending');
    if (index === -1) {
      setIsProcessing(false);
      return;
    }

    await uploadFile(index);

    // The effect hook will re-trigger processQueue if there are more pending items
    setIsProcessing(false);
  };

  const uploadFile = async (index: number) => {
    const item = uploads[index];

    // Update status to uploading
    setUploads(prev => prev.map((u, i) => i === index ? { ...u, status: 'uploading', progress: 10 } : u));

    // Size Check
    if (item.file.size > MAX_FILE_SIZE) {
      setUploads(prev => prev.map((u, i) => i === index ? { ...u, status: 'failed', error: 'File too large (>10MB)' } : u));
      return;
    }

    try {
      // V4 (V-DOC-5): upload the bytes to Convex storage; the record carries
      // the storageId. The pre-V4 path stored the entire file as base64
      // inside the document row.
      setUploads(prev => prev.map((u, i) => i === index ? { ...u, progress: 50 } : u));
      const storageId = await uploadBlobToConvex(item.file, () =>
        generateUploadUrl({ sessionToken: bearerToken ?? undefined })
      );

      const fileDetails: FileDetails = {
        name: item.file.name,
        type: item.file.type,
        size: item.file.size,
        filePath: '',
        storageId,
      };

      // V3 (V-MATTER-13): resolve the REAL matter title — the old
      // placeholder wrote title: 'Matter' into every batch-uploaded
      // document's snapshot, so the matter chip showed garbage.
      const resolvedMatter = context?.matterId
        ? matterState.matters.find(m => m.id === context.matterId)
        : undefined;
      const matterTitle = context?.matterTitle || resolvedMatter?.title;
      const matter = context?.matterId
        ? { id: context.matterId, title: matterTitle || resolvedMatter?.title || 'Matter' }
        : undefined;

      const newDocData = {
        title: item.file.name,
        firmId: currentUser?.firmId,
        matterId: context?.matterId, // Explicitly linking matterId for querying
        matter,
        categoryId: context?.categoryId || (context?.matterId ? 'cat_clients' : chosenCategoryId),
        dateFiled: new Date().toISOString().split('T')[0],
        file: fileDetails,
        assignedUsers: [currentUser?.id].filter(Boolean),
        source: 'upload' as const,
        uploadedBy: currentUser?.id,
        isCourtProcess: isCourtProcess,
        litigationStatus: isCourtProcess ? 'draft' : undefined,
      };

      // The context interface types this as Promise<void>, but the runtime
      // result carries the created document row (useMatters returns it) —
      // its id is what ties this row to the document's real analysisState.
      const created: any = await handleAddDocumentAndAnalyze(newDocData);

      setUploads(prev => prev.map((u, i) => i === index ? { ...u, status: 'completed', progress: 100, documentId: created?.id } : u));
    } catch (error: any) {
      console.error("Upload failed", error);
      surfaceUploadError(addToast, item.file, error, MAX_FILE_SIZE / (1024 * 1024));
      setUploads(prev => prev.map((u, i) => i === index ? { ...u, status: 'failed', error: error.message || 'Upload failed' } : u));
    }
  };

  const handleRetry = (index: number) => {
    setUploads(prev => prev.map((u, i) => i === index ? { ...u, status: 'pending', error: undefined, progress: 0 } : u));
  };

  // V-DOC (status honesty): retry the AI analysis through the SAME
  // DataProvider action the document detail view's "Retry ALDIA Analysis"
  // button uses (handleRunDocumentAnalysis) — no parallel code path.
  const handleAnalysisRetry = async (documentId: string) => {
    if (!documentId) return;
    setRetryingDocIds(prev => new Set(prev).add(documentId));
    try {
      await handleRunDocumentAnalysis(documentId);
    } finally {
      setRetryingDocIds(prev => {
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
    }
  };

  const handleRemove = (index: number) => {
    setUploads(prev => prev.filter((_, i) => i !== index));
  };

  const completedCount = uploads.filter(u => u.status === 'completed').length;
  const isDone = completedCount === uploads.length && uploads.length > 0;

  // V-DOC (status honesty): the pill reads the REAL ALDIA signal — the
  // document record's analysisState ('pending' | 'complete' | 'failed', the
  // schema field DocumentDetailView and the file-manager chips render) —
  // not the old fake 'Indexed' flip the moment the upload resolved. Until
  // the record settles (or the subscription delivers it) a freshly uploaded
  // document IS 'pending', and that is what we show.
  const analysisForItem = (item: FileUploadState): 'pending' | 'complete' | 'failed' => {
    if (item.status !== 'completed') return 'pending';
    if (item.documentId && retryingDocIds.has(item.documentId)) return 'pending';
    const doc = item.documentId
      ? documents.find(d => d.id === item.documentId || (d as { _id?: string })._id === item.documentId)
      : undefined;
    return doc?.analysisState ?? 'pending';
  };
  const failedAnalysisCount = uploads.filter(u => u.status === 'completed' && analysisForItem(u) === 'failed').length;
  const allAnalyzed = uploads.length > 0 && uploads.every(u => u.status === 'completed' && analysisForItem(u) === 'complete');

  return (
    <div className="space-y-6">
      <div className="text-center font-sans">
        <div className="flex items-center justify-center gap-2 mb-1">
          <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 text-2xs font-bold rounded uppercase tracking-widest flex items-center gap-1">
            <SparklesIcon className="w-3 h-3" /> Smart Indexing
          </span>
        </div>
        <h3 className="text-xl font-bold text-slate-900 dark:text-white flex items-center justify-center gap-2">
          DraftPro™ <span className="text-slate-400 font-normal">Internal Document Indexing</span>
        </h3>
        <p className="text-sm text-slate-500 mt-1">
          {allAnalyzed
            ? `${uploads.length} of ${uploads.length} documents indexed & analyzed.`
            : `${completedCount} of ${uploads.length} documents uploaded — analysis runs in the background.`}
        </p>
        {failedAnalysisCount > 0 && !allAnalyzed && (
          <p className="text-2xs text-red-500 dark:text-red-400 font-bold uppercase tracking-widest mt-1">
            {failedAnalysisCount} analysis{failedAnalysisCount === 1 ? '' : 'es'} failed — retry below
          </p>
        )}
      </div>

      {categoryRequired && (
        <div className="p-4 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700">
          <Select
            label="Vault category"
            hint="Required — this is how the vault folders this upload. It is never guessed for you."
            value={chosenCategoryId}
            onChange={e => setChosenCategoryId(e.target.value)}
            disabled={isProcessing}
            placeholder="Choose a category…"
            options={categories.map(c => ({ value: c.id, label: c.name }))}
          />
        </div>
      )}

      <div className="max-h-80 overflow-y-auto space-y-2 border border-slate-200 dark:border-zinc-700 rounded-lg p-3 bg-slate-50 dark:bg-zinc-900/50 backdrop-blur-sm custom-scrollbar">
        {uploads.map((item, idx) => {
          // The pill reflects the REAL ALDIA signal for uploaded rows — no
          // more instant fake 'Indexed' flip when the upload POST resolves.
          const analysisComplete = analysisForItem(item) === 'complete';
          const analysisFailed = item.status === 'completed' && analysisForItem(item) === 'failed';
          return (
            <div key={idx} className="flex items-center gap-3 p-3 bg-white dark:bg-zinc-900 rounded-lg shadow-sm border border-slate-100 dark:border-zinc-800 transition-all hover:border-primary-500/50">
              <div className="w-10 h-10 bg-slate-100 dark:bg-zinc-800 rounded-lg flex items-center justify-center flex-shrink-0">
                <DocumentIcon className="w-5 h-5 text-slate-500" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-center mb-1.5">
                  <p className="text-sm font-bold truncate text-slate-800 dark:text-zinc-100">{item.file.name}</p>
                  {item.status === 'uploading' ? (
                    <span className="text-2xs font-bold uppercase tracking-wider text-primary-500 animate-pulse">
                      {item.progress < 50 ? 'Initializing...' : 'Indexing Content...'}
                    </span>
                  ) : item.status === 'failed' ? (
                    <span className="text-2xs font-bold uppercase tracking-wider text-red-500 dark:text-red-400">Failed</span>
                  ) : item.status === 'pending' ? (
                    <span className="text-2xs font-bold uppercase tracking-wider text-primary-500 animate-pulse">Queued</span>
                  ) : analysisFailed ? (
                    <Button
                      variant="bare"
                      onClick={() => item.documentId && handleAnalysisRetry(item.documentId)}
                      className="text-2xs font-bold uppercase tracking-wider text-red-500 dark:text-red-400 hover:underline focus:outline-none"
                      title="Retry AI analysis"
                    >
                      Analysis failed — Retry
                    </Button>
                  ) : analysisComplete ? (
                    <span className="text-2xs font-bold uppercase tracking-wider text-green-600 dark:text-green-400">Indexed & analyzed</span>
                  ) : (
                    <span className="text-2xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                      <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" aria-hidden="true"></span>
                      Analyzing…
                    </span>
                  )}
                </div>
                <div className="w-full bg-slate-200 dark:bg-zinc-700 rounded-full h-1 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-700 ease-out ${item.status === 'failed' ? 'bg-red-500' : 'bg-primary-600'
                      }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
                {item.error && <p className="text-2xs text-red-500 dark:text-red-400 mt-1 font-medium">{item.error}</p>}
              </div>

              <div className="flex items-center gap-1">
                {item.status === 'failed' && (
                  <Button variant="bare" onClick={() => handleRetry(idx)} className="p-2 text-slate-500 hover:text-primary-600 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/30" aria-label="Retry" title="Retry">
                    <RevertIcon className="w-4 h-4" />
                  </Button>
                )}

                {(item.status === 'pending' || item.status === 'failed') && (
                  <Button variant="bare" onClick={() => handleRemove(idx)} className="p-2 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40">
                    <DismissIcon className="w-4 h-4" />
                  </Button>
                )}

                {analysisFailed && (
                  <Button variant="bare" onClick={() => item.documentId && handleAnalysisRetry(item.documentId)} className="p-2 text-slate-500 hover:text-primary-600 rounded-lg hover:bg-primary-50 dark:hover:bg-primary-900/30" aria-label="Retry analysis" title="Retry analysis">
                    <RevertIcon className="w-4 h-4" />
                  </Button>
                )}

                {analysisComplete && (
                  <div className="w-8 h-8 rounded-full bg-green-50 dark:bg-green-950/40 flex items-center justify-center">
                    <CheckCircleIcon className="w-5 h-5 text-green-500" />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-4 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700">
        <div className="flex items-center justify-between">
          <div>
            <label className="block text-sm font-bold text-slate-800 dark:text-zinc-100">Mark all as Court Processes</label>
            <p className="text-xs text-slate-500">Enable if these documents require court filing tracking.</p>
          </div>
          <button
            type="button"
            onClick={() => setIsCourtProcess(!isCourtProcess)}
            disabled={isProcessing}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ring-2 ring-primary-500/10 ${isCourtProcess ? 'bg-primary-600' : 'bg-slate-300 dark:bg-zinc-700'} ${isProcessing ? 'opacity-50' : ''}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-zinc-900 transition-transform ${isCourtProcess ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      <div className="flex flex-col items-end gap-3 pt-2">
        {!isDone && <p className="text-2xs text-slate-400 font-bold uppercase tracking-widest italic leading-none">Indexing continues so long as you do not close your browser tab.</p>}
        <button
          onClick={onClose}
          className={`px-8 py-2.5 rounded-lg font-bold transition-all ${isDone
            ? 'bg-primary-600 text-white hover:bg-primary-700 shadow-lg shadow-primary-500/20'
            : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700'
            }`}
        >
          {isDone ? 'Close Window' : 'Continue in Background'}
        </button>
      </div>
    </div>
  );
};

export default BatchUploadModal;
