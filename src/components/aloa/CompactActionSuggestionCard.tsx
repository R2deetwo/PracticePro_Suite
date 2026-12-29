import React, { useState } from 'react';
import { Button } from '../ui';
import { ChevronDownIcon, EditIcon } from '../../constants';

export interface CompactSuggestionDetails {
  draftingObjective?: string;
  strategicRationale?: string;
  matterInformation?: string;
  legalPositionAndSources?: string;
  draftingConfiguration?: string;
  outstandingInformation?: string;
}

export interface CompactActionSuggestionCardProps {
  heading?: string;
  summary: string;
  primaryLabel: string;
  onPrimaryAction: () => void;
  details?: CompactSuggestionDetails;
  completed?: boolean;
  pendingOpen?: boolean;
  icon?: React.ReactNode;
}

const DETAIL_SECTIONS: Array<{ key: keyof CompactSuggestionDetails; label: string }> = [
  { key: 'draftingObjective', label: 'Drafting objective' },
  { key: 'strategicRationale', label: 'Strategic rationale' },
  { key: 'matterInformation', label: 'Matter information' },
  { key: 'legalPositionAndSources', label: 'Legal position and sources' },
  { key: 'draftingConfiguration', label: 'Drafting configuration' },
  { key: 'outstandingInformation', label: 'Outstanding information' },
];

/**
 * CompactActionSuggestionCard — Part VII: Slim, embedded next-step & drafting
 * suggestion card. Collapsed by default with immediate primary CTA and
 * independently expandable Details accordions.
 */
export const CompactActionSuggestionCard: React.FC<CompactActionSuggestionCardProps> = ({
  heading = 'Recommended next step',
  summary,
  primaryLabel,
  onPrimaryAction,
  details,
  completed = false,
  pendingOpen = false,
  icon,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  const availableSections = DETAIL_SECTIONS.filter(
    (sec) => details && typeof details[sec.key] === 'string' && details[sec.key]!.trim().length > 0,
  );

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      data-testid="compact-action-suggestion-card"
      className={`mt-2 rounded-lg border px-3 py-2.5 bg-white dark:bg-zinc-900 transition-colors ${
        pendingOpen
          ? 'border-emerald-400 dark:border-emerald-600 ring-1 ring-emerald-400/40'
          : 'border-slate-200 dark:border-zinc-800'
      } ${completed ? 'opacity-80' : ''}`}
    >
      <div className="flex flex-col gap-2">
        <div className="min-w-0">
          <div className="text-3xs font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            {heading}
          </div>
          <p className="mt-0.5 text-xs text-slate-700 dark:text-zinc-200 leading-snug">
            {summary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onPrimaryAction}
            className="text-xs font-semibold"
          >
            <span className="inline-flex items-center gap-1.5">
              {icon ?? <EditIcon className="w-3.5 h-3.5" />}
              <span>{primaryLabel}</span>
            </span>
          </Button>

          {availableSections.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((v) => !v)}
              className="text-xs text-slate-600 dark:text-zinc-300"
            >
              <span className="inline-flex items-center gap-1">
                <span>Details</span>
                <ChevronDownIcon className={`w-3 h-3 transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      {detailsOpen && availableSections.length > 0 ? (
        <div className="mt-2.5 border-t border-slate-100 dark:border-zinc-800 pt-2 space-y-1.5">
          {availableSections.map((sec) => {
            const isOpen = !!openSections[sec.key];
            return (
              <div key={sec.key} className="rounded-md border border-slate-100 dark:border-zinc-800">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-expanded={isOpen}
                  onClick={() => toggleSection(sec.key)}
                  className="w-full justify-between px-2.5 py-1.5 text-left text-2xs font-semibold text-slate-700 dark:text-zinc-200"
                >
                  <span>{sec.label}</span>
                  <ChevronDownIcon className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </Button>
                {isOpen ? (
                  <div className="px-2.5 pb-2 text-2xs text-slate-600 dark:text-zinc-400 leading-relaxed whitespace-pre-line">
                    {details![sec.key]}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
