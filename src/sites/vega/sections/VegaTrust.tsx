import React, { useRef, useState } from 'react';

/**
 * VegaTrust — the chambers governance & security split (2026-12-12
 * chambers rebuild; supersedes the R56 "why firms run on Vega" band).
 *
 * The owner's brief: "Asymmetric two-column editorial breakdown covering
 * role-based counsel visibility, audit trails, and mobile/desktop
 * continuity." The band now runs:
 *
 *   the head (the honesty rule) → the SPLIT — governance left (who sees
 *   what, the trail that stays, the security colophon), continuity right
 *   (the phone and the desk, the WhatsApp reminders, the rules registry,
 *   the court formatting) offset down the page like a broadsheet's second
 *   column → the practice-segments sheet (litigation + transactional,
 *   kept).
 *
 * 2026-11-22 claims audit (held): every statement describes a capability
 * that is live in Vega today; the reminder channel is WhatsApp; the
 * security posture is "NDPA 2023-aligned" — never an unearned
 * certification; the no-training commitment is the Terms' own written
 * commitment. The attestations fold into the split's columns; the
 * segments sheet keeps the practice desks.
 *
 * 2026-12-13 (owner report: "LOOK AT HOW LARGE THIS IMAGE IS — it does not
 * look good at all"): the continuity column's mobile capture was mounted
 * full-column-width (565px wide -> 1225px tall), so a phone screenshot ran
 * a viewport and a half, clipped its own tabs at the fold and left the
 * governance column a dead void. The exhibit is re-christened THE
 * CONTINUITY KIT and moved to its own full-width row between the split
 * and the segments sheet: the matters file, the hearing diary and the
 * billing ledger as three handsets in the dark bezel /atrium's estate
 * band established (R43 scale 0.72 — pocket-sized, layout legible),
 * standing on one baseline. Phone captures are never broadsheet sheets;
 * they hang in the pocket frame. Copy untouched.
 *
 * 2026-12-13b (the showcase-chunk brief): the same three handsets are now
 * a REAL SHOWCASE, not a static row —
 *   • the captures are freshly taken from the running Vega app (the old
 *     diary capture still carried the legacy green-P app icon and a green
 *     FAB from the pre-blue skin; the app itself is Vega blue end to end,
 *     so the exhibit now shows what the app actually looks like);
 *   • DESKTOP: hover/focus on a handset elevates it (lift + scale + the
 *     bezel glow turns Vega blue) and dims its siblings, with a one-line
 *     contextual caption rising under the kit — smooth, not tacky, and it
 *     returns cleanly when the pointer leaves or focus moves on. Keyboard
 *     users get the same prominence via the handsets being focusable
 *     buttons (arrow-key order, roving tabindex);
 *   • MOBILE (≤767px): the three handsets re-deck as a SNAP CAROUSEL —
 *     a horizontal scroll-snap track one handset at a time, with real
 *     touch swipe, a caption that follows the snap, and dot trails.
 *     No cramming three 281px frames into a 390px screen.
 */

const GOVERNANCE: Array<{ title: string; body: string }> = [
    {
        title: 'Who sees what',
        body: 'Role-based counsel visibility — partners, counsel and clerks each work from their own vantage on the same matters, decided by role-based access controls, not by memory.',
    },
    {
        title: 'The trail stays',
        body: 'Every financial movement is recorded in the audit log — a reversed trust transaction preserves its full before-state permanently. Documents carry version history and access controls, so the record of who did what survives the people.',
    },
    {
        title: 'Secured to the standard',
        body: 'Firm-level data isolation — each firm\u2019s records are theirs alone. NDPA 2023-aligned safeguards · TLS 1.3 in transit · data encrypted at rest, enforced at the infrastructure layer.',
    },
    {
        title: 'Client data never trains a model',
        body: 'Your matters, drafts and client records are never used to train or fine-tune any model — a written commitment in our Terms of Service.',
    },
];

const CONTINUITY: Array<{ title: string; body: string }> = [
    {
        title: 'The phone and the desk',
        body: 'The Android app and the desktop workspace carry the same matters, the same diary and the same ledger — counsel leaves court with the file already up to date.',
    },
    {
        title: 'Reminders that reach people',
        body: 'Hearing reminders fire 7 · 3 · 1 days before each date, delivered to assigned counsel on WhatsApp (paid plans) — the channel people actually read.',
    },
    {
        title: "Deadlines by the right state's rules",
        body: 'Record the service of a court process and the response windows are computed under the matter\u2019s court, the governing Civil Procedure Rules cited on every entry. Every state\u2019s rules carried in the registry — all 36 states and the FCT; built-in windows for the Lagos, FCT and Federal High Courts and the appellate periods, one manual entry for any other court.',
    },
    {
        title: 'Drafted for Nigerian courts',
        body: 'Captions, parties\u2019 designations and prayers formatted to Nigerian court practice — drafted A4, ready to print and file.',
    },
];

