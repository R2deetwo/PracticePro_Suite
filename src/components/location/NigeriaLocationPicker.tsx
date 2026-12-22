/**
 * NigeriaLocationPicker — the ONE structured Nigerian location input.
 *
 * OWNER BRIEF (governed location directory): forms never rewrite the user's
 * free-text street address — this picker sits ALONGSIDE it and captures a
 * structured location (state → LGA/Area Council → locality) from either
 *   1. the seeded, verified directory (cod-ab geodata) plus dynamically
 *      approved rows (convex `locations.searchDirectory`), or
 *   2. a manual progressive State → Area → Locality selection, or
 *   3. a user SUBMITTED suggestion ("Can't find it?").
 *
 * Suggestions are submitted as pending/unverified and usable IMMEDIATELY by
 * the submitter as `custom: true` rows; they only become shared, approved
 * directory entries after Founder approval (LocationDirectoryReview).
 * The picker NEVER edits street/building address text — the forms keep
 * their own street input untouched.
 *
 * All convex calls go through `(api as any).locations.*` — untyped until
 * convex codegen knows the module (the generated api predates it).
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { NIGERIA_STATES } from '../../data/nigeriaLocations';
import {
    searchSeededDirectory,
    findAdminArea,
    entryLabel,
    type DirectoryEntry,
} from '../../utils/locationSearch';
import { Button, Input, Select, Textarea, Badge } from '../ui';
import {
    MapPin,
    Search,
    X,
    ChevronDown,
    ChevronUp,
    AlertTriangle,
    CheckCircle2,
    Loader2,
} from 'lucide-react';

/** Mirrors the convex properties/contacts `location` arg (contract F). */
export interface StructuredLocation {
    country?: string;
    stateKey?: string;
    stateName?: string;
    lgaName?: string;
    lgaKind?: 'lga' | 'area_council';
    locality?: string;
    locationId?: string;
    custom?: boolean;
    suggestedName?: string;
}

export interface NigeriaLocationPickerProps {
    value?: StructuredLocation | null;
    onChange(next: StructuredLocation | null): void;
    /** Verified session bearer — passed through to the convex locations module. */
    sessionToken: string;
    disabled?: boolean;
    compact?: boolean;
}

const LOCATION_TYPES = [
    'neighbourhood',
    'district',
    'town',
    'city',
    'estate',
    'industrial',
    'other',
] as const;

const SEARCH_DEBOUNCE_MS = 220;
const SEARCH_LIMIT = 8;

/** Compose the one-line summary the forms show for a structured value. */
function describeValue(v: StructuredLocation): string {
    if (v.custom) return v.suggestedName || 'Unverified location';
    const parts = [v.stateName, v.lgaName, v.locality].filter(Boolean);
    return parts.join(' · ') || '—';
}

/** Map a directory entry (seeded or dynamic-approved) onto the contract shape. */
function entryToStructured(entry: DirectoryEntry): StructuredLocation {
    const base: StructuredLocation = { country: 'NG', locationId: entry.id, custom: false };
    if (entry.kind === 'state') {
        return { ...base, stateKey: entry.stateKey, stateName: entry.stateName };
    }
    if (entry.kind === 'lga' || entry.kind === 'area_council') {
        return {
            ...base,
            stateKey: entry.stateKey,
            stateName: entry.stateName,
            lgaName: entry.name,
            lgaKind: entry.kind,
        };
    }
    // locality / lcda — the parent admin area carries the lga fields.
    return {
        ...base,
        stateKey: entry.stateKey,
        stateName: entry.stateName,
        lgaName: entry.areaName,
        lgaKind: undefined,
        locality: entry.name,
    };
}

/** Detect how a search result should be badged. Seeds are the governed,
 *  verified geodata set ('Verified'); dynamic rows are Founder-approved
 *  directory entries ('Approved'); LCDAs render the subordinate badge. */
function resultBadge(entry: DirectoryEntry, isSeed: boolean): { label: string; tone: 'success' | 'info' | 'neutral' } {
    if (entry.kind === 'lcda') return { label: 'LCDA (subordinate)', tone: 'neutral' };
    if (isSeed) return { label: 'Verified', tone: 'success' };
    return { label: 'Approved', tone: 'info' };
}

