/**
 * OVERLAY PRIMITIVE RELIABILITY (2026-12-26 round).
 *
 * Browser-level acceptance for the shared overlay system requires the
 * primitives THEMSELVES to hold four guarantees that the demo e2e journeys
 * exercise end to end (tests/e2e/overlay-reliability.spec.ts):
 *
 *   1. ESCAPE-STACK ORDER STABILITY — re-rendering an open overlay with a
 *      new inline onClose must NOT move its Escape handler to the top of
 *      the shared stack. (Before the round: useOverlayBehavior and
 *      ModalShell re-registered on every onClose identity change, so a
 *      parent re-render made the PARENT topmost and the next Escape closed
 *      it — with its unsaved state — instead of the nested child.)
 *
 *   2. CLOSE-GUARD IDENTITY REMOVAL — unmounting a guarded form out of
 *      LIFO order (parent closes while a nested guarded form stays) must
 *      remove exactly THAT guard. (Before: registerCloseGuard(null) popped
 *      the TOP, leaving a zombie guard and discarding the live form's
 *      protection.)
 *
 *   3. REFERENCE-COUNTED BODY SCROLL LOCK — stacked overlays must not fight
 *      over the restore: the body unlocks exactly when the LAST overlay
 *      closes, under any teardown order. (Before: each overlay saved the
 *      body state at ITS open, so a stacked pair could leave the body
 *      scroll-locked forever after everything closed, or unlock while the
 *      bottom overlay was still open.)
 *
 *   4. FOCUS-TRAP TIMER HYGIENE — the 100ms autofocus timer is cleared when
 *      the trap deactivates and never steals focus from whatever holds it
 *      (a nested overlay's panel, or the user's own focus move).
 *
 * There is no testing-library in this repo, so hooks are exercised through
 * small harnesses rendered into jsdom with react-dom/client (same contract
 * as accountsModalDismiss.test.tsx).
 */
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { useOverlayBehavior } from '../../src/overlays/primitives/useOverlayBehavior';
import { ModalShell } from '../../src/overlays/primitives/ModalShell';
import { escapeStackDepth } from '../../src/overlays/primitives/escapeStack';
import {
    registerCloseGuard,
    removeCloseGuard,
    runCloseGuard,
    closeGuardDepth,
    resetCloseGuards,
} from '../../src/overlays/primitives/closeGuard';
import {
    acquireBodyScrollLock,
    bodyScrollLockDepth,
} from '../../src/overlays/primitives/bodyScrollLock';
import { useFocusTrap } from '../../src/hooks/useFocusTrap';
import { useUnsavedFormGuard } from '../../src/overlays/primitives/useUnsavedFormGuard';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const pressEscape = () => {
    const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    act(() => { window.dispatchEvent(event); });
};

type Mounted = { container: HTMLElement; unmount: () => void };
const mounts: Mounted[] = [];

function mount(node: React.ReactNode): Mounted {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root!: Root;
    act(() => { root = createRoot(container); root.render(node); });
    const m = { container, unmount: () => act(() => { root.unmount(); }) };
    mounts.push(m);
    return m;
}

/** A minimal overlay harness on the shared behaviour contract. */
const BehaviorOverlay: React.FC<{ label: string; onClose: () => void }> = ({ label, onClose }) => {
    const ref = useRef<HTMLDivElement>(null);
    useOverlayBehavior({ isOpen: true, onClose, panelRef: ref });
    return <div ref={ref}><button>{label}</button></div>;
};

describe('1. escape-stack order stability', () => {
    afterEach(() => {
        while (mounts.length) mounts.pop()!.unmount();
        expect(escapeStackDepth()).toBe(0);
    });

    it('useOverlayBehavior: a re-render with a NEW inline onClose keeps the nested child topmost', () => {
        const childClose = vi.fn();
        const closes = { a: vi.fn(), b: vi.fn() };
        const Harness: React.FC<{ tick: number }> = ({ tick }) => (
            <>
                <BehaviorOverlay label="parent" onClose={closes[tick === 0 ? 'a' : 'b']} />
                <BehaviorOverlay label="child" onClose={childClose} />
            </>
        );
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness tick={0} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
        expect(escapeStackDepth()).toBe(2);

        // The parent re-renders (context update, data refresh...) and the
        // caller passes a NEW inline closure — the historical reorder trigger.
        act(() => { root.render(<Harness tick={1} />); });
        expect(escapeStackDepth()).toBe(2); // no double registration, no reorder

        pressEscape();
        expect(childClose).toHaveBeenCalledTimes(1);
        expect(closes.a).not.toHaveBeenCalled();
        expect(closes.b).not.toHaveBeenCalled();
    });

    it('ModalShell: rerender with a new onClose identity does not move its Escape handler above a nested shell', () => {
        const closes = { a: vi.fn(), b: vi.fn() };
        const childClose = vi.fn();
        const Harness: React.FC<{ tick: number }> = ({ tick }) => (
            <>
                <ModalShell isOpen onClose={closes[tick === 0 ? 'a' : 'b']} title="Parent modal">
                    <button>parent body</button>
                </ModalShell>
                <ModalShell isOpen onClose={childClose} title="Child modal">
                    <button>child body</button>
                </ModalShell>
            </>
        );
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness tick={0} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
        expect(escapeStackDepth()).toBe(2);

        act(() => { root.render(<Harness tick={1} />); });
        expect(escapeStackDepth()).toBe(2);

        pressEscape();
        expect(childClose).toHaveBeenCalledTimes(1);
        expect(closes.a).not.toHaveBeenCalled();
        expect(closes.b).not.toHaveBeenCalled();
    });

    it('closing the child leaves the parent open; the next Escape closes the parent', () => {
        const parentClose = vi.fn();
        const Harness: React.FC<{ childOpen: boolean }> = ({ childOpen }) => (
            <>
                <ModalShell isOpen onClose={parentClose} title="Parent modal">
                    <button>parent body</button>
                </ModalShell>
                {childOpen && (
                    <ModalShell isOpen onClose={() => {}} title="Child modal">
                        <button>child body</button>
                    </ModalShell>
                )}
            </>
        );
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness childOpen={true} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
        expect(escapeStackDepth()).toBe(2);

        // Unmount ONLY the child (state toggle).
        act(() => { root.render(<Harness childOpen={false} />); });
        expect(escapeStackDepth()).toBe(1);

        // The parent's Escape is live again and closes ONLY the parent.
        pressEscape();
        expect(parentClose).toHaveBeenCalledTimes(1);
    });
});

