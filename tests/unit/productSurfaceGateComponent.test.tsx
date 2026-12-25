/**
 * ProductSurfaceGate component lifecycle — the runtime half of the
 * "Verifying your workspace…" flash fix (2026-12-23).
 *
 * The REAL gate and the REAL useProductSurfaceAccess hook run here; only
 * the Convex subscription (convex/react useQuery) and the auth context
 * are mocked. Proven:
 *   - a pending verdict renders the branded hold state, never the
 *     workspace;
 *   - once resolved, reactive re-emissions and attempted-surface changes
 *     NEVER remount the workspace (the flash was exactly that remount);
 *   - a genuine server mismatch still blocks (nothing is weakened);
 *   - bearer-less (legacy/demo) sessions pass through without a hold;
 *   - an online pending verdict past the 8s grace escalates to the retry
 *     screen — never a silent grant.
 *
 * Run: npx vitest run tests/unit/productSurfaceGateComponent.test.tsx
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The mock state must exist BEFORE the mocks below are hoisted-executed;
// the factories only close over these holders.
const holder: { useQueryValue: any; bearerToken: string | null } = {
    useQueryValue: undefined,
    bearerToken: 'bearer-token-abcdef123456',
};

vi.mock('convex/react', async () => {
    const actual = await vi.importActual<typeof import('convex/react')>('convex/react');
    return {
        ...actual,
        useQuery: (_fn: unknown, args: unknown) => {
            if (args === 'skip') return undefined;
            return holder.useQueryValue;
        },
    };
});

vi.mock('../../src/contexts/AuthContext', async () => {
    const actual = await vi.importActual<typeof import('../../src/contexts/AuthContext')>('../../src/contexts/AuthContext');
    return {
        ...actual,
        useAuth: () => ({ bearerToken: holder.bearerToken }),
    };
});

const { ProductSurfaceGate } = await import('../../src/components/ProductSurfaceGate');
const React = (await import('react')).default as any;
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type Surface = any;

const RESOLVED = (product: string, extra: Record<string, unknown> = {}) => ({
    // The server verdict shape (convex/sessions.resolveProductSurfaceAccess):
    // authenticated first, then identity → product → plan → Sentry.
    authenticated: true,
    state: 'resolved',
    role: 'Admin',
    firmId: 'f1',
    firmName: 'Test Firm',
    product,
    plan: 'Core',
    isOnTrial: false,
    sentry: null,
    offlineCache: false,
    ...extra,
});

interface Mounted {
    host: HTMLElement;
    mountCount: () => number;
    rerender: (surface: Surface) => Promise<void>;
    /** Re-render IN PLACE (no remount) after the mocked query value changed. */
    flush: () => void;
    cleanup: () => void;
}

function renderGate(surface: Surface): Mounted {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let mounts = 0;
    let bump: (() => void) | null = null;

    // The workspace probe: increments once per MOUNT of the gated children
    // (an empty-deps effect runs exactly once per mounted instance).
    const WorkspaceProbe: React.FC = () => {
        React.useEffect(() => { mounts += 1; }, []);
        return React.createElement('div', { 'data-testid': 'workspace' }, 'workspace');
    };

    const GateWithProbe: React.FC<{ surface: Surface }> = ({ surface: s }) => {
        const [, setTick] = React.useState(0);
        bump = () => setTick((t: number) => t + 1);
        return React.createElement(
            (ProductSurfaceGate as any),
            { surface: s },
            React.createElement(WorkspaceProbe),
        );
    };

    const root = createRoot(host);
    const render = (nextSurface: Surface) => {
        act(() => { root.render(React.createElement(GateWithProbe, { surface: nextSurface })); });
    };
    render(surface);
    return {
        host,
        mountCount: () => mounts,
        rerender: async (next: Surface) => { render(next); },
        flush: () => { act(() => { bump?.(); }); },
        cleanup: () => {
            act(() => { root.unmount(); });
            host.remove();
        },
    };
}

const holdVisible = (host: HTMLElement) => !!host.querySelector('[aria-label="Verifying your workspace"]');
const workspaceVisible = (host: HTMLElement) => !!host.querySelector('[data-testid="workspace"]');

