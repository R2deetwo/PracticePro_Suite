/**
 * ComposerContextBar — PHASE 4.2: the composer context bar (Vega only).
 *
 * Sits between the message list and the composer so the user can see, BEFORE
 * sending, which matter the thread is on and exactly what ALOA will read.
 *
 *   • Matter pill — the bound matter (tap opens it); an UNBOUND thread says
 *     "General thread" and offers a 44 px "Attach to a matter" button that
 *     opens a searchable picker over the caller's visible matters and binds
 *     through the Phase 1 mutation; a thread bound to a matter the caller
 *     cannot see shows the muted "Matter unavailable to you" chip and injects
 *     nothing (never a stored title as context).
 *   • Court / jurisdiction chip from the matter record when present.
 *   • "What ALOA can see" — a 44 px button opening a dialog popover listing
 *     `describeContextSources(...)`: every line derived from real state, the
 *     last turn's skills as small text chips. Escape goes through the shared
 *     escape stack; focus is trapped and restored like the panel dialogs.
 *   • A slot for the Phase 3 NextActionsStrip directly above the chips.
 *
 * It REPLACES nothing: TrustSignals, the PII badge, the model menu and the
 * Review-required header all stay where they were (and this file does not
 * import TrustSignals). Semantic tokens only, motion-safe only, no raw slate or
 * zinc. At 390 px the chips are one line; no horizontal scroll.
 */

import React, { useMemo, useRef, useState } from 'react';
import { Button } from '../ui';
import { Input } from '../ui/Input';
import { useOverlayBehavior } from '../../overlays/primitives/useOverlayBehavior';
import {
    CheckCircleIcon,
    ChevronDownIcon,
    ExclamationTriangleIcon,
    EyeIcon,
    LinkIcon,
    MinusIcon,
    ScalesIcon,
} from '../../constants';
import { NextActionsStrip } from './NextActionsStrip';
import { describeContextSources, type ContextSourceLine } from './contextSources';

export interface ComposerContextBarProps {
    /** The matter the thread is bound to, resolved from the caller's VISIBLE set. */
    matter: { id: string; title: string; court?: string } | null;
    /** The thread is bound to a matter the caller cannot see. */
    unavailableMatterTitle: string | null;
    /** The caller's visible matters, for the attach picker. */
    matters: { id: string; title: string }[];
    attachments: { name: string }[];
    firmMemoryOn: boolean;
    /** Only when the corpus tier will run for the matter's court or state. */
    corpusJurisdiction?: string | null;
    activeSkills?: { skillKey: string; name: string }[];
    onOpenMatter: (matterId: string) => void;
    /** Binds the open thread to the matter (Phase 1) and injects its context. */
    onAttachMatter: (matterId: string) => void;
    onSendFollowUp: (prompt: string) => void;
    onOpenBundle: (bundleId: string | null) => void;
}

type Popover = 'sources' | 'attach' | null;

const KIND_ICON: Record<ContextSourceLine['kind'], React.ReactNode> = {
    included: <CheckCircleIcon className="w-4 h-4 text-success" />,
    not_included: <MinusIcon className="w-4 h-4 text-subtle" />,
    unavailable: <ExclamationTriangleIcon className="w-4 h-4 text-warning" />,
};