describe('2. close-guard identity removal', () => {
    afterEach(() => {
        // IDENTITY-BASED UNREGISTRATION (overlay round 2026-12-26): null is
        // a no-op now, and draining by re-registering placeholder guards
        // never decrements (each register pushes; the unregister only runs
        // after the loop — an infinite loop that OOMs the worker). The
        // module ships a reset helper for exactly this.
        resetCloseGuards();
    });

    it('removes exactly the guard asked for — an out-of-order unmount leaves the live guard working', () => {
        const zombieParent = vi.fn(() => true); // approves everything (unmounted form)
        const liveNested = vi.fn(() => false);  // vetoes (live form is dirty)
        registerCloseGuard(zombieParent);
        registerCloseGuard(liveNested);
        expect(closeGuardDepth()).toBe(2);

        // The PARENT unmounts first (out of LIFO order).
        removeCloseGuard(zombieParent);
        expect(closeGuardDepth()).toBe(1);
        expect(runCloseGuard()).toBe(false); // the LIVE nested guard still vetoes

        removeCloseGuard(liveNested);
        expect(closeGuardDepth()).toBe(0);
        expect(runCloseGuard()).toBe(true);  // no guards → close may proceed
    });

    it('the legacy LIFO pop contract is SUPERSEDED by identity removal (registerCloseGuard(null) is a no-op)', () => {
        const g1 = vi.fn(() => true);
        const g2 = vi.fn(() => true);
        const off1 = registerCloseGuard(g1);
        const off2 = registerCloseGuard(g2);
        off2(); // remove exactly g2, by identity
        expect(closeGuardDepth()).toBe(1);
        expect(runCloseGuard()).toBe(true); // g1 still consulted (not vetoed)
        off1();
        expect(closeGuardDepth()).toBe(0);
    });

    it('useUnsavedFormGuard unregisters by identity — a nested guard survives the parent form unmounting first', async () => {
        const confirmCalls: Array<(ok: boolean) => void> = [];
        const externalConfirm = vi.fn(() => new Promise<boolean>((resolve) => {
            confirmCalls.push(resolve);
            return Promise.resolve(false); // veto (dirty)
        }));

        const GuardForm: React.FC<{ onClose: () => void; dirtyRef?: React.MutableRefObject<boolean> }> = ({ onClose, dirtyRef: external }) => {
            const { guardedClose } = useUnsavedFormGuard({
                onClose,
                isSubmitting: false,
                dirtyRef: external,
                confirm: externalConfirm,
            });
            // Simulate the shell consulting the registry (ModalLayer/DockedModal do this).
            return <button data-testid="close-attempt" onClick={() => guardedClose()}>close</button>;
        };

        const parentDirty: React.MutableRefObject<boolean> = { current: true };
        const nestedDirty: React.MutableRefObject<boolean> = { current: true }; // live form holds edits
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        const Harness: React.FC<{ parentOpen: boolean }> = ({ parentOpen }) => (
            <>
                {parentOpen && <GuardForm onClose={() => {}} dirtyRef={parentDirty} />}
                <GuardForm onClose={() => {}} dirtyRef={nestedDirty} />
            </>
        );
        act(() => { root = createRoot(container); root.render(<Harness parentOpen={true} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
        expect(closeGuardDepth()).toBe(2);

        // The parent form unmounts FIRST while the nested one stays mounted.
        act(() => { root.render(<Harness parentOpen={false} />); });
        expect(closeGuardDepth()).toBe(1); // exactly the nested guard remains

        // The nested dirty form still vetoes a dismissal attempt.
        const veto = runCloseGuard();
        expect(veto).toBe(false);
        await act(async () => { await Promise.resolve(); });
        expect(externalConfirm).toHaveBeenCalledTimes(1);
    });
});

describe('3. reference-counted body scroll lock', () => {
    afterEach(() => {
        document.body.style.overflow = '';
        document.body.style.paddingRight = '';
    });

    it('acquire → acquire → release → release restores the ORIGINAL body state regardless of order', () => {
        document.body.style.overflow = 'auto';
        const releaseA = acquireBodyScrollLock();
        expect(document.body.style.overflow).toBe('hidden');
        const releaseB = acquireBodyScrollLock();
        expect(bodyScrollLockDepth()).toBe(2);

        // Bottom overlay (A) closes FIRST — the top (B) is still open, so the
        // body must stay locked.
        releaseA();
        expect(document.body.style.overflow).toBe('hidden');

        releaseB();
        expect(document.body.style.overflow).toBe('auto'); // the real original
        expect(bodyScrollLockDepth()).toBe(0);
    });

    it('releasing everything unlocks the body even when the top unmounts first', () => {
        const releaseA = acquireBodyScrollLock();
        const releaseB = acquireBodyScrollLock();
        releaseB();
        releaseA();
        expect(document.body.style.overflow).toBe('');
    });

    it('double release is a no-op (idempotent cleanup)', () => {
        const releaseA = acquireBodyScrollLock();
        releaseA();
        releaseA();
        expect(bodyScrollLockDepth()).toBe(0);
        expect(document.body.style.overflow).toBe('');
    });

    it('useOverlayBehavior: closing the top of a stacked pair keeps the body locked until the last overlay closes', () => {
        const Harness: React.FC<{ childOpen: boolean }> = ({ childOpen }) => (
            <>
                <BehaviorOverlay label="parent" onClose={() => {}} />
                {childOpen && <BehaviorOverlay label="child" onClose={() => {}} />}
            </>
        );
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness childOpen={true} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });
        expect(document.body.style.overflow).toBe('hidden');

        // Child closes — the parent overlay is STILL OPEN → body stays locked.
        act(() => { root.render(<Harness childOpen={false} />); });
        expect(document.body.style.overflow).toBe('hidden');

        // Everything closes → unlocked.
        while (mounts.length) mounts.pop()!.unmount();
        expect(document.body.style.overflow).toBe('');
    });
});

describe('4. focus-trap timer hygiene', () => {
    afterEach(() => {
        while (mounts.length) mounts.pop()!.unmount();
        (document.activeElement as HTMLElement | null)?.blur?.();
    });

    const TrapPanel: React.FC<{ active: boolean; id: string }> = ({ active, id }) => {
        const ref = useRef<HTMLDivElement>(null);
        useFocusTrap(ref, active);
        return <div ref={ref} data-panel={id}><button id={`${id}-btn`}>{id} button</button></div>;
    };

    it('deactivating the trap clears the pending autofocus — it never fires late', async () => {
        const outside = document.createElement('button');
        outside.id = 'outside';
        document.body.appendChild(outside);

        const Harness: React.FC<{ active: boolean }> = ({ active }) => <TrapPanel active={active} id="trapA" />;
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness active={true} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });

        // Deactivate BEFORE the 100ms autofocus timer fires, and focus something
        // else meanwhile (a nested overlay's field, or the user's own move).
        await act(async () => { await new Promise(r => setTimeout(r, 30)); });
        act(() => { root.render(<Harness active={false} />); });
        act(() => { outside.focus(); });
        expect(document.activeElement).toBe(outside);

        // Past the original 100ms deadline: the stale timer must NOT fire.
        await act(async () => { await new Promise(r => setTimeout(r, 120)); });
        expect(document.activeElement).toBe(outside);
        const stolen = document.getElementById('trapA-btn');
        expect(document.activeElement).not.toBe(stolen);
    });

    it('a late autofocus never steals focus from a nested overlay that opened on top', async () => {
        const Harness: React.FC<{ childOpen: boolean }> = ({ childOpen }) => (
            <>
                <TrapPanel active={true} id="parentTrap" />
                {childOpen && <TrapPanel active={true} id="childTrap" />}
            </>
        );
        const container = document.createElement('div');
        document.body.appendChild(container);
        let root!: Root;
        act(() => { root = createRoot(container); root.render(<Harness childOpen={false} />); });
        mounts.push({ container, unmount: () => act(() => { root.unmount(); }) });

        // The child opens BEFORE the parent's 100ms autofocus fires, and its
        // own trap moves focus first.
        await act(async () => { await new Promise(r => setTimeout(r, 20)); });
        act(() => { root.render(<Harness childOpen={true} />); });
        await act(async () => { await new Promise(r => setTimeout(r, 160)); });

        const childBtn = document.getElementById('childTrap-btn') as HTMLElement | null;
        const parentBtn = document.getElementById('parentTrap-btn');
        // The child's own autofocus may legitimately hold focus; the parent's
        // late timer must never have yanked focus back to the parent panel.
        expect(document.activeElement).not.toBe(parentBtn);
        if (childBtn) expect(document.activeElement).toBe(childBtn);
    });
});
