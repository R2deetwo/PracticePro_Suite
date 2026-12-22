/**
 * ShortletOnboarding — the Shortlet-specific provisioning journey (brief §7).
 *
 * Collects exactly what the brief lists (operator identity, portfolio shape,
 * ownership model, owner count, operational contact, basic branding). It does
 * NOT collect rent, service-charge or tenancy data, and it creates NO live
 * subscription prices. Modelled on the Sentry onboarding branch in App.tsx.
 */

import React from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';

type Step = 'workspace' | 'portfolio';

export const ShortletOnboarding: React.FC<{ onComplete: () => void }> = ({ onComplete }) => {
  const { currentUser, bearerToken } = useAuth();
  const authRef = React.useRef({ currentUser, bearerToken });
  authRef.current = { currentUser, bearerToken };
  const { addToast } = useUI();
  const createFirm = useMutation(api.myFunctions.createFirm);
  const updateFirm = useMutation(api.myFunctions.updateItem);
  const [step, setStep] = React.useState<Step>('workspace');
  const [busy, setBusy] = React.useState(false);
  const [workspace, setWorkspace] = React.useState({ name: '', email: currentUser?.email ?? '', phone: '', location: '' });
  const [portfolio, setPortfolio] = React.useState({
    portfolioSize: '5-10',
    accommodationTypes: 'serviced_apartments',
    managesForOwners: 'yes',
    ownersRepresented: '1',
    operationalContact: '',
    brandAccent: '#2F6F66',
  });

  const createWorkspace = async () => {
    setBusy(true);
    try {
      await createFirm({
        name: workspace.name || `${currentUser?.name ?? 'Operator'} Shortlet`,
        address: workspace.location || 'Lagos, Nigeria',
        subscriptionPlan: 'Core',
        user_email: currentUser?.email ?? '',
        user_name: currentUser?.name ?? 'Operator',
        tokenIdentifier: currentUser?.tokenIdentifier ?? (currentUser?.email ?? ''),
        product: 'shortlet' as any,
        isDataMigration: false,
        trial: true,
        sessionToken: bearerToken ?? undefined,
      });
      setStep('portfolio');
    } catch (e: any) {
      addToast(e?.message ?? 'Could not create the workspace', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const completePortfolio = async () => {
    setBusy(true);
    try {
      const { currentUser: cu, bearerToken: bt } = authRef.current;
      await updateFirm({
        table: 'firms',
        id: cu?.firmId as string,
        data: {
          practiceProfile: {
            portfolioTypes: ['shortlet'],
            focusAreas: ['shortlet-operations'],
            unitsUnderManagement: portfolio.portfolioSize === '1-4' ? 4 : portfolio.portfolioSize === '5-10' ? 10 : portfolio.portfolioSize === '11-30' ? 30 : 60,
            completedAt: new Date().toISOString(),
          },
          settings: {
            shortletOnboarding: {
              businessEmail: workspace.email,
              businessPhone: workspace.phone,
              businessLocation: workspace.location,
              portfolioSize: portfolio.portfolioSize,
              accommodationTypes: portfolio.accommodationTypes,
              managesForOwners: portfolio.managesForOwners === 'yes',
              ownersRepresented: parseInt(portfolio.ownersRepresented || '1', 10),
              operationalContact: portfolio.operationalContact,
              brandAccent: portfolio.brandAccent,
              completedAt: new Date().toISOString(),
            },
            onboardingCompletedAt: new Date().toISOString(),
          },
        },
        userEmail: cu?.email,
        sessionToken: bt ?? undefined,
      });
      onComplete();
    } catch (e: any) {
      addToast(e?.message ?? 'Could not save the portfolio profile', { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-[#0e0f13] p-4">
      <div className="w-full max-w-xl rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#12141a] p-6 shadow-sm">
        <div className="text-xs uppercase tracking-wide text-emerald-600">Atrium Shortlet</div>
        <h1 className="mt-1 text-xl font-semibold">{step === 'workspace' ? 'Create your Shortlet workspace' : 'Tell us about your portfolio'}</h1>
        <p className="mt-1 text-sm text-gray-500">
          {step === 'workspace'
            ? 'One workspace per shortlet operation. You can add properties and listings right after this.'
            : 'This shapes your operations board and reporting. No rent or tenancy data is collected here.'}
        </p>

        {step === 'workspace' ? (
          <div className="mt-4 space-y-3 text-sm">
            <label className="block">Operator / business name
              <input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={workspace.name} onChange={(e) => setWorkspace({ ...workspace, name: e.target.value })} placeholder="Oceanview Hospitality" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>Business email<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={workspace.email} onChange={(e) => setWorkspace({ ...workspace, email: e.target.value })} /></label>
              <label>Phone<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={workspace.phone} onChange={(e) => setWorkspace({ ...workspace, phone: e.target.value })} placeholder="+234…" /></label>
            </div>
            <label>Business location<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={workspace.location} onChange={(e) => setWorkspace({ ...workspace, location: e.target.value })} placeholder="Lekki, Lagos" /></label>
            <button onClick={createWorkspace} disabled={busy || !workspace.name} className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-white disabled:opacity-50">
              {busy ? 'Creating…' : 'Create workspace'}
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <label>Portfolio size
                <select className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2" value={portfolio.portfolioSize} onChange={(e) => setPortfolio({ ...portfolio, portfolioSize: e.target.value })}>
                  <option value="1-4">1–4 units</option>
                  <option value="5-10">5–10 units</option>
                  <option value="11-30">11–30 units</option>
                  <option value="30+">30+ units</option>
                </select>
              </label>
              <label>Accommodation types
                <select className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2" value={portfolio.accommodationTypes} onChange={(e) => setPortfolio({ ...portfolio, accommodationTypes: e.target.value })}>
                  <option value="serviced_apartments">Serviced apartments</option>
                  <option value="flats">Flats / apartments</option>
                  <option value="mixed">Mixed portfolio</option>
                </select>
              </label>
              <label>Do you manage for owners?
                <select className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2" value={portfolio.managesForOwners} onChange={(e) => setPortfolio({ ...portfolio, managesForOwners: e.target.value })}>
                  <option value="yes">Yes — we manage for property owners</option>
                  <option value="no">No — we own the units</option>
                </select>
              </label>
              <label>Owners represented<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={portfolio.ownersRepresented} onChange={(e) => setPortfolio({ ...portfolio, ownersRepresented: e.target.value })} /></label>
              <label className="col-span-2">Operational contact<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={portfolio.operationalContact} onChange={(e) => setPortfolio({ ...portfolio, operationalContact: e.target.value })} placeholder="Name & phone of the day-to-day manager" /></label>
            </div>
            <button onClick={completePortfolio} disabled={busy} className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-white disabled:opacity-50">
              {busy ? 'Saving…' : 'Finish setup — open the workspace'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ShortletOnboarding;
