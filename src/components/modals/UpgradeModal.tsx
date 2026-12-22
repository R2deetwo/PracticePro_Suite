
import React, { useMemo } from 'react';
import { CheckIcon, SparklesIcon } from '../../constants';
import { SubscriptionPlan } from '../../types';
import { useIsProperty } from '../../contexts/ProductContext';
import { VEGA_TIERS, ATRIUM_TIERS, KOMPLETE_TIER } from '../../constants/tiers';
import { getAssistantName } from '../../utils/assistantIdentity';

interface UpgradeModalProps {
  featureName: string;
  onUpgrade: () => void;
  onClose: () => void;
  targetPlan?: SubscriptionPlan;
}

const UpgradeModal: React.FC<UpgradeModalProps> = ({ featureName, onUpgrade, onClose, targetPlan = SubscriptionPlan.Pro }) => {
  const isProperty = useIsProperty();
  // UX-39 (Phase 1): the assistant is named by the ACTIVE PRODUCT, not
  // unconditionally "ARIA". Komplete (and Vega) users were shown "ARIA AI
  // Copilot" at the upgrade moment — brand confusion exactly when they are
  // deciding what to buy. Same derivation HelpView already uses.
  const assistantName = getAssistantName(isProperty);
  const assistantCopilot = isProperty ? 'ARIA AI Copilot' : `${assistantName} AI Copilot`;
  const assistantAssistant = isProperty ? 'ARIA AI Assistant' : `${assistantName} AI Assistant`;

  const planConfig = useMemo(() => {
    if (targetPlan === SubscriptionPlan.Komplete) {
      return {
        title: "Komplete",
        price: KOMPLETE_TIER.annualPriceDisplay,
        features: [
          "Unlimited Users",
          isProperty ? 'Unlimited Properties & Units' : 'Unlimited Matters & Units',
          "Unlimited Active Tenants",
          assistantCopilot + " (Uncapped Priority)",
          isProperty ? 'Full Property Suite' : 'Full Legal + Property Suite',
          "Shared storage across legal and property — effectively unlimited",
          "Dedicated account manager"
        ],
        buttonText: "Upgrade to Komplete",
        accentColor: "text-indigo-600"
      };
    } else {
      // FIX: Use product-aware pricing — Atrium Pro is ₦195,000/mo, Vega Pro is ₦80,000/mo (commercial reset 2026-12-22)
      const proTier = isProperty ? ATRIUM_TIERS.Pro : VEGA_TIERS.Pro;
      return {
        title: "Pro Plan",
        price: proTier.monthlyPriceDisplay + "/mo",
        features: [
          assistantAssistant + " (Uncapped Priority)",
          "Unlimited Team Users",
          isProperty ? 'Advanced Revenue Billing & Analytics' : 'Advanced Legal Billing & Analytics',
          isProperty ? 'Unlimited Active Properties' : 'Unlimited Active Matters',
          isProperty ? "Uncapped Residents' Portal Deployments" : 'Uncapped Client Portal Deployments'
        ],
        buttonText: "Start 30-Day Free Trial",
        accentColor: "text-emerald-600"
      };
    }
  }, [targetPlan, isProperty, assistantCopilot, assistantAssistant]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="text-center">
        <div className="w-14 h-14 bg-primary-100 dark:bg-primary-900/40 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <SparklesIcon className="w-7 h-7 text-primary-600 dark:text-primary-300" />
        </div>
        <h3 className="text-xl font-black text-slate-900 dark:text-white mb-1">Unlock {featureName}</h3>
        <p className="text-sm text-slate-500">Upgrade to {planConfig.title} for full access.</p>
      </div>

      {/* Features */}
      <div>
        <h4 className="text-2xs font-black text-slate-400 uppercase tracking-widest mb-3">Included in {planConfig.title}</h4>
        <ul className="space-y-3">
          {planConfig.features.map((feat, i) => (
            <li key={i} className="flex items-start gap-3">
              <div className="p-1 bg-emerald-100 dark:bg-emerald-900/40 rounded-full text-emerald-600 dark:text-emerald-400 mt-0.5"><CheckIcon className="w-3 h-3" /></div>
              <p className="text-sm font-semibold text-slate-700 dark:text-zinc-300">{feat}</p>
            </li>
          ))}
        </ul>
      </div>

      {/* Price + CTA */}
      <div className="p-5 bg-slate-50 dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700 text-center">
        <div className="flex items-baseline justify-center gap-1 mb-4">
          <span className={`text-3xl font-black ${planConfig.accentColor}`}>{planConfig.price}</span>
          <span className="text-sm text-slate-500">{targetPlan === SubscriptionPlan.Komplete ? '/yr' : '/mo'}</span>
        </div>
        <button
          onClick={onUpgrade}
          className="w-full py-3 bg-primary-600 hover:bg-primary-700 text-white font-bold rounded-lg shadow-lg hover:shadow-xl transition-all transform hover:-translate-y-0.5 mb-2"
        >
          {planConfig.buttonText}
        </button>
        <p className="text-2xs text-slate-400">Cancel anytime.</p>
      </div>

      <div className="text-center">
        <button onClick={onClose} className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white dark:text-zinc-100 font-medium">
          Maybe Later
        </button>
      </div>
    </div>
  );
};

export default UpgradeModal;
