import { useEffect, useRef, useState } from 'react';

/**
 * usePaneWidth — pane-width-driven responsive design (Round 46, Phase 1).
 *
 * ROOT CAUSE this kills: Tailwind `sm:`/`md:` breakpoints answer the
 * VIEWPORT, but the Documents toolbar lives inside a master pane whose
 * width is arbitrary (resizable per Round 46 Phase 2, ~300–720px). At a
 * 340px master on a 1920px display every `sm:` variant fired and laid
 * the chrome out as if it had the whole window — controls crammed into
 * a strip, dropdowns clipped, the search fighting six pills for width.
 *
 * Measure, don't guess: one ResizeObserver on the pane root returns its
 * live content-box width; the chrome (toolbar row/column, grid columns,
 * paddings, crumb clamps) branches on the MEASURED width — zero
 * viewport variants inside the pane.
 *
 * Contract:
 *  - `width` starts at 0 (unknown) — callers treat 0 as "narrow" until
 *    the first observation lands (one frame), so there is no wide-flash
 *    on mount; the narrow layout is always the safe fallback.
 *  - Observations are snapped to 0.5px so sub-pixel churn from the
 *    ResizeObserver does not re-render the pane on every drag frame.
 *  - No ResizeObserver (ancient browser / SSR guard): stays at 0, i.e.
 *    the safe narrow fallback — the pane degrades, it never breaks.
 */
export function usePaneWidth<T extends HTMLElement = HTMLDivElement>() {
    const ref = useRef<T | null>(null);
    const [width, setWidth] = useState(0);

    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            const next = entry ? entry.contentRect.width : el.getBoundingClientRect().width;
            setWidth((prev) => {
                if (Math.abs(prev - next) < 0.5) return prev;
                return Math.round(next * 2) / 2;
            });
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return [ref, width] as const;
}
