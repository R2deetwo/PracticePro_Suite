/**
 * SentryScopeProvider — ONE estate-directory load for the whole standalone
 * shell. The sidebar's site selector and the Live Operations home consume
 * the same directory and the same chosen scope (the shell selector is
 * REAL: it drives the home screen's status band and attention feed).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { SentryScopeContext } from './scopeContext';
import { useGatehouseProperties } from '../hooks/useGatehouseProperties';

export const SentryScopeProvider: React.FC<{ firmId: string; children: React.ReactNode }> = ({ firmId, children }) => {
    const properties = useGatehouseProperties(firmId);
    const estates = useMemo(
        () => (Array.isArray(properties) ? properties : []).map((p) => ({ id: String(p.id), name: p.name || 'Estate' })),
        [properties],
    );
    const [estateId, setEstateId] = useState('all');

    // A chosen estate that disappears (estate removed mid-session) falls
    // back to 'all' instead of pointing at nothing.
    useEffect(() => {
        if (estateId !== 'all' && estates.length > 0 && !estates.some((e) => e.id === estateId)) {
            setEstateId('all');
        }
    }, [estates, estateId]);

    const api = useMemo(() => ({ estateId, setEstateId, estates }), [estateId, estates]);

    return <SentryScopeContext.Provider value={api}>{children}</SentryScopeContext.Provider>;
};

export default SentryScopeProvider;
