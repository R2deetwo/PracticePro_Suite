import React, { useRef, useState } from 'react';
import type { FileDetails, AldiaFullReport } from '../../types';
import { ensureBrowserSafeImage, isHeicFile } from '../../utils/heicConvert';
import { Button } from '../ui';
import { Input } from '../ui';

export const ORIGINATING_PROCESS_TYPES = [
  'Charge Sheet',
  'Writ of Summons',
  'Originating Summons',
  'Divorce / Matrimonial Petition',
  'Notice of Appeal',
  'Other',
] as const;
export type OriginatingProcessType = (typeof ORIGINATING_PROCESS_TYPES)[number];

type AnalysisStatus = 'idle' | 'reading' | 'analyzing' | 'ready' | 'error';

interface Props {
  processType: OriginatingProcessType;
  onFile: (file: FileDetails | null, rawFile: File | null) => void;
  onAnalyzed?: (report: AldiaFullReport | null) => void;
  onStatus?: (status: AnalysisStatus) => void;
}

// ROUND 55 (Chunk 5.1): HEIC accepted — converted to JPEG before analysis.
const ACCEPT = '.pdf,.docx,.txt,.png,.jpg,.jpeg,.heic,.heif';
const MAX_BYTES = 15 * 1024 * 1024;

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });

export const OriginatingProcessUpload: React.FC<Props> = ({ processType, onFile, onAnalyzed, onStatus }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [status, setStatus] = useState<AnalysisStatus>('idle');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<AldiaFullReport | null>(null);

  React.useEffect(() => onStatus?.(status), [status, onStatus]);

  const handlePick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError('');
    setReport(null);
    onAnalyzed?.(null);
    if (file.size > MAX_BYTES) {
      setError('File is larger than 15 MB.');
      setStatus('error');
      return;
    }

    // ROUND 55 (Chunk 5.1): iPhone HEIC becomes a JPEG before the preview
    // and the ALDIA pass — decode failures pass the original through.
    let work = file;
    if (isHeicFile(file)) {
      try {
        const res = await ensureBrowserSafeImage(file);
        work = res.file;
      } catch { /* the original HEIC still analyzes (Gemini reads it) */ }
    }

    setStatus('reading');
    setIsSubmitting(true);
    try {
      const dataUrl = await readAsDataUrl(work);
      const details: FileDetails = {
        name: work.name,
        size: work.size,
        type: work.type,
        filePath: '',
        dataUrl,
      };
      setFileName(work.name);
      setFileSize(work.size);
      onFile(details, work);

      setStatus('analyzing');
      const extension = work.name.split('.').pop()?.toLowerCase();
      const content = extension === 'docx' || extension === 'txt'
        ? (await import('../../utils/contractTextExtractor')).extractContractText(work).then(result => result.text)
        : undefined;
      const extractedContent = content ? await content : undefined;
      const { analyzeOriginatingProcess } = await import('../../agents/AdvancedLegalDocumentIntelligenceAgent');
      const result = await analyzeOriginatingProcess(
        { title: work.name, content: extractedContent, file: details },
        processType,
      );
      setReport(result);
      setStatus('ready');
      onAnalyzed?.(result);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Analysis failed — you can still create the matter.';
      setError(message);
      setStatus('error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const clear = () => {
    setFileName('');
    setFileSize(0);
    setStatus('idle');
    setError('');
    setReport(null);
    onFile(null, null);
    onAnalyzed?.(null);
  };

  const statusLine = status === 'reading'
    ? 'Reading file…'
    : status === 'analyzing'
      ? 'ALDIA analyzing (you can continue)…'
      : status === 'ready'
        ? (report ? 'ALDIA analysis ready' : '')
        : status === 'error'
          ? error
          : '';

  return (
    <div className="space-y-2">
      <Input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        containerClassName="hidden"
        onChange={handlePick}
        aria-label="Upload originating process"
      />
      {!fileName ? (
        <Button
          type="button"
          variant="secondary"
          disabled={isSubmitting}
          onClick={() => inputRef.current?.click()}
          className="w-full border-2 border-dashed py-3"
        >
          Upload Originating Process (optional) — PDF, DOCX, TXT, PNG, JPG
        </Button>
      ) : (
        <div className="flex items-center gap-3 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">{fileName}</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {(fileSize / 1024).toFixed(0)} KB · {processType}
            </p>
            {statusLine && (
              <p className={`text-xs mt-0.5 ${status === 'error' ? 'text-rose-600' : 'text-slate-500 dark:text-zinc-400'}`}>
                {statusLine}
              </p>
            )}
          </div>
          <Button type="button" variant="ghost" size="sm" disabled={isSubmitting} onClick={() => inputRef.current?.click()}>
            Replace
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={isSubmitting} onClick={clear} className="text-rose-600">
            Remove
          </Button>
        </div>
      )}
      {!fileName && status === 'error' && <p className="text-xs text-rose-600" role="alert">{error}</p>}
      <p className="text-2xs text-slate-500 dark:text-zinc-400">
        PDF and image files are sent to Google for analysis without PII redaction; text extracted from DOCX and TXT is redacted before transmission.
      </p>
    </div>
  );
};
