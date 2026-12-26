/**
 * HealthDataTable — the Modern Workspace's shared health-indicator table
 * (Stitch `table-interactive`).
 *
 *   ●  | Unit | Status | Resident | Lease | Arrears & Issues | Action(…) |
 *
 * The table owns PRESENTATION only: configurable columns, a leading health
 * dot, compact uppercase headers, tabular numerals, hover / cursor / expanded
 * states, subtle danger tinting for urgent rows, the inline expansion row
 * (spans the table width — column geometry stays stable), and a row-action
 * slot that never triggers the parent row's expansion. It never computes
 * health: Atrium's unit-health engine (useUnitHealth) and Vega's matter
 * urgency/deadline rules stay separate domain logic that map onto the four
 * presentation tones below.
 *
 * A11y: native table semantics with aria-label / aria-rowcount; the
 * cursor row is the roving tab stop (tabIndex 0, the rest -1) and carries
 * aria-selected / aria-expanded; Enter and Space toggle through the same
 * handler as click; the dot is role=img with the caller's health label.
 *
 * Visual (Stitch): 12px cell padding, w-10 dot column, label-sm uppercase
 * muted headers, urgent rows `bg-danger-container/15` (→ bg-mw-danger-
 * container/15), 2.5px dots, `divide-y` hairlines, rounded-mw-lg frame.
 */
import React from 'react';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './Table';

export type HealthTone = 'danger' | 'warning' | 'success' | 'neutral';

export const HEALTH_ROW_TONE: Record<HealthTone, { dot: string; label: string }> = {
  danger: { dot: 'bg-mw-danger', label: 'Action required' },
  warning: { dot: 'bg-mw-warning', label: 'Watch' },
  success: { dot: 'bg-mw-success', label: 'Healthy' },
  neutral: { dot: 'bg-mw-fg-subtle', label: 'No health state' },
};

export interface HealthColumn {
  key: string;
  header: React.ReactNode;
  /** Cell + header classes (width, alignment). */
  className?: string;
  headerClassName?: string;
  align?: 'left' | 'center' | 'right';
}

export interface HealthRow {
  id: string;
  tone: HealthTone;
  /** Accessible explanation of the dot (reasons, "Healthy: No outstanding issues"). */
  healthLabel?: string;
  /** Cell content keyed by column key. */
  cells: Record<string, React.ReactNode>;
  /** Trailing row-action slot (e.g. a ⋯ menu). Events are isolated from the row toggle. */
  actions?: React.ReactNode;
  expandedContent?: React.ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
  /** Danger container tint (the "needs you today" rows). Defaults to tone === 'danger'. */
  urgent?: boolean;
  /** Keyboard cursor (roving tab stop + inset ring). */
  isCursor?: boolean;
  /** Deep-link highlight ring. */
  highlighted?: boolean;
  /** Optional group heading rendered above the first row of each group. */
  groupLabel?: string;
  /** Extra per-row data attributes (e.g. data-unit-id for scroll targets). */
  rowAttributes?: Record<string, string | undefined>;
}

export interface HealthDataTableProps {
  columns: HealthColumn[];
  rows: HealthRow[];
  ariaLabel: string;
  /** Column key carrying aria-sort (none = no sort indicator). */
  sortKey?: string | null;
  sortDirection?: 'ascending' | 'descending';
  emptyState?: React.ReactNode;
  className?: string;
}

