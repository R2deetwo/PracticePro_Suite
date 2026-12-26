/**
 * ui/ — shared UI primitives (design-system Chunk A, ADR-0004).
 *
 * The adoption rule: NEW code uses these primitives instead of hand-rolled
 * <button>/<input>/<select> class strings. EXISTING code migrates screen by
 * screen (the same discipline as the token batches) — each migration must
 * be a zero-visual-change refactor, which is why the class constants here
 * mirror the dominant measured patterns in the codebase.
 *
 * Old files that predate this layer:
 *   - ConfirmDialog.tsx      (in-app confirm replacement — stable, adopted)
 *   - FinancialStatusBadge.tsx (status-string → tone mapping — stable)
 * Both are re-exported here so there is ONE import path for UI primitives.
 */

export { Button } from './Button';
export type { ButtonProps, ButtonVariant, ButtonSize } from './Button';

export { Input } from './Input';
export type { InputProps, InputStyle } from './Input';

export { MoneyInput } from './MoneyInput';
export type { MoneyInputProps, MoneyInputStyle } from './MoneyInput';

export { Textarea } from './Textarea';
export type { TextareaProps, TextareaStyle } from './Textarea';

export { Select } from './Select';
export type { SelectProps, SelectStyle, SelectOption } from './Select';

// Round 45: the ONE shared dropdown-menu standard (portal + measured
// viewport clamping + a single visual grammar — see Menu.tsx header).
export { Menu, MenuItem, MenuLabel, MenuSeparator } from './Menu';
export type { MenuProps, MenuItemProps } from './Menu';

export { Card } from './Card';
export type { CardProps } from './Card';

// Glass material container (src/index.css GLASS MATERIAL SYSTEM; spec
// docs/design/TOKENS.md §8). The React face of the shared material —
// consumes the semantic strength classes, no hard-coded colours.
export { GlassSurface } from './GlassSurface';
export type { GlassSurfaceProps, GlassStrength, GlassTag } from './GlassSurface';

export { Pagination } from './Pagination';
export type { PaginationProps } from './Pagination';

export { Badge } from './Badge';
export type { BadgeProps, BadgeTone } from './Badge';

// Design-system phase 2 (2026-12-26): the one real-energy audio spectrum —
// shared by VoxTrigger, the Court DictationBar and the Activity Island.
export { AudioSpectrum } from './AudioSpectrum';
export type { AudioSpectrumProps, AudioSpectrumTone } from './AudioSpectrum';

export { useToastFeedback } from './useToastFeedback';
export type { ToastFeedback, ToastFeedbackOptions } from './useToastFeedback';

// Pre-existing primitives, re-exported for one import path.
export { default as ConfirmDialog } from './ConfirmDialog';
export { useConfirm } from './ConfirmDialog';
export type { ConfirmOptions } from './ConfirmDialog';
export { default as FinancialStatusBadge } from './FinancialStatusBadge';

// EmptyState already exists one level up with 11 adopters — re-export
// rather than duplicate (single source of truth).
export { default as EmptyState } from '../EmptyState';
export { SectionErrorBoundary } from './SectionErrorBoundary';

// ── UX-19: the toolkit/ layer is RETIRED ────────────────────────────────
// The dead shadcn-era primitives (toolkit Button/Input/Select/Icon/
// FieldLabel/PlatinumSkeleton — 0 importers) and components.json (pointing
// at a non-existent src/app/globals.css) are deleted; the six live
// survivors moved here so ui/ is the ONE primitives layer. The file-kebab
// Accordion lives on as CollapsibleAccordion (the root-level Accordion.tsx
// is a different component used by HelpView).
export { Skeleton, SkeletonText, SkeletonCard, SkeletonList, SkeletonTable, SkeletonDetail, DashboardSkeleton, TasksSkeleton, MattersSkeleton, ContactsSkeleton, DocumentsSkeleton, GenericSkeleton, ListItemSkeleton, CardSkeleton, TabContentSkeleton, DetailSkeleton, TableSkeleton } from './Skeleton';
export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './Table';
export { AutoExpandingChatInput } from './AutoExpandingChatInput';
export type { AutoExpandingChatInputProps, PendingAttachment } from './AutoExpandingChatInput';
export { ChatMessageBubble } from './ChatMessageBubble';
export type { ChatMessageBubbleProps } from './ChatMessageBubble';
export { PresenceAvatars } from './PresenceAvatars';
export type { PresenceAvatarsProps } from './PresenceAvatars';
export { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './CollapsibleAccordion';

// ── Settings redesign kit (Unified Builder Pass, 2026-12-15) ────────────
// The settings-redesign-brief §4.4 component kit: slim section card, the
// workhorse SettingRow + ToggleSwitch pair, collapsible list card
// (DisclosureGroup), Help deep-link row and the destructive DangerZoneCard.
// All pure/presentational (ADR-0004) — mode-aware wrappers live in
// src/components/settings/ (they consume SettingsModeContext).
export { SettingsSectionCard } from './SettingsSectionCard';
export { SettingRow } from './SettingRow';
export { ToggleSwitch } from './ToggleSwitch';
export { DisclosureGroup } from './DisclosureGroup';
export { HelpLinkRow } from './HelpLinkRow';
export { DangerZoneCard } from './DangerZoneCard';
export { FilterChipBar } from './FilterChipBar';
export type { FilterChipOption } from './FilterChipBar';

// ── Modern Workspace master-detail kit (Stitch standardisation) ──────────
// Shared, product-agnostic primitives. Nothing here knows Atrium's unit
// health or Vega's matter rules: the accent family resolves through the
// product skin's --color-primary-* ramp (Atrium jade / Vega blue) and the
// surface ladder through the [data-mw] token layer in index.css.
export { AppTrayLauncher } from './AppTrayLauncher';
export type { AppTrayLauncherProps } from './AppTrayLauncher';
export { EntityTabBar } from './EntityTabBar';
export type { EntityTab, EntityTabBarProps } from './EntityTabBar';
export { UnifiedFilterToolbar } from './UnifiedFilterToolbar';
export type { FilterChipItem, FilterChipTone, UnifiedFilterToolbarProps } from './UnifiedFilterToolbar';
export { HealthDataTable, HEALTH_ROW_TONE } from './HealthDataTable';
export type { HealthColumn, HealthRow, HealthDataTableProps } from './HealthDataTable';
