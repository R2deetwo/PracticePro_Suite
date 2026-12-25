/**
 * useEstates — the ONE estate-picker derivation (Command Centre Phase 2,
 * estate-ops audit §7.1: "lift the estates dedup memo into a shared hook —
 * it is duplicated in two files already").
 *
 * An ESTATE is one representative property row per distinct address (the
 * property list can hold several rows — blocks/wings — for the same estate;
 * the address-keyed grouping keeps ONE row per estate, exactly how the
 * Operations workspace, the Analytics slice and the settings tables key
 * estate identity). The pure `distinctEstates` is exported separately for
 * non-hook consumers (EstateOperationsAnalytics renders it inside its own
 * component tree and only needs the grouping, not the state).
 */
import { useMemo, useState } from 'react';
import { useCoreState } from '../../../contexts/CoreContext';

/** Pure address-keyed grouping — one representative property row per estate. */
export function distinctEstates(properties: any[]): any[] {
    const byKey = new Map<string, any>();
    for (const p of properties || []) {
        if (!p?._id && !p?.id) continue;
        const key = String(p.address || p.name || p._id || p.id).toLowerCase().trim();
        if (!byKey.has(key)) byKey.set(key, p);
    }
    return [...byKey.values()];
}

export interface EstateOption {
    /** The estate's Convex _id (the id the settings tables are keyed by). */
    id: string;
    /** Display label — name, else address, else "Estate". */
    label: string;
    /** The representative property row (address, units…). */
    raw: any;
}

export interface UseEstates {
    estates: EstateOption[];
    /** Selected estate id ('' = All estates — only meaningful where a
     *  firm-wide view supports it). */
    estateId: string;
    setEstateId: (id: string) => void;
    /** The effective estate: the selection, else the first estate. */
    activeEstateId: string;
    /** The active estate's option, when one is resolved. */
    activeEstate: EstateOption | null;
    /** The active estate's display label. */
    activeEstateLabel: string;
}

export function useEstates(): UseEstates {
    const { coreState } = useCoreState();

    const estates: EstateOption[] = useMemo(() => {
        const props: any[] = (coreState.properties || []) as any[];
        return distinctEstates(props).map(p => ({
            id: String(p._id ?? p.id),
            label: String(p.name || p.address || p.title || 'Estate'),
            raw: p,
        }));
    }, [coreState.properties]);

    const [estateId, setEstateId] = useState<string>('');
    const activeEstate: EstateOption | null =
        estates.find(e => e.id === estateId) ||
        (estateId === '' && estates.length > 0 ? estates[0] : null);
    const activeEstateId = activeEstate?.id ?? '';
    const activeEstateLabel = activeEstate?.label ?? 'your estate';

    return { estates, estateId, setEstateId, activeEstateId, activeEstate, activeEstateLabel };
}