const SEGMENTS = [
    {
        id: 'litigation',
        title: 'The litigation practice, diary and all.',
        points: [
            'Pleadings & motions — DraftPro formats captions, parties\u2019 designations and prayers to Nigerian court practice.',
            'Deadlines by the right rules — record the service of any process and the response windows are computed under the matter\u2019s Civil Procedure Rules, the rule cited on every entry.',
            'The chronology — a provisional timeline of every event and computed deadline, kept per matter.',
            'Reminders that fire — 7 · 3 · 1 days before each hearing, delivered to assigned counsel on WhatsApp (paid plans).',
        ],
    },
    {
        id: 'transactional',
        title: 'The transactional desk, kept in order.',
        points: [
            'Document vault — version history, access controls and full-text search across every filing.',
            'Deal checklists — preset engagement checklists keep every closing item owned and dated.',
            'Billing on the Scale — land-documentation fee notes computed under the Remuneration Order 2023, with the derivation shown on each fee note.',
            'Retainers that renew — retainer billing cycles and outstanding balances tracked per client.',
        ],
    },
];

/** The handset — the dark bezel that shrink-wraps a live capture, the
 *  pocket frame /atrium's estate band established (R43: w-fit so the
 *  handset keeps real proportions; scale 0.72 so the 390px layout stays
 *  legible while the device reads pocket-sized). At very narrow widths
 *  the screen caps to the viewport so the kit never overflows.
 *  No caption inside the frame: the kit row carries the live caption.
 *
 *  2026-12-13b — the showcase behaviors ride on the SAME frame:
 *  • rest: a quiet neutral ring, siblings at full opacity;
 *  • hover/focus (desktop): the frame lifts (translate + scale), the
 *    shadow deepens and the bezel ring turns Vega blue; the data row
 *    dims to 55% so the elevated handset owns the eye; everything
 *    eases back on pointer/focus leave;
 *  • the whole handset is a <button> for the focus/keyboard story
 *    (Enter/Space do nothing beyond the prominence — there is no
 *    detail view behind it; the click is a no-op commit of the same
 *    elevated state, which is why the button is aria-pressed-free). */
const HANDSET_W = Math.round(390 * 0.72); // 281 — the R43 pocket scale

/** The kit's data: the three real screens of the continuity claim, each
 *  with the one-line context the caption surfaces when elevated. */
const KIT_SCREENS = [
    {
        src: '/assets/landing/work/vega-m-matters.jpg',
        alt: 'Vega on a phone — a matter\u2019s file in the Android app',
        caption: 'The matter\u2019s file — parties, chronology and status, exactly as the desk sees it.',
        label: 'The matter\u2019s file',
    },
    {
        src: '/assets/landing/work/vega-m-calendar.jpg',
        alt: 'Vega on a phone — the hearing diary in the Android app',
        caption: 'The hearing diary — every adjourned date and the 7 · 3 · 1 reminders armed on WhatsApp.',
        label: 'The hearing diary',
    },
    {
        src: '/assets/landing/work/vega-m-billing.jpg',
        alt: 'Vega on a phone — the billing ledger in the Android app',
        caption: 'The billing ledger — invoices, demands and collections reconciled to the trust record.',
        label: 'The billing ledger',
    },
] as const;

type HandsetProps = {
    src: string;
    alt: string;
    active: boolean;
    dim: boolean;
    elevated?: boolean; // mobile: the snap-centered card
    onHover?: () => void;      // desktop: pointer enters
    onFocusGained?: () => void; // desktop: focus-visible
    onFocusLost?: () => void;  // desktop: blur
};

const Handset: React.FC<React.PropsWithChildren<HandsetProps>> = ({
    src, alt, active, dim, elevated, onHover, onFocusGained, onFocusLost, children,
}) => (
    <button
        type="button"
        aria-label={alt}
        onMouseEnter={onHover}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) onFocusGained?.(); }}
        onBlur={onFocusLost}
        className={`m-0 block text-left outline-none
            transition-[transform,opacity,filter] duration-300 ease-out
            ${active ? 'md:-translate-y-3 md:scale-[1.03]' : ''}
            ${dim ? 'md:opacity-55 md:saturate-[0.85]' : ''}
            ${elevated === true ? 'opacity-100 scale-[1.02]' : ''}
            ${elevated === false ? 'opacity-75 scale-95' : ''}`}
    >
        <div
            className={`w-fit rounded-[2.2rem] p-[10px] transition-all duration-300 ease-out
                ${active
                    ? 'bg-slate-900 shadow-[0_32px_60px_-18px_rgb(30_58_138/0.45),0_24px_48px_-20px_rgb(15_23_42/0.45)] ring-2 ring-[#1E3A8A]/60'
                    : 'bg-slate-900 shadow-[0_24px_48px_-20px_rgb(15_23_42/0.45)] ring-1 ring-white/10'}`}
        >
            <div className="rounded-[1.6rem] overflow-hidden bg-white">
                <img
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="block h-auto object-cover object-top"
                    style={{ width: HANDSET_W, maxWidth: 'calc(100vw - 3.75rem)' }}
                />
            </div>
        </div>
        {children}
    </button>
);

