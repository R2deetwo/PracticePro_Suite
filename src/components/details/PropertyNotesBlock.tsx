/**
 * PropertyNotesBlock — D4.3 PROPERTY NOTES READER (owner decision
 * 2026-12-18, doc 04 §4.1 action 3: "strictly contextual inside the
 * Property record, not as a standalone top-level destination").
 *
 * Why this exists: property notes have had a working WRITE path for a long
 * time (SaveToNoteForm → notePages.propertyId, Quick Capture triage → the
 * same link) but NO read surface anywhere — the rows were write-only
 * orphans (doc 03 §7 "silent-loss gap"). This block closes it: the most
 * recent notes saved to THIS property render read-only inside the
 * property's Summary tab.
 *
 * Contract honoured:
 *   - Reads ONLY the universal notePages rows linked by propertyId — the
 *     same table Practice Notes owns; no new data model, no writes here.
 *   - Privacy comes free: the hydrated firm snapshot already filters
 *     private-notebook pages server-side (getFirmData), so a private page
 *     never reaches this component.
 *   - Strictly contextual: the block lives inside PropertyDetailView's
 *     Summary tab only; the "Open Practice Notes" affordance hands off to
 *     the canonical notes home rather than duplicating an editor here.
 *   - READ-ONLY: no composer, no edit, no delete — lifecycle stays in the
 *     notes home (and the ui-primitives ratchet: interactive elements use
 *     ui/Button only).
 */
import React, { useMemo } from 'react';
import { Button } from '../ui';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface PropertyNotesBlockProps {
    propertyId: string;
    /** The hydrated firm snapshot of notePages (already privacy-scoped). */
    notePages: any[] | undefined;
    /** Hand off to the canonical notes home (Practice Notes tab). */
    onOpenNotes: () => void;
}

/** The note bodies are tiptap HTML — render a plain-text excerpt only. */
const stripHtml = (s: any): string =>
    String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const asDay = (v: any): string => {
    if (!v) return '';
    const d = typeof v === 'number' ? new Date(v) : new Date(String(v));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
};

const PREVIEW_COUNT = 4;

export const PropertyNotesBlock: React.FC<PropertyNotesBlockProps> = ({ propertyId, notePages, onOpenNotes }) => {
    const { notes, total } = useMemo(() => {
        const visible = (notePages || []).filter(
            (p: any) => String(p.propertyId ?? '') === String(propertyId) && !p.archivedAt
        );
        const sorted = [...visible].sort((a: any, b: any) =>
            String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? ''))
        );
        return { notes: sorted.slice(0, PREVIEW_COUNT), total: visible.length };
    }, [notePages, propertyId]);

    return (
        <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm p-5 border border-slate-200 dark:border-zinc-700">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-700 pb-2 mb-3">
                <h3 className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-2">
                    Property Notes
                    {total > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-3xs font-black uppercase tracking-wider bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-300">
                            {total}
                        </span>
                    )}
                </h3>
                <Button
                    variant="bare"
                    onClick={onOpenNotes}
                    className="text-xs font-bold text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300"
                >
                    Open Practice Notes
                </Button>
            </div>

            {notes.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-zinc-500 italic">
                    No notes on this property yet. Notes saved here — from Quick Capture triage or Save-to-Note — appear in this reader.
                </p>
            ) : (
                <div className="space-y-2">
                    {notes.map((n: any) => {
                        const excerpt = stripHtml(n.content);
                        const day = asDay(n.updatedAt ?? n.createdAt);
                        return (
                            <div key={String(n.id ?? n._id ?? excerpt.slice(0, 12))} className="p-2.5 bg-slate-50 dark:bg-zinc-700/30 rounded-lg">
                                <div className="flex items-baseline justify-between gap-2">
                                    <p className="text-xs font-bold text-slate-700 dark:text-zinc-200 truncate">
                                        {n.title || 'Untitled note'}
                                    </p>
                                    {day && <span className="text-2xs text-slate-400 flex-shrink-0">{day}</span>}
                                </div>
                                {excerpt && (
                                    <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 line-clamp-2">
                                        {excerpt.slice(0, 160)}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                    {total > PREVIEW_COUNT && (
                        <Button
                            variant="bare"
                            onClick={onOpenNotes}
                            className="text-2xs font-bold text-primary-600 hover:text-primary-700 dark:text-primary-400"
                        >
                            +{total - PREVIEW_COUNT} more in Practice Notes
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
};

export default PropertyNotesBlock;