export const NigeriaLocationPicker: React.FC<NigeriaLocationPickerProps> = ({
    value,
    onChange,
    sessionToken,
    disabled = false,
    compact = false,
}) => {
    const [query, setQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [showResults, setShowResults] = useState(false);
    const [showSuggest, setShowSuggest] = useState(false);

    // Progressive manual path selections.
    const [manualStateKey, setManualStateKey] = useState('');
    const [manualAreaName, setManualAreaName] = useState('');
    const [manualLocality, setManualLocality] = useState('');

    // Suggestion form state.
    const [sName, setSName] = useState('');
    const [sStateKey, setSStateKey] = useState('');
    const [sAreaName, setSAreaName] = useState('');
    const [sType, setSType] = useState<string>('');
    const [sAliases, setSAliases] = useState('');
    const [sLandmark, setSLandmark] = useState('');
    const [sNote, setSNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

    // ─── Debounced search over the seeded + dynamic approved directory ────
    useEffect(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => setDebouncedQuery(query.trim()), SEARCH_DEBOUNCE_MS);
        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, [query]);

    // untyped until convex codegen — the generated api predates the module.
    const dynamicResults = useQuery(
        (api as any).locations.searchDirectory,
        sessionToken && debouncedQuery
            ? { sessionToken, query: debouncedQuery, limit: SEARCH_LIMIT }
            : 'skip'
    ) as any[] | undefined;

    // untyped until convex codegen — the generated api predates the module.
    const submitSuggestion = useMutation((api as any).locations.submitLocationSuggestion);

    const mergedSearch = useMemo(() => {
        if (!debouncedQuery) return { results: [] as DirectoryEntry[], seedIds: new Set<string>() };
        const seeds = searchSeededDirectory(debouncedQuery, { limit: SEARCH_LIMIT });
        const seedIds = new Set(seeds.map(s => s.id));
        const seen = new Set(seeds.map(s => `${s.normalizedName}|${s.stateKey}`));
        const dynamic = (Array.isArray(dynamicResults) ? dynamicResults : [])
            .map((row: any) => ({
                id: String(row._id ?? ''),
                name: String(row.name ?? ''),
                normalizedName: String(row.normalizedName ?? String(row.name ?? '').toLowerCase().trim()),
                kind: (row.locationType === 'lcda'
                    ? 'lcda'
                    : row.areaKind === 'area_council'
                        ? 'area_council'
                        : 'locality') as DirectoryEntry['kind'],
                stateKey: String(row.stateKey ?? ''),
                stateName: String(row.stateName ?? ''),
                areaName: row.areaName ? String(row.areaName) : undefined,
                verified: true,
                source: String(row.source ?? 'dynamic'),
                aliases: Array.isArray(row.aliases) ? row.aliases.map(String) : undefined,
            }))
            .filter((row: DirectoryEntry) => row.id && !seen.has(`${row.normalizedName}|${row.stateKey}`));
        // Seeds first, then dynamic approved rows not already present.
        return { results: [...seeds, ...dynamic] as DirectoryEntry[], seedIds };
    }, [debouncedQuery, dynamicResults]);

    // ─── Manual-path derived data ─────────────────────────────────────────
    const manualState = useMemo(
        () => NIGERIA_STATES.find(s => s.key === manualStateKey),
        [manualStateKey]
    );
    const manualLocalities = useMemo(() => {
        if (!manualState || !manualAreaName) return [];
        return (manualState.localities || []).filter(l => l.parent === manualAreaName);
    }, [manualState, manualAreaName]);

    const stateOptions = useMemo(
        () =>
            NIGERIA_STATES.map(s => ({
                value: s.key,
                // NEVER 'FCT State' — the statutory label is the FCT.
                label: s.isFct ? 'FCT — Federal Capital Territory' : s.name,
            })),
        []
    );

    /** Commit a manual selection into the structured value. */
    const commitManual = (stateKey: string, areaName: string, locality: string) => {
        if (!stateKey) {
            onChange(null);
            return;
        }
        const st = NIGERIA_STATES.find(s => s.key === stateKey);
        if (!st) return;
        const area = areaName ? st.areas.find(a => a.name === areaName) : undefined;
        const next: StructuredLocation = {
            country: 'NG',
            stateKey: st.key,
            stateName: st.name,
            lgaName: area?.name,
            lgaKind: area?.kind,
            locality: locality || undefined,
            locationId: area?.pcode || st.pcode,
            custom: false,
        };
        onChange(next);
    };

    const clearAll = () => {
        setQuery('');
        setDebouncedQuery('');
        setShowResults(false);
        setManualStateKey('');
        setManualAreaName('');
        setManualLocality('');
        setSubmittedNotice(null);
        onChange(null);
    };

    const handlePickResult = (entry: DirectoryEntry) => {
        setShowResults(false);
        setQuery('');
        setDebouncedQuery('');
        onChange(entryToStructured(entry));
    };

    const openSuggestForm = () => {
        setSName(query.trim());
        setShowSuggest(true);
        setShowResults(false);
    };

    const handleSubmitSuggestion = async () => {
        const suggestedName = sName.trim();
        if (!suggestedName) {
            setSubmitError('Give the location a name.');
            return;
        }
        setSubmitting(true);
        setSubmitError(null);
        try {
            const area = sStateKey && sAreaName ? findAdminArea(sStateKey, sAreaName) : undefined;
            const aliases = sAliases
                .split(',')
                .map(a => a.trim())
                .filter(Boolean);
            await submitSuggestion({
                sessionToken,
                originalText: debouncedQuery || suggestedName,
                suggestedName,
                stateKey: sStateKey || undefined,
                areaName: sAreaName || undefined,
                areaKind: area?.kind,
                locationType: sType || undefined,
                aliases: aliases.length > 0 ? aliases : undefined,
                landmark: sLandmark.trim() || undefined,
                note: sNote.trim() || undefined,
            });
            const st = NIGERIA_STATES.find(x => x.key === sStateKey);
            const chosen: StructuredLocation = {
                country: 'NG',
                stateKey: sStateKey || undefined,
                stateName: st?.name,
                lgaName: sAreaName || undefined,
                lgaKind: area?.kind,
                locationId: area?.pcode || (st ? st.pcode : undefined),
                custom: true,
                suggestedName,
            };
            onChange(chosen);
            setShowSuggest(false);
            setSName('');
            setSAreaName('');
            setSType('');
            setSAliases('');
            setSLandmark('');
            setSNote('');
            setSubmittedNotice(
                'Submitted for review. Your record uses this location immediately — it stays private to your workspace until a Founder approves it into the shared directory.'
            );
        } catch (e: any) {
            setSubmitError(e?.message || 'Could not submit the suggestion — try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const hasValue = !!value && (value.custom || !!value.stateKey || !!value.suggestedName);

    return (
        <div className={compact ? 'space-y-1.5' : 'space-y-2.5'}>
            {/* ── Structured value summary (never the street address) ─────── */}
            {hasValue && value ? (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                        <MapPin className={`flex-shrink-0 ${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-primary-600 dark:text-primary-400`} aria-hidden="true" />
                        <span
                            className={`font-semibold truncate ${compact ? 'text-xs' : 'text-sm'} text-slate-700 dark:text-zinc-200`}
                            title={describeValue(value)}
                        >
                            {describeValue(value)}
                        </span>
                        {value.custom && (
                            <Badge tone="warning" size="xs">
                                <AlertTriangle className="w-3 h-3 mr-1" aria-hidden="true" />
                                Unverified — pending review
                            </Badge>
                        )}
                    </div>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        iconOnly
                        aria-label="Clear location"
                        onClick={clearAll}
                    >
                        <X className="w-4 h-4" />
                    </Button>
                </div>
            ) : null}

            {/* ── Search over the governed directory ──────────────────────── */}
            {!value?.custom && (
                <div className="relative z-30">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" aria-hidden="true" />
                    <Input
                        aria-label="Search Nigerian locations"
                        type="text"
                        autoComplete="off"
                        data-lpignore="true"
                        value={query}
                        disabled={disabled}
                        onChange={e => {
                            setQuery(e.target.value);
                            setShowResults(true);
                        }}
                        onFocus={() => setShowResults(true)}
                        styleVariant="bare"
                        inputClassName={`${compact ? 'py-2 pl-9 text-xs' : 'py-2.5 pl-9 text-sm'} w-full bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all`}
                        placeholder="Search state, LGA, area or estate…"
                    />
                    {showResults && debouncedQuery && !disabled && (
                        <div className="absolute left-0 right-0 mt-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 shadow-xl max-h-64 overflow-y-auto custom-scrollbar">
                            {mergedSearch.results.length > 0 ? (
                                mergedSearch.results.map(entry => {
                                    const badge = resultBadge(entry, mergedSearch.seedIds.has(entry.id));
                                    return (
                                        <button
                                            key={`${entry.source}-${entry.id}`}
                                            type="button"
                                            disabled={disabled}
                                            onClick={() => handlePickResult(entry)}
                                            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-zinc-700/50 border-b border-slate-100 dark:border-zinc-700/60 last:border-0"
                                        >
                                            <span className="min-w-0">
                                                <span
                                                    className={`block font-semibold truncate ${compact ? 'text-xs' : 'text-sm'} text-slate-800 dark:text-zinc-100`}
                                                >
                                                    {entryLabel(entry)}
                                                </span>
                                                {entry.aliases && entry.aliases.length > 0 && (
                                                    <span className="block text-2xs text-slate-400 truncate">
                                                        also: {entry.aliases.slice(0, 3).join(', ')}
                                                    </span>
                                                )}
                                            </span>
                                            <Badge tone={badge.tone} size="xs">{badge.label}</Badge>
                                        </button>
                                    );
                                })
                            ) : (
                                <p className="px-3 py-2.5 text-xs text-slate-500 dark:text-zinc-400">
                                    No directory match — you can still type the full address above, or suggest the location below.
                                </p>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Click-away for the results dropdown */}
            {showResults && !value?.custom && (
                <div className="fixed inset-0 z-20" onClick={() => setShowResults(false)} aria-hidden="true" />
            )}

            {/* ── Progressive manual path: State → Area → Locality ────────── */}
            {!value?.custom && (
                <div className={`grid ${compact ? 'grid-cols-1 gap-1.5' : 'grid-cols-1 sm:grid-cols-3 gap-2.5'}`}>
                    <Select
                        aria-label="State"
                        disabled={disabled}
                        value={manualStateKey}
                        onChange={e => {
                            setManualStateKey(e.target.value);
                            setManualAreaName('');
                            setManualLocality('');
                            commitManual(e.target.value, '', '');
                        }}
                        options={[
                            { value: '', label: 'State', disabled: true },
                            ...stateOptions,
                        ]}
                        selectClassName="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <Select
                        aria-label="LGA or Area Council"
                        disabled={disabled || !manualState}
                        value={manualAreaName}
                        onChange={e => {
                            setManualAreaName(e.target.value);
                            setManualLocality('');
                            commitManual(manualStateKey, e.target.value, '');
                        }}
                        options={[
                            { value: '', label: manualState ? 'Select LGA / Area Council' : 'Area', disabled: true },
                            ...(manualState?.areas || []).map(a => ({
                                value: a.name,
                                label: a.kind === 'area_council' ? `${a.name} — Area Council` : `${a.name} — LGA`,
                            })),
                        ]}
                        selectClassName="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <Select
                        aria-label="Locality"
                        disabled={disabled || !manualAreaName || manualLocalities.length === 0}
                        value={manualLocality}
                        onChange={e => {
                            setManualLocality(e.target.value);
                            commitManual(manualStateKey, manualAreaName, e.target.value);
                        }}
                        options={[
                            {
                                value: '',
                                label: manualLocalities.length === 0 ? 'No localities listed' : 'Locality (optional)',
                                disabled: manualLocalities.length === 0,
                            },
                            ...manualLocalities.map(l => ({
                                value: l.name,
                                label: `${l.name} (${l.parent})`,
                            })),
                        ]}
                        selectClassName="bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                </div>
            )}

            {/* ── Suggestion escape hatch ─────────────────────────────────── */}
            {!value?.custom && !showSuggest && (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={openSuggestForm}
                    className="text-primary-600 dark:text-primary-400 hover:underline px-0 justify-start"
                >
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    Can&apos;t find it? Suggest a location
                </Button>
            )}

            {showSuggest && !value?.custom && (
                <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-zinc-800/40 p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-slate-600 dark:text-zinc-300 uppercase tracking-wider">
                            Suggest a location
                        </p>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={disabled || submitting}
                            iconOnly
                            aria-label="Close suggestion form"
                            onClick={() => setShowSuggest(false)}
                        >
                            <ChevronUp className="w-4 h-4" />
                        </Button>
                    </div>
                    <p className="text-2xs text-slate-500 dark:text-zinc-400">
                        It is reviewed by a Founder before joining the shared directory — your own records can use it right away.
                    </p>
                    <Input
                        label="Name"
                        required
                        value={sName}
                        disabled={disabled || submitting}
                        onChange={e => setSName(e.target.value)}
                        placeholder="e.g. Magodo Phase 2"
                        styleVariant="bare"
                        inputClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <Select
                            label="State (optional)"
                            disabled={disabled || submitting}
                            value={sStateKey}
                            onChange={e => {
                                setSStateKey(e.target.value);
                                setSAreaName('');
                            }}
                            options={[{ value: '', label: 'Select state', disabled: true }, ...stateOptions]}
                            selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                        />
                        <Select
                            label="LGA / Area Council (optional)"
                            disabled={disabled || submitting || !sStateKey}
                            value={sAreaName}
                            onChange={e => setSAreaName(e.target.value)}
                            options={[
                                { value: '', label: 'Select area', disabled: true },
                                ...(NIGERIA_STATES.find(x => x.key === sStateKey)?.areas || []).map(a => ({
                                    value: a.name,
                                    label: a.kind === 'area_council' ? `${a.name} — Area Council` : `${a.name} — LGA`,
                                })),
                            ]}
                            selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                        />
                    </div>
                    <Select
                        label="Type"
                        disabled={disabled || submitting}
                        value={sType}
                        onChange={e => setSType(e.target.value)}
                        options={[
                            { value: '', label: 'Select type', disabled: true },
                            ...LOCATION_TYPES.map(t => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) })),
                        ]}
                        selectClassName="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <Input
                        label="Also known as (comma-separated)"
                        value={sAliases}
                        disabled={disabled || submitting}
                        onChange={e => setSAliases(e.target.value)}
                        placeholder="e.g. Gra Isheri, Magodo II"
                        styleVariant="bare"
                        inputClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <Textarea
                        label="Landmark"
                        rows={1}
                        value={sLandmark}
                        disabled={disabled || submitting}
                        onChange={e => setSLandmark(e.target.value)}
                        placeholder="Near which landmark?"
                        styleVariant="bare"
                        textareaClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    <Textarea
                        label="Note for the reviewer"
                        rows={2}
                        value={sNote}
                        disabled={disabled || submitting}
                        onChange={e => setSNote(e.target.value)}
                        placeholder="Anything that helps the review…"
                        styleVariant="bare"
                        textareaClassName="w-full bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-xs sm:text-sm py-2"
                    />
                    {submitError && (
                        <p className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> {submitError}
                        </p>
                    )}
                    <div className="flex justify-end">
                        <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={submitting}
                            disabled={disabled || submitting || !sName.trim()}
                            icon={submitting ? Loader2 : CheckCircle2}
                            onClick={() => void handleSubmitSuggestion()}
                        >
                            {submitting ? 'Submitting…' : 'Submit suggestion'}
                        </Button>
                    </div>
                </div>
            )}

            {/* ── Post-submit notice (persistent for the session) ─────────── */}
            {submittedNotice && (
                <div
                    className="rounded-lg border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-900/20 px-3 py-2.5 flex items-start gap-2"
                    role="status"
                >
                    <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" aria-hidden="true" />
                    <p className="text-xs text-emerald-800 dark:text-emerald-300">{submittedNotice}</p>
                </div>
            )}
        </div>
    );
};

export default NigeriaLocationPicker;