export const ComposerContextBar: React.FC<ComposerContextBarProps> = ({
    matter,
    unavailableMatterTitle,
    matters,
    attachments,
    firmMemoryOn,
    corpusJurisdiction,
    activeSkills,
    onOpenMatter,
    onAttachMatter,
    onSendFollowUp,
    onOpenBundle,
}) => {
    const [popover, setPopover] = useState<Popover>(null);
    const [query, setQuery] = useState('');
    const panelRef = useRef<HTMLDivElement>(null);

    // Shared overlay contract: Escape through the escape stack, focus trapped
    // inside the panel and restored on close. No body scroll lock — this is a
    // popover over the composer, not a modal.
    useOverlayBehavior({ isOpen: popover !== null, onClose: () => setPopover(null), panelRef, lockScroll: false });

    const lines = useMemo(
        () => describeContextSources({
            matter,
            matterUnavailable: Boolean(unavailableMatterTitle),
            attachments,
            firmMemoryOn,
            corpusJurisdiction,
            activeSkills,
        }),
        [matter, unavailableMatterTitle, attachments, firmMemoryOn, corpusJurisdiction, activeSkills],
    );

    const filteredMatters = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return matters;
        return matters.filter((m) => String(m?.title || '').toLowerCase().includes(q));
    }, [matters, query]);

    const openAttach = () => { setQuery(''); setPopover('attach'); };

    return (
        <div className="relative border-b border-hairline bg-surface" data-testid="composer-context-bar">
            {/* PHASE 3 slot: one next-actions strip, directly above the chips. */}
            {matter ? (
                <NextActionsStrip matterId={matter.id} onSendFollowUp={onSendFollowUp} onOpenBundle={onOpenBundle} />
            ) : null}

            <div className="flex items-center gap-2 px-3 min-h-[44px] max-h-24 overflow-hidden">
                {matter ? (
                    <Button
                        variant="ghost"
                        size="sm"
                        minTouchTarget
                        icon={ScalesIcon}
                        onClick={() => onOpenMatter(matter.id)}
                        className="max-w-[55%] truncate text-strong hover:bg-surface-2"
                        title="Open matter"
                        data-testid="context-bar-matter"
                    >
                        {matter.title}
                    </Button>
                ) : unavailableMatterTitle ? (
                    <span className="text-2xs text-muted truncate" data-testid="context-bar-unavailable">
                        Matter unavailable to you{unavailableMatterTitle ? ` (${unavailableMatterTitle})` : ''}
                    </span>
                ) : (
                    <>
                        <span className="text-2xs text-muted flex-shrink-0" data-testid="context-bar-general">General thread</span>
                        {matters.length > 0 ? (
                            <span className="inline-flex min-w-0">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    minTouchTarget
                                    icon={LinkIcon}
                                    onClick={openAttach}
                                    className="flex-shrink-0"
                                    title="Attach this thread to one of your matters"
                                    data-testid="context-bar-attach"
                                    aria-haspopup="dialog"
                                    aria-expanded={popover === 'attach'}
                                >
                                    Attach to a matter
                                </Button>
                            </span>
                        ) : null}
                    </>
                )}

                {matter?.court ? (
                    <span className="hidden sm:inline-block text-2xs text-subtle border border-hairline rounded-full px-2 py-0.5 truncate max-w-[30%]" title="Court on the matter record">
                        {matter.court}
                    </span>
                ) : null}

                {attachments.length > 0 ? (
                    <span className="ml-auto text-2xs text-subtle flex-shrink-0">{attachments.length} attached</span>
                ) : null}

                <span className={`${attachments.length > 0 ? '' : 'ml-auto'} inline-flex flex-shrink-0`}>
                    <Button
                        variant="ghost"
                        size="sm"
                        minTouchTarget
                        icon={EyeIcon}
                        onClick={() => setPopover(popover === 'sources' ? null : 'sources')}
                        className="text-body hover:bg-surface-2"
                        title="See what ALOA can read for this thread"
                        data-testid="context-bar-sources"
                        aria-label="What ALOA can see"
                        aria-haspopup="dialog"
                        aria-expanded={popover === 'sources'}
                    >
                        {/* label hidden on narrow screens so "Attach to a matter" never truncates */}
                        <span className="hidden sm:inline">What ALOA can see</span>
                        <ChevronDownIcon className={`w-3 h-3 motion-safe:transition-transform ${popover === 'sources' ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </Button>
                </span>
            </div>

            {popover ? (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label={popover === 'sources' ? 'What ALOA can see' : 'Attach to a matter'}
                    className="absolute left-2 right-2 sm:left-auto sm:right-2 sm:w-80 bottom-full mb-1 rounded-lg border border-edge bg-surface shadow-lg motion-safe:transition-opacity"
                >
                    {popover === 'sources' ? (
                        <ul className="p-1 max-h-72 overflow-y-auto" aria-label="Sources ALOA can read">
                            {lines.map((line) => (
                                <li key={line.id} className="flex items-start gap-2 px-2 py-1.5 text-xs text-body" data-kind={line.kind} data-testid={`context-source-${line.id}`}>
                                    <span className="flex-shrink-0 mt-0.5" aria-hidden="true">{KIND_ICON[line.kind]}</span>
                                    <span className="min-w-0 flex-1">
                                        <span className={`block ${line.kind === 'not_included' ? 'text-muted' : 'text-strong'}`}>{line.label}</span>
                                        {line.id === 'skills' ? (
                                            <span className="flex flex-wrap gap-1 mt-1">
                                                {(activeSkills || []).map((s) => (
                                                    <span key={s.skillKey} className="text-2xs px-2 py-0.5 rounded-full border border-hairline text-body bg-surface-2">{s.name || s.skillKey}</span>
                                                ))}
                                            </span>
                                        ) : line.detail ? (
                                            <span className="block text-2xs text-subtle truncate">{line.detail}</span>
                                        ) : null}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <div className="p-2">
                            <Input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search your matters"
                                aria-label="Search matters"
                                label="Search matters"
                                styleVariant="settings"
                                inputClassName="text-xs min-h-[36px]"
                                containerClassName="mb-1"
                            />
                            <ul className="max-h-60 overflow-y-auto" aria-label="Your matters">
                                {filteredMatters.map((m) => (
                                    <li key={m.id}>
                                        <Button
                                            variant="ghost"
                                            minTouchTarget
                                            fullWidth
                                            onClick={() => { setPopover(null); onAttachMatter(m.id); }}
                                            className="text-body hover:bg-surface-2"
                                        >
                                            <span className="flex-1 text-left">{m.title}</span>
                                        </Button>
                                    </li>
                                ))}
                                {filteredMatters.length === 0 ? (
                                    <li className="px-2 py-3 text-2xs text-muted">No matters match</li>
                                ) : null}
                            </ul>
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
};
