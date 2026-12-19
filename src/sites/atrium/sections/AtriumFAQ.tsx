import React, { useState } from 'react';

/**
 * AtriumFAQ — /atrium's own FAQ band ("The Well-Kept Estate").
 *
 * Light throughout: white band, rounded-lg accordion rows, emerald
 * hover. The deliberate opposite of Vega's ink interrogatory band.
 * Copy is the shipped shared + Atrium FAQ content, verbatim.
 *
 * Extracted from the retired shared FAQSection (Pass B): atrium branch
 * only, now living in an Atrium-owned file.
 */

const SHARED_FAQS = [
    {
        q: "Is my data secure?",
        a: "Yes. Your data is fully isolated and never shared with other firms. We maintain NDPA 2023-aligned safeguards, offer 2FA, and never train AI on your data. All data is encrypted at rest and in transit.",
    },
    {
        q: "Can I pay in Naira?",
        a: "Absolutely. Pay via bank transfer with proof upload, or use Paystack for card and USSD payments (currently activating). Manual bank transfer is the live default today.",
    },
    {
        q: "Is there a free trial?",
        a: "Yes. Start free — no credit card required. Starter and Growth plans include a 30-day trial, and annual plans carry a 30-day money-back guarantee. Sentry Pass also includes a 30-day free trial as an add-on.",
    },
    {
        q: "Do you offer support?",
        a: "Yes. Every portfolio gets email support. Priority support and a dedicated account manager are available on request — talk to us.",
    },
    {
        q: "How much does Atrium cost?",
        a: "Atrium is priced per portfolio, based on the number of units you manage, with monthly or annual billing. Starter starts at ₦49,000/month or ₦490,000/year for up to 10 units; Growth and Pro cover larger portfolios, and Enterprise is custom-quoted. Start free — Starter and Growth plans include a 30-day trial — or talk to sales for a quote that fits your portfolio. Annual plans carry a 30-day money-back guarantee.",
    },
];

const ATRIUM_FAQS = [
    {
        q: "How does rent collection work?",
        a: "Residents pay via bank transfer with proof upload, or through Paystack (card, bank, USSD — currently activating). Receipts generate automatically. The Revenue Monitor shows you who has paid, who hasn't, and how much is outstanding — in real time.",
    },
    {
        q: "Can residents use the portal on their phones?",
        a: "Yes. The Resident Portal is mobile-first. Residents can view payment status, download receipts, log maintenance tickets, and generate visitor passes — all from their phone, no app install required.",
    },
    {
        q: "How does Sentry Pass (visitor management) work?",
        a: "Residents generate 6-digit access codes (plus a pass ID that works at the gate) for their guests from the portal. Gatekeepers verify codes at a secure web terminal. The terminal keeps an offline cache of the last 100 verifications — anything outside it fails safe until the connection returns. Includes a 30-day free trial, then ₦7,500/month as an add-on — available to every plan. Activation follows a brief setup review, and the add-on covers up to 50 units (larger estates: custom quote). Sentry is also available standalone — visit the Sentry page to run visitor management without Atrium.",
    },
    {
        q: "What happens if a resident doesn't pay?",
        a: "The Revenue Monitor tracks defaulters by days overdue and sends automated demand notices by email and to the residents' portal (with a one-tap WhatsApp share for phone-first residents). You can calculate outstanding balances with late penalties and draft statutory quit notices on the notice framework the app encodes (weekly 1 week, monthly 1 month, quarterly 3 months, yearly 6 months), applied to the state where your property is located — with the Tenancy Law of Lagos State 2011 in the legal corpus, and notices outside Lagos carrying a clear verification flag against the current state statute before service. For property owners managing remotely from abroad, this means full visibility into arrears and recovery without needing a local proxy — ARIA tracks every unit and drafts notices even while you're away.",
    },
    {
        q: "I'm a property owner living abroad. Can I use Atrium to manage my Nigerian properties?",
        a: "Yes. While PracticePro Atrium is built primarily for professional property managers, diaspora property owners can use it directly to manage their own portfolios. You get real-time visibility into collections, service charges, maintenance tickets, and resident communications via the dashboard and automated email/portal alerts. Your residents use the Residents' Portal for payments and requests. You can also assign a local property manager with granular access controls if you want boots on the ground — or run everything yourself remotely.",
    },
];

export const AtriumFAQ: React.FC = () => {
    const [openIndex, setOpenIndex] = useState<number | null>(0);
    const allFaqs = [...SHARED_FAQS, ...ATRIUM_FAQS];
    return (
        <section className="py-20 md:py-28 bg-white">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
                {/* Split header — the title left, the orientation line right;
                    the band answers in rows, not tiles */}
                <div className="mb-10 md:mb-14 flex flex-col md:flex-row md:items-end md:justify-between gap-3 md:gap-10">
                    <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900">
                        Questions? Answered.
                    </h2>
                    <p className="text-base md:text-lg text-slate-500 md:text-right md:max-w-xs md:leading-relaxed md:pb-1">
                        Everything you need to know about Atrium for property managers.
                    </p>
                </div>
                <div className="space-y-3">
                    {allFaqs.map((item, i) => (
                        <div key={i} className={`border overflow-hidden bg-white rounded-lg transition-colors ${openIndex === i ? 'border-emerald-300 shadow-sm' : 'border-slate-200'}`}>
                            <button
                                onClick={() => setOpenIndex(openIndex === i ? null : i)}
                                className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-emerald-50 transition-colors"
                                aria-expanded={openIndex === i}
                                aria-controls={`atrium-faq-panel-${i}`}
                            >
                                <span className="font-semibold text-slate-900 text-sm md:text-base">{item.q}</span>
                                <svg
                                    aria-hidden="true"
                                    className={`w-5 h-5 flex-shrink-0 transition-transform duration-300 ${openIndex === i ? 'rotate-180 text-emerald-600' : 'text-slate-400'}`}
                                    fill="none" stroke="currentColor" viewBox="0 0 24 24"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                            {openIndex === i && (
                                <div id={`atrium-faq-panel-${i}`} className="px-5 pb-4 pt-3.5 text-sm text-slate-600 leading-relaxed border-t border-slate-100">
                                    {item.a}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};