export const HealthDataTable: React.FC<HealthDataTableProps> = ({
  columns,
  rows,
  ariaLabel,
  sortKey = null,
  sortDirection = 'ascending',
  emptyState,
  className = '',
}) => {
  const columnCount = columns.length + 2; // + leading health dot + trailing action
  const hasActions = rows.some((row) => row.actions != null);

  let previousGroup: string | undefined;
  const bodyRows: React.ReactNode[] = [];

  if (rows.length === 0) {
    bodyRows.push(
      <TableRow key="empty">
        <TableCell colSpan={columnCount} className="px-3 py-10 text-center">
          {emptyState ?? (
            <p className="font-mw-body text-body-md text-mw-fg-muted">No rows match.</p>
          )}
        </TableCell>
      </TableRow>
    );
  } else {
    rows.forEach((row) => {
      const showGroup = !!row.groupLabel && row.groupLabel !== previousGroup;
      previousGroup = row.groupLabel;
      if (showGroup && row.groupLabel) {
        bodyRows.push(
          <TableRow key={`${row.id}:group`} className="sticky top-0 z-10 bg-mw-surface-2/95 backdrop-blur">
            <TableCell colSpan={columnCount} className="border-y border-mw-line px-3 py-1.5">
              <span className="font-mw-body text-label-sm uppercase tracking-widest text-mw-fg-muted">{row.groupLabel}</span>
              <span className="ml-2 text-label-md text-mw-fg-subtle tabular-nums">{rows.filter((r) => r.groupLabel === row.groupLabel).length}</span>
            </TableCell>
          </TableRow>
        );
      }
      const tone = HEALTH_ROW_TONE[row.tone] ?? HEALTH_ROW_TONE.neutral;
      const urgent = row.urgent ?? row.tone === 'danger';
      const expanded = !!row.expanded && !!row.expandedContent;
      const attrs = Object.fromEntries(
        Object.entries(row.rowAttributes ?? {}).filter(([, v]) => v != null)
      ) as Record<string, string>;
      bodyRows.push(
        <TableRow
          key={row.id}
          {...attrs}
          id={`row-${String(row.id).replace(/[^a-zA-Z0-9-]/g, '_')}`}
          tabIndex={row.isCursor ? 0 : -1}
          aria-selected={expanded}
          aria-expanded={row.expandedContent ? expanded : undefined}
          data-health={row.tone}
          data-urgent={urgent || undefined}
          onClick={row.onToggle}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !(e.target as HTMLElement).closest('[data-row-action]')) {
              e.preventDefault();
              row.onToggle?.();
            }
          }}
          className={`transition-colors duration-state-change focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mw-accent ${
            expanded
              ? 'bg-mw-accent-container/40'
              : urgent
                ? 'bg-mw-danger-container/15 hover:bg-mw-danger-container/25'
                : row.isCursor
                  ? 'bg-mw-surface-2'
                  : 'hover:bg-mw-surface-2'
          } ${row.isCursor && !expanded ? 'ring-1 ring-inset ring-mw-accent/40' : ''} ${row.highlighted ? 'ring-2 ring-inset ring-mw-success' : ''}`}
        >
          {/* Leading health indicator */}
          <TableCell className="w-10 px-3 py-3 text-center">
            <span
              role="img"
              aria-label={row.healthLabel ?? tone.label}
              title={row.healthLabel ?? tone.label}
              className={`inline-block h-2.5 w-2.5 rounded-full ${tone.dot}`}
            />
          </TableCell>
          {columns.map((col) => (
            <TableCell key={col.key} align={col.align} className={`align-middle ${col.className ?? ''}`}>
              {row.cells[col.key]}
            </TableCell>
          ))}
          <TableCell align="right" className="px-3 py-3">
            {row.actions && (
              <div data-row-action className="inline-flex items-center" onClick={(e) => e.stopPropagation()}>
                {row.actions}
              </div>
            )}
          </TableCell>
        </TableRow>
      );
      if (expanded && row.expandedContent) {
        bodyRows.push(
          <TableRow key={`${row.id}:detail`} className="bg-mw-surface-1">
            <TableCell colSpan={columnCount} className="!px-0 !py-0">
              {row.expandedContent}
            </TableCell>
          </TableRow>
        );
      }
    });
  }

  return (
    <div className={`w-full overflow-x-auto rounded-mw-lg border border-mw-line bg-mw-surface-1 ${className}`}>
      {/* UX-48: the table composes the shared ui/Table grammar at the Stitch
          density; only the Modern Workspace surface/line/typography roles are
          layered on top through className (no second table architecture). */}
      <Table density="stitch" className="border-collapse text-left" aria-label={ariaLabel} aria-rowcount={rows.length}>
        <TableHeader className="!bg-mw-surface-2 border-b border-mw-line">
          <TableRow>
            <TableHead align="center" className="w-10 !text-mw-fg-muted dark:!text-mw-fg-muted">
              <span className="font-mw-body text-label-sm" title="Health status">•</span>
            </TableHead>
            {columns.map((col) => (
              <TableHead
                key={col.key}
                align={col.align}
                aria-sort={col.key === sortKey ? sortDirection : 'none'}
                className={`!text-mw-fg-muted dark:!text-mw-fg-muted ${col.headerClassName ?? ''}`}
              >
                <span className="font-mw-body text-label-sm">{col.header}</span>
              </TableHead>
            ))}
            <TableHead align="right" className={`!text-mw-fg-muted dark:!text-mw-fg-muted ${hasActions ? '' : 'w-0 p-0'}`}>
              {hasActions ? <span className="font-mw-body text-label-sm">Action</span> : ''}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="!divide-mw-line dark:!divide-mw-line">{bodyRows}</TableBody>
      </Table>
    </div>
  );
};

export default HealthDataTable;
