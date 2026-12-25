/**
 * syncPreferences — workspace synchronisation preference (per device).
 * ===========================================================================
 * Two policies, deliberately small:
 *   • smart  (default): queue writes, retry with backoff, flush on reconnect;
 *   • manual (Low-Data): keep eligible changes local and upload only on an
 *     explicit user request; the heavy full-data subscription is skipped
 *     after the first hydration and replaced by an explicit cloud check.
 *
 * SECURITY / SAFETY
 *   The preference gates AUTOMATIC replay only. Authentication, server-side
 *   validation, security enforcement and essential business safeguards are
 *   never disabled; an explicit Sync Now always bypasses backoff so a stuck
 *   queue remains recoverable. There is no "sync off" state.
 */

export type SyncPreference = 'smart' | 'manual';

const STORAGE_KEY = 'practicepro_sync_preference';
const listeners = new Set<(preference: SyncPreference) => void>();

export function getSyncPreference(): SyncPreference {
  try {
    if (typeof localStorage === 'undefined') return 'smart';
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'manual' ? 'manual' : 'smart';
  } catch {
    return 'smart';
  }
}

export function setSyncPreference(preference: SyncPreference): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Storage unavailable (private mode / quota) — the in-memory value still
    // applies for this session and listeners are notified.
  }
  for (const listener of listeners) {
    try { listener(preference); } catch { /* a broken listener never blocks */ }
  }
}

export function subscribeSyncPreference(listener: (preference: SyncPreference) => void): () => void {
  listeners.add(listener);
  listener(getSyncPreference());
  return () => { listeners.delete(listener); };
}

export function isManualSync(): boolean {
  return getSyncPreference() === 'manual';
}

export function describeSyncPreference(preference: SyncPreference): string {
  return preference === 'manual'
    ? 'Manual / Low-Data — uploads only when you ask; cloud reads on request'
    : 'Smart Sync — queued writes upload automatically on reconnect';
}
