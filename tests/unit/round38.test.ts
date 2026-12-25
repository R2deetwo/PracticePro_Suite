// @vitest-environment jsdom
/**
 * round38.test.ts — Button `iconOnly` must render CHILDREN (2026-11-30).
 *
 * The owner's live Matters-page screenshot read:
 *   "where is the review matter button? where is the close matter button?
 *    you have not solved that issue"
 * …and the VLM read of the screenshot confirmed the rows painted ONLY the
 * delete icon. Root cause: the Button primitive suppressed children when
 * `iconOnly` was set (`iconOnly ? null : children`), while Round 36 had
 * migrated the matter-row actions to <Button iconOnly> with the icon as
 * JSX CHILDREN — the natural instinct — so the review bell
 * (InlineMatterReview), close/reopen (MatterList) and the SecurityAccess
 * back button all painted as EMPTY INVISIBLE SQUARES. Only the delete,
 * which stayed a raw <button> with an svg child, ever painted.
 *
 * This file pins the fix at the DOM level (the repo's own convention for
 * DOM-adjacent tests — no @testing-library, a minimal react-dom harness
 * with createElement, same as tests/unit/useIdleTimer.test.ts; the
 * vitest include pattern is *.test.ts, so no JSX here): children MUST
 * paint inside an iconOnly button, the `icon` prop path must keep
 * painting, and the plain label path is unchanged.
 */
import { describe, it, expect, afterEach } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { Button } from '../../src/components/ui/Button';

const h = React.createElement;

describe('Button iconOnly renders children (Round 38 — invisible matter actions)', () => {
    let container: HTMLDivElement | null = null;
    let root: Root | null = null;

    const mount = (el: React.ReactElement) => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        act(() => { root!.render(el); });
        return container;
    };

    afterEach(() => {
        act(() => root?.unmount());
        container?.remove();
        root = null;
        container = null;
    });

    it('paints an icon passed as CHILDREN to an iconOnly button (the Round 36 incident)', () => {
        const el = mount(
            h(Button, { variant: 'bare', size: 'sm', iconOnly: true, 'aria-label': 'Set review reminder' },
                h('svg', { className: 'w-4 h-4', viewBox: '0 0 24 24' })
            )
        );
        const btn = el.querySelector('button');
        expect(btn).toBeTruthy();
        // The icon must actually paint — not an empty square:
        expect(btn!.querySelector('svg')).toBeTruthy();
    });

    it('paints an icon passed via the `icon` prop (no regression on the correct style)', () => {
        const FakeIcon = ({ className }: { className?: string }) =>
            h('svg', { className, viewBox: '0 0 24 24' });
        const el = mount(
            h(Button, { variant: 'bare', size: 'sm', iconOnly: true, icon: FakeIcon, 'aria-label': 'Next' })
        );
        expect(el.querySelector('button svg')).toBeTruthy();
    });

    it('keeps the labelled path unchanged (non-iconOnly buttons render text children)', () => {
        const el = mount(h(Button, { variant: 'bare', size: 'sm' }, 'Close'));
        expect(el.querySelector('button')!.textContent).toBe('Close');
    });

    it('keeps the square shape contract (iconOnly class set still applied)', () => {
        const el = mount(
            h(Button, { variant: 'bare', size: 'sm', iconOnly: true, 'aria-label': 'Set review reminder' },
                h('svg', { className: 'w-4 h-4', viewBox: '0 0 24 24' })
            )
        );
        // size="sm" iconOnly → w-7 h-7 hit box must still be in the class list:
        expect(el.querySelector('button')!.className).toContain('w-7 h-7');
    });
});
