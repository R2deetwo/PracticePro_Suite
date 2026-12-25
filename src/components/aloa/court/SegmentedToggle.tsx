/**
 * Round 19 — the pill segmented toggle (My diary | Firm diary, Endorsement |
 * Note): Button primitives with segmented / segmented-active variants inside
 * a rounded group with role="group" (the established QuickCapture pattern).
 */
import React from "react";
import { Button } from "../../ui";

export interface SegmentedOption {
  value: string;
  label: string;
}

export const SegmentedToggle: React.FC<{
  /** Group name for aria-label. */
  label: string;
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /** ROUND 22: option values that cannot be selected right now (e.g. the
   *  other Vox pane while a dictation take is live). */
  disabledValues?: string[];
  /** Hover/focus explanation shown on a disabled option. */
  disabledReason?: string;
  /** ROUND 45 (owner report 2026-12-02 — "ensure Vox always appears dead
   *  center"): every option gets an EQUAL flex basis so the middle segment
   *  sits exactly at the pill's center regardless of label lengths
   *  ("Court" is wider than "Ask" — content-sized segments pushed "Vox"
   *  left of center). Used by the ALOA top row. */
  equalSegments?: boolean;
}> = ({ label, options, value, onChange, className, disabledValues, disabledReason, equalSegments = false }) => (
  <div
    role="group"
    aria-label={label}
    className={`inline-flex items-center rounded-full border border-hairline bg-white p-0.5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 ${className || ""}`}
  >
    {options.map((option) => (
      <Button
        key={option.value}
        variant={value === option.value ? "segmented-active" : "segmented"}
        size="sm"
        type="button"
        className={`rounded-full ${equalSegments ? "flex-1 min-w-0 text-center" : "px-3"}`}
        aria-pressed={value === option.value}
        disabled={disabledValues?.includes(option.value)}
        title={disabledValues?.includes(option.value) ? disabledReason : undefined}
        onClick={() => onChange(option.value)}
      >
        {option.label}
      </Button>
    ))}
  </div>
);

export default SegmentedToggle;