describe('ProductSurfaceGate lifecycle', () => {
    beforeEach(() => {
        holder.bearerToken = 'bearer-token-abcdef123456';
        holder.useQueryValue = undefined;
        window.sessionStorage.clear();
        window.localStorage.clear();
    });
    afterEach(() => { vi.useRealTimers(); });

    it('holds while the verdict is in flight, then mounts the workspace exactly once', () => {
        const m = renderGate('vega');
        expect(holdVisible(m.host)).toBe(true);
        expect(workspaceVisible(m.host)).toBe(false);

        act(() => { holder.useQueryValue = RESOLVED('vega'); });
        m.flush();
        expect(holdVisible(m.host)).toBe(false);
        expect(workspaceVisible(m.host)).toBe(true);
        expect(m.mountCount()).toBe(1);
        m.cleanup();
    });

    it('reactive verdict re-emissions never remount the workspace or re-hold', () => {
        const m = renderGate('vega');
        act(() => { holder.useQueryValue = RESOLVED('vega'); });
        m.flush();
        expect(workspaceVisible(m.host)).toBe(true);

        // A reactive re-emission (fresh object identity, same verdict).
        act(() => { holder.useQueryValue = RESOLVED('vega'); });
        m.flush();
        expect(m.mountCount()).toBe(1);
        expect(holdVisible(m.host)).toBe(false);

        // A data-only change (e.g. plan refresh) — still one mount.
        act(() => { holder.useQueryValue = RESOLVED('vega', { plan: 'Pro' }); });
        m.flush();
        expect(m.mountCount()).toBe(1);
        expect(workspaceVisible(m.host)).toBe(true);
        m.cleanup();
    });

    it('an attempted-surface change during navigation never remounts the workspace', async () => {
        const m = renderGate('vega');
        act(() => { holder.useQueryValue = RESOLVED('vega'); });
        m.flush();
        expect(m.mountCount()).toBe(1);

        // Crossing the / ⇄ module boundary can flip the attempted surface
        // (marker → route → cached product). The gate must stay mounted and
        // keep the workspace.
        await m.rerender('practicepro');
        expect(m.mountCount()).toBe(1);
        expect(workspaceVisible(m.host)).toBe(true);
        expect(holdVisible(m.host)).toBe(false);

        await m.rerender('vega');
        expect(m.mountCount()).toBe(1);
        m.cleanup();
    });

    it('a genuine surface mismatch still blocks the workspace', () => {
        const m = renderGate('vega');
        act(() => { holder.useQueryValue = RESOLVED('atrium'); }); // Atrium firm in the Vega shell
        m.flush();
        expect(workspaceVisible(m.host)).toBe(false);
        expect(m.mountCount()).toBe(0);
        expect(m.host.textContent).toContain('PWA_PRODUCT_MISMATCH');
        m.cleanup();
    });

    it('a mismatched surface resolved to neutral still admits staff workspaces (navigation flips stay stable)', async () => {
        const m = renderGate('practicepro');
        act(() => { holder.useQueryValue = RESOLVED('atrium'); });
        m.flush();
        expect(workspaceVisible(m.host)).toBe(true);
        expect(m.mountCount()).toBe(1);
        await m.rerender('atrium'); // matches — same workspace stays mounted
        expect(m.mountCount()).toBe(1);
        expect(workspaceVisible(m.host)).toBe(true);
        m.cleanup();
    });

    it('bearer-less (legacy/demo) sessions pass through without any hold', () => {
        holder.bearerToken = null;
        holder.useQueryValue = undefined; // hook returns 'legacy' without a bearer
        const m = renderGate('practicepro');
        expect(workspaceVisible(m.host)).toBe(true);
        expect(holdVisible(m.host)).toBe(false);
        m.cleanup();
    });

    it('a dead session (server returned null) blocks with the sign-in screen', () => {
        const m = renderGate('vega');
        act(() => { holder.useQueryValue = null; });
        m.flush();
        expect(workspaceVisible(m.host)).toBe(false);
        expect(m.host.textContent).toContain('PWA_SESSION_INVALID');
        m.cleanup();
    });

    it('an online pending verdict past the 8s grace escalates to the retry screen (never a silent grant)', () => {
        vi.useFakeTimers();
        const m = renderGate('vega');
        expect(holdVisible(m.host)).toBe(true);
        act(() => { vi.advanceTimersByTime(8100); });
        expect(holdVisible(m.host)).toBe(false);
        expect(m.host.textContent).toContain('PWA_ENTITLEMENT_UNAVAILABLE');
        expect(workspaceVisible(m.host)).toBe(false);
        m.cleanup();
    });

    it('the grace timer is cancelled the moment the verdict lands (no late escalation)', () => {
        vi.useFakeTimers();
        const m = renderGate('vega');
        act(() => { holder.useQueryValue = RESOLVED('vega'); });
        m.flush();
        expect(workspaceVisible(m.host)).toBe(true);
        act(() => { vi.advanceTimersByTime(20000); });
        m.flush();
        expect(workspaceVisible(m.host)).toBe(true);
        expect(m.host.textContent).not.toContain('PWA_ENTITLEMENT_UNAVAILABLE');
        m.cleanup();
    });
});