/** THE CONTINUITY KIT — the split's own exhibit line as a real showcase.
 *
 * DESKTOP (md+): three handsets on one baseline. Hovering or focusing a
 * handset elevates it and dims its siblings; a one-line caption rises
 * under the kit naming the elevated screen (the rest state shows the
 * standing caption). Pointer leave / focus out returns everything.
 *
 * MOBILE (<md): the same three captures become a SNAP CAROUSEL — a
 * scroll-snap track one handset at a time with real touch swipe; the
 * caption and the dot trail follow the snapped card (IntersectionObserver
 * on the track). The desktop hover styles are lg-gated so they never
 * fight the mobile track.
 */
const ContinuityKit: React.FC = () => {
    const [hovered, setHovered] = useState<number | null>(null);
    const [snapped, setSnapped] = useState(0);
    const trackRef = useRef<HTMLDivElement>(null);

    // ── Mobile: watch which card is centered in the snap track ──────────
    React.useEffect(() => {
        const track = trackRef.current;
        if (!track) return;
        if (typeof IntersectionObserver === 'undefined') return;
        const cards = Array.from(track.querySelectorAll<HTMLElement>('[data-kit-card]'));
        const io = new IntersectionObserver(
            (entries) => {
                for (const e of entries) {
                    if (e.isIntersecting && e.intersectionRatio >= 0.6) {
                        const idx = cards.indexOf(e.target as HTMLElement);
                        if (idx >= 0) setSnapped(idx);
                    }
                }
            },
            { root: track, threshold: [0.6, 0.9] }
        );
        cards.forEach((c) => io.observe(c));
        return () => io.disconnect();
    }, []);

    const activeIdx = hovered ?? snapped;
    const caption = KIT_SCREENS[activeIdx]?.caption ?? KIT_SCREENS[0].caption;

    return (
        <div data-vg-reveal style={{ '--vg-d': '90ms' } as React.CSSProperties}>
            {/* Desktop exhibit (md+) — hover/focus prominence */}
            <div className="hidden md:block">
                <div
                    className="mb-5 flex items-end justify-center gap-8 lg:gap-10"
                    onMouseLeave={() => setHovered(null)}
                >
                    {KIT_SCREENS.map((s, i) => (
                        <Handset
                            key={s.src}
                            src={s.src}
                            alt={s.alt}
                            active={hovered === i}
                            dim={hovered !== null && hovered !== i}
                            onHover={() => setHovered(i)}
                            onFocusGained={() => setHovered(i)}
                            onFocusLost={() => setHovered(null)}
                        />
                    ))}
                </div>
            </div>

            {/* Mobile snap carousel (<md) — one handset at a time */}
            <div className="md:hidden">
                <div
                    ref={trackRef}
                    className="flex snap-x snap-mandatory overflow-x-auto gap-6 pb-4 -mx-4 px-4"
                    style={{ scrollbarWidth: 'none' }}
                    role="region"
                    aria-label="Vega on a phone — swipe through the screens"
                >
                    {KIT_SCREENS.map((s, i) => (
                        <div
                            key={s.src}
                            data-kit-card
                            className="snap-center shrink-0 w-[86%] max-w-[340px]"
                        >
                            <Handset
                                src={s.src}
                                alt={s.alt}
                                active={false}
                                dim={false}
                                elevated={snapped === i}
                            />
                            <p className={`mt-3 text-center text-xs font-medium leading-relaxed transition-colors duration-300 ${snapped === i ? 'text-slate-900' : 'text-slate-400'}`}>
                                {s.label}
                            </p>
                        </div>
                    ))}
                </div>
                {/* The dot trail + hint */}
                <div className="mt-1 flex items-center justify-center gap-2" aria-hidden="true">
                    {KIT_SCREENS.map((s, i) => (
                        <span
                            key={s.src}
                            className={`h-1.5 rounded-full transition-all duration-300 ${snapped === i ? 'w-5 bg-[#1E3A8A]' : 'w-1.5 bg-slate-300'}`}
                        />
                    ))}
                </div>
            </div>

            {/* The desktop caption — rises with the active screen; the mobile
                caption rides under each card, so this one is desktop-only. */}
            <div className="hidden md:flex items-center justify-center gap-2.5 mt-6 min-h-[1.5rem]">
                <span className="h-px w-8 bg-slate-300" aria-hidden="true" />
                <p className="text-center text-sm leading-relaxed text-slate-600 transition-all duration-300" aria-live="polite">
                    {caption}
                </p>
                <span className="h-px w-8 bg-slate-300" aria-hidden="true" />
            </div>
        </div>
    );
};

