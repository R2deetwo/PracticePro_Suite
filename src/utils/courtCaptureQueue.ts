/**
 * ROUND 54 (owner spec 2026-12-07, Court Mode capture chunk) — the offline
 * capture archive queue, IndexedDB-backed.
 *
 * The localStorage mutation queue (useOfflineQueue) is JSON-only — a captured
 * PDF's bytes cannot ride in it. This module follows the PROVEN audioQueue
 * pattern (src/services/voice/audioQueue.ts): blobs live in IndexedDB (they
 * survive reloads; localStorage is far too small), a tiny metadata record
 * describes the document row to create once connectivity returns, and the
 * drain function re-attaches whenever the app signals it is back online.
 *
 * The capture itself NEVER blocks Court Mode: offline, the PDF is built
 * locally, parked here, and the user keeps working — the archive and the
 * background ALDIA analysis happen on reconnect, unattended.
 */

const DB_NAME = "practicepro_court_captures";
const STORE = "pending_captures";
const DB_VERSION = 1;

export interface PendingCourtCapture {
  id: string;
  /** The archive-ready PDF/orig file bytes. */
  blob: Blob;
  /** The document row to create once uploaded (idempotent client id inside). */
  doc: Record<string, unknown>;
  /** When the capture was parked (for the queued-count surface). */
  queuedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the capture queue."));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

/** Park a capture (blob + its future document row). */
export async function enqueueCourtCapture(capture: Omit<PendingCourtCapture, "queuedAt">): Promise<void> {
  await withStore("readwrite", (store) => store.put({ ...capture, queuedAt: Date.now() }));
}

/** All parked captures, oldest first. */
export async function listCourtCaptures(): Promise<PendingCourtCapture[]> {
  try {
    const all = await withStore<PendingCourtCapture[]>("readonly", (store) => store.getAll());
    return (all || []).sort((a, b) => a.queuedAt - b.queuedAt);
  } catch {
    return [];
  }
}

/** How many captures are parked (drives the "queued" badge). */
export async function courtCaptureQueueLength(): Promise<number> {
  try {
    return await withStore<number>("readonly", (store) => store.count());
  } catch {
    return 0;
  }
}

/** Remove a parked capture after its archive succeeded. */
export async function removeCourtCapture(id: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(id));
}

/** True whenever IndexedDB says the queue exists (the drain's own guard). */
export function courtCaptureQueueSupported(): boolean {
  return typeof indexedDB !== "undefined";
}
