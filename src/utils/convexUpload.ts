/**
 * convexUpload — utility for uploading files to Convex storage.
 *
 * Convex provides a simple file storage system:
 *   1. Call `generateUploadUrl` mutation to get a one-time upload URL
 *   2. POST the file Blob to that URL
 *   3. Receive a `storageId` in the response
 *   4. Store the `storageId` on your document record
 *   5. Later, use `${VITE_CONVEX_URL}/api/storage/${storageId}` to access the file
 *
 * This utility wraps that flow in a single function.
 */

import { convexUrlFromEnv } from './convexEnv';

/**
 * Surface a file upload error to the user via addToast with a specific
 * message based on the failure mode (offline / too-large / server error).
 *
 * Replaces the silent `catch {}` and `catch (e) { console.warn(...) }`
 * patterns that swallowed upload failures with no user feedback.
 *
 * Usage:
 *   try {
 *     const postUrl = await generateUploadUrl();
 *     const res = await fetch(postUrl, { method: 'POST', body: file });
 *     if (!res.ok) throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
 *     const { storageId } = await res.json();
 *     // ...
 *   } catch (uploadErr: any) {
 *     surfaceUploadError(addToast, file, uploadErr);
 *   }
 *
 * @param addToast   The addToast function from useUI()
 * @param file       The file that failed (name + size)
 * @param err        The caught error
 * @param maxMb      Max file size in MB (default 10) — used for the too-large message
 */
export function surfaceUploadError(
    addToast: (msg: any, opts?: { type?: 'success' | 'error' | 'info' | 'warning'; duration?: number }) => void,
    file: { name: string; size: number },
    err: any,
    maxMb = 10
): void {
    const msg = (err?.message as string) || '';
    const lowerMsg = msg.toLowerCase();
    if (!navigator.onLine || msg.includes('Failed to fetch') || lowerMsg.includes('network') || lowerMsg.includes('aborted')) {
        addToast(`"${file.name}" not uploaded — you're offline. Reconnect and try again.`, { type: 'error', duration: 6000 });
    } else if (file.size > maxMb * 1024 * 1024 || lowerMsg.includes('too large') || lowerMsg.includes('size')) {
        addToast(`"${file.name}" is too large (max ${maxMb}MB).`, { type: 'error' });
    } else {
        addToast(`"${file.name}" failed to upload${msg ? `: ${msg}` : '. Please try again.'}`, { type: 'error', duration: 6000 });
    }
}

/**
 * Upload a Blob to Convex storage.
 *
 * @param blob The file data as a Blob
 * @param generateUploadUrlFn The Convex mutation function (from useMutation)
 * @returns The storageId string
 */
export async function uploadBlobToConvex(
    blob: Blob,
    generateUploadUrlFn: () => Promise<string>
): Promise<string> {
    const postUrl = await generateUploadUrlFn();

    // 2-minute upload timeout. Large PDFs / audio recordings on slow
    // Nigerian mobile networks can legitimately take a while, but if we
    // pass 2 minutes the connection is effectively dead and continuing to
    // wait just leaks an open socket + a hung UI spinner. Aborting lets
    // the caller surface a clear "Upload timed out" message and retry.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120_000);

    let res: Response;
    try {
        res = await fetch(postUrl, {
            method: 'POST',
            body: blob,
            signal: controller.signal,
        });
    } catch (e: any) {
        clearTimeout(timeoutId);
        if (e?.name === 'AbortError') {
            throw new Error('Upload timed out.');
        }
        throw e;
    }

    clearTimeout(timeoutId);

    if (!res.ok) {
        throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
    }
    const { storageId } = await res.json();
    return storageId;
}

/**
 * Get the public URL for a stored file.
 *
 * @param storageId The storageId from Convex storage
 * @returns The URL to access the file
 */
export function getStorageFileUrl(storageId: string): string {
    const convexUrl = convexUrlFromEnv();
    return `${convexUrl}/api/storage/${storageId}`;
}

/**
 * Download a file from Convex storage by its storageId.
 * Fetches the file and triggers a browser download.
 *
 * @param storageId The storageId from Convex storage
 * @param filename The name to save the file as
 */
export async function downloadFromConvex(storageId: string, filename: string): Promise<void> {
    const url = getStorageFileUrl(storageId);
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Failed to download: ${res.status}`);
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
}