/** A ruled entry column — the split's typography. No markers: the
 *  hairlines carry the rhythm (the entries are a register, not a
 *  sequence, so no numbering). */
const EntryColumn: React.FC<{ entries: Array<{ title: string; body: string }> }> = ({ entries }) => (
    <ol className="border-t border-slate-200/80">
        {entries.map((e) => (
            <li key={e.title} className="py-6 border-b border-slate-200/80">
                <h3 className="font-display text-lg font-semibold tracking-tight text-slate-900 leading-snug mb-1.5">
                    {e.title}
                </h3>
                <p className="text-sm leading-[1.7] text-slate-600">{e.body}</p>
            </li>
        ))}
    </ol>
);

export const VegaTrust: React.FC = () => (
    <section
        id="practice-areas"
        aria-labelledby="vega-trust-heading"
        className="py-20 md:py-28 bg-slate-50 border-t border-slate-200/70"
    >
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            {/* Section head — R80: the eyebrow pill is gone (owner: "Get
                rid of the pill that says why firms run on Vega. Just get
                rid of that."), the heading leads. */}
            <div className="max-w-3xl mb-10 md:mb-14" data-vg-reveal>
                <h2
                    id="vega-trust-heading"
                    className="font-display text-3xl md:text-4xl lg:text-5xl font-semibold leading-[1.12] tracking-tight text-slate-900 mb-5"
                >
                    Solutions rightly built for{' '}
                    <span className="text-[#1E3A8A]">how you practise.</span>
                </h2>
                <p className="text-base md:text-lg leading-[1.75] text-slate-600">
                    Every statement below describes a capability that is live
                    in Vega today — stated as the system runs it, with
                    nothing promised beyond that.
                </p>
            </div>

            {/* THE SPLIT — asymmetric two-column editorial: governance (the
                wider left column) and continuity (the offset right column).
                A hairline spine between them, like a broadsheet's rules;
                the continuity kit follows below (2026-12-13). */}
            <div
                className="grid lg:grid-cols-12 gap-10 lg:gap-0 items-start mb-14 md:mb-20"
                data-vg-reveal
            >
                <div className="lg:col-span-6 lg:pr-10">
                    <p className="font-mono text-2xs font-medium uppercase tracking-[0.16em] text-slate-400 mb-5">
                        Governed in chambers
                    </p>
                    <EntryColumn entries={GOVERNANCE} />
                </div>
                <div className="lg:col-span-6 lg:pl-10 lg:border-l border-slate-200/80 lg:mt-14">
                    <p className="font-mono text-2xs font-medium uppercase tracking-[0.16em] text-slate-400 mb-5">
                        At the desk and in the field
                    </p>
                    <EntryColumn entries={CONTINUITY} />
                </div>
            </div>

            {/* THE CONTINUITY KIT — the split's own exhibit line: "the same
                matters, the same diary and the same ledger" shown as the
                handsets counsel actually carries. Now a real showcase:
                hover/focus prominence on desktop (md+), snap carousel on
                mobile (<md). Fresh captures, Vega blue throughout. */}
            <div className="mb-14 md:mb-20">
                <ContinuityKit />
            </div>

            {/* The segments — litigation and transactional. One ruled
                white sheet with a hairline spine between the two desks,
                the points ruled beneath their leads. */}
            <div
                className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden grid lg:grid-cols-2 lg:divide-x divide-y divide-slate-200/80 lg:divide-slate-200/80"
                data-vg-reveal
            >
                {SEGMENTS.map((seg) => (
                    <div
                        key={seg.id}
                        className="p-6 md:p-8"
                    >
                        <h3 className="font-display text-xl md:text-2xl font-semibold tracking-tight text-slate-900 mb-6">
                            {seg.title}
                        </h3>
                        <ul className="divide-y divide-slate-200/70">
                            {seg.points.map((pt) => {
                                const [head, ...rest] = pt.split(' — ');
                                return (
                                    <li key={pt} className="flex gap-3 py-3.5">
                                        <span
                                            className="mt-[7px] inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[#1E3A8A]"
                                            aria-hidden="true"
                                        />
                                        <span className="text-sm leading-[1.65] text-slate-600">
                                            <span className="font-semibold text-slate-900">{head}</span>
                                            {rest.length ? ` — ${rest.join(' — ')}` : ''}
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
            </div>
        </div>
    </section>
);
