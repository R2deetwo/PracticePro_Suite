/**
 * readInstrumentation — local, privacy-safe query metrics.
 * ===========================================================================
 * The advisory requires a measurable egress baseline before and after the
 * read-architecture change. Convex does not expose per-function client
 * telemetry, so this module counts what the client can honestly observe:
 *   • query invocations (exact, by name);
 *   • estimated transferred bytes (row-count heuristic, NOT a measurement of
 *     network bytes — labelled "estimated" everywhere).
 *
 * Nothing here sends data anywhere. The metrics live in memory and are read
 * by diagnostics (window.__PRACTICEPRO_READ_METRICS__ in development). A real
 * before/after measurement must be taken against a live deployment with
 * browser network tooling; this module provides the invocation half.
 */

export interface ReadMetricSnapshot {
  queryInvocations: Record<string, number>;
  estimatedBytes: Record<string, number>;
  lastAt: Record<string, number>;
}

const snapshot: ReadMetricSnapshot = {
  queryInvocations: {},
  estimatedBytes: {},
  lastAt: {},
};

/** Rough payload size estimate: 256 bytes per row plus string content. */
export function estimateRowsBytes(payload: unknown): number {
  if (!payload || typeof payload !== 'object') return 0;
  let bytes = 0;
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (key === 'overflowTables') continue;
    if (Array.isArray(value)) {
      bytes += value.length * 256;
      for (const row of value.slice(0, 50)) {
        if (row && typeof row === 'object') {
          for (const [field, fieldValue] of Object.entries(row as Record<string, unknown>)) {
            if (typeof fieldValue === 'string') bytes += fieldValue.length;
            else if (typeof fieldValue === 'number' || typeof fieldValue === 'boolean') bytes += 8;
            else if (fieldValue && typeof fieldValue === 'object') bytes += 64;
            void field;
          }
        }
      }
    } else if (value && typeof value === 'object') {
      bytes += 512;
    } else if (typeof value === 'string') {
      bytes += value.length * 2;
    }
  }
  return bytes;
}

export function recordReadMetric(name: string, estimatedBytes: number): void {
  snapshot.queryInvocations[name] = (snapshot.queryInvocations[name] ?? 0) + 1;
  snapshot.estimatedBytes[name] = (snapshot.estimatedBytes[name] ?? 0) + Math.max(0, Math.round(estimatedBytes));
  snapshot.lastAt[name] = Date.now();
}

export function getReadMetrics(): ReadMetricSnapshot {
  return {
    queryInvocations: { ...snapshot.queryInvocations },
    estimatedBytes: { ...snapshot.estimatedBytes },
    lastAt: { ...snapshot.lastAt },
  };
}

export function resetReadMetrics(): void {
  snapshot.queryInvocations = {};
  snapshot.estimatedBytes = {};
  snapshot.lastAt = {};
}
