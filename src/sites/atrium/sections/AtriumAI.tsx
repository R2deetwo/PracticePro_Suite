import React from 'react';

/**
 * AtriumAI — /atrium's own AI capabilities band ("The Well-Kept Estate").
 *
 * NO dark sections on /atrium: the band renders as warm sage with white
 * rounded-2xl surfaces and soft elevation — the hospitable opposite of
 * Vega's ink drafting band. ARIA (Asset & Revenue Intelligence
 * Assistant) in the -600/-700 emerald scale. Carries the legal-advice
 * disclaimer (ARIA drafts property/tenancy documents using
 * state-specific law).
 *
 * The composition pass: the three equal cards become an HIERARCHY —
 * the flagship capability (Revenue Intelligence & Drafting) leads as a
 * wide panel whose checklist runs along its foot; the two assurance
 * capabilities (PII Shield, Portfolio-Grade Security) follow as a
 * quieter two-card row with their features as chips. One grid, three
 * sizes — the section reads at a glance.
 *
 * Extracted from the retired shared AICapabilitiesSection (Pass B):
 * atrium branch only, now living in an Atrium-owned file. Keeps the
 * #ai-capabilities anchor the audit script keys on.
 */

const ARIA_CONFIG = {
    assistantName: 'ARIA',
    assistantFull: 'Asset & Revenue Intelligence Assistant',
    headline: 'Powered by ARIA. Built for Nigerian property.',
    subtitle: 'Your AI property copilot monitors revenue, drafts demand notices, and analyzes your portfolio — with privacy-first architecture that keeps resident data safe.',
    capabilities: [
        {
            title: 'Revenue Intelligence & Drafting',
            body: 'Monitor rent collection, identify defaulters, and draft demand notices, quit notices, and tenancy agreements. Analyze portfolio performance and predict revenue at risk. ARIA applies the tenancy law of the state where each property is located* — the notice-to-quit framework is built in and computed on serve, the Lagos Tenancy Law 2011 is encoded in the legal corpus, and for other states ARIA applies the general framework and flags the notice for verification against the current state statute before service — never guessing.',
            features: ['Revenue Monitor with defaulter tracking', 'Notice periods by state — computed, with verification flags', 'Automated demand notice generation'],
        },
        {
            title: 'PII Shield',
            body: 'Resident names, phone numbers, NIN, BVN, and bank accounts are automatically stripped before AI processing. Your resident data never trains external models. NDPA 2023-aligned safeguards.',
            features: ['Email & phone stripping', 'NIN/BVN/credit card detection', 'Nigerian bank account masking'],
        },
        {
            title: 'Portfolio-Grade Security',
            body: 'Your portfolio data is fully isolated from every other organization on the platform. AI queries only access your properties, your residents, and your financials. No cross-organization data leakage — ever.',
            features: ['Complete data isolation between organizations', 'Property-level access control', 'Full audit trail on all AI activity'],
        },
    ],
};

const CheckIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
);

export const AtriumAI: React.FC = () => {
    const config = ARIA_CONFIG;
    const [lead, ...rest] = config.capabilities;

    return (
        <section
            id="ai-capabilities"
            className="py-20 md:py-28"
            style={{ background: 'var(--color-sage)' }}
        >
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                {/* Header — left-aligned; the assistant's full name is the
                    kicker's real payload */}
                <div className="mb-10 md:mb-14 max-w-3xl">
                    <p className="at-kicker mb-5">
                        <span className="font-bold">{config.assistantName}</span>
                        <span className="text-slate-500 font-medium">— {config.assistantFull}</span>
                    </p>
                    <h2 className="font-display text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 mb-4">
                        {config.headline}
                    </h2>
                    <p className="text-lg text-slate-600 max-w-2xl">
                        {config.subtitle}
                    </p>
                </div>

                {/* The flagship capability — a wide panel, checklist along
                    the foot */}
                <div className="bg-white rounded-2xl border border-slate-200/70 shadow-elevation-2 p-6 sm:p-8 md:p-10 max-w-5xl mx-auto">
                    <div className="max-w-3xl">
                        <h3 className="font-display text-xl md:text-2xl font-bold mb-4 text-slate-900">{lead.title}</h3>
                        <p className="text-slate-600 text-sm md:text-[0.9375rem] leading-[1.75]">
                            {lead.body}
                        </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-8">
                        {lead.features.map((f, j) => (
                            <div key={j} className="flex items-start gap-2.5 rounded-xl bg-emerald-50/80 border border-emerald-100 px-4 py-3.5">
                                <CheckIcon className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                                <span className="text-sm font-medium text-slate-700 leading-snug">{f}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* The assurance row — the two quieter capabilities */}
                <div className="grid grid-cols-1 md:grid-cols-2 md:items-stretch gap-6 max-w-5xl mx-auto mt-6">
                    {rest.map((cap, i) => (
                        <div key={i} className="bg-white rounded-2xl border border-slate-200/70 shadow-elevation-2 p-6 sm:p-7 hover:border-emerald-300 transition-colors">
                            <h3 className="font-display text-lg font-bold mb-2.5 text-slate-900">{cap.title}</h3>
                            <p className="text-slate-600 text-sm leading-relaxed mb-5">
                                {cap.body}
                            </p>
                            <ul className="flex flex-wrap gap-2">
                                {cap.features.map((f, j) => (
                                    <li key={j} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-700 px-3 py-1.5 text-xs font-semibold">
                                        <CheckIcon className="w-3.5 h-3.5" />
                                        <span>{f}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>

                {/* Legal-advice disclaimer — ARIA drafts property/tenancy
                    documents using state-specific law, so the non-lawyer
                    audience gets the boundary in plain words. */}
                <p className="text-xs text-slate-500 mt-8 max-w-3xl mx-auto leading-relaxed">
                    * The general notice-to-quit framework (weekly 1 week, monthly 1 month, quarterly 3 months, yearly 6 months) is encoded in the app and drives every quit-notice countdown; the Tenancy Law of Lagos State 2011 is encoded in the legal corpus. For other states ARIA applies this general framework and flags the notice for verification against the current state statute before service — it says so plainly rather than claiming a verification it has not performed. ARIA does not provide legal advice. Drafts generated by ARIA are tools to assist your property management workflow and do not constitute legal opinions. For legal advice on recovery of premises, tenancy disputes, or other legal matters, consult a qualified legal practitioner.
                </p>
            </div>
        </section>
    );
};
