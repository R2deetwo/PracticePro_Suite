
import React, { useState, DragEvent } from 'react';
import { Document, Matter, FileDetails, User } from '../../types';
import { useCoreState } from '../../contexts/CoreContext';
import { formatBytes } from '../../utils/formatting';
import { UploadIcon, UserUploadIcon, DownloadIcon, CheckBadgeIcon, SignatureIcon } from '../../constants';
import { ShieldCheck as IdentificationIcon } from 'lucide-react';
import { useUI } from '../../contexts/UIContext';
import { Select, Button } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useMutation, useConvex } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { uploadBlobToConvex, surfaceUploadError } from '../../utils/convexUpload';

/** KYC document types the firm's Compliance & KYC accordion expects. */
const KYC_DOC_TYPES = [
    { value: 'nin', label: 'National ID Card (NIN)' },
    { value: 'passport', label: 'International Passport' },
    { value: 'licence', label: 'Driver\u2019s Licence' },
    { value: 'utility', label: 'Utility Bill (address proof)' },
    { value: 'other', label: 'Other compliance document' },
];

interface ClientDocumentsTabProps {
    documents: Document[];
    matter: Matter;
    currentUser: User;
    handleClientUploadDocument: (matterId: string, fileDetails: FileDetails) => void;
    handleClientMarkDocumentAsReviewed: (documentId: string) => void;
    isNew: (date: string) => boolean;
}

