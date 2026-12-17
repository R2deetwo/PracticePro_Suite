import React from 'react';

/**
 * AtriumHowItWorks — /atrium's own onboarding band ("The Well-Kept Estate").
 *
 * The composition pass: the three tiles become a STEPPER — emerald ring
 * chips carrying the step numbers, joined by a hairline connector that
 * passes behind the chips on desktop, the tiles staying rounded-2xl
 * emerald-50 surfaces. It is a real sequence, so the numbers are real
 * structure. Keeps the #howItWorks anchor the nav and audit key on.
 *
 * Extracted from the retired shared HowItWorksSection (Pass B): atrium
 * branch only, now living in an Atrium-owned file.
 */

const STEPS = [
    {
        num: '1',
        title: 'Create your property workspace',
        body: 'Sign up in 2 minutes. No credit card required for trial. Choose Atrium and set up your portfolio.',
    },
    {
        num: '2',
        title: 'Add your properties & residents',
        body: 'Create properties, add units, and assign residents. Set rent amounts and service charges. Optionally request our Managed Data Migration service to digitize your records for you.',
    },
    {
        num: '3',
        title: 'Start collecting',
        body: 'Send your first collection reminder (email, portal, or one-tap WhatsApp share), collect a payment via bank transfer with proof upload, or generate a visitor pass with Sentry Pass.',
    },
];

export const AtriumHowItWorks: React.FC = () => {
    return (
        <section id="howItWorks" className="py-20 md:py-28 bg-white">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="mb-12 md:mb-16 max-w-3xl">
                    <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 mb-4">
                        Get started in 3 steps
                    </h2>
                    <p className="text-lg text-slate-500 max-w-2xl">
                        From sign-up to your first collection — in minutes, not weeks.
                    </p>
                </div>

                {/* The stepper — connector line behind the ring chips */}
                <div className="relative grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8 max-w-5xl mx-auto">
                    <div className="at-step-line hidden md:block" aria-hidden="true" />
                    {STEPS.map((step, i) => (
                        <div
                            key={i}
                            className="text-center relative rounded-2xl border border-emerald-100 bg-emerald-50 p-8 pt-7"
                        >
                            {/* The step chip — a ring, the line passing behind it */}
                            <div className="relative z-10 mx-auto mb-5 w-12 h-12 rounded-full bg-white border-2 border-emerald-600 text-emerald-700 flex items-center justify-center font-display font-bold text-lg nums-tabular">
                                {step.num}
                            </div>
                            <h3 className="text-lg font-bold text-slate-900 mb-3">{step.title}</h3>
                            <p className="text-slate-600 text-sm leading-relaxed">
                                {step.body}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};
