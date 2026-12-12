import React from 'react';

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
 *  No caption: the exhibits are the real screens, labelled by alt. */
const HANDSET_W = Math.round(390 * 0.72); // 281 — the R43 pocket scale
const Handset: React.FC<{ src: string; alt: string; className?: string }> = ({ src, alt, className = '' }) => (
    <figure className={`m-0 ${className}`}>
        <div className="w-fit rounded-[2.2rem] bg-slate-900 p-[10px] shadow-[0_24px_48px_-20px_rgb(15_23_42/0.45)]">
            <div className="rounded-[1.6rem] overflow-hidden bg-white">
                <img
                    src={src}
                    alt={alt}
                    loading="lazy"
                    decoding="async"
                    className="block h-auto object-cover object-top"
                    style={{ width: HANDSET_W, maxWidth: 'calc(100vw - 3.75rem)' }}
                />
            </div>
        </div>
    </figure>
);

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
                handsets counsel actually carries. Three live captures on one
                baseline, each in the pocket bezel. The flagship (the matter
                file) rides at every width; the diary joins at md; the ledger
                completes the kit at xl. */}
            <div
                className="mb-14 md:mb-20 flex items-end justify-center gap-8 lg:gap-10"
                data-vg-reveal
                style={{ '--vg-d': '90ms' } as React.CSSProperties}
            >
                <Handset
                    src="/assets/landing/work/vega-m-matters.jpg"
                    alt="Vega on a phone — a matter's file in the Android app"
                />
                <Handset
                    className="hidden md:block"
                    src="/assets/landing/work/vega-m-calendar.jpg"
                    alt="Vega on a phone — the hearing diary in the Android app"
                />
                <Handset
                    className="hidden xl:block"
                    src="/assets/landing/work/vega-m-billing.jpg"
                    alt="Vega on a phone — the billing ledger in the Android app"
                />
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
