import React from 'react';
import { useScrollReveal } from '../hooks';

/**
 * OperationalLedgerSection — "Built for Nigerian operational reality"
 * (2026-12-12, the parent-company pass).
 *
 * The owner's brief: "A structured editorial proof section highlighting
 * local infrastructure rigor (Naira/Kobo financial precision,
 * offline-resilient mobile/Android workflows, Paystack & WhatsApp
 * integrations, strict data isolation) laid out in a clean typographic
 * ledger rather than generic feature cards."
 *
 * The composition is asymmetric on purpose: the argument sits in a left
 * column, the proof runs down the right as four ruled ledger entries —
 * hairline rows, not cards. Every entry states what the systems do today
 * (the 2026-11-22 claims-audit rule); nothing here is a roadmap item.
 */

const LEDGER: Array<{ term: string; entry: string }> = [
    {
        term: 'Naira and kobo, by default',
        entry: 'Every amount in the systems is naira-first: figures render for reading (₦17,400,000) while the ledgers keep kobo-exact values (₦17,400,000.00) — the precision lives in the accounting, not the display. Financial documents print to the kobo; the estate\u2019s financial computations run kobo-internally, server-side.',
    },
    {
        term: 'Built for the way Nigeria connects',
        entry: 'Android apps install on the phones your team already carries. Where connectivity is unreliable the systems tolerate it: gatehouse access codes verify offline, and when the connection drops the app says so plainly and picks up when it returns — it never fails silently.',
    },
    {
        // AUDIT REMEDIATION P0.5 (2026-12-18): the Paystack rail is env-gated
        // (PAYSTACK_ENABLED) and dormant by default — the code path is
        // activating, not in production. Bank transfer with proof upload IS
        // the live payment flow (matching the honest register the product
        // FAQ already uses). The old "in production" wording claimed a
        // production status the implementation does not have.
        term: 'Payments live on bank transfer; cards activating',
        entry: 'Invoicing, receipts and reconciliation run on bank transfer with proof upload today — not a payment integration on a roadmap. Card and USSD payments via Paystack are activating. Reminders and alerts reach your team and your customers on WhatsApp and SMS — the channels people actually read.',
    },
    {
        term: 'Your data, isolated and yours',
        entry: 'Firm-level data isolation with role-based access controls — each business\u2019s records are theirs alone. NDPA 2023-aligned data handling, encrypted in transit and at rest; client data is never used to train or fine-tune any model — a written commitment in our Terms of Service. Your system stays up and your data stays yours.',
    },
];

export const OperationalLedgerSection: React.FC = () => {
    const headRef = useScrollReveal<HTMLDivElement>();
    const bodyRef = useScrollReveal<HTMLDivElement>();

    return (
        <section id="operations" className="py-16 sm:py-24 bg-white relative">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 relative">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 max-w-6xl mx-auto items-start">
                    {/* The argument — left column. */}
                    <div ref={headRef} className="w9-reveal lg:col-span-5 lg:sticky lg:top-24">
                        <h2 className="font-display text-3xl sm:text-4xl md:text-[2.9rem] leading-[1.08] tracking-[-0.02em] font-bold text-[#11181C] mb-5">
                            Built for Nigerian operational reality.
                        </h2>
                        <p className="text-lg text-slate-600 leading-[1.75] mb-6">
                            Software built here runs against conditions demo-ware never meets:
                            naira amounts that must reconcile to the kobo, networks that drop,
                            teams that work on phones, and records that must stay private.
                        </p>
                        <p className="text-base text-slate-600 leading-[1.75]">
                            The ledger on the right is the proof — every entry describes what the
                            systems do today, in production, on this ground.
                        </p>
                    </div>

                    {/* The proof — four ruled ledger entries. */}
                    <div ref={bodyRef} className="w9-reveal-stagger lg:col-span-7">
                        <div className="border-t border-[#11181C]/[0.12]">
                            {LEDGER.map((row, i) => (
                                <div
                                    key={row.term}
                                    className="grid sm:grid-cols-[3rem_1fr] gap-x-6 gap-y-2 py-7 border-b border-[#11181C]/[0.12]"
                                    style={{ '--w9-d': `${i * 90}ms` } as React.CSSProperties}
                                >
                                    <span className="font-mono text-sm font-medium text-primary-700 pt-0.5" aria-hidden="true">
                                        {String(i + 1).padStart(2, '0')}
                                    </span>
                                    <div>
                                        <h3 className="font-display text-lg sm:text-xl font-semibold text-[#11181C] tracking-tight mb-2">
                                            {row.term}
                                        </h3>
                                        <p className="text-[15px] leading-[1.75] text-slate-600">{row.entry}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};
