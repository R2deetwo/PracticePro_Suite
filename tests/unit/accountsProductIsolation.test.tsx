/**
 * Product identity isolation (brief §5.1, §7-F).
 *
 * THE DEFECT: a "safety net" in ProductContext forced a workspace into
 * Komplete (unified) whenever the firm had an Enterprise/Komplete
 * subscription plan, whenever an old USER row carried a stale
 * 'unified'/'komplete' value, or merely whenever the firm had property
 * records. A standalone Atrium workspace on an Enterprise plan was therefore
 * silently re-labelled Komplete.
 *
 * Rendered through the REAL ProductProvider with the auth/data hooks mocked,
 * so the resolution logic itself is exercised.
 */
// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';

const authState: { currentUser: any } = { currentUser: null };
const dataState: { appState: any; isDataLoaded: boolean } = { appState: {}, isDataLoaded: false };

vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => authState }));
vi.mock('../../src/contexts/DataContext', () => ({ useDataState: () => dataState }));

import { ProductProvider, useProduct } from '../../src/contexts/ProductContext';

const Probe: React.FC = () => {
    const p = useProduct() as any;
    return (
        <div>
            <span data-testid="product">{p.product}</span>
            <span data-testid="atrium">{String(p.isAtrium)}</span>
            <span data-testid="vega">{String(p.isVega)}</span>
            <span data-testid="unified">{String(p.isUnified)}</span>
            <span data-testid="property">{String(p.isProperty)}</span>
        </div>
    );
};

const renderProduct = (firm: Record<string, any>, user: Record<string, any> | null, extraAppState: Record<string, any> = {}) => {
    authState.currentUser = user;
    dataState.appState = { firmDetails: firm, ...extraAppState };
    dataState.isDataLoaded = true;
    return renderToStaticMarkup(
        <ProductProvider>
            <Probe />
        </ProductProvider>,
    );
};

const value = (html: string, testId: string) => {
    const m = html.match(new RegExp(`data-testid="${testId}">([^<]*)<`));
    return m ? m[1] : null;
};

describe('product identity — authoritative record only', () => {
    it('resolves a standalone Atrium firm as Atrium', () => {
        const html = renderProduct({ product: 'atrium' }, { email: 'a@b.c', role: 'Admin' });
        expect(value(html, 'product')).toBe('atrium');
        expect(value(html, 'atrium')).toBe('true');
        expect(value(html, 'unified')).toBe('false');
        expect(value(html, 'property')).toBe('true');
    });

    it('does NOT turn Atrium into Komplete because the plan is Enterprise', () => {
        const html = renderProduct({ product: 'atrium', subscriptionPlan: 'Enterprise' }, { email: 'a@b.c', role: 'Admin' });
        expect(value(html, 'product')).toBe('atrium');
        expect(value(html, 'unified')).toBe('false');
    });

    it('does NOT turn Atrium into Komplete because the firm holds property records', () => {
        const html = renderProduct({ product: 'atrium' }, { email: 'a@b.c' }, { properties: [{ id: 'p1' }, { id: 'p2' }] });
        expect(value(html, 'product')).toBe('atrium');
        expect(value(html, 'unified')).toBe('false');
    });

    it('does NOT turn Atrium into Komplete because an old user row is stale', () => {
        const html = renderProduct({ product: 'atrium' }, { email: 'a@b.c', product: 'unified' });
        expect(value(html, 'product')).toBe('atrium');
        expect(value(html, 'unified')).toBe('false');
    });

    it('keeps a genuine legacy Komplete workspace unified', () => {
        const komplete = renderProduct({ product: 'komplete' }, { email: 'a@b.c' });
        expect(value(komplete, 'product')).toBe('unified');
        expect(value(komplete, 'unified')).toBe('true');

        const unified = renderProduct({ product: 'unified' }, { email: 'a@b.c' });
        expect(value(unified, 'unified')).toBe('true');
    });

    it('resolves Vega as Vega', () => {
        const html = renderProduct({ product: 'vega' }, { email: 'a@b.c' });
        expect(value(html, 'product')).toBe('vega');
        expect(value(html, 'vega')).toBe('true');
        expect(value(html, 'unified')).toBe('false');
        expect(value(html, 'property')).toBe('false');
    });
});