export const ClientDocumentsTab: React.FC<ClientDocumentsTabProps> = ({ documents, matter, currentUser, handleClientUploadDocument, handleClientMarkDocumentAsReviewed, isNew }) => {
    const { coreState, isDataLoaded } = useCoreState();
    const { openModal, addToast } = useUI();
    const { bearerToken } = useAuth();
    // V4 (V-DOC-5): client-portal uploads go to Convex storage — the record
    // carries a storageId, not a base64 data URL (the pre-V4 path wrote the
    // whole file inline into the documents row).
    const generateUploadUrl = useMutation(api.myFunctions.generateUploadUrl);
    // CLT-03 (audit fix): storage-backed documents need the session-scoped
    // getFileUrl read to resolve their signed download URL — the old handler
    // silently returned for anything without a dataUrl, so every V4-era
    // portal upload had a dead download button.
    const convexClient = useConvex();
    const [isDragging, setIsDragging] = useState(false);
    const fileInputRef = React.useRef<HTMLInputElement>(null);

    // R40 — KYC submission from the portal (the site's suite entry promises
    // "clients submit KYC at any hour"): the same upload plumbing, titled
    // for the firm's Compliance & KYC review. Select the document type,
    // tap upload — the file lands titled KYC — <type>.
    const [kycDocType, setKycDocType] = useState('nin');
    const [kycPending, setKycPending] = useState(false);

    const handleFile = async (file: File) => {
        // V4 (V-DOC-5): upload to Convex storage, then hand the record a
        // { storageId } FileDetails — no base64 dataUrl.
        try {
            const storageId = await uploadBlobToConvex(file, () =>
                generateUploadUrl({ sessionToken: bearerToken ?? undefined })
            );
            const baseName = kycPending
                ? `KYC \u2014 ${KYC_DOC_TYPES.find((t) => t.value === kycDocType)?.label || 'Compliance'} \u2014 ${file.name}`
                : file.name;
            const fileDetails: FileDetails = {
                name: baseName,
                type: file.type,
                size: file.size,
                filePath: '',
                storageId,
            };
            handleClientUploadDocument(matter.id, fileDetails);
            if (kycPending) {
                addToast(`KYC document submitted \u2014 ${KYC_DOC_TYPES.find((t) => t.value === kycDocType)?.label}. Your firm has been notified.`, { type: 'success' });
                setKycPending(false);
            }
        } catch (uploadErr: any) {
            surfaceUploadError(addToast, file, uploadErr, 10);
        }
    };

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFile(e.dataTransfer.files[0]);
        }
    };
    
    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            handleFile(e.target.files[0]);
        }
    };
    
    const handleDownload = async (doc: Document) => {
        // CLT-03 (audit fix): TWO honest paths —
        //   1. legacy inline dataUrl (pre-V4 rows) → download directly;
        //   2. storage-backed rows (storageId, no dataUrl) → resolve the
        //      signed URL through the AUTHENTICATED getFileUrl read, then
        //      download. Nothing here is silent: a document with neither
        //      shape tells the user the file cannot be downloaded.
        if (doc.file?.dataUrl) {
            triggerBrowserDownload(doc.file.dataUrl, doc.file.name);
            return;
        }
        const storageId = doc.file?.storageId;
        if (!storageId) {
            addToast('This document has no downloadable file attached yet — ask your firm to re-upload it.', { type: 'error' });
            return;
        }
        try {
            const url = await convexClient.query('myFunctions:getFileUrl' as any, { storageId, sessionToken: bearerToken ?? undefined });
            if (!url) {
                addToast('The file is no longer available in storage — ask your firm to re-upload it.', { type: 'error' });
                return;
            }
            triggerBrowserDownload(url as string, doc.file?.name || 'document');
        } catch (e: any) {
            addToast(`Download failed: ${e?.message || 'could not resolve the file URL'}.`, { type: 'error' });
        }
    };

    const triggerBrowserDownload = (href: string, filename: string) => {
        const link = document.createElement('a');
        link.href = href;
        link.download = filename;
        // Cross-origin signed URLs ignore `download` — open in a new tab so
        // the browser's own viewer/save flow handles it.
        link.target = '_blank';
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const sharedDocuments = documents
        .filter(d => d.isSharedWithClient || d.uploadedBy === currentUser.id)
        .sort((a,b) => new Date(b.dateFiled).getTime() - new Date(a.dateFiled).getTime());

    return (
        <div 
            className="bg-white dark:bg-zinc-800 rounded-lg shadow-md p-6 relative"
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(true); }}
            onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(true); }}
            onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(false); }}
            onDrop={handleDrop}
        >
            {isDragging && (
                <div className="absolute inset-0 bg-primary-500/20 border-4 border-dashed border-primary-500 rounded-lg flex items-center justify-center z-10 pointer-events-none">
                    <div className="text-center text-primary-600 font-bold text-xl"><UploadIcon className="w-12 h-12 mx-auto" /><p>Drop to Upload</p></div>
                </div>
            )}
            <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold">Shared Documents</h3>
                <input autoComplete="off" data-lpignore="true"  type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" />
                <button onClick={() => { setKycPending(false); fileInputRef.current?.click(); }} className="px-4 py-2 bg-primary-500 text-white rounded-lg font-semibold text-sm hover:bg-primary-600 flex items-center">
                    <UploadIcon className="mr-2 w-4 h-4" /> Upload Document
                </button>
            </div>

            {/* R40 — KYC submission: identification uploaded from the
                portal, titled for the firm's Compliance & KYC review. */}
            <div className="mb-5 p-4 rounded-lg border border-primary-100 dark:border-zinc-700 bg-primary-50/50 dark:bg-zinc-800/40 flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex items-center gap-3 sm:flex-1 min-w-0">
                    <span className="p-2 bg-primary-500 text-white rounded-lg flex-shrink-0"><IdentificationIcon className="w-4 h-4" /></span>
                    <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 dark:text-white">Submit KYC</p>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">Identification for compliance \u2014 uploaded to this matter, any hour, without calling the office.</p>
                    </div>
                </div>
                <div className="flex items-end gap-2 sm:flex-shrink-0">
                    <Select
                        styleVariant="modern"
                        value={kycDocType}
                        onChange={(e) => setKycDocType(e.target.value)}
                        options={KYC_DOC_TYPES}
                        selectClassName="text-sm py-2"
                        aria-label="KYC document type"
                    />
                    <Button
                        variant="primary"
                        onClick={() => { setKycPending(true); fileInputRef.current?.click(); }}
                    >
                        <UploadIcon className="w-4 h-4 mr-1.5" /> Upload
                    </Button>
                </div>
            </div>
            {sharedDocuments.length > 0 ? (
                <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
                    {sharedDocuments.map(doc => {
                        const uploadedByClient = doc.uploadedBy === currentUser.id;
                        const requiresReview = doc.clientReviewStatus === 'review_requested';
                        const isReviewed = doc.clientReviewStatus === 'reviewed';
                        const requiresSignature = doc.isSignatureRequested && !doc.signatureData;
                        const isSigned = doc.isSignatureRequested && doc.signatureData;

                        return (
                            <div key={doc.id} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div className="flex-grow min-w-0">
                                    <div className="flex items-center gap-2">
                                        <p className="font-semibold text-slate-800 dark:text-white truncate">{doc.title}</p>
                                        {isNew(doc.dateFiled) && !uploadedByClient && <span className="px-1.5 py-0.5 text-2xs font-bold rounded-full bg-primary-100 text-primary-700 dark:bg-primary-800 dark:text-primary-200 flex-shrink-0">NEW</span>}
                                    </div>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                                        {uploadedByClient ? `Uploaded by you` : `Shared by ${coreState.firmDetails?.name || 'your firm'}`} on {new Date(doc.dateFiled).toLocaleDateString('en-GB')}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                    {requiresReview && <button onClick={() => handleClientMarkDocumentAsReviewed(doc.id)} className="px-3 py-1 text-sm bg-yellow-100 text-yellow-800 rounded-full font-semibold">Mark as Reviewed</button>}
                                    {isReviewed && <span className="px-3 py-1 text-sm bg-green-100 text-green-800 rounded-full font-semibold flex items-center gap-1"><CheckBadgeIcon className="w-4 h-4" /> Reviewed</span>}
                                    {requiresSignature && <button onClick={() => openModal('signDocument', doc.id)} className="px-3 py-1 text-sm bg-blue-500 text-white rounded-full font-semibold flex items-center gap-1"><SignatureIcon className="w-4 h-4" /> Sign Document</button>}
                                    {isSigned && <span className="px-3 py-1 text-sm bg-green-100 text-green-800 rounded-full font-semibold flex items-center gap-1"><CheckBadgeIcon className="w-4 h-4" /> Signed</span>}
                                    {doc.file && <button onClick={() => handleDownload(doc)} className="p-2 rounded-full bg-slate-200 dark:bg-zinc-700 hover:bg-slate-300 dark:hover:bg-zinc-600"><DownloadIcon className="w-4 h-4" /></button>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="text-center py-12 text-slate-500 dark:text-zinc-400">
                    <p>No documents have been shared for this matter yet.</p>
                    <p className="text-sm mt-1">You can upload relevant files here for your legal team to review.</p>
                </div>
            )}
        </div>
    );
};
